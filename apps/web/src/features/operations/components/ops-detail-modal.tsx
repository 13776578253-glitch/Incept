'use client';

import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Box,
  Cpu,
  Database,
  HardDrive,
  Laptop,
  Network,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { OpsOwnerFullResponse } from '../types';
import {
  formatAgeMinutes,
  formatAlertMessage,
  formatBytes,
  formatCompactNumber,
  formatDateTime,
  formatDurationSeconds,
} from '../format';
import { HatchedMeterBar, statusLabel, statusTextClass, statusTone, StatusBadge } from './status-badge';
import { TelemetrySparkline, type SparklineSeries } from './telemetry-sparkline';

type ModalSection = 'resources' | 'services' | 'sync';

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
  const [activeSection, setActiveSection] = useState<ModalSection>('resources');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [chartTarget, setChartTarget] = useState<string>('host');
  const [selectedContainerRole, setSelectedContainerRole] = useState<string>('');

  // Lock BOTH html and body scroll so underlying pages (including Settings) never scroll
  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      html.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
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

  const hasNetHistory = useMemo(
    () => Boolean(data?.history.some((p) => p.netRxMbps !== null && p.netRxMbps !== undefined)),
    [data],
  );

  const activeContainerRole =
    selectedContainerRole && containerRoles.includes(selectedContainerRole)
      ? selectedContainerRole
      : (containerRoles[0] ?? 'app');

  const hostChart = useMemo<{ series: SparklineSeries[]; maxY: number; unit: string; precision: number }>(() => {
    if (!data) return { series: [], maxY: 100, unit: '%', precision: 1 };
    return {
      series: [
        { id: 'mem', label: locale === 'zh' ? '内存' : 'RAM', color: 'var(--color-accent)', values: data.history.map((p) => p.hostMemPercent) },
        { id: 'cpu', label: 'CPU', color: 'var(--callout-context-accent)', values: data.history.map((p) => p.hostCpuPercent) },
        { id: 'disk', label: locale === 'zh' ? '磁盘剩余' : 'Disk free', color: 'var(--callout-tip-accent)', values: data.history.map((p) => p.hostDiskFreePercent) },
      ],
      maxY: 100,
      unit: '%',
      precision: 1,
    };
  }, [data, locale]);

  const networkChart = useMemo<{ series: SparklineSeries[]; maxY: number; unit: string; precision: number }>(() => {
    if (!data) return { series: [], maxY: 10, unit: ' Mbps', precision: 1 };
    const rxVals = data.history.map((p) => p.netRxMbps ?? null);
    const txVals = data.history.map((p) => p.netTxMbps ?? null);
    const peak = Math.max(
      1,
      ...rxVals.filter((v): v is number => v !== null),
      ...txVals.filter((v): v is number => v !== null),
    );
    return {
      series: [
        { id: 'rx', label: locale === 'zh' ? '入站' : 'In', color: 'var(--color-accent)', values: rxVals },
        { id: 'tx', label: locale === 'zh' ? '出站' : 'Out', color: 'var(--callout-tip-accent)', values: txVals },
      ],
      maxY: Math.ceil(peak * 1.25),
      unit: ' Mbps',
      precision: 1,
    };
  }, [data, locale]);

  const makeContainerChart = (role: string): { series: SparklineSeries[]; maxY: number; unit: string; precision: number } => {
    if (!data) return { series: [], maxY: 100, unit: '%', precision: 1 };
    return {
      series: [
        { id: `c-mem-${role}`, label: `${role} ${locale === 'zh' ? '内存' : 'RAM'}`, color: 'var(--color-accent)', values: data.history.map((p) => p.containers[role]?.mem ?? null) },
        { id: `c-cpu-${role}`, label: `${role} CPU`, color: 'var(--callout-context-accent)', values: data.history.map((p) => p.containers[role]?.cpu ?? null) },
      ],
      maxY: 100,
      unit: '%',
      precision: 1,
    };
  };

  const containerChart = useMemo(
    () => makeContainerChart(activeContainerRole),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, activeContainerRole, locale],
  );

  const accessChart = useMemo<{ series: SparklineSeries[]; maxY: number; unit: string; precision: number }>(() => {
    if (!data) return { series: [], maxY: 10, unit: '', precision: 0 };
    const pvVals = data.history.map((p) => p.sitePv ?? null);
    const uvVals = data.history.map((p) => p.siteUv ?? null);
    const sshVals = data.history.map((p) => p.sshActive ?? null);
    const peak = Math.max(
      4,
      ...pvVals.filter((v): v is number => v !== null),
      ...uvVals.filter((v): v is number => v !== null),
      ...sshVals.filter((v): v is number => v !== null),
    );
    return {
      series: [
        { id: 'pv', label: locale === 'zh' ? '页面 PV' : 'PV', color: 'var(--color-accent)', values: pvVals },
        { id: 'uv', label: locale === 'zh' ? '独立 UV' : 'UV', color: 'var(--callout-tip-accent)', values: uvVals },
        { id: 'ssh', label: locale === 'zh' ? 'SSH 活跃' : 'SSH active', color: 'var(--callout-attention-accent)', values: sshVals },
      ],
      maxY: Math.ceil(peak * 1.25),
      unit: '',
      precision: 0,
    };
  }, [data, locale]);

  const mobileChartConfig = useMemo(() => {
    if (chartTarget === 'network') return networkChart;
    if (chartTarget === 'access') return accessChart;
    if (chartTarget === 'host') return hostChart;
    return makeContainerChart(chartTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartTarget, hostChart, networkChart, accessChart, data, locale]);

  if (!open) return null;

  const totalServicesCount = (data?.containers.length ?? 0) + (data?.services.length ?? 0);
  const runningServicesCount =
    (data?.containers.filter((c) => c.state === 'running').length ?? 0) +
    (data?.services.filter((s) => s.state === 'running').length ?? 0);

  const navItems: Array<{ id: ModalSection; label: string; icon: typeof Activity; badge?: number }> = [
    { id: 'resources', label: t('资源与流量', 'Resources & traffic'), icon: Activity },
    {
      id: 'services',
      label: t('服务与容器', 'Services & Docker'),
      icon: Box,
      badge: totalServicesCount > 0 ? totalServicesCount : undefined,
    },
    {
      id: 'sync',
      label: t('同步与备份', 'Sync & backups'),
      icon: Database,
      badge: (data?.sync.devices.active ?? 0) > 0 ? data?.sync.devices.active : undefined,
    },
  ];

  const sourceLabel = !data
    ? ''
    : data.telemetrySource === 'host_snapshot'
      ? t(
          `宿主机快照 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
          `Host snapshot · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
        )
      : data.telemetrySource === 'host_snapshot_stale'
        ? t(
            `快照过期 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
            `Stale · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
          )
        : t('本地实时采样', 'Local probe');

  const memPercent = data
    ? data.runtime.cgroupMemory
      ? (data.runtime.cgroupMemory.workingSetPercent ?? data.runtime.cgroupMemory.percent)
      : data.runtime.host.memUsedPercent
    : 0;
  const memSeverity: 'normal' | 'warn' | 'danger' =
    memPercent >= 93 ? 'danger' : memPercent >= 85 ? 'warn' : 'normal';

  const diskUsedPercent =
    data?.storage.diskFreePercent !== null && data?.storage.diskFreePercent !== undefined
      ? Math.round((100 - data.storage.diskFreePercent) * 10) / 10
      : null;
  const diskSeverity: 'normal' | 'warn' | 'danger' =
    data?.storage.diskStatus === 'critical'
      ? 'danger'
      : data?.storage.diskStatus === 'warning'
        ? 'warn'
        : 'normal';

  const net = data?.network ?? null;
  const monthTotalBytes = net ? net.monthRxBytes + net.monthTxBytes : 0;
  const todayTotalBytes = net ? net.todayRxBytes + net.todayTxBytes : 0;
  const quotaPercent =
    net?.monthlyQuotaBytes && net.monthlyQuotaBytes > 0
      ? Math.round((monthTotalBytes / net.monthlyQuotaBytes) * 1000) / 10
      : null;

  const existingFiles = data?.storage.files.filter((f) => f.exists) ?? [];
  const hasAnyBackupProbe = Boolean(
    data &&
      (data.backupsAndProbes.localBackup.status !== 'unconfigured' ||
        data.backupsAndProbes.offsiteBackup.status !== 'unconfigured' ||
        data.backupsAndProbes.proxy504.status !== 'unconfigured' ||
        data.backupsAndProbes.monitorState.status !== 'unconfigured'),
  );

  const activeNavTitle = navItems.find((item) => item.id === activeSection)?.label ?? '';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center overscroll-contain bg-black/40 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* Responsive fixed-size outer shell: expands generously on large screens (mainly right canvas) with zero jumping across sections */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('服务器与同步运维', 'Server & Sync Operations')}
        className="flex h-[min(640px,86vh)] w-[min(920px,94vw)] flex-col overflow-hidden rounded-[18px] border border-[var(--color-border-strong)] bg-[var(--color-bg)] shadow-[var(--shadow-nav-dropdown)] md:flex-row lg:h-[min(700px,86vh)] lg:w-[min(1060px,90vw)] xl:h-[min(780px,88vh)] xl:w-[min(1200px,88vw)] 2xl:h-[min(830px,88vh)] 2xl:w-[min(1300px,84vw)]"
      >
        {/* Left Navigation Rail (Desktop — kept compact so extra width goes to right canvas) */}
        <aside className="hidden w-[192px] shrink-0 flex-col justify-between border-r border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4 md:flex xl:w-[204px] xl:p-5">
          <div className="space-y-5">
            {/* Compact Status Identity */}
            <div className="space-y-1 px-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
                  {t('服务器运维', 'Operations')}
                </span>
              </div>
              {data && (
                <>
                  <div className={`text-[12px] font-medium ${statusTextClass(data.overallStatus)}`}>
                    {data.alerts.length > 0
                      ? t(`${data.alerts.length} 项告警`, `${data.alerts.length} alert(s)`)
                      : statusLabel(data.overallStatus, locale)}
                  </div>
                  <div className="text-[11px] tabular-nums text-[var(--color-text-soft)]">
                    {t('已在线', 'Up')} {formatDurationSeconds(data.runtime.uptimeSeconds, locale)}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--color-text-soft)]">
                    {data.runtime.hostname}
                  </div>
                </>
              )}
            </div>

            {/* Section Rail */}
            <nav aria-label={t('运维分区', 'Operations sections')} className="space-y-0.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveSection(item.id)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12px] transition-colors ${
                      active
                        ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                        : 'text-[var(--color-text-muted)] hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span className="rounded-full bg-[var(--surface-chip-bg)] px-1.5 text-[10px] tabular-nums text-[var(--color-text-muted)]">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Rail Footer: Source & Refresh */}
          <div className="space-y-2.5 border-t border-[var(--color-border-faint)] pt-3">
            <div className="px-1 text-[10px] text-[var(--color-text-soft)]">{sourceLabel}</div>
            <div className="flex items-center justify-between gap-2 px-1">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--color-text-muted)] select-none hover:text-[var(--color-text)]">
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
                aria-label={t('刷新状态', 'Refresh')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)] disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </aside>

        {/* Right Fixed Canvas */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border-divider)] bg-[var(--color-surface-card)] px-5 py-3 xl:px-6 xl:py-3.5">
            <h2 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
              {activeNavTitle}
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={loading}
                onClick={onRefresh}
                aria-label={t('刷新状态', 'Refresh')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:opacity-50 md:hidden"
              >
                <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('关闭运维弹窗', 'Close operations modal')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>
          </header>

          {/* Mobile Section Pills */}
          <div className="flex shrink-0 items-center gap-1 border-b border-[var(--color-border-faint)] bg-[var(--color-surface)] px-4 py-2 md:hidden">
            {navItems.map((item) => {
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`cursor-pointer rounded-full px-3 py-1 text-[11px] transition-colors ${
                    active
                      ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                      : 'text-[var(--color-text-muted)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Scrollable Body inside fixed frame (flex-col so Section 1 charts stretch to fill remaining space) */}
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-5 xl:gap-4 xl:p-6">
            {error && (
              <div
                role="alert"
                className="shrink-0 rounded-[10px] border border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] px-3 py-2 text-[11px] text-[var(--callout-attention-accent)]"
              >
                {error}
              </div>
            )}

            {!data ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[var(--color-text-muted)]">
                {loading ? t('正在采样运维指标…', 'Collecting telemetry…') : t('暂无采样数据', 'No telemetry available')}
              </div>
            ) : (
              <>
                {/* Active Alerts Strip (flat single-layer callout, zero nested boxes) */}
                {data.alerts.length > 0 && (() => {
                  const hasCritical = data.alerts.some((a) => a.severity === 'critical');
                  const boxClass = hasCritical
                    ? 'border-[var(--callout-warning-border)] bg-[var(--callout-warning-bg)] text-[var(--callout-warning-accent)]'
                    : 'border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] text-[var(--callout-attention-accent)]';
                  return (
                    <section
                      aria-label={t('活跃告警', 'Active alerts')}
                      className={`shrink-0 rounded-[11px] border px-3.5 py-2.5 text-[12px] ${boxClass}`}
                    >
                      {data.alerts.length === 1 ? (() => {
                        const msg = formatAlertMessage(data.alerts[0], locale);
                        return (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
                            <span className="font-medium">{msg.title}</span>
                            {msg.detail && (
                              <span className="text-[11px] tabular-nums opacity-80">
                                · {msg.detail}
                              </span>
                            )}
                          </div>
                        );
                      })() : (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium">
                            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
                            <span>
                              {t(`${data.alerts.length} 项告警需要关注`, `${data.alerts.length} active alerts`)}
                            </span>
                          </div>
                          <ul className="space-y-1 pl-5 text-[11px]">
                            {data.alerts.map((alert) => {
                              const msg = formatAlertMessage(alert, locale);
                              return (
                                <li key={alert.id} className="flex flex-wrap items-baseline gap-x-1.5">
                                  <span
                                    aria-hidden="true"
                                    className={`inline-block size-1.5 rounded-full ${
                                      alert.severity === 'critical'
                                        ? 'bg-[var(--callout-warning-accent)]'
                                        : 'bg-[var(--callout-attention-accent)]'
                                    }`}
                                  />
                                  <span className="font-medium text-[var(--color-text)]">{msg.title}</span>
                                  {msg.detail && (
                                    <span className="tabular-nums text-[var(--color-text-muted)]">
                                      · {msg.detail}
                                    </span>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </section>
                  );
                })()}

                {/* SECTION 1: Resources & Traffic */}
                {activeSection === 'resources' && (
                  <div className="flex min-h-0 flex-1 flex-col gap-3.5 xl:gap-4">
                    <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 xl:gap-3">
                      {/* CPU */}
                      <article className="flex flex-col justify-between gap-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-[var(--color-text-muted)]">
                            <Cpu aria-hidden="true" className="size-3.5 shrink-0" />
                            {t('CPU 与负载', 'CPU & load')}
                          </span>
                          <span className="whitespace-nowrap tabular-nums text-[var(--color-text-soft)]">
                            {data.runtime.host.cpuCount} vCPU
                          </span>
                        </div>
                        {data.runtime.host.cpuUsagePercent !== null ? (
                          <HatchedMeterBar
                            percent={data.runtime.host.cpuUsagePercent}
                            severity={
                              data.runtime.host.cpuUsagePercent >= 90
                                ? 'danger'
                                : data.runtime.host.cpuUsagePercent >= 75
                                  ? 'warn'
                                  : 'normal'
                            }
                            label={`${data.runtime.host.cpuUsagePercent.toFixed(1)}%`}
                            size="sm"
                          />
                        ) : (
                          <div className="text-[18px] font-semibold leading-6 tabular-nums text-[var(--color-text)]">
                            {data.runtime.host.loadAvg[0].toFixed(2)}
                            <span className="ml-1.5 text-[11px] font-normal text-[var(--color-text-soft)]">
                              load 1m
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums text-[var(--color-text-soft)]">
                          <span className="whitespace-nowrap">{t('负载', 'Load')}</span>
                          <span className="truncate font-mono text-[10px]">
                            {data.runtime.host.loadAvg.map((v) => v.toFixed(2)).join(' / ')}
                          </span>
                        </div>
                      </article>

                      {/* Memory */}
                      <article className="flex flex-col justify-between gap-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="truncate font-medium text-[var(--color-text-muted)]">
                            {data.runtime.cgroupMemory
                              ? t('容器工作集', 'Container RAM')
                              : t('内存与 Swap', 'Memory & Swap')}
                          </span>
                          <span className="whitespace-nowrap font-medium tabular-nums text-[var(--color-text)]">
                            {memPercent.toFixed(1)}%
                          </span>
                        </div>
                        <HatchedMeterBar percent={memPercent} severity={memSeverity} size="sm" />
                        <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums text-[var(--color-text-soft)]">
                          <span className="truncate">
                            {t('可用', 'Avail')} {formatBytes(data.runtime.host.memAvailableBytes)}
                          </span>
                          <span className="whitespace-nowrap">Swap {formatBytes(data.runtime.host.swapUsedBytes)}</span>
                        </div>
                      </article>

                      {/* Disk */}
                      <article className="flex flex-col justify-between gap-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-[var(--color-text-muted)]">
                            <HardDrive aria-hidden="true" className="size-3.5 shrink-0" />
                            {t('磁盘余量', 'Disk space')}
                          </span>
                          <span className={`whitespace-nowrap font-medium tabular-nums ${statusTextClass(data.storage.diskStatus)}`}>
                            {data.storage.diskFreePercent !== null
                              ? t(`余 ${data.storage.diskFreePercent.toFixed(1)}%`, `${data.storage.diskFreePercent.toFixed(1)}% free`)
                              : '—'}
                          </span>
                        </div>
                        {diskUsedPercent !== null && (
                          <HatchedMeterBar percent={diskUsedPercent} severity={diskSeverity} size="sm" />
                        )}
                        <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums text-[var(--color-text-soft)]">
                          <span className="truncate">
                            {t('可用', 'Free')} {formatBytes(data.storage.diskFreeBytes)}
                          </span>
                          <span className="whitespace-nowrap">
                            {t('总', 'Tot')} {formatBytes(data.storage.diskTotalBytes)}
                          </span>
                        </div>
                      </article>

                      {/* Network Traffic & Bandwidth */}
                      <article className="flex flex-col justify-between gap-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-[var(--color-text-muted)]">
                            <Network aria-hidden="true" className="size-3.5 shrink-0" />
                            {t('公网流量', 'Network')}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--color-text-soft)]">
                            {net ? net.iface : t('待接入', 'Host only')}
                          </span>
                        </div>
                        {net ? (
                          <>
                            {quotaPercent !== null ? (
                              <HatchedMeterBar
                                percent={quotaPercent}
                                severity={quotaPercent >= 90 ? 'danger' : quotaPercent >= 75 ? 'warn' : 'normal'}
                                label={t(`本月 ${quotaPercent.toFixed(1)}%`, `Month ${quotaPercent.toFixed(1)}%`)}
                                size="sm"
                              />
                            ) : (
                              <div className="flex items-center gap-2.5 text-[12px] font-medium tabular-nums text-[var(--color-text)]">
                                <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                                  <ArrowDown aria-hidden="true" className="size-3 text-[var(--color-text-soft)]" />
                                  {net.rxMbps !== null ? `${net.rxMbps.toFixed(1)}M` : '—'}
                                </span>
                                <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                                  <ArrowUp aria-hidden="true" className="size-3 text-[var(--color-text-soft)]" />
                                  {net.txMbps !== null ? `${net.txMbps.toFixed(1)}M` : '—'}
                                </span>
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums text-[var(--color-text-soft)]">
                              <span className="truncate">
                                {t('今日', 'Day')} {formatBytes(todayTotalBytes)}
                              </span>
                              <span className="whitespace-nowrap">
                                {t('本月', 'Mon')} {formatBytes(monthTotalBytes)}
                              </span>
                            </div>
                          </>
                        ) : (
                          <p className="text-[11px] text-[var(--color-text-soft)]">
                            {t('挂载宿主机快照后展示吞吐与流量', 'Requires host snapshot')}
                          </p>
                        )}
                      </article>
                    </div>

                    {/* Desktop xl+ (>=1280px wide & >=680px tall): 2x2 Four-Quadrant 24h Rolling Trends filling exact remaining height */}
                    <div className="hidden min-h-[380px] flex-1 grid-cols-2 grid-rows-2 gap-3.5 [@media(min-width:1280px)_and_(min-height:680px)]:grid">
                      {/* Quadrant 1: Host Resources */}
                      <section className="flex min-h-0 flex-col rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
                          <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
                            {t('宿主机资源走势', 'Host resources')}
                          </h3>
                          <span className="text-[10px] tabular-nums text-[var(--color-text-soft)]">
                            {t('24h · 5m 采样', '24h · 5m')}
                          </span>
                        </div>
                        <TelemetrySparkline
                          points={data.history}
                          series={hostChart.series}
                          locale={locale}
                          maxY={hostChart.maxY}
                          unit={hostChart.unit}
                          precision={hostChart.precision}
                          compact
                          fillHeight
                        />
                      </section>

                      {/* Quadrant 2: Public Network Bandwidth */}
                      <section className="flex min-h-0 flex-col rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
                          <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
                            {t('公网吞吐走势', 'Public bandwidth')}
                          </h3>
                          <span className="text-[10px] tabular-nums text-[var(--color-text-soft)]">
                            {net
                              ? `${net.iface} · ${t('今日', 'Today')} ${formatBytes(todayTotalBytes)}`
                              : t('等待宿主机网卡采样', 'Host NIC pending')}
                          </span>
                        </div>
                        <TelemetrySparkline
                          points={data.history}
                          series={networkChart.series}
                          locale={locale}
                          maxY={networkChart.maxY}
                          unit={networkChart.unit}
                          precision={networkChart.precision}
                          compact
                          fillHeight
                          emptyLabel={t('挂载宿主机快照后展示 24h 公网入/出站吞吐', 'Requires host snapshot for 24h bandwidth')}
                        />
                      </section>

                      {/* Quadrant 3: Container Trends (inline switcher) */}
                      <section className="flex min-h-0 flex-col rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-1.5">
                          <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
                            {t('容器走势', 'Container trends')}
                          </h3>
                          {containerRoles.length > 0 && (
                            <div className="flex flex-wrap items-center gap-0.5">
                              {containerRoles.map((role) => (
                                <button
                                  key={role}
                                  type="button"
                                  onClick={() => setSelectedContainerRole(role)}
                                  className={`cursor-pointer rounded-full px-2 py-0.5 font-mono text-[10px] transition-colors ${
                                    activeContainerRole === role
                                      ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                                  }`}
                                >
                                  {role}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <TelemetrySparkline
                          points={data.history}
                          series={containerChart.series}
                          locale={locale}
                          maxY={containerChart.maxY}
                          unit={containerChart.unit}
                          precision={containerChart.precision}
                          compact
                          fillHeight
                          emptyLabel={t('启用 Docker 只读采样后展示各容器走势', 'Requires Docker telemetry snapshot')}
                        />
                      </section>

                      {/* Quadrant 4: Site Access & SSH Connections */}
                      <section className="flex min-h-0 flex-col rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]">
                        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
                          <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
                            {t('访问与连接统计', 'Access & SSH')}
                          </h3>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] tabular-nums text-[var(--color-text-soft)]">
                            {data.access && (
                              <span>
                                {t('今日', 'Today')} {data.access.todayPv} PV / {data.access.todayUv} UV
                                {' · '}
                                {t('累计', 'Tot')} {formatCompactNumber(data.access.totalPv)}
                              </span>
                            )}
                            {data.ssh && (
                              <span>
                                SSH :{data.ssh.port} {t('活跃', 'Act')} {data.ssh.activeConnections} · {t('今日', 'Day')} {data.ssh.todaySessions}
                              </span>
                            )}
                          </div>
                        </div>
                        <TelemetrySparkline
                          points={data.history}
                          series={accessChart.series}
                          locale={locale}
                          maxY={accessChart.maxY}
                          unit={accessChart.unit}
                          precision={accessChart.precision}
                          compact
                          fillHeight
                          emptyLabel={t('启用反代日志与 SSH 探针后展示有效 PV/UV 与活跃连接', 'Requires proxy access & SSH probes')}
                        />
                      </section>
                    </div>

                    {/* Compressed (<1280px wide OR <680px tall): Single-Chart Switcher Card filling remaining height */}
                    <section className="flex min-h-[240px] flex-1 flex-col rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)] [@media(min-width:1280px)_and_(min-height:680px)]:hidden">
                      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[12px] font-semibold text-[var(--color-text)]">
                          {t('24 小时滚动趋势', '24h rolling trend')}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setChartTarget('host')}
                            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                              chartTarget === 'host'
                                ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            {t('资源走势', 'Resources')}
                          </button>
                          {hasNetHistory && (
                            <button
                              type="button"
                              onClick={() => setChartTarget('network')}
                              className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                                chartTarget === 'network'
                                  ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                              }`}
                            >
                              {t('公网吞吐', 'Bandwidth')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setChartTarget('access')}
                            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                              chartTarget === 'access'
                                ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            {t('访问统计', 'Access')}
                          </button>
                          {containerRoles.map((role) => (
                            <button
                              key={role}
                              type="button"
                              onClick={() => setChartTarget(role)}
                              className={`cursor-pointer rounded-full px-2.5 py-0.5 font-mono text-[10px] transition-colors ${
                                chartTarget === role
                                  ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                              }`}
                            >
                              {role}
                            </button>
                          ))}
                        </div>
                      </div>

                      {chartTarget === 'access' && (data.access || data.ssh) && (
                        <div className="mb-2.5 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-[9px] bg-[var(--color-surface)] px-3 py-1.5 text-[11px] tabular-nums text-[var(--color-text-muted)]">
                          {data.access && (
                            <span>
                              {t('页面访问', 'Pages')}: {t('今日', 'Today')}{' '}
                              <strong className="font-medium text-[var(--color-text)]">{data.access.todayPv}</strong> PV /{' '}
                              <strong className="font-medium text-[var(--color-text)]">{data.access.todayUv}</strong> UV ·{' '}
                              {t('累计', 'Total')} {formatCompactNumber(data.access.totalPv)} PV / {formatCompactNumber(data.access.totalUv)} UV
                            </span>
                          )}
                          {data.ssh && (
                            <span>
                              SSH :{data.ssh.port}: {t('活跃', 'Active')}{' '}
                              <strong className="font-medium text-[var(--color-text)]">{data.ssh.activeConnections}</strong> ·{' '}
                              {t('今日', 'Today')} {data.ssh.todaySessions} · {t('累计', 'Total')} {formatCompactNumber(data.ssh.totalSessions)}
                            </span>
                          )}
                        </div>
                      )}

                      <TelemetrySparkline
                        points={data.history}
                        series={mobileChartConfig.series}
                        locale={locale}
                        maxY={mobileChartConfig.maxY}
                        unit={mobileChartConfig.unit}
                        precision={mobileChartConfig.precision}
                        fillHeight
                        emptyLabel={
                          chartTarget === 'access'
                            ? t('启用反代日志与 SSH 探针后展示有效 PV/UV 与活跃连接', 'Requires proxy access & SSH probes')
                            : undefined
                        }
                      />
                    </section>
                  </div>
                )}

                {/* SECTION 2: Services & Docker Containers */}
                {activeSection === 'services' && (
                  <div className="space-y-4">
                    {totalServicesCount === 0 ? (
                      <div className="space-y-3 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="font-medium text-[var(--color-text)]">
                            {t('宿主机服务与容器', 'Host services & containers')}
                          </span>
                          <span className="text-[11px] text-[var(--color-text-soft)]">
                            {t('本地降级态', 'Local fallback')}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-[var(--color-text-muted)]">
                          {t(
                            '当前未挂载宿主机快照，启用生产端 incept-monitor.service 后将自动呈现白名单内的 Docker 容器（如 app / sync-gateway / postgres / proxy）与 systemd 服务（如 NapCat）',
                            'Host snapshot not mounted. Once incept-monitor.service is active, allowlisted Docker containers and systemd services appear here automatically',
                          )}
                        </p>
                      </div>
                    ) : (
                      <section className="space-y-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
                        <div className="flex items-center justify-between text-[12px]">
                          <h3 className="font-semibold text-[var(--color-text)]">
                            {t('运行中服务', 'Monitored services')}
                          </h3>
                          <span className="text-[11px] tabular-nums text-[var(--color-text-muted)]">
                            {runningServicesCount} / {totalServicesCount} {t('在线', 'running')}
                          </span>
                        </div>

                        <div className="space-y-2.5">
                          {data.containers.map((container, idx) => {
                            const bad = container.state !== 'running' || container.health === 'unhealthy' || container.oomKilled;
                            return (
                              <div
                                key={container.name}
                                className="space-y-2 rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                                      {idx + 1}
                                    </span>
                                    <span className="font-mono text-[12px] font-medium text-[var(--color-text)]">
                                      {container.name}
                                    </span>
                                    <span className="rounded bg-[var(--surface-chip-bg)] px-1.5 py-0.5 text-[10px] text-[var(--color-text-soft)]">
                                      docker · {container.role}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 text-[11px]">
                                    {bad || container.health === 'starting' ? (
                                      <>
                                        <StatusBadge
                                          tone={statusTone(container.state)}
                                          label={statusLabel(container.state, locale)}
                                        />
                                        <StatusBadge
                                          tone={statusTone(container.health)}
                                          label={statusLabel(container.health, locale)}
                                        />
                                      </>
                                    ) : (
                                      <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
                                        <span
                                          aria-hidden="true"
                                          className="size-1.5 rounded-full bg-[var(--callout-tip-accent)]"
                                        />
                                        <span>{statusLabel(container.state, locale)}</span>
                                        {container.health === 'none' && (
                                          <span className="text-[10px] text-[var(--color-text-soft)]">
                                            · {statusLabel(container.health, locale)}
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_auto]">
                                  <HatchedMeterBar
                                    percent={container.memPercent ?? 0}
                                    severity={
                                      bad
                                        ? 'danger'
                                        : (container.memPercent ?? 0) >= 85
                                          ? 'warn'
                                          : 'normal'
                                    }
                                    label={
                                      container.memUsageBytes !== null
                                        ? `${formatBytes(container.memUsageBytes)}${
                                            container.memLimitBytes ? ` / ${formatBytes(container.memLimitBytes)}` : ''
                                          }`
                                        : '—'
                                    }
                                    size="sm"
                                  />
                                  <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--color-text-muted)]">
                                    <span>
                                      CPU {container.cpuPercent !== null ? `${container.cpuPercent.toFixed(1)}%` : '—'}
                                    </span>
                                    <span
                                      className={
                                        (container.restartCount ?? 0) > 0 || container.oomKilled
                                          ? 'font-medium text-[var(--callout-warning-accent)]'
                                          : ''
                                      }
                                    >
                                      {t('重启', 'Restarts')} {container.restartCount ?? '—'}
                                      {container.oomKilled ? ' · OOM' : ''}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}

                          {data.services.map((service, idx) => (
                            <div
                              key={service.name}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3 text-[12px]"
                            >
                              <div className="flex items-center gap-2">
                                <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                                  {data.containers.length + idx + 1}
                                </span>
                                <span className="font-medium text-[var(--color-text)]">{service.label}</span>
                                <span className="rounded bg-[var(--surface-chip-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-text-soft)]">
                                  systemd · {service.name}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--color-text-muted)]">
                                {service.memUsageBytes !== null && <span>{formatBytes(service.memUsageBytes)}</span>}
                                {service.restartCount !== null && (
                                  <span>
                                    {t('重启', 'Restarts')} {service.restartCount}
                                  </span>
                                )}
                                {service.state !== 'running' ? (
                                  <StatusBadge
                                    tone={statusTone(service.state)}
                                    label={statusLabel(service.state, locale)}
                                  />
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
                                    <span
                                      aria-hidden="true"
                                      className="size-1.5 rounded-full bg-[var(--callout-tip-accent)]"
                                    />
                                    <span>{statusLabel(service.state, locale)}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Always-live Runtime & PostgreSQL Row */}
                    <section className="rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
                      <div className="grid grid-cols-1 gap-3 text-[12px] sm:grid-cols-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--color-text-muted)]">
                            {t('应用进程', 'App process')} ({data.runtime.nodeVersion})
                          </span>
                          <span className="tabular-nums text-[var(--color-text)]">
                            RSS {formatBytes(data.runtime.processMemory.rssBytes)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--color-text-muted)]">
                            {data.database.postgresVersion ?? 'PostgreSQL'}
                          </span>
                          <span className={`tabular-nums ${statusTextClass(data.database.status)}`}>
                            {data.database.latencyMs !== null ? `${data.database.latencyMs}ms · ` : ''}
                            {formatBytes(data.database.databaseSizeBytes)}
                          </span>
                        </div>
                      </div>
                    </section>
                  </div>
                )}

                {/* SECTION 3: Sync & Backups */}
                {activeSection === 'sync' && (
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
                                <div
                                  key={job.id}
                                  className="flex items-center justify-between gap-2 py-1"
                                >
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

                    {/* Compact Present Data Files Strip (only shows existing files) */}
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
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
