'use client';

import { ArrowUpRight, Laptop, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import type { OpsOwnerFullResponse } from '../types';
import { formatAgeMinutes, formatBytes, formatCompactNumber, formatDateTime } from '../format';
import { statusLabel, statusTextClass, statusTone, StatusBadge } from './status-badge';

export function OpsSyncSection({
  data,
  locale,
  onClose,
}: {
  data: OpsOwnerFullResponse;
  locale: 'zh' | 'en';
  onClose: () => void;
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const existingFiles = data.storage.files.filter((f) => f.exists);
  const hasAnyBackupProbe =
    data.backupsAndProbes.localBackup.status !== 'unconfigured' ||
    data.backupsAndProbes.offsiteBackup.status !== 'unconfigured' ||
    data.backupsAndProbes.proxy504.status !== 'unconfigured' ||
    data.backupsAndProbes.monitorState.status !== 'unconfigured';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* Sync Watermark & Isolation */}
        <section className="space-y-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
              {t('V4 账本与同步水位', 'V4 ledger & sync')}
            </h3>
            <div className="flex items-center gap-2 text-[11px]">
              <Link
                href={`/${locale}/dashboard`}
                onClick={onClose}
                className="inline-flex items-center gap-0.5 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              >
                <span>{t('仪表盘', 'Dashboard')}</span>
                <ArrowUpRight aria-hidden="true" className="size-3" />
              </Link>
              <Link
                href={`/${locale}/settings?section=account&tab=devices`}
                onClick={onClose}
                className="inline-flex items-center gap-0.5 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              >
                <span>{t('设备', 'Devices')}</span>
                <ArrowUpRight aria-hidden="true" className="size-3" />
              </Link>
            </div>
          </div>

          <div className="space-y-1.5 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--color-text-muted)]">{t('账本 / 快照版本', 'Ledger / snapshot')}</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--color-text)]">
                {data.sync.ledgerRevision !== null ? `r${data.sync.ledgerRevision}` : '—'}
                {' / '}
                {data.sync.snapshotRevision !== null ? `r${data.sync.snapshotRevision}` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--color-text-muted)]">{t('提交前隔离阻断', 'Pre-commit isolation')}</span>
              <span
                className={`tabular-nums ${
                  data.sync.isolation.actionableSessions > 0
                    ? 'font-medium text-[var(--callout-attention-accent)]'
                    : 'text-[var(--color-text-muted)]'
                }`}
              >
                {data.sync.isolation.actionableSessions > 0
                  ? t(
                      `${data.sync.isolation.actionableSessions} 条 · ${formatCompactNumber(data.sync.isolation.totalBlockedTokens)} Tokens`,
                      `${data.sync.isolation.actionableSessions} · ${formatCompactNumber(data.sync.isolation.totalBlockedTokens)} tokens`,
                    )
                  : t('无阻断', 'Clean')}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--color-text-muted)]">{t('24h 同步任务', '24h sync jobs')}</span>
              <span className="tabular-nums text-[var(--color-text)]">
                {data.database.counts
                  ? `${data.database.counts.syncJobs24h} (${data.database.counts.failedSyncJobs24h} ${t('异常', 'issues')})`
                  : '—'}
              </span>
            </div>
          </div>
        </section>

        {/* Backups & Proxy 504 */}
        <section className="space-y-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
            {t('备份与反代探针', 'Backups & proxy probes')}
          </h3>
          {!hasAnyBackupProbe ? (
            <p className="text-[11px] leading-relaxed text-[var(--color-text-soft)]">
              {t(
                '当前未接入宿主机备份清单与反代 504 探针，生产端启用 monitor 定时器后自动呈现',
                'Host backup manifest and proxy 504 probes are not mounted in this environment',
              )}
            </p>
          ) : (
            <div className="space-y-1.5 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--color-text-muted)]">{t('本机每日备份', 'Local backup')}</span>
                <span className={`tabular-nums ${statusTextClass(data.backupsAndProbes.localBackup.status)}`}>
                  {data.backupsAndProbes.localBackup.createdAt
                    ? formatAgeMinutes(data.backupsAndProbes.localBackup.ageMinutes, locale)
                    : statusLabel(data.backupsAndProbes.localBackup.status, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--color-text-muted)]">{t('离机校验回执', 'Offsite receipt')}</span>
                <span className={`tabular-nums ${statusTextClass(data.backupsAndProbes.offsiteBackup.status)}`}>
                  {data.backupsAndProbes.offsiteBackup.verifiedAt
                    ? formatAgeMinutes(data.backupsAndProbes.offsiteBackup.ageMinutes, locale)
                    : statusLabel(data.backupsAndProbes.offsiteBackup.status, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--color-text-muted)]">{t('反代 504 窗口', 'Sync proxy 504')}</span>
                <span className={`tabular-nums ${statusTextClass(data.backupsAndProbes.proxy504.status)}`}>
                  {data.backupsAndProbes.proxy504.sync504Count !== null
                    ? `${data.backupsAndProbes.proxy504.sync504Count} / ${data.backupsAndProbes.proxy504.windowMinutes ?? 15}m`
                    : statusLabel(data.backupsAndProbes.proxy504.status, locale)}
                </span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Registered Devices & Recent Jobs */}
      {(data.sync.devices.rows.length > 0 || data.sync.recentJobs.length > 0) && (
        <section className="space-y-3 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          {data.sync.devices.rows.length > 0 && (
            <div className="space-y-2">
              <h3 className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--color-text)]">
                <Laptop aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                {t('同步设备', 'Sync devices')} ({data.sync.devices.active})
              </h3>
              <div className="space-y-1.5">
                {data.sync.devices.rows.map((device) => (
                  <div
                    key={device.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] bg-[var(--color-surface)] px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--color-text)]">{device.name}</span>
                      <span className="ml-2 text-[10px] text-[var(--color-text-soft)]">
                        {device.allowedSources.join(', ') || '—'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 tabular-nums">
                      {device.blockedTokens > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-[var(--callout-attention-accent)]">
                          <ShieldAlert aria-hidden="true" className="size-3" />
                          {formatCompactNumber(device.blockedTokens)}
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-[var(--color-text-soft)]">
                        {device.latestDataRevision !== null ? `r${device.latestDataRevision} · ` : ''}
                        {formatDateTime(device.latestJobAt ?? device.lastUsedAt, locale)}
                      </span>
                      <StatusBadge
                        tone={device.revokedAt ? 'muted' : statusTone(device.latestJobStatus ?? 'unconfigured')}
                        label={
                          device.revokedAt
                            ? t('已吊销', 'Revoked')
                            : device.latestJobStatus
                              ? statusLabel(device.latestJobStatus, locale)
                              : t('空闲', 'Idle')
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.sync.recentJobs.length > 0 && (
            <div className="space-y-2 border-t border-[var(--color-border-faint)] pt-3">
              <h4 className="text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('最近同步任务', 'Recent sync jobs')}
              </h4>
              <div className="space-y-1 text-[11px]">
                {data.sync.recentJobs.slice(0, 8).map((job) => (
                  <div key={job.id} className="flex items-center justify-between gap-2 py-1">
                    <span className="truncate text-[var(--color-text)]">
                      {job.deviceName}
                      {job.errorCode && (
                        <span className="ml-1.5 font-mono text-[10px] text-[var(--callout-warning-accent)]">
                          {job.errorCode}
                        </span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-2 tabular-nums">
                      <span className={statusTextClass(job.status)}>
                        {statusLabel(job.status, locale)}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--color-text-soft)]">
                        {job.dataRevision !== null ? `r${job.dataRevision}` : '—'} ·{' '}
                        {formatDateTime(job.finishedAt ?? job.createdAt, locale)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Compact Present Data Files Strip */}
      {existingFiles.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--color-text-soft)]">
          <span>{t('已检出数据文件', 'Active data files')}:</span>
          {existingFiles.map((file) => (
            <span
              key={file.key}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border-faint)] bg-[var(--color-surface-card)] px-2.5 py-0.5 text-[10px] tabular-nums text-[var(--color-text-muted)]"
            >
              <span>{file.label}</span>
              <span className="font-mono text-[var(--color-text)]">{formatBytes(file.sizeBytes)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
