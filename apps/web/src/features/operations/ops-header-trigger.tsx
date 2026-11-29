'use client';

import { Maximize2, RefreshCw, Server } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '@/hooks/use-language';
import { useMounted } from '@/hooks/use-mounted';
import type {
  OpsAccessTier,
  OpsBadgeStatusResponse,
  OpsHealthStatus,
  OpsOwnerFullResponse,
  OpsOwnerPopoverResponse,
  OpsProStatusResponse,
  OpsPublicStatusResponse,
} from './types';
import {
  formatAgeMinutes,
  formatAlertMessage,
  formatBytes,
  formatCompactNumber,
  formatDurationSeconds,
  formatShortTime,
} from './format';
import {
  HatchedSegmentStrip,
  statusLabel,
  statusTextClass,
} from './components/status-badge';
import { OpsDetailModal } from './components/ops-detail-modal';

type PopoverPayload = OpsPublicStatusResponse | OpsProStatusResponse | OpsOwnerPopoverResponse;

function dotColorClass(status: OpsHealthStatus | null): string {
  switch (status) {
    case 'critical':
      return 'bg-[var(--callout-warning-accent)]';
    case 'degraded':
      return 'bg-[var(--callout-attention-accent)]';
    case 'healthy':
      return 'bg-[var(--callout-tip-accent)]';
    default:
      return '';
  }
}

function cpuSeverity(percent: number | null): 'normal' | 'warn' | 'danger' {
  if (percent === null) return 'normal';
  if (percent >= 90) return 'danger';
  if (percent >= 75) return 'warn';
  return 'normal';
}

function memSeverity(percent: number | null): 'normal' | 'warn' | 'danger' {
  if (percent === null) return 'normal';
  if (percent >= 93) return 'danger';
  if (percent >= 85) return 'warn';
  return 'normal';
}

function diskFreeSeverity(freePercent: number | null): 'normal' | 'warn' | 'danger' {
  if (freePercent === null) return 'normal';
  if (freePercent < 8) return 'danger';
  if (freePercent < 15) return 'warn';
  return 'normal';
}

