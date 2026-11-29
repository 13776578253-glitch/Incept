'use client';

import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  CloudUpload,
  Cpu,
  Database,
  GitCommitHorizontal,
  HardDrive,
  Laptop,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { OpsOwnerFullResponse } from '../types';
import {
  formatAgeMinutes,
  formatBytes,
  formatCompactNumber,
  formatDateTime,
  formatDurationSeconds,
} from '../format';
import { MeterBar, statusLabel, statusTone, StatusBadge } from './status-badge';
import { TelemetrySparkline, type SparklineSeries } from './telemetry-sparkline';

type ModalTab = 'overview' | 'containers' | 'sync';

export function OpsDetailModal({
  open,
  data,
  loading,
  error,
  locale,
  onClose,
  onRefresh,
}: {
  open: boolean;
  data: OpsOwnerFullResponse | null;
  loading: boolean;
  error: string | null;
  locale: 'zh' | 'en';
  onClose: () => void;
  onRefresh: () => void;
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [activeTab, setActiveTab] = useState<ModalTab>('overview');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [selectedContainerRole, setSelectedContainerRole] = useState<string>('host');

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !autoRefresh) return;
    const timer = window.setInterval(onRefresh, 30_000);
    return () => window.clearInterval(timer);
  }, [open, autoRefresh, onRefresh]);

  const containerRoles = useMemo(() => {
    if (!data) return [];
    const roles = new Set<string>();
    for (const c of data.containers) roles.add(c.role);
    for (const pt of data.history) {
      for (const role of Object.keys(pt.containers)) roles.add(role);
    }
    return [...roles];
  }, [data]);

  const trendSeries: SparklineSeries[] = useMemo(() => {
    if (!data) return [];
    if (selectedContainerRole === 'host') {
      return [
        {
          id: 'cpu',
          label: 'CPU',
          color: 'var(--chart-1)',
          values: data.history.map((p) => p.hostCpuPercent),
        },
        {
          id: 'mem',
          label: locale === 'zh' ? '内存' : 'RAM',
          color: 'var(--chart-3)',
          values: data.history.map((p) => p.hostMemPercent),
        },
        {
          id: 'disk',
          label: locale === 'zh' ? '磁盘剩余' : 'Disk free',
          color: 'var(--chart-2)',
          values: data.history.map((p) => p.hostDiskFreePercent),
        },
      ];
    }
    return [
      {
        id: 'c-cpu',
        label: `${selectedContainerRole} CPU`,
        color: 'var(--chart-1)',
        values: data.history.map((p) => p.containers[selectedContainerRole]?.cpu ?? null),
      },
      {
        id: 'c-mem',
        label: `${selectedContainerRole} ${locale === 'zh' ? '内存' : 'RAM'}`,
        color: 'var(--chart-4)',
        values: data.history.map((p) => p.containers[selectedContainerRole]?.mem ?? null),
      },
    ];
  }, [data, selectedContainerRole, locale]);

  if (!open) return null;

  const sourceLabel = !data
    ? ''
    : data.telemetrySource === 'host_snapshot'
      ? t(
          `宿主机快照 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
          `Host snapshot · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
        )
      : data.telemetrySource === 'host_snapshot_stale'
        ? t(
            `宿主机快照已过期 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
            `Host snapshot stale · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
          )
        : t('本地实时降级采样', 'Local live fallback');

  const tabs: Array<{ id: ModalTab; label: string; count?: number }> = [
    { id: 'overview', label: t('概览与趋势', 'Overview & trends') },
    { id: 'containers', label: t('容器与备份', 'Containers & backups'), count: data?.containers.length },
    { id: 'sync', label: t('同步与设备', 'Sync & devices'), count: data?.sync.devices.active },
  ];

  const memPercent = data
    ? data.runtime.cgroupMemory
      ? (data.runtime.cgroupMemory.workingSetPercent ?? data.runtime.cgroupMemory.percent)
      : data.runtime.host.memUsedPercent
    : 0;
  const memTone = memPercent >= 93 ? 'rose' : memPercent >= 85 ? 'amber' : 'emerald';
  const diskUsedPercent =
    data?.storage.diskFreePercent !== null && data?.storage.diskFreePercent !== undefined
      ? Math.round((100 - data.storage.diskFreePercent) * 10) / 10
      : null;
  const diskTone =
    data?.storage.diskStatus === 'critical'
      ? 'rose'
      : data?.storage.diskStatus === 'warning'
        ? 'amber'
        : 'emerald';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('服务器与同步运维', 'Server & Sync Operations')}
        className="flex max-h-[88vh] w-full max-w-[960px] flex-col overflow-hidden rounded-[16px] border border-[var(--color-border-strong)] bg-[var(--color-bg)] shadow-[var(--shadow-nav-dropdown)]"
      >
        {/* Fixed Modal Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-divider)] bg-[var(--color-surface-card)] px-5 py-3.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Server aria-hidden="true" className="size-4 text-[var(--color-text)]" strokeWidth={1.8} />
              <h2 className="text-[length:var(--text-base)] font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                {t('服务器与同步运维', 'Server & Sync Operations')}
              </h2>
              {data && (
                <StatusBadge
                  tone={statusTone(data.overallStatus)}
                  label={statusLabel(data.overallStatus, locale)}
                />
              )}
            </div>
            {data && (
              <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
                <span className="font-mono">{data.runtime.hostname}</span>
                <span>·</span>
                <span>{sourceLabel}</span>
                <span>·</span>
                <span>
                  {t('运行时长', 'Uptime')} {formatDurationSeconds(data.runtime.uptimeSeconds, locale)}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-2.5 py-1 text-[11px] text-[var(--color-text-muted)] select-none hover:text-[var(--color-text)]">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              <span>{t('30s 刷新', '30s auto')}</span>
            </label>

            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2.5 text-[11px] font-medium text-[var(--color-text)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
            >
              <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? t('采样中…', 'Refreshing…') : t('刷新', 'Refresh')}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label={t('关闭运维弹窗', 'Close operations modal')}
              className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-[8px] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>
        </header>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label={t('运维分区', 'Operations sections')}
          className="flex items-center gap-1 border-b border-[var(--color-border-divider)] bg-[var(--color-surface-card)] px-5"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative -mb-px inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-[length:var(--text-xs)] font-medium transition-colors ${
                  active
                    ? 'border-[var(--color-text)] text-[var(--color-text)]'
                    : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span className="rounded-full bg-[var(--surface-chip-bg)] px-1.5 font-mono text-[10px] tabular-nums text-[var(--color-text-muted)]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="rounded-[10px] border border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] px-3 py-2 text-[length:var(--text-xs)] text-[var(--badge-amber-fg)]"
            >
              {error}
            </div>
          )}

          {!data ? (
            <div className="py-12 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {loading ? t('正在采样运维指标…', 'Collecting operational telemetry…') : t('暂无采样数据', 'No telemetry available')}
            </div>
          ) : (
            <>
              {/* Active Alerts Strip */}
              {data.alerts.length > 0 && (
                <section
                  aria-label={t('活跃告警', 'Active alerts')}
                  className="space-y-2 rounded-[12px] border border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] p-3"
                >
                  <div className="flex items-center gap-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--badge-amber-fg)]">
                    <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
                    <span>
                      {t(`当前有 ${data.alerts.length} 项告警需要关注`, `${data.alerts.length} active alert(s)`)}
                    </span>
                  </div>
                  <ul className="flex flex-wrap gap-1.5">
                    {data.alerts.map((alert) => (
                      <li
                        key={alert.id}
                        className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2 py-0.5 text-[11px]"
                      >
                        <StatusBadge
                          tone={alert.severity === 'critical' ? 'rose' : 'amber'}
                          label={alert.code}
                        />
                        <span className="text-[var(--color-text-muted)]">{alert.detail}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* TAB 1: Overview & Trends */}
              {activeTab === 'overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {/* CPU & Load */}
                    <article className="flex flex-col justify-between gap-2.5 rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                          <Cpu aria-hidden="true" className="size-3.5" />
                          {t('CPU 与负载', 'CPU & load')}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--color-text-subtle)]">
                          {data.runtime.host.cpuCount} vCPU
                        </span>
                      </div>
                      <div className="font-mono text-[length:var(--text-lg)] font-semibold tabular-nums text-[var(--color-text)]">
                        {data.runtime.host.cpuUsagePercent !== null
                          ? `${data.runtime.host.cpuUsagePercent.toFixed(1)}%`
                          : data.runtime.host.loadAvg[0].toFixed(2)}
                      </div>
                      <p className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
                        load {data.runtime.host.loadAvg.map((v) => v.toFixed(2)).join(' / ')}
                      </p>
                    </article>

                    {/* Memory & Swap */}
                    <article className="flex flex-col justify-between gap-2.5 rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[var(--color-text-muted)]">
                          {data.runtime.cgroupMemory
                            ? t('容器工作集内存', 'Container memory')
                            : t('宿主机内存', 'Host memory')}
                        </span>
                        <StatusBadge tone={memTone} label={`${memPercent.toFixed(1)}%`} />
                      </div>
                      <MeterBar percent={memPercent} tone={memTone} />
                      <p className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
                        {t('主机可用', 'Avail')} {formatBytes(data.runtime.host.memAvailableBytes)} · Swap{' '}
                        {formatBytes(data.runtime.host.swapUsedBytes)}
                      </p>
                    </article>

                    {/* Disk */}
                    <article className="flex flex-col justify-between gap-2.5 rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                          <HardDrive aria-hidden="true" className="size-3.5" />
                          {t('磁盘余量', 'Disk free')}
                        </span>
                        <StatusBadge
                          tone={statusTone(data.storage.diskStatus)}
                          label={
                            data.storage.diskFreePercent !== null
                              ? `${data.storage.diskFreePercent.toFixed(1)}%`
                              : statusLabel(data.storage.diskStatus, locale)
                          }
                        />
                      </div>
                      {diskUsedPercent !== null && <MeterBar percent={diskUsedPercent} tone={diskTone} />}
                      <p className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
                        {formatBytes(data.storage.diskFreeBytes)} / {formatBytes(data.storage.diskTotalBytes)}
                      </p>
                    </article>

                    {/* PostgreSQL */}
                    <article className="flex flex-col justify-between gap-2.5 rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text-muted)]">
                          <Database aria-hidden="true" className="size-3.5" />
                          PostgreSQL
                        </span>
                        <StatusBadge
                          tone={statusTone(data.database.status)}
                          label={
                            data.database.latencyMs !== null
                              ? `${data.database.latencyMs}ms`
                              : statusLabel(data.database.status, locale)
                          }
                        />
                      </div>
                      <div className="font-mono text-[length:var(--text-base)] font-semibold tabular-nums text-[var(--color-text)]">
                        {formatBytes(data.database.databaseSizeBytes)}
                      </div>
                      <p className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
                        {data.database.counts
                          ? t(
                              `会话 ${data.database.counts.activeSessions} · 24h 任务 ${data.database.counts.syncJobs24h}`,
                              `Sessions ${data.database.counts.activeSessions} · 24h jobs ${data.database.counts.syncJobs24h}`,
                            )
                          : (data.database.postgresVersion ?? '—')}
                      </p>
                    </article>
                  </div>

                  {/* 24h Rolling Trend Chart */}
                  <section className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                          {t('24 小时滚动资源趋势（5 分钟采样 / 288 点）', '24h rolling resource trend (5m / 288 pts)')}
                        </h3>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {data.telemetrySource === 'local_fallback'
                            ? t('当前未挂载宿主机快照，展示应用进程本地采样序列', 'Host snapshot not mounted; showing local process samples')
                            : t('悬停曲线查看各时间点精确读数，可切换单个容器曲线', 'Hover chart to inspect readings; switch to inspect per-container curves')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedContainerRole('host')}
                          className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] ${
                            selectedContainerRole === 'host'
                              ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                          }`}
                        >
                          {t('宿主机', 'Host')}
                        </button>
                        {containerRoles.map((role) => (
                          <button
                            key={role}
                            type="button"
                            onClick={() => setSelectedContainerRole(role)}
                            className={`cursor-pointer rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                              selectedContainerRole === role
                                ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            {role}
                          </button>
                        ))}
                      </div>
                    </div>

                    <TelemetrySparkline
                      points={data.history}
                      series={trendSeries}
                      locale={locale}
                    />
                  </section>

                  {/* Key Data Files */}
                  <section className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4">
                    <h3 className="mb-2.5 text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                      {t('关键数据制品占用', 'Key data artifacts')}
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {data.storage.files.map((file) => (
                        <div
                          key={file.key}
                          className="flex items-center justify-between gap-2 rounded-[9px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] px-3 py-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[var(--color-text)]">{file.label}</p>
                            <p className="font-mono text-[10px] text-[var(--color-text-subtle)]">
                              {file.exists ? formatDateTime(file.updatedAt, locale) : t('未检测到', 'Not present')}
                            </p>
                          </div>
                          <span className="shrink-0 font-mono tabular-nums text-[var(--color-text)]">
                            {file.exists ? formatBytes(file.sizeBytes) : '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* TAB 2: Containers & Backups */}
              {activeTab === 'containers' && (
                <div className="space-y-4">
                  {/* Docker Containers */}
                  <section className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                        <Box aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                        {t('Docker 容器状态（宿主机只读采集）', 'Docker containers (read-only host probe)')}
                      </h3>
                      <StatusBadge
                        tone={statusTone(data.containersStatus)}
                        label={statusLabel(data.containersStatus, locale)}
                      />
                    </div>

                    {data.containers.length === 0 ? (
                      <p className="rounded-[9px] border border-dashed border-[var(--color-border-subtle)] px-3 py-6 text-center text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                        {t(
                          '尚未挂载宿主机容器快照（部署 incept-monitor.service 后自动展示 app / sync-gateway / postgres / proxy 四容器状态）',
                          'Host container snapshot not mounted yet (shows app / sync-gateway / postgres / proxy once monitor timer is enabled)',
                        )}
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-[var(--color-border-table-head)] text-[var(--color-text-subtle)]">
                              <th className="py-1.5 pr-3 font-medium">{t('容器', 'Container')}</th>
                              <th className="py-1.5 pr-3 font-medium">{t('运行态', 'State')}</th>
                              <th className="py-1.5 pr-3 font-medium">{t('健康检查', 'Health')}</th>
                              <th className="py-1.5 pr-3 font-medium">CPU</th>
                              <th className="py-1.5 pr-3 font-medium">{t('内存 / 上限', 'Memory / limit')}</th>
                              <th className="py-1.5 text-right font-medium">{t('重启', 'Restarts')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--color-border-faint)]">
                            {data.containers.map((container) => (
                              <tr key={container.name}>
                                <td className="py-2.5 pr-3">
                                  <div className="font-mono font-medium text-[var(--color-text)]">
                                    {container.name}
                                  </div>
                                  <div className="text-[10px] text-[var(--color-text-subtle)]">{container.role}</div>
                                </td>
                                <td className="py-2.5 pr-3">
                                  <StatusBadge
                                    tone={statusTone(container.state)}
                                    label={statusLabel(container.state, locale)}
                                  />
                                </td>
                                <td className="py-2.5 pr-3">
                                  <StatusBadge
                                    tone={statusTone(container.health)}
                                    label={statusLabel(container.health, locale)}
                                  />
                                </td>
                                <td className="py-2.5 pr-3 font-mono tabular-nums text-[var(--color-text)]">
                                  {container.cpuPercent !== null ? `${container.cpuPercent.toFixed(1)}%` : '—'}
                                </td>
                                <td className="py-2.5 pr-3 font-mono tabular-nums text-[var(--color-text)]">
                                  {container.memUsageBytes !== null
                                    ? `${formatBytes(container.memUsageBytes)}${
                                        container.memLimitBytes ? ` / ${formatBytes(container.memLimitBytes)}` : ''
                                      }${container.memPercent !== null ? ` (${container.memPercent.toFixed(1)}%)` : ''}`
                                    : '—'}
                                </td>
                                <td className="py-2.5 text-right font-mono tabular-nums">
                                  <span
                                    className={
                                      (container.restartCount ?? 0) > 0 || container.oomKilled
                                        ? 'font-semibold text-[var(--badge-rose-fg)]'
                                        : 'text-[var(--color-text-muted)]'
                                    }
                                  >
                                    {container.restartCount ?? '—'}
                                    {container.oomKilled ? ' · OOM' : ''}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* Backups & Probes */}
                  <section className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4">
                    <h3 className="mb-3 text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                      {t('备份与生产探针', 'Backups & production probes')}
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text)]">
                            <ShieldCheck aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                            {t('本机每日备份', 'Local daily backup')}
                          </span>
                          <StatusBadge
                            tone={statusTone(data.backupsAndProbes.localBackup.status)}
                            label={statusLabel(data.backupsAndProbes.localBackup.status, locale)}
                          />
                        </div>
                        <p className="mt-2 font-mono text-[11px] tabular-nums text-[var(--color-text-muted)]">
                          {data.backupsAndProbes.localBackup.createdAt
                            ? `${formatAgeMinutes(data.backupsAndProbes.localBackup.ageMinutes, locale)} · ${formatDateTime(data.backupsAndProbes.localBackup.createdAt, locale)}`
                            : t('未接入备份清单', 'Backup manifest not available')}
                        </p>
                      </div>

                      <div className="rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text)]">
                            <CloudUpload aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                            {t('离机校验回执', 'Offsite verified receipt')}
                          </span>
                          <StatusBadge
                            tone={statusTone(data.backupsAndProbes.offsiteBackup.status)}
                            label={statusLabel(data.backupsAndProbes.offsiteBackup.status, locale)}
                          />
                        </div>
                        <p className="mt-2 font-mono text-[11px] tabular-nums text-[var(--color-text-muted)]">
                          {data.backupsAndProbes.offsiteBackup.verifiedAt
                            ? `${formatAgeMinutes(data.backupsAndProbes.offsiteBackup.ageMinutes, locale)} · ${data.backupsAndProbes.offsiteBackup.snapshotId?.slice(0, 12) ?? ''}`
                            : t('未接入离机回执', 'Offsite receipt not available')}
                        </p>
                      </div>

                      <div className="rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text)]">
                            <WifiOff aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                            {t('反代同步 504 窗口', 'Sync proxy 504')}
                          </span>
                          <StatusBadge
                            tone={statusTone(data.backupsAndProbes.proxy504.status)}
                            label={statusLabel(data.backupsAndProbes.proxy504.status, locale)}
                          />
                        </div>
                        <p className="mt-2 font-mono text-[11px] tabular-nums text-[var(--color-text-muted)]">
                          {data.backupsAndProbes.proxy504.sync504Count !== null
                            ? `${data.backupsAndProbes.proxy504.sync504Count} / ${data.backupsAndProbes.proxy504.windowMinutes ?? 15}m`
                            : t('未接入反代日志摘要', 'Proxy summary not available')}
                        </p>
                      </div>

                      <div className="rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-text)]">
                            <Radio aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                            {t('定时探针状态', 'Monitor timer')}
                          </span>
                          <StatusBadge
                            tone={statusTone(data.backupsAndProbes.monitorState.status)}
                            label={statusLabel(data.backupsAndProbes.monitorState.status, locale)}
                          />
                        </div>
                        <p className="mt-2 font-mono text-[11px] text-[var(--color-text-muted)]">
                          {data.backupsAndProbes.monitorState.failingCheck
                            ? t(
                                `异常探针：${data.backupsAndProbes.monitorState.failingCheck}`,
                                `Failing: ${data.backupsAndProbes.monitorState.failingCheck}`,
                              )
                            : data.backupsAndProbes.monitorState.status === 'ok'
                              ? t('全部探针正常', 'All checks passing')
                              : t('未接入宿主机监控定时器', 'Monitor timer not mounted')}
                        </p>
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {/* TAB 3: Sync & Devices */}
              {activeTab === 'sync' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <p className="text-[11px] text-[var(--color-text-muted)]">{t('V4 账本 vs 快照水位', 'Ledger vs snapshot')}</p>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-[length:var(--text-sm)] font-semibold tabular-nums text-[var(--color-text)]">
                          {data.sync.ledgerRevision !== null ? `r${data.sync.ledgerRevision}` : '—'} /{' '}
                          {data.sync.snapshotRevision !== null ? `r${data.sync.snapshotRevision}` : '—'}
                        </span>
                        <StatusBadge
                          tone={
                            data.sync.snapshotLagRevisions === null
                              ? 'muted'
                              : data.sync.snapshotLagRevisions === 0
                                ? 'emerald'
                                : 'amber'
                          }
                          label={
                            data.sync.snapshotLagRevisions === null
                              ? t('未配置', 'N/A')
                              : data.sync.snapshotLagRevisions === 0
                                ? t('已追齐', 'Caught up')
                                : t(`落后 ${data.sync.snapshotLagRevisions}`, `Lag ${data.sync.snapshotLagRevisions}`)
                          }
                        />
                      </div>
                    </div>

                    <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <p className="text-[11px] text-[var(--color-text-muted)]">{t('提交前隔离阻断', 'Pre-commit isolation')}</p>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-[length:var(--text-sm)] font-semibold tabular-nums text-[var(--color-text)]">
                          {formatCompactNumber(data.sync.isolation.totalBlockedTokens)} Tokens
                        </span>
                        <StatusBadge
                          tone={data.sync.isolation.actionableSessions > 0 ? 'amber' : 'emerald'}
                          label={
                            data.sync.isolation.actionableSessions > 0
                              ? t(`${data.sync.isolation.actionableSessions} 条`, `${data.sync.isolation.actionableSessions} sessions`)
                              : t('无阻断', 'Clean')
                          }
                        />
                      </div>
                    </div>

                    <div className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5">
                      <p className="text-[11px] text-[var(--color-text-muted)]">{t('快捷入口', 'Quick links')}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-medium">
                        <Link
                          href={`/${locale}/dashboard`}
                          onClick={onClose}
                          className="inline-flex items-center gap-0.5 text-[var(--color-text)] hover:underline"
                        >
                          <span>{t('仪表盘', 'Dashboard')}</span>
                          <ArrowUpRight aria-hidden="true" className="size-3" />
                        </Link>
                        <Link
                          href={`/${locale}/settings?section=account&tab=devices`}
                          onClick={onClose}
                          className="inline-flex items-center gap-0.5 text-[var(--color-text)] hover:underline"
                        >
                          <span>{t('管理同步设备', 'Manage devices')}</span>
                          <ArrowUpRight aria-hidden="true" className="size-3" />
                        </Link>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {/* Registered Devices */}
                    <section className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4">
                      <h3 className="mb-2.5 inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                        <Laptop aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                        {t('同步设备', 'Sync devices')} ({data.sync.devices.active})
                      </h3>
                      {data.sync.devices.rows.length === 0 ? (
                        <p className="py-5 text-center text-[11px] text-[var(--color-text-muted)]">
                          {t('暂无已登记设备', 'No registered devices')}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {data.sync.devices.rows.map((device) => (
                            <div
                              key={device.id}
                              className="rounded-[9px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-2.5 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-medium text-[var(--color-text)]">
                                  {device.name}
                                </span>
                                <StatusBadge
                                  tone={device.revokedAt ? 'muted' : statusTone(device.latestJobStatus ?? 'unconfigured')}
                                  label={
                                    device.revokedAt
                                      ? t('已吊销', 'Revoked')
                                      : device.latestJobStatus
                                        ? statusLabel(device.latestJobStatus, locale)
                                        : t('无任务', 'Idle')
                                  }
                                />
                              </div>
                              <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-[var(--color-text-subtle)]">
                                <span className="truncate">{device.allowedSources.join(', ') || '—'}</span>
                                <span className="shrink-0 font-mono tabular-nums">
                                  {device.latestDataRevision !== null ? `r${device.latestDataRevision} · ` : ''}
                                  {formatDateTime(device.latestJobAt ?? device.lastUsedAt, locale)}
                                </span>
                              </div>
                              {device.blockedTokens > 0 && (
                                <p className="mt-1 inline-flex items-center gap-1 text-[10px] text-[var(--badge-amber-fg)]">
                                  <ShieldAlert aria-hidden="true" className="size-3" />
                                  {t(
                                    `阻断 ${formatCompactNumber(device.blockedTokens)} Tokens`,
                                    `${formatCompactNumber(device.blockedTokens)} blocked tokens`,
                                  )}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Recent Sync Jobs */}
                    <section className="rounded-[12px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4">
                      <h3 className="mb-2.5 inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--color-text)]">
                        <GitCommitHorizontal aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                        {t('最近同步任务', 'Recent sync jobs')}
                      </h3>
                      {data.sync.recentJobs.length === 0 ? (
                        <p className="py-5 text-center text-[11px] text-[var(--color-text-muted)]">
                          {t('暂无远程同步任务', 'No recent remote sync jobs')}
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-left text-[11px]">
                            <thead>
                              <tr className="border-b border-[var(--color-border-table-head)] text-[var(--color-text-subtle)]">
                                <th className="py-1 pr-2 font-medium">{t('设备', 'Device')}</th>
                                <th className="py-1 pr-2 font-medium">{t('状态', 'Status')}</th>
                                <th className="py-1 pr-2 font-medium">{t('版本', 'Rev')}</th>
                                <th className="py-1 text-right font-medium">{t('时间', 'Time')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--color-border-faint)]">
                              {data.sync.recentJobs.map((job) => (
                                <tr key={job.id}>
                                  <td className="py-1.5 pr-2 font-medium text-[var(--color-text)]">
                                    <div className="max-w-[120px] truncate">{job.deviceName}</div>
                                    {job.errorCode && (
                                      <div className="font-mono text-[10px] text-[var(--badge-rose-fg)]">
                                        {job.errorCode}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-1.5 pr-2">
                                    <StatusBadge
                                      tone={statusTone(job.status)}
                                      label={statusLabel(job.status, locale)}
                                    />
                                  </td>
                                  <td className="py-1.5 pr-2 font-mono tabular-nums text-[var(--color-text-muted)]">
                                    {job.dataRevision !== null ? `r${job.dataRevision}` : '—'}
                                  </td>
                                  <td className="py-1.5 text-right font-mono tabular-nums text-[var(--color-text-subtle)]">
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
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
