'use client';

import { Activity, ArrowUpRight, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '@/hooks/use-language';
import { useMounted } from '@/hooks/use-mounted';
import type {
  OpsBadgeStatusResponse,
  OpsHealthStatus,
  OpsOwnerFullResponse,
  OpsOwnerPopoverResponse,
  OpsProStatusResponse,
  OpsPublicStatusResponse,
} from './types';
import {
  formatAgeMinutes,
  formatBytes,
  formatCompactNumber,
  formatDurationSeconds,
  formatShortTime,
} from './format';
import { MeterBar, statusLabel, statusTone, StatusBadge } from './components/status-badge';
import { OpsDetailModal } from './components/ops-detail-modal';

type PopoverPayload = OpsPublicStatusResponse | OpsProStatusResponse | OpsOwnerPopoverResponse;

function dotColorClass(status: OpsHealthStatus | null): string {
  switch (status) {
    case 'critical':
      return 'bg-[var(--badge-rose-dot)]';
    case 'degraded':
      return 'bg-[var(--badge-amber-dot)]';
    case 'healthy':
      return 'bg-[var(--badge-emerald-dot)]';
    default:
      return '';
  }
}

export function OpsHeaderTrigger({ onOpen }: { onOpen?: () => void } = {}) {
  const { language } = useLanguage();
  const mounted = useMounted();
  const locale = language === 'zh' ? 'zh' : 'en';
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);

  const containerRef = useRef<HTMLDivElement>(null);
  const [badgeStatus, setBadgeStatus] = useState<OpsHealthStatus | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverData, setPopoverData] = useState<PopoverPayload | null>(null);
  const [popoverLoading, setPopoverLoading] = useState(false);
  const [popoverError, setPopoverError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [fullData, setFullData] = useState<OpsOwnerFullResponse | null>(null);
  const [fullLoading, setFullLoading] = useState(false);
  const [fullError, setFullError] = useState<string | null>(null);

  // One-shot lightweight badge probe on mount; zero background polling while closed
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/operations/status?view=badge', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<OpsBadgeStatusResponse>) : null))
      .then((data) => {
        if (data?.overallStatus) setBadgeStatus(data.overallStatus);
      })
      .catch(() => {
        // Stay quiet when offline or aborted.
      });
    return () => controller.abort();
  }, []);

  const loadPopover = useCallback(async () => {
    setPopoverLoading(true);
    setPopoverError(null);
    try {
      const res = await fetch('/api/operations/status?view=popover', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as PopoverPayload;
      setPopoverData(payload);
      setBadgeStatus(payload.overallStatus);
    } catch {
      setPopoverError(
        locale === 'zh' ? '状态获取失败，请稍后重试' : 'Unable to fetch status',
      );
    } finally {
      setPopoverLoading(false);
    }
  }, [locale]);

  const loadFull = useCallback(async () => {
    setFullLoading(true);
    setFullError(null);
    try {
      const res = await fetch('/api/operations/status?view=full', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as OpsOwnerFullResponse;
      if (payload.tier === 'owner' && payload.view === 'full') {
        setFullData(payload);
        setBadgeStatus(payload.overallStatus);
      }
    } catch {
      setFullError(
        locale === 'zh'
          ? '刷新详细运维指标失败，已保留上一次数据'
          : 'Failed to refresh telemetry; keeping previous snapshot',
      );
    } finally {
      setFullLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  const handleTogglePopover = () => {
    const next = !popoverOpen;
    setPopoverOpen(next);
    if (next) {
      onOpen?.();
      void loadPopover();
    }
  };

  const handleExpandModal = () => {
    setPopoverOpen(false);
    setModalOpen(true);
    void loadFull();
  };

  const triggerLabel = t('服务状态与运维', 'Service status & operations');
  const dotClass = dotColorClass(badgeStatus);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleTogglePopover}
        title={triggerLabel}
        aria-label={triggerLabel}
        aria-expanded={popoverOpen}
        aria-haspopup="dialog"
        className={`relative inline-flex size-8.5 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] ${
          popoverOpen || modalOpen
            ? 'bg-[var(--color-nav-item-active)] text-[var(--color-text)] ring-1 ring-[var(--color-border-faint)]'
            : 'text-[var(--color-nav-muted)] hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)]'
        }`}
      >
        <Activity aria-hidden="true" className="size-[1.02rem]" strokeWidth={1.75} />
        {dotClass && (
          <span
            aria-hidden="true"
            data-ops-status={badgeStatus}
            className={`absolute right-1.5 top-1.5 size-1.5 rounded-full ring-2 ring-[var(--color-navbar-bg)] ${dotClass}`}
          />
        )}
      </button>

      {/* Lightweight Anchored Popover */}
      {popoverOpen && (
        <div
          role="dialog"
          aria-label={triggerLabel}
          className="absolute right-0 top-full z-[var(--z-header,50)] mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-[var(--radius-card,14px)] border border-[var(--color-nav-dropdown-border)] bg-[var(--color-nav-dropdown-bg)] p-3.5 shadow-[var(--shadow-nav-dropdown)]"
        >
          {popoverLoading && !popoverData ? (
            <p className="py-4 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('正在获取服务状态…', 'Checking service status…')}
            </p>
          ) : popoverError && !popoverData ? (
            <div className="space-y-2 py-2 text-center">
              <p className="text-[length:var(--text-xs)] text-[var(--badge-rose-fg)]">{popoverError}</p>
              <button
                type="button"
                onClick={() => void loadPopover()}
                className="cursor-pointer rounded-[8px] border border-[var(--color-border-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]"
              >
                {t('重试', 'Retry')}
              </button>
            </div>
          ) : popoverData ? (
            <div className="space-y-3">
              {/* Top Status Row (shared by all 3 tiers) */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                    {popoverData.tier === 'owner'
                      ? t('服务器运维', 'Operations')
                      : t('服务状态', 'Service status')}
                  </span>
                  <StatusBadge
                    tone={statusTone(popoverData.overallStatus)}
                    label={statusLabel(popoverData.overallStatus, locale)}
                  />
                </div>
                <button
                  type="button"
                  disabled={popoverLoading}
                  onClick={() => void loadPopover()}
                  aria-label={t('刷新状态', 'Refresh status')}
                  className="inline-flex size-6.5 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:opacity-50"
                >
                  <RefreshCw aria-hidden="true" className={`size-3.5 ${popoverLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Uptime & Sample Time (all tiers) */}
              <div className="flex items-center justify-between text-[11px] text-[var(--color-text-muted)]">
                <span>
                  {t('运行时长', 'Uptime')}{' '}
                  <span className="font-mono tabular-nums text-[var(--color-text)]">
                    {formatDurationSeconds(popoverData.uptimeSeconds, locale)}
                  </span>
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
                  {formatShortTime(popoverData.checkedAt, locale)}
                </span>
              </div>

              {/* Tier 2: Pro Sanitized Metrics */}
              {popoverData.tier === 'pro' && (
                <>
                  <div className="grid grid-cols-3 gap-2 border-t border-[var(--color-border-faint)] pt-2.5">
                    <div className="rounded-[8px] bg-[var(--color-surface)] px-2 py-1.5">
                      <p className="text-[10px] text-[var(--color-text-subtle)]">{t('数据库', 'Database')}</p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--color-text)]">
                        {popoverData.metrics.dbStatus === 'ready' && popoverData.metrics.dbLatencyMs !== null
                          ? `${popoverData.metrics.dbLatencyMs}ms`
                          : statusLabel(popoverData.metrics.dbStatus, locale)}
                      </p>
                    </div>
                    <div className="rounded-[8px] bg-[var(--color-surface)] px-2 py-1.5">
                      <p className="text-[10px] text-[var(--color-text-subtle)]">{t('内存占用', 'Memory')}</p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--color-text)]">
                        {popoverData.metrics.memUsedPercent !== null
                          ? `${popoverData.metrics.memUsedPercent.toFixed(1)}%`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-[8px] bg-[var(--color-surface)] px-2 py-1.5">
                      <p className="text-[10px] text-[var(--color-text-subtle)]">{t('磁盘剩余', 'Disk free')}</p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--color-text)]">
                        {popoverData.metrics.diskFreePercent !== null
                          ? `${popoverData.metrics.diskFreePercent.toFixed(1)}%`
                          : '—'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
                    <span className="text-[var(--color-text-muted)]">{t('数据同步', 'Data sync')}</span>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge
                        tone={statusTone(popoverData.sync.state)}
                        label={statusLabel(popoverData.sync.state, locale)}
                      />
                      {popoverData.sync.updatedAt && (
                        <span className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
                          {formatShortTime(popoverData.sync.updatedAt, locale)}
                        </span>
                      )}
                    </div>
                  </div>
                </>
              )}

              {/* Tier 3: Owner Quick Glance */}
              {popoverData.tier === 'owner' && (
                <>
                  {popoverData.alertCount > 0 && (
                    <div className="space-y-1 rounded-[9px] border border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] px-2.5 py-2 text-[11px] text-[var(--badge-amber-fg)]">
                      <p className="font-medium">
                        {t(`${popoverData.alertCount} 项告警待关注`, `${popoverData.alertCount} active alert(s)`)}
                      </p>
                      <p className="truncate font-mono text-[10px] opacity-90">
                        {popoverData.topAlerts.map((a) => a.code).join(' · ')}
                      </p>
                    </div>
                  )}

                  {/* Compact Resource Bars */}
                  <div className="space-y-2 border-t border-[var(--color-border-faint)] pt-2.5">
                    {popoverData.metrics.memUsedPercent !== null && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-[var(--color-text-muted)]">{t('内存占用', 'Memory')}</span>
                          <span className="font-mono tabular-nums text-[var(--color-text)]">
                            {popoverData.metrics.memUsedPercent.toFixed(1)}%
                          </span>
                        </div>
                        <MeterBar
                          percent={popoverData.metrics.memUsedPercent}
                          tone={
                            popoverData.metrics.memUsedPercent >= 93
                              ? 'rose'
                              : popoverData.metrics.memUsedPercent >= 85
                                ? 'amber'
                                : 'emerald'
                          }
                        />
                      </div>
                    )}

                    {popoverData.metrics.diskFreePercent !== null && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-[var(--color-text-muted)]">{t('磁盘剩余', 'Disk free')}</span>
                          <span className="font-mono tabular-nums text-[var(--color-text)]">
                            {formatBytes(popoverData.metrics.diskFreeBytes)} ({popoverData.metrics.diskFreePercent.toFixed(1)}%)
                          </span>
                        </div>
                        <MeterBar
                          percent={100 - popoverData.metrics.diskFreePercent}
                          tone={
                            popoverData.metrics.diskFreePercent < 8
                              ? 'rose'
                              : popoverData.metrics.diskFreePercent < 15
                                ? 'amber'
                                : 'emerald'
                          }
                        />
                      </div>
                    )}
                  </div>

                  {/* 4 Container Compact Pills */}
                  {popoverData.containers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 border-t border-[var(--color-border-faint)] pt-2.5">
                      {popoverData.containers.map((c) => {
                        const bad = c.state !== 'running' || c.health === 'unhealthy';
                        return (
                          <span
                            key={c.name}
                            title={`${c.name} · ${c.state} / ${c.health}${c.memPercent !== null ? ` · RAM ${c.memPercent}%` : ''}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border-faint)] bg-[var(--color-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--color-text)]"
                          >
                            <span
                              aria-hidden="true"
                              className={`size-1.5 rounded-full ${
                                bad
                                  ? 'bg-[var(--badge-rose-dot)]'
                                  : c.health === 'starting'
                                    ? 'bg-[var(--badge-amber-dot)]'
                                    : 'bg-[var(--badge-emerald-dot)]'
                              }`}
                            />
                            <span>{c.role}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Sync Watermark Summary */}
                  <div className="flex items-center justify-between border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
                    <span className="text-[var(--color-text-muted)]">{t('同步水位', 'Sync rev')}</span>
                    <span className="font-mono tabular-nums text-[var(--color-text)]">
                      {popoverData.sync.ledgerRevision !== null ? `r${popoverData.sync.ledgerRevision}` : '—'} /{' '}
                      {popoverData.sync.snapshotRevision !== null ? `r${popoverData.sync.snapshotRevision}` : '—'}
                      {popoverData.sync.blockedTokens > 0
                        ? ` · ${t('阻断', 'Iso')} ${formatCompactNumber(popoverData.sync.blockedTokens)}`
                        : ''}
                    </span>
                  </div>

                  {/* Footer: Source & Expand Button */}
                  <div className="flex items-center justify-between border-t border-[var(--color-border-faint)] pt-2.5">
                    <span className="text-[10px] text-[var(--color-text-subtle)]">
                      {popoverData.telemetrySource === 'host_snapshot'
                        ? t(
                            `快照 ${formatAgeMinutes(popoverData.snapshotAgeMinutes, locale)}`,
                            `Snapshot ${formatAgeMinutes(popoverData.snapshotAgeMinutes, locale)}`,
                          )
                        : popoverData.telemetrySource === 'host_snapshot_stale'
                          ? t('宿主机快照已过期', 'Host snapshot stale')
                          : t('本地采样', 'Local probe')}
                    </span>
                    <button
                      type="button"
                      onClick={handleExpandModal}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[8px] bg-[var(--color-primary-bg)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--color-primary-fg)] transition-all hover:brightness-[1.06]"
                    >
                      <span>{t('展开详情', 'Open details')}</span>
                      <ArrowUpRight aria-hidden="true" className="size-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* Owner Centered Modal via Portal (escapes header backdrop-blur stacking context) */}
      {mounted &&
        modalOpen &&
        createPortal(
          <OpsDetailModal
            open={modalOpen}
            data={fullData}
            loading={fullLoading}
            error={fullError}
            locale={locale}
            onClose={() => setModalOpen(false)}
            onRefresh={() => void loadFull()}
          />,
          document.body,
        )}
    </div>
  );
}