export function OpsHeaderTrigger({ onOpen }: { onOpen?: () => void } = {}) {
  const { language } = useLanguage();
  const mounted = useMounted();
  const searchParams = useSearchParams();
  const rawPreview = searchParams.get('opsPreview');
  const previewQuery =
    rawPreview === 'pro' || rawPreview === 'guest' ? `&previewTier=${rawPreview}` : '';
  const locale = language === 'zh' ? 'zh' : 'en';
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);

  const containerRef = useRef<HTMLDivElement>(null);
  const [badgeTier, setBadgeTier] = useState<OpsAccessTier | null>(null);
  const [badgeStatus, setBadgeStatus] = useState<OpsHealthStatus | null>(null);
  const [badgeUptime, setBadgeUptime] = useState<number | null>(null);
  const [guestTipOpen, setGuestTipOpen] = useState(false);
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
    fetch(`/api/operations/status?view=badge${previewQuery}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<OpsBadgeStatusResponse>) : null))
      .then((data) => {
        if (data?.overallStatus) {
          setBadgeTier(data.tier);
          setBadgeStatus(data.overallStatus);
          if (typeof data.uptimeSeconds === 'number') setBadgeUptime(data.uptimeSeconds);
        }
      })
      .catch(() => {
        // Stay quiet when offline or aborted.
      });
    return () => controller.abort();
  }, [previewQuery]);

  const loadPopover = useCallback(async () => {
    setPopoverLoading(true);
    setPopoverError(null);
    try {
      const res = await fetch(`/api/operations/status?view=popover${previewQuery}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as PopoverPayload;
      setBadgeTier(payload.tier);
      setBadgeStatus(payload.overallStatus);
      setBadgeUptime(payload.uptimeSeconds);
      if (payload.tier === 'public') {
        setPopoverOpen(false);
        setGuestTipOpen(true);
        return;
      }
      setPopoverData(payload);
    } catch {
      setPopoverError(
        locale === 'zh' ? '状态获取失败，请稍后重试' : 'Unable to fetch status',
      );
    } finally {
      setPopoverLoading(false);
    }
  }, [locale, previewQuery]);

  const loadFull = useCallback(async () => {
    setFullLoading(true);
    setFullError(null);
    try {
      const res = await fetch(`/api/operations/status?view=full${previewQuery}`, {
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
  }, [locale, previewQuery]);

  useEffect(() => {
    if (!popoverOpen && !guestTipOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setPopoverOpen(false);
        setGuestTipOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        setGuestTipOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen, guestTipOpen]);

  const isGuestTier = badgeTier === 'public';

  const handleTogglePopover = () => {
    if (isGuestTier) {
      return;
    }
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

  const triggerLabel = isGuestTier
    ? t('服务状态', 'Service status')
    : t('服务状态与运维', 'Service status & operations');
  const dotClass = dotColorClass(badgeStatus);
  const guestOneLine = (() => {
    const uptimeText = badgeUptime !== null ? formatDurationSeconds(badgeUptime, locale) : null;
    if (badgeStatus === 'critical') {
      return uptimeText
        ? t(`服务异常 · 已在线 ${uptimeText}`, `Service issue · Online ${uptimeText}`)
        : t('服务异常', 'Service issue');
    }
    if (badgeStatus === 'degraded') {
      return uptimeText
        ? t(`服务波动 · 已在线 ${uptimeText}`, `Degraded · Online ${uptimeText}`)
        : t('服务波动', 'Degraded');
    }
    return uptimeText
      ? t(`已在线 ${uptimeText}`, `Online ${uptimeText}`)
      : t('已在线', 'Online');
  })();

  return (
    <div
      ref={containerRef}
      className="relative"
      onPointerEnter={() => {
        if (isGuestTier) setGuestTipOpen(true);
      }}
      onPointerLeave={() => {
        if (isGuestTier) setGuestTipOpen(false);
      }}
    >
      <button
        type="button"
        onClick={handleTogglePopover}
        onFocus={() => {
          if (isGuestTier) setGuestTipOpen(true);
        }}
        onBlur={() => {
          if (isGuestTier) setGuestTipOpen(false);
        }}
        title={isGuestTier ? undefined : triggerLabel}
        aria-label={triggerLabel}
        aria-expanded={isGuestTier ? undefined : popoverOpen}
        aria-haspopup={isGuestTier ? undefined : 'dialog'}
        className={`relative inline-flex size-8.5 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] ${
          isGuestTier ? 'cursor-default' : 'cursor-pointer'
        } ${
          popoverOpen || modalOpen
            ? 'bg-[var(--color-nav-item-active)] text-[var(--color-text)] ring-1 ring-[var(--color-border-faint)]'
            : 'text-[var(--color-nav-muted)] hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)]'
        }`}
      >
        <Server aria-hidden="true" className="size-[0.98rem]" strokeWidth={1.7} />
        {dotClass && (
          <span
            aria-hidden="true"
            data-ops-status={badgeStatus}
            className={`absolute right-[7px] top-[7px] size-[5px] rounded-full ring-[1.5px] ring-[var(--color-navbar-bg)] ${dotClass}`}
          />
        )}
      </button>

      {/* Tier 1 (Guest): Centered, ultra-light single-line tooltip matching editorial paper style */}
      {isGuestTier && (
        <div
          role="tooltip"
          aria-hidden={!guestTipOpen}
          className={`pointer-events-none absolute left-1/2 top-full z-[var(--z-header,50)] mt-1.5 inline-flex w-max -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2.5 py-1 text-[11px] leading-4 text-[var(--color-text-muted)] shadow-[var(--shadow-card-sm)] transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none ${
            guestTipOpen
              ? 'visible translate-y-0 opacity-100'
              : 'invisible -translate-y-0.5 opacity-0'
          }`}
        >
          {dotClass && <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full opacity-85 ${dotClass}`} />}
          <span className="tabular-nums">{guestOneLine}</span>
        </div>
      )}

      {/* Tier 2 & 3 (Pro / Owner): Calm Theme-Native Thumbnail Sheet */}
      {!isGuestTier && popoverOpen && (
        <div
          role="dialog"
          aria-label={triggerLabel}
          className="absolute right-0 top-full z-[var(--z-header,50)] mt-2 w-[min(21.5rem,calc(100vw-2rem))] overflow-hidden rounded-[16px] border border-[var(--color-nav-dropdown-border)] bg-[var(--color-nav-dropdown-bg)] p-4 shadow-[var(--shadow-nav-dropdown)]"
        >
          {popoverLoading && !popoverData ? (
            <p className="py-5 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('正在获取服务状态…', 'Checking service status…')}
            </p>
          ) : popoverError && !popoverData ? (
            <div className="space-y-2.5 py-2 text-center">
              <p className="text-[length:var(--text-xs)] text-[var(--callout-warning-accent)]">{popoverError}</p>
              <button
                type="button"
                onClick={() => void loadPopover()}
                className="cursor-pointer rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-3 py-1 text-[11px] font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]"
              >
                {t('重试', 'Retry')}
              </button>
            </div>
          ) : popoverData && (popoverData.tier === 'pro' || popoverData.tier === 'owner') ? (() => {
            const cpuPercent = popoverData.tier === 'owner' ? popoverData.metrics.cpuUsagePercent : null;
            const hasCpu = cpuPercent !== null;
            const diskUsedPercent =
              popoverData.metrics.diskFreePercent !== null
                ? Math.max(0, Math.round((100 - popoverData.metrics.diskFreePercent) * 10) / 10)
                : 0;
            const runningContainers =
              popoverData.tier === 'owner'
                ? popoverData.containers.filter((c) => c.state === 'running').length
                : 0;
            const heroHeadline =
              popoverData.tier === 'owner' && popoverData.alertCount > 0
                ? t(`${popoverData.alertCount} 项告警`, `${popoverData.alertCount} alert(s)`)
                : statusLabel(popoverData.overallStatus, locale);
            const heroColorClass =
              popoverData.overallStatus === 'critical'
                ? 'text-[var(--callout-warning-accent)]'
                : popoverData.overallStatus === 'degraded'
                  ? 'text-[var(--callout-attention-accent)]'
                  : 'text-[var(--color-text)]';

            const resourceSegments = [
              ...(hasCpu
                ? [
                    {
                      key: 'cpu',
                      label: `1 · CPU`,
                      percent: cpuPercent,
                      severity: cpuSeverity(cpuPercent),
                      title: `CPU ${cpuPercent.toFixed(1)}%`,
                    },
                  ]
                : []),
              {
                key: 'mem',
                label: hasCpu ? t('2 · 内存', '2 · RAM') : t('1 · 内存', '1 · RAM'),
                percent: popoverData.metrics.memUsedPercent ?? 0,
                severity: memSeverity(popoverData.metrics.memUsedPercent),
                title:
                  popoverData.metrics.memUsedPercent !== null
                    ? `${t('内存已用', 'RAM used')} ${popoverData.metrics.memUsedPercent.toFixed(1)}%`
                    : t('内存', 'RAM'),
              },
              {
                key: 'disk',
                label: hasCpu ? t('3 · 磁盘', '3 · Disk') : t('2 · 磁盘', '2 · Disk'),
                percent: diskUsedPercent,
                severity: diskFreeSeverity(popoverData.metrics.diskFreePercent),
                title:
                  popoverData.metrics.diskFreePercent !== null
                    ? `${t('磁盘剩余', 'Disk free')} ${popoverData.metrics.diskFreePercent.toFixed(1)}%`
                    : t('磁盘', 'Disk'),
              },
            ];

            let rowIndex = 0;
            const nextIndex = () => {
              rowIndex += 1;
              return rowIndex;
            };

            return (
              <div className="space-y-4">
                {/* Editorial Header: Overall Health as Hero + Quiet Refresh */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-[var(--color-text-muted)]">
                      {popoverData.tier === 'owner'
                        ? t('服务器概览', 'Server overview')
                        : t('服务状态', 'Service status')}
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-2">
                      <span className={`text-[20px] font-semibold leading-7 tracking-[-0.02em] ${heroColorClass}`}>
                        {heroHeadline}
                      </span>
                      {popoverData.tier === 'owner' && popoverData.containers.length > 0 && (
                        <span className="text-[11px] tabular-nums text-[var(--color-text-soft)]">
                          {runningContainers}/{popoverData.containers.length} {t('容器在线', 'online')}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-[var(--color-text-soft)]">
                      {t('已在线', 'Up')} {formatDurationSeconds(popoverData.uptimeSeconds, locale)}
                      {' · '}
                      {formatShortTime(popoverData.checkedAt, locale)}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={popoverLoading}
                      onClick={() => void loadPopover()}
                      aria-label={t('刷新状态', 'Refresh status')}
                      title={t('刷新状态', 'Refresh status')}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-soft)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:opacity-50"
                    >
                      <RefreshCw aria-hidden="true" className={`size-3.5 ${popoverLoading ? 'animate-spin' : ''}`} />
                    </button>
                    {popoverData.tier === 'owner' && (
                      <button
                        type="button"
                        onClick={handleExpandModal}
                        aria-label={t('展开详情', 'Open details')}
                        title={t('展开详情', 'Open details')}
                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-soft)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                      >
                        <Maximize2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Owner Active Alerts (flat single-line summary, localized) */}
                {popoverData.tier === 'owner' && popoverData.alertCount > 0 && (
                  <div
                    className={`rounded-[9px] border px-2.5 py-1.5 text-[11px] ${
                      popoverData.overallStatus === 'critical'
                        ? 'border-[var(--callout-warning-border)] bg-[var(--callout-warning-bg)] text-[var(--callout-warning-accent)]'
                        : 'border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] text-[var(--callout-attention-accent)]'
                    }`}
                  >
                    <div className="truncate">
                      {popoverData.topAlerts
                        .map((a) => formatAlertMessage(a, locale).title)
                        .join(' · ')}
                    </div>
                  </div>
                )}

                {/* Tactile Hatched Resource Strip (1-to-1 mapped to numbered rows below) */}
                <HatchedSegmentStrip segments={resourceSegments} />

                {/* Clean Borderless 1-to-1 Rows */}
                <div className="space-y-2 text-[12px]">
                  {hasCpu && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-[var(--color-text)]">
                        <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                          {nextIndex()}
                        </span>
                        <span>{t('CPU 占用', 'CPU usage')}</span>
                      </span>
                      <span className="font-medium tabular-nums text-[var(--color-text)]">
                        {cpuPercent.toFixed(1)}%
                      </span>
                    </div>
                  )}

                  {/* Memory */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[var(--color-text)]">
                      <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                        {nextIndex()}
                      </span>
                      <span>{t('内存占用', 'Memory')}</span>
                    </span>
                    <span className="font-medium tabular-nums text-[var(--color-text)]">
                      {popoverData.metrics.memUsedPercent !== null
                        ? `${popoverData.metrics.memUsedPercent.toFixed(1)}%`
                        : '—'}
                    </span>
                  </div>

                  {/* Disk */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[var(--color-text)]">
                      <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                        {nextIndex()}
                      </span>
                      <span>{t('磁盘剩余', 'Disk free')}</span>
                    </span>
                    <span className="flex items-center gap-1.5 tabular-nums">
                      <span className="font-medium text-[var(--color-text)]">
                        {popoverData.metrics.diskFreePercent !== null
                          ? `${popoverData.metrics.diskFreePercent.toFixed(1)}%`
                          : '—'}
                      </span>
                      {popoverData.tier === 'owner' && popoverData.metrics.diskFreeBytes !== null && (
                        <span className="text-[11px] text-[var(--color-text-soft)]">
                          {formatBytes(popoverData.metrics.diskFreeBytes)}
                        </span>
                      )}
                    </span>
                  </div>

                  {/* Database */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[var(--color-text)]">
                      <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                        {nextIndex()}
                      </span>
                      <span>{t('数据库', 'Database')}</span>
                    </span>
                    <span className="flex items-center gap-1.5 tabular-nums">
                      <span className="font-medium text-[var(--color-text)]">
                        {popoverData.metrics.dbStatus === 'ready' && popoverData.metrics.dbLatencyMs !== null
                          ? `${popoverData.metrics.dbLatencyMs}ms`
                          : statusLabel(popoverData.metrics.dbStatus, locale)}
                      </span>
                      <span className="text-[11px] text-[var(--color-text-soft)]">
                        {statusLabel(popoverData.metrics.dbStatus, locale)}
                      </span>
                    </span>
                  </div>

                  {/* Data Sync */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[var(--color-text)]">
                      <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                        {nextIndex()}
                      </span>
                      <span>{t('数据同步', 'Data sync')}</span>
                    </span>
                    {popoverData.tier === 'pro' ? (
                      <span className="flex items-center gap-1.5 tabular-nums">
                        <span className={`font-medium ${statusTextClass(popoverData.sync.state)}`}>
                          {statusLabel(popoverData.sync.state, locale)}
                        </span>
                        {popoverData.sync.updatedAt && (
                          <span className="text-[11px] text-[var(--color-text-soft)]">
                            {formatShortTime(popoverData.sync.updatedAt, locale)}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 tabular-nums">
                        <span className="font-mono text-[11px] font-medium text-[var(--color-text)]">
                          {popoverData.sync.ledgerRevision !== null ? `r${popoverData.sync.ledgerRevision}` : '—'}
                          {' / '}
                          {popoverData.sync.snapshotRevision !== null ? `r${popoverData.sync.snapshotRevision}` : '—'}
                        </span>
                        {popoverData.sync.blockedTokens > 0 && (
                          <span className="text-[11px] text-[var(--callout-attention-accent)]">
                            {t('阻断', 'Iso')} {formatCompactNumber(popoverData.sync.blockedTokens)}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                {/* Owner Footer: Subtle Source Meta only (expand moved to top-right icon) */}
                {popoverData.tier === 'owner' && (
                  <div className="border-t border-[var(--color-border-faint)] pt-2.5 text-[10px] text-[var(--color-text-soft)]">
                    {popoverData.telemetrySource === 'host_snapshot'
                      ? t(
                          `宿主机快照 · ${formatAgeMinutes(popoverData.snapshotAgeMinutes, locale)}`,
                          `Host snapshot · ${formatAgeMinutes(popoverData.snapshotAgeMinutes, locale)}`,
                        )
                      : popoverData.telemetrySource === 'host_snapshot_stale'
                        ? t('宿主机快照已过期', 'Host snapshot stale')
                        : t('本地实时采样', 'Local probe')}
                  </div>
                )}
              </div>
            );
          })() : null}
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
