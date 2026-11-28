'use client';

import {
  Activity,
  ArrowUpRight,
  Cpu,
  Database,
  DollarSign,
  HardDrive,
  ShieldCheck,
  CloudUpload,
  WifiOff,
  Radio,
} from 'lucide-react';
import Link from 'next/link';
import type { OpsOverviewResponse } from '../types';
import {
  formatAgeMinutes,
  formatBytes,
  formatCompactNumber,
  formatDateTime,
  formatDurationSeconds,
  formatUsd,
} from '../format';
import { probeLabel, probeTone, StatusBadge } from './status-badge';

function MeterBar({ percent, tone }: { percent: number; tone: 'emerald' | 'amber' | 'rose' }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const barColor =
    tone === 'rose'
      ? 'bg-[var(--badge-rose-dot)]'
      : tone === 'amber'
        ? 'bg-[var(--badge-amber-dot)]'
        : 'bg-[var(--badge-emerald-dot)]';

  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-recessed-bg)]">
      <div
        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function ResourceAndProbesSection({
  overview,
  locale,
}: {
  overview: OpsOverviewResponse;
  locale: 'zh' | 'en';
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const { runtime, database, storage, backupsAndProbes, billing } = overview;

  const memPercent = runtime.cgroupMemory
    ? (runtime.cgroupMemory.workingSetPercent ?? runtime.cgroupMemory.percent)
    : runtime.hostResources.usedMemPercent;
  const memTone = memPercent >= 93 ? 'rose' : memPercent >= 85 ? 'amber' : 'emerald';

  const diskUsedPercent =
    storage.diskFreePercent !== null ? Math.round((100 - storage.diskFreePercent) * 10) / 10 : null;
  const diskBarTone =
    storage.diskStatus === 'critical'
      ? 'rose'
      : storage.diskStatus === 'warning'
        ? 'amber'
        : 'emerald';

  const existingFiles = storage.files.filter((file) => file.exists);

  return (
    <div className="space-y-6">
      {/* Core Infrastructure 4-Card Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* Runtime & Memory */}
        <article className="flex flex-col justify-between gap-3 rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-[8px] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]">
                <Cpu aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                  {t('运行时与内存', 'Runtime & memory')}
                </h3>
                <p className="text-[11px] text-[var(--color-text-subtle)]">
                  {runtime.nodeVersion} · {runtime.platform}/{runtime.arch}
                </p>
              </div>
            </div>
            <StatusBadge tone={memTone} label={`${memPercent.toFixed(1)}%`} />
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between text-[length:var(--text-xs)]">
              <span className="text-[var(--color-text-muted)]">
                {runtime.cgroupMemory
                  ? t('容器工作集', 'Container working set')
                  : t('主机内存', 'Host memory')}
              </span>
              <span className="font-mono font-medium tabular-nums text-[var(--color-text)]">
                {runtime.cgroupMemory
                  ? `${formatBytes(runtime.cgroupMemory.workingSetBytes ?? runtime.cgroupMemory.currentBytes)} / ${formatBytes(runtime.cgroupMemory.maximumBytes)}`
                  : `${formatBytes(runtime.hostResources.totalMemBytes - runtime.hostResources.freeMemBytes)} / ${formatBytes(runtime.hostResources.totalMemBytes)}`}
              </span>
            </div>
            <MeterBar percent={memPercent} tone={memTone} />
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('进程 RSS / 堆', 'RSS / Heap')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {formatBytes(runtime.processMemory.rssBytes)} / {formatBytes(runtime.processMemory.heapUsedBytes)}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('运行时长', 'Uptime')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {formatDurationSeconds(runtime.uptimeSeconds, locale)}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[var(--color-text-subtle)]">
                {t(`CPU (${runtime.hostResources.cpuCount} 核) 负载 1/5/15m`, `CPU (${runtime.hostResources.cpuCount} cores) load 1/5/15m`)}
              </dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {runtime.hostResources.loadAvg1m.toFixed(2)} / {runtime.hostResources.loadAvg5m.toFixed(2)} /{' '}
                {runtime.hostResources.loadAvg15m.toFixed(2)}
              </dd>
            </div>
          </dl>
        </article>

        {/* PostgreSQL */}
        <article className="flex flex-col justify-between gap-3 rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-[8px] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]">
                <Database aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                  PostgreSQL
                </h3>
                <p className="text-[11px] text-[var(--color-text-subtle)]">
                  {database.postgresVersion ?? t('关系库探活', 'Database probe')}
                </p>
              </div>
            </div>
            <StatusBadge
              tone={probeTone(database.status)}
              label={
                database.latencyMs !== null
                  ? `${probeLabel(database.status, locale)} · ${database.latencyMs}ms`
                  : probeLabel(database.status, locale)
              }
            />
          </div>

          <div className="flex items-baseline justify-between">
            <span className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('数据库逻辑体积', 'Database size')}
            </span>
            <span className="font-mono text-[length:var(--text-base)] font-semibold tabular-nums text-[var(--color-text)]">
              {formatBytes(database.databaseSizeBytes)}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('活跃会话 / 授权', 'Sessions / Grants')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {database.counts ? `${database.counts.activeSessions} / ${database.counts.activeGrants}` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('活跃同步设备', 'Sync devices')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {database.counts ? database.counts.agentDevices : '—'}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[var(--color-text-subtle)]">{t('24h 同步任务 (异常)', '24h sync jobs (issues)')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {database.counts
                  ? `${database.counts.syncJobs24h} (${database.counts.failedSyncJobs24h})`
                  : '—'}
              </dd>
            </div>
          </dl>
        </article>

        {/* Disk & Volume */}
        <article className="flex flex-col justify-between gap-3 rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-[8px] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]">
                <HardDrive aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                  {t('磁盘与数据卷', 'Disk & volume')}
                </h3>
                <p className="text-[11px] font-mono text-[var(--color-text-subtle)]">{storage.dataDirLabel}</p>
              </div>
            </div>
            <StatusBadge
              tone={probeTone(storage.diskStatus)}
              label={
                storage.diskFreePercent !== null
                  ? t(`剩余 ${storage.diskFreePercent.toFixed(1)}%`, `${storage.diskFreePercent.toFixed(1)}% free`)
                  : probeLabel(storage.diskStatus, locale)
              }
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between text-[length:var(--text-xs)]">
              <span className="text-[var(--color-text-muted)]">{t('可用 / 总容量', 'Free / Total')}</span>
              <span className="font-mono font-medium tabular-nums text-[var(--color-text)]">
                {formatBytes(storage.diskFreeBytes)} / {formatBytes(storage.diskTotalBytes)}
              </span>
            </div>
            {diskUsedPercent !== null && <MeterBar percent={diskUsedPercent} tone={diskBarTone} />}
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('已用空间', 'Used space')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {formatBytes(storage.diskUsedBytes)}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('告警 / 拒写线', 'Warn / Reject')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">5 GiB / 2 GiB</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[var(--color-text-subtle)]">{t('已定位数据文件', 'Tracked data files')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {existingFiles.length} / {storage.files.length}
              </dd>
            </div>
          </dl>
        </article>

        {/* Billing Publication Summary (Read-only) */}
        <article className="flex flex-col justify-between gap-3 rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-[8px] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]">
                <DollarSign aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              </span>
              <div>
                <h3 className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                  {t('模型计费发布态', 'Billing publication')}
                </h3>
                <p className="text-[11px] font-mono text-[var(--color-text-subtle)]">
                  {billing.readMode} · {billing.publicationMode}
                </p>
              </div>
            </div>
            <StatusBadge tone={probeTone(billing.status)} label={probeLabel(billing.status, locale)} />
          </div>

          <div className="flex items-baseline justify-between">
            <span className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('近 30 天估算费用', '30d est. USD')}
            </span>
            <span className="font-mono text-[length:var(--text-base)] font-semibold tabular-nums text-[var(--color-text)]">
              {billing.window30d ? formatUsd(billing.window30d.estimatedCostUsd) : '—'}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('发布水位', 'Billing rev')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {billing.revision !== null
                  ? `r${billing.revision}${billing.liveRevision !== null && billing.liveRevision !== billing.revision ? ` / r${billing.liveRevision}` : ''}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-subtle)]">{t('计价覆盖率', 'Coverage')}</dt>
              <dd className="font-mono tabular-nums text-[var(--color-text)]">
                {billing.window30d ? `${billing.window30d.coveragePercent.toFixed(1)}%` : '—'}
              </dd>
            </div>
            <div className="col-span-2 flex items-center justify-between">
              <span className="text-[var(--color-text-subtle)]">
                {billing.window30d
                  ? t(
                      `未定价 ${formatCompactNumber(billing.window30d.unpricedTokens)} Tokens`,
                      `Unpriced ${formatCompactNumber(billing.window30d.unpricedTokens)} tokens`,
                    )
                  : t('自动补价诊断在仪表盘管理', 'Pricing rules live in Dashboard')}
              </span>
              <Link
                href={`/${locale}/dashboard`}
                className="inline-flex items-center gap-0.5 font-medium text-[var(--color-text)] hover:underline"
              >
                <span>{t('去诊断', 'Open')}</span>
                <ArrowUpRight aria-hidden="true" className="size-3" />
              </Link>
            </div>
          </dl>
        </article>
      </div>

      {/* Backups & Production Probes + Data Files */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Backups & Monitor Probes */}
        <section className="rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)] lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
                {t('备份与生产探针', 'Backups & production probes')}
              </h3>
              <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                {t(
                  '读取主机定时备份清单、离机校验回执、反代 504 窗口与监控守护状态',
                  'Reads daily local backup manifest, verified offsite receipt, proxy 504 window, and monitor daemon state.',
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Local Backup */}
            <div className="rounded-[11px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text)]">
                  <ShieldCheck aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                  {t('本机每日备份', 'Local daily backup')}
                </span>
                <StatusBadge
                  tone={probeTone(backupsAndProbes.localBackup.status)}
                  label={probeLabel(backupsAndProbes.localBackup.status, locale)}
                />
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-[var(--color-text-muted)]">
                {backupsAndProbes.localBackup.status === 'unconfigured' ? (
                  <p>{t('未挂载 INCEPT_LAST_BACKUP_MANIFEST', 'INCEPT_LAST_BACKUP_MANIFEST not configured')}</p>
                ) : (
                  <>
                    <p className="font-mono tabular-nums text-[var(--color-text)]">
                      {formatAgeMinutes(backupsAndProbes.localBackup.ageMinutes, locale)} ·{' '}
                      {formatDateTime(backupsAndProbes.localBackup.createdAt, locale)}
                    </p>
                    <p className="truncate font-mono text-[var(--color-text-subtle)]">
                      {backupsAndProbes.localBackup.imageTag ?? t('无镜像标签', 'No image tag')}
                      {backupsAndProbes.localBackup.filesCount !== null
                        ? ` · ${backupsAndProbes.localBackup.filesCount} ${t('项制品', 'files')}`
                        : ''}
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* Offsite Backup */}
            <div className="rounded-[11px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text)]">
                  <CloudUpload aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                  {t('离机校验回执', 'Offsite verified receipt')}
                </span>
                <StatusBadge
                  tone={probeTone(backupsAndProbes.offsiteBackup.status)}
                  label={probeLabel(backupsAndProbes.offsiteBackup.status, locale)}
                />
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-[var(--color-text-muted)]">
                {backupsAndProbes.offsiteBackup.status === 'unconfigured' ? (
                  <p>{t('未挂载 INCEPT_LAST_OFFSITE_RECEIPT', 'INCEPT_LAST_OFFSITE_RECEIPT not configured')}</p>
                ) : (
                  <>
                    <p className="font-mono tabular-nums text-[var(--color-text)]">
                      {formatAgeMinutes(backupsAndProbes.offsiteBackup.ageMinutes, locale)} ·{' '}
                      {formatDateTime(backupsAndProbes.offsiteBackup.verifiedAt, locale)}
                    </p>
                    <p className="truncate font-mono text-[var(--color-text-subtle)]">
                      {backupsAndProbes.offsiteBackup.snapshotId
                        ? `snapshot ${backupsAndProbes.offsiteBackup.snapshotId.slice(0, 12)}`
                        : '—'}
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* Proxy 504 */}
            <div className="rounded-[11px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text)]">
                  <WifiOff aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                  {t('同步反代 504', 'Sync proxy 504')}
                </span>
                <StatusBadge
                  tone={probeTone(backupsAndProbes.proxy504.status)}
                  label={probeLabel(backupsAndProbes.proxy504.status, locale)}
                />
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-[var(--color-text-muted)]">
                {backupsAndProbes.proxy504.status === 'unconfigured' ? (
                  <p>{t('未挂载 INCEPT_SYNC_504_SUMMARY_FILE', 'INCEPT_SYNC_504_SUMMARY_FILE not configured')}</p>
                ) : (
                  <>
                    <p className="font-mono tabular-nums text-[var(--color-text)]">
                      {backupsAndProbes.proxy504.sync504Count ?? 0}{' '}
                      {t(
                        `次 / ${backupsAndProbes.proxy504.windowMinutes ?? 15} 分钟窗口`,
                        `events / ${backupsAndProbes.proxy504.windowMinutes ?? 15}m window`,
                      )}
                    </p>
                    <p className="font-mono text-[var(--color-text-subtle)]">
                      {t('采样于', 'Sampled')} {formatDateTime(backupsAndProbes.proxy504.collectedAt, locale)}
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* Monitor State */}
            <div className="rounded-[11px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text)]">
                  <Radio aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                  {t('监控定时探针', 'Monitor timer state')}
                </span>
                <StatusBadge
                  tone={probeTone(backupsAndProbes.monitorState.status)}
                  label={probeLabel(backupsAndProbes.monitorState.status, locale)}
                />
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-[var(--color-text-muted)]">
                {backupsAndProbes.monitorState.status === 'unconfigured' ? (
                  <p>{t('未挂载 INCEPT_MONITOR_STATE_FILE', 'INCEPT_MONITOR_STATE_FILE not configured')}</p>
                ) : (
                  <>
                    <p className="font-mono text-[var(--color-text)]">
                      {backupsAndProbes.monitorState.failingCheck
                        ? t(
                            `失败探针：${backupsAndProbes.monitorState.failingCheck}`,
                            `Failing check: ${backupsAndProbes.monitorState.failingCheck}`,
                          )
                        : t('所有探针正常通过', 'All probes passing')}
                    </p>
                    <p className="font-mono text-[var(--color-text-subtle)]">
                      {t('状态始于', 'Since')} {formatDateTime(backupsAndProbes.monitorState.since, locale)}
                    </p>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Key Data Files Breakdown */}
        <section className="rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
              <Activity aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
              {t('关键数据文件占用', 'Key data artifacts')}
            </h3>
          </div>
          <ul className="divide-y divide-[var(--color-border-faint)] text-[11px]">
            {storage.files.map((file) => (
              <li key={file.key} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--color-text)]">{file.label}</p>
                  <p className="font-mono text-[10px] text-[var(--color-text-subtle)]">
                    {file.exists ? formatDateTime(file.updatedAt, locale) : t('未检测到文件', 'Not present')}
                  </p>
                </div>
                <span
                  className={`shrink-0 font-mono tabular-nums ${
                    file.exists ? 'text-[var(--color-text)]' : 'text-[var(--color-text-subtle)]'
                  }`}
                >
                  {file.exists ? formatBytes(file.sizeBytes) : '—'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
