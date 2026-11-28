'use client';

import { ArrowUpRight, GitCommitHorizontal, Laptop, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import type { OpsOverviewResponse } from '../types';
import { formatCompactNumber, formatDateTime } from '../format';
import { probeLabel, probeTone, StatusBadge } from './status-badge';

export function SyncAndDevicesSection({
  overview,
  locale,
}: {
  overview: OpsOverviewResponse;
  locale: 'zh' | 'en';
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const { sync } = overview;

  const lagTone =
    sync.snapshotLagRevisions === null
      ? 'muted'
      : sync.snapshotLagRevisions === 0
        ? 'emerald'
        : (sync.snapshotLagSeconds ?? 0) >= 300
          ? 'rose'
          : 'amber';

  return (
    <div className="space-y-4">
      {/* Sync Pipeline Summary Bar */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
          <p className="text-[11px] text-[var(--color-text-muted)]">{t('同步链路模式', 'Sync mode')}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <StatusBadge
              tone={sync.enabled ? 'emerald' : 'muted'}
              label={sync.enabled ? t('同步已启用', 'Enabled') : t('已关闭', 'Disabled')}
            />
            <span className="rounded-md bg-[var(--surface-chip-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--color-text)]">
              {sync.readMode}
              {sync.trustedMode ? ' · trusted' : ''}
              {sync.remoteEnabled ? ' · remote' : ''}
            </span>
          </div>
        </div>

        <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
          <p className="text-[11px] text-[var(--color-text-muted)]">{t('V4 账本 vs 快照水位', 'Ledger vs snapshot rev')}</p>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[length:var(--text-sm)] font-semibold tabular-nums text-[var(--color-text)]">
              {sync.ledgerRevision !== null ? `r${sync.ledgerRevision}` : '—'} /{' '}
              {sync.snapshotRevision !== null ? `r${sync.snapshotRevision}` : '—'}
            </span>
            <StatusBadge
              tone={lagTone}
              label={
                sync.snapshotLagRevisions === null
                  ? t('未配置', 'N/A')
                  : sync.snapshotLagRevisions === 0
                    ? t('已追齐', 'Caught up')
                    : t(`落后 ${sync.snapshotLagRevisions} 版`, `Lag ${sync.snapshotLagRevisions}`)
              }
            />
          </div>
          {sync.snapshotUpdatedAt && (
            <p className="mt-1 font-mono text-[10px] text-[var(--color-text-subtle)]">
              {t('快照更新于', 'Snapshot')} {formatDateTime(sync.snapshotUpdatedAt, locale)}
            </p>
          )}
        </div>

        <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
          <p className="text-[11px] text-[var(--color-text-muted)]">{t('提交前隔离阻断', 'Pre-commit isolation')}</p>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[length:var(--text-sm)] font-semibold tabular-nums text-[var(--color-text)]">
              {formatCompactNumber(sync.isolation.totalBlockedTokens)} Tokens
            </span>
            <StatusBadge
              tone={sync.isolation.actionableSessions > 0 ? 'amber' : 'emerald'}
              label={
                sync.isolation.actionableSessions > 0
                  ? t(`${sync.isolation.actionableSessions} 条待处理`, `${sync.isolation.actionableSessions} actionable`)
                  : t('无阻断', 'Clean')
              }
            />
          </div>
          <p className="mt-1 text-[10px] text-[var(--color-text-subtle)]">
            {sync.isolation.affectedDevices > 0
              ? t(
                  `涉及 ${sync.isolation.affectedDevices} 台设备，最早 ${formatDateTime(sync.isolation.earliestAffectedAt, locale)}`,
                  `${sync.isolation.affectedDevices} device(s), earliest ${formatDateTime(sync.isolation.earliestAffectedAt, locale)}`,
                )
              : t('采集完整性校验全部通过', 'All reported sessions clear')}
          </p>
        </div>

        <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
          <p className="text-[11px] text-[var(--color-text-muted)]">{t('已登记设备', 'Registered devices')}</p>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[length:var(--text-sm)] font-semibold tabular-nums text-[var(--color-text)]">
              {sync.devices.active} {t('活跃', 'active')}
              {sync.devices.revoked > 0 ? ` · ${sync.devices.revoked} ${t('已吊销', 'revoked')}` : ''}
            </span>
            <Link
              href={`/${locale}/settings?section=account&tab=devices`}
              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--color-text)] hover:underline"
            >
              <span>{t('管理凭据', 'Manage')}</span>
              <ArrowUpRight aria-hidden="true" className="size-3" />
            </Link>
          </div>
        </div>
      </div>

      {/* Devices & Recent Jobs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Devices List */}
        <section className="rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
              <Laptop aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
              {t('同步设备状态', 'Sync devices')}
            </h3>
            <span className="font-mono text-[11px] text-[var(--color-text-subtle)]">
              {sync.devices.rows.length} {t('台', 'total')}
            </span>
          </div>

          {sync.devices.rows.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-[var(--color-border-subtle)] px-3 py-6 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('暂未登记同步设备', 'No sync devices registered yet.')}
            </p>
          ) : (
            <div className="space-y-2">
              {sync.devices.rows.map((device) => (
                <div
                  key={device.id}
                  className="rounded-[11px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3 text-[length:var(--text-xs)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--color-text)]">{device.name}</span>
                      <span className="ml-2 font-mono text-[10px] text-[var(--color-text-subtle)]">
                        {device.id.slice(0, 8)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {device.revokedAt ? (
                        <StatusBadge tone="muted" label={t('已吊销', 'Revoked')} />
                      ) : device.latestJobStatus ? (
                        <StatusBadge
                          tone={probeTone(device.latestJobStatus)}
                          label={probeLabel(device.latestJobStatus, locale)}
                        />
                      ) : (
                        <StatusBadge tone="muted" label={t('无任务记录', 'No jobs')} />
                      )}
                      {device.actionableSessions > 0 && (
                        <StatusBadge
                          tone="amber"
                          label={t(
                            `隔离 ${device.actionableSessions} 条`,
                            `Isolated ${device.actionableSessions}`,
                          )}
                        />
                      )}
                    </div>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-text-muted)]">
                    <span className="truncate">
                      {t('来源：', 'Sources: ')}
                      {device.allowedSources.join(', ') || '—'}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[var(--color-text-subtle)]">
                      {device.latestDataRevision !== null ? `r${device.latestDataRevision} · ` : ''}
                      {formatDateTime(device.latestJobAt ?? device.lastUsedAt, locale)}
                    </span>
                  </div>
                  {device.blockedTokens > 0 && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-[var(--badge-amber-fg)]">
                      <ShieldAlert aria-hidden="true" className="size-3" />
                      {t(
                        `待处理阻塞 ${formatCompactNumber(device.blockedTokens)} Tokens`,
                        `${formatCompactNumber(device.blockedTokens)} blocked tokens pending`,
                      )}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recent Sync Jobs */}
        <section className="rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
              <GitCommitHorizontal aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
              {t('最近同步任务', 'Recent sync jobs')}
            </h3>
            <span className="font-mono text-[11px] text-[var(--color-text-subtle)]">
              {t('近 12 条', 'Latest 12')}
            </span>
          </div>

          {sync.recentJobs.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-[var(--color-border-subtle)] px-3 py-6 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('暂无远程同步任务记录', 'No remote sync jobs recorded yet.')}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--color-border-table-head)] text-[var(--color-text-subtle)]">
                    <th className="py-1.5 pr-2 font-medium">{t('设备', 'Device')}</th>
                    <th className="py-1.5 pr-2 font-medium">{t('状态', 'Status')}</th>
                    <th className="py-1.5 pr-2 font-medium">{t('版本', 'Rev')}</th>
                    <th className="py-1.5 pr-2 font-medium">{t('耗时', 'Dur')}</th>
                    <th className="py-1.5 text-right font-medium">{t('时间', 'Time')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-faint)]">
                  {sync.recentJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-[var(--color-row-hover-bg)]">
                      <td className="py-2 pr-2 font-medium text-[var(--color-text)]">
                        <div className="max-w-[130px] truncate">{job.deviceName}</div>
                        {job.errorCode && (
                          <div className="font-mono text-[10px] text-[var(--badge-rose-fg)]">{job.errorCode}</div>
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        <StatusBadge tone={probeTone(job.status)} label={probeLabel(job.status, locale)} />
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums text-[var(--color-text-muted)]">
                        {job.dataRevision !== null ? `r${job.dataRevision}` : '—'}
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums text-[var(--color-text-muted)]">
                        {job.durationMs !== null ? `${(job.durationMs / 1000).toFixed(1)}s` : '—'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-[var(--color-text-subtle)]">
                        {formatDateTime(job.finishedAt ?? job.createdAt, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
