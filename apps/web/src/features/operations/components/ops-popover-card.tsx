'use client';

import { Maximize2, RefreshCw } from 'lucide-react';
import type { OpsOwnerPopoverResponse, OpsProStatusResponse } from '../types';
import {
  formatAgeMinutes,
  formatAlertMessage,
  formatBytes,
  formatCompactNumber,
  formatDurationSeconds,
  formatShortTime,
} from '../format';
import { HatchedSegmentStrip, statusLabel, statusTextClass } from './status-badge';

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

export function OpsPopoverCard({
  data,
  loading,
  error,
  locale,
  ariaLabel,
  onRefresh,
  onExpandModal,
}: {
  data: OpsProStatusResponse | OpsOwnerPopoverResponse | null;
  loading: boolean;
  error: string | null;
  locale: 'zh' | 'en';
  ariaLabel: string;
  onRefresh: () => void;
  onExpandModal: () => void;
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);

  return (
    <div
      role="dialog"
      aria-label={ariaLabel}
      className="absolute right-0 top-full z-[var(--z-header,50)] mt-2 w-[min(21.5rem,calc(100vw-2rem))] overflow-hidden rounded-[16px] border border-[var(--color-nav-dropdown-border)] bg-[var(--color-nav-dropdown-bg)] p-4 shadow-[var(--shadow-nav-dropdown)]"
    >
      {loading && !data ? (
        <p className="py-5 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
          {t('正在获取服务状态…', 'Checking service status…')}
        </p>
      ) : error && !data ? (
        <div className="space-y-2.5 py-2 text-center">
          <p className="text-[length:var(--text-xs)] text-[var(--callout-warning-accent)]">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="cursor-pointer rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-3 py-1 text-[11px] font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]"
          >
            {t('重试', 'Retry')}
          </button>
        </div>
      ) : data ? (
        (() => {
          const cpuPercent = data.tier === 'owner' ? data.metrics.cpuUsagePercent : null;
          const hasCpu = cpuPercent !== null;
          const diskUsedPercent =
            data.metrics.diskFreePercent !== null
              ? Math.max(0, Math.round((100 - data.metrics.diskFreePercent) * 10) / 10)
              : 0;
          const runningContainers =
            data.tier === 'owner'
              ? data.containers.filter((c) => c.state === 'running').length
              : 0;
          const heroHeadline =
            data.tier === 'owner' && data.alertCount > 0
              ? t(`${data.alertCount} 项告警`, `${data.alertCount} alert(s)`)
              : statusLabel(data.overallStatus, locale);
          const heroColorClass =
            data.overallStatus === 'critical'
              ? 'text-[var(--callout-warning-accent)]'
              : data.overallStatus === 'degraded'
                ? 'text-[var(--callout-attention-accent)]'
                : 'text-[var(--color-text)]';

          const resourceSegments = [
            ...(hasCpu
              ? [
                  {
                    key: 'cpu',
                    label: '1 · CPU',
                    percent: cpuPercent,
                    severity: cpuSeverity(cpuPercent),
                    title: `CPU ${cpuPercent.toFixed(1)}%`,
                  },
                ]
              : []),
            {
              key: 'mem',
              label: hasCpu ? t('2 · 内存', '2 · RAM') : t('1 · 内存', '1 · RAM'),
              percent: data.metrics.memUsedPercent ?? 0,
              severity: memSeverity(data.metrics.memUsedPercent),
              title:
                data.metrics.memUsedPercent !== null
                  ? `${t('内存已用', 'RAM used')} ${data.metrics.memUsedPercent.toFixed(1)}%`
                  : t('内存', 'RAM'),
            },
            {
              key: 'disk',
              label: hasCpu ? t('3 · 磁盘', '3 · Disk') : t('2 · 磁盘', '2 · Disk'),
              percent: diskUsedPercent,
              severity: diskFreeSeverity(data.metrics.diskFreePercent),
              title:
                data.metrics.diskFreePercent !== null
                  ? `${t('磁盘剩余', 'Disk free')} ${data.metrics.diskFreePercent.toFixed(1)}%`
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
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium text-[var(--color-text-muted)]">
                    {data.tier === 'owner'
                      ? t('服务器概览', 'Server overview')
                      : t('服务状态', 'Service status')}
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-2">
                    <span className={`text-[20px] font-semibold leading-7 tracking-[-0.02em] ${heroColorClass}`}>
                      {heroHeadline}
                    </span>
                    {data.tier === 'owner' && data.containers.length > 0 && (
                      <span className="text-[11px] tabular-nums text-[var(--color-text-soft)]">
                        {runningContainers}/{data.containers.length} {t('容器在线', 'online')}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-[var(--color-text-soft)]">
                    {t('已在线', 'Up')} {formatDurationSeconds(data.uptimeSeconds, locale)}
                    {' · '}
                    {formatShortTime(data.checkedAt, locale)}
                  </div>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={onRefresh}
                    aria-label={t('刷新状态', 'Refresh status')}
                    title={t('刷新状态', 'Refresh status')}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-soft)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:opacity-50"
                  >
                    <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                  {data.tier === 'owner' && (
                    <button
                      type="button"
                      onClick={onExpandModal}
                      aria-label={t('展开详情', 'Open details')}
                      title={t('展开详情', 'Open details')}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-soft)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                    >
                      <Maximize2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              </div>

              {data.tier === 'owner' && data.alertCount > 0 && (
                <div
                  className={`rounded-[9px] border px-2.5 py-1.5 text-[11px] ${
                    data.overallStatus === 'critical'
                      ? 'border-[var(--callout-warning-border)] bg-[var(--callout-warning-bg)] text-[var(--callout-warning-accent)]'
                      : 'border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] text-[var(--callout-attention-accent)]'
                  }`}
                >
                  <div className="truncate">
                    {data.topAlerts.map((a) => formatAlertMessage(a, locale).title).join(' · ')}
                  </div>
                </div>
              )}

              <HatchedSegmentStrip segments={resourceSegments} />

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

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[var(--color-text)]">
                    <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                      {nextIndex()}
                    </span>
                    <span>{t('内存占用', 'Memory')}</span>
                  </span>
                  <span className="font-medium tabular-nums text-[var(--color-text)]">
                    {data.metrics.memUsedPercent !== null ? `${data.metrics.memUsedPercent.toFixed(1)}%` : '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[var(--color-text)]">
                    <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                      {nextIndex()}
                    </span>
                    <span>{t('磁盘剩余', 'Disk free')}</span>
                  </span>
                  <span className="flex items-center gap-1.5 tabular-nums">
                    <span className="font-medium text-[var(--color-text)]">
                      {data.metrics.diskFreePercent !== null ? `${data.metrics.diskFreePercent.toFixed(1)}%` : '—'}
                    </span>
                    {data.tier === 'owner' && data.metrics.diskFreeBytes !== null && (
                      <span className="text-[11px] text-[var(--color-text-soft)]">
                        {formatBytes(data.metrics.diskFreeBytes)}
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[var(--color-text)]">
                    <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                      {nextIndex()}
                    </span>
                    <span>{t('数据库', 'Database')}</span>
                  </span>
                  <span className="flex items-center gap-1.5 tabular-nums">
                    <span className="font-medium text-[var(--color-text)]">
                      {data.metrics.dbStatus === 'ready' && data.metrics.dbLatencyMs !== null
                        ? `${data.metrics.dbLatencyMs}ms`
                        : statusLabel(data.metrics.dbStatus, locale)}
                    </span>
                    <span className="text-[11px] text-[var(--color-text-soft)]">
                      {statusLabel(data.metrics.dbStatus, locale)}
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[var(--color-text)]">
                    <span className="inline-flex size-4.5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                      {nextIndex()}
                    </span>
                    <span>{t('数据同步', 'Data sync')}</span>
                  </span>
                  {data.tier === 'pro' ? (
                    <span className="flex items-center gap-1.5 tabular-nums">
                      <span className={`font-medium ${statusTextClass(data.sync.state)}`}>
                        {statusLabel(data.sync.state, locale)}
                      </span>
                      {data.sync.updatedAt && (
                        <span className="text-[11px] text-[var(--color-text-soft)]">
                          {formatShortTime(data.sync.updatedAt, locale)}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 tabular-nums">
                      <span className="font-mono text-[11px] font-medium text-[var(--color-text)]">
                        {data.sync.ledgerRevision !== null ? `r${data.sync.ledgerRevision}` : '—'}
                        {' / '}
                        {data.sync.snapshotRevision !== null ? `r${data.sync.snapshotRevision}` : '—'}
                      </span>
                      {data.sync.blockedTokens > 0 && (
                        <span className="text-[11px] text-[var(--callout-attention-accent)]">
                          {t('阻断', 'Iso')} {formatCompactNumber(data.sync.blockedTokens)}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {data.tier === 'owner' && (
                <div className="border-t border-[var(--color-border-faint)] pt-2.5 text-[10px] text-[var(--color-text-soft)]">
                  {data.telemetrySource === 'host_snapshot'
                    ? t(
                        `宿主机快照 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
                        `Host snapshot · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
                      )
                    : data.telemetrySource === 'host_snapshot_stale'
                      ? t('宿主机快照已过期', 'Host snapshot stale')
                      : t('本地实时采样', 'Local probe')}
                </div>
              )}
            </div>
          );
        })()
      ) : null}
    </div>
  );
}
