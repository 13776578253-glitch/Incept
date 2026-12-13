'use client';

import { ArrowDown, ArrowUp, Cpu, HardDrive, Network } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { OpsOwnerFullResponse } from '../types';
import { formatBytes, formatCompactNumber } from '../format';
import { HatchedMeterBar, statusTextClass } from './status-badge';
import { TelemetrySparkline, type SparklineSeries } from './telemetry-sparkline';

type ChartSpec = {
  series: SparklineSeries[];
  maxY: number;
  unit: string;
  precision: number;
};

function buildContainerChart(data: OpsOwnerFullResponse, role: string, locale: 'zh' | 'en'): ChartSpec {
  return {
    series: [
      {
        id: `c-mem-${role}`,
        label: `${role} ${locale === 'zh' ? '内存' : 'RAM'}`,
        color: 'var(--color-accent)',
        values: data.history.map((p) => p.containers[role]?.mem ?? null),
      },
      {
        id: `c-cpu-${role}`,
        label: `${role} CPU`,
        color: 'var(--callout-context-accent)',
        values: data.history.map((p) => p.containers[role]?.cpu ?? null),
      },
    ],
    maxY: 100,
    unit: '%',
    precision: 1,
  };
}

export function OpsResourcesSection({
  data,
  locale,
}: {
  data: OpsOwnerFullResponse;
  locale: 'zh' | 'en';
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [chartTarget, setChartTarget] = useState<string>('host');
  const [selectedContainerRole, setSelectedContainerRole] = useState<string>('');

  const containerRoles = useMemo(() => {
    const roles = new Set<string>();
    for (const c of data.containers) roles.add(c.role);
    for (const pt of data.history) {
      for (const role of Object.keys(pt.containers)) roles.add(role);
    }
    return [...roles];
  }, [data]);

  const hasNetHistory = useMemo(
    () => data.history.some((p) => p.netRxMbps !== null && p.netRxMbps !== undefined),
    [data],
  );

  const activeContainerRole =
    selectedContainerRole && containerRoles.includes(selectedContainerRole)
      ? selectedContainerRole
      : (containerRoles[0] ?? 'app');

  const hostChart = useMemo<ChartSpec>(
    () => ({
      series: [
        { id: 'mem', label: locale === 'zh' ? '内存' : 'RAM', color: 'var(--color-accent)', values: data.history.map((p) => p.hostMemPercent) },
        { id: 'cpu', label: 'CPU', color: 'var(--callout-context-accent)', values: data.history.map((p) => p.hostCpuPercent) },
        { id: 'disk', label: locale === 'zh' ? '磁盘剩余' : 'Disk free', color: 'var(--callout-tip-accent)', values: data.history.map((p) => p.hostDiskFreePercent) },
      ],
      maxY: 100,
      unit: '%',
      precision: 1,
    }),
    [data, locale],
  );

  const networkChart = useMemo<ChartSpec>(() => {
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

  const containerChart = useMemo(
    () => buildContainerChart(data, activeContainerRole, locale),
    [data, activeContainerRole, locale],
  );

  const accessChart = useMemo<ChartSpec>(() => {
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
    return buildContainerChart(data, chartTarget, locale);
  }, [chartTarget, hostChart, networkChart, accessChart, data, locale]);

  const memPercent = data.runtime.cgroupMemory
    ? (data.runtime.cgroupMemory.workingSetPercent ?? data.runtime.cgroupMemory.percent)
    : data.runtime.host.memUsedPercent;
  const memSeverity: 'normal' | 'warn' | 'danger' =
    memPercent >= 93 ? 'danger' : memPercent >= 85 ? 'warn' : 'normal';

  const diskUsedPercent =
    data.storage.diskFreePercent !== null && data.storage.diskFreePercent !== undefined
      ? Math.round((100 - data.storage.diskFreePercent) * 10) / 10
      : null;
  const diskSeverity: 'normal' | 'warn' | 'danger' =
    data.storage.diskStatus === 'critical'
      ? 'danger'
      : data.storage.diskStatus === 'warning'
        ? 'warn'
        : 'normal';

  const net = data.network ?? null;
  const monthTotalBytes = net ? net.monthRxBytes + net.monthTxBytes : 0;
  const todayTotalBytes = net ? net.todayRxBytes + net.todayTxBytes : 0;
  const quotaPercent =
    net?.monthlyQuotaBytes && net.monthlyQuotaBytes > 0
      ? Math.round((monthTotalBytes / net.monthlyQuotaBytes) * 1000) / 10
      : null;

  return (
    <div className="flex flex-col gap-3 sm:gap-3.5 md:min-h-0 md:flex-1 xl:gap-4">
      <div
        data-ops-kpi-grid=""
        className="grid shrink-0 grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4"
      >
        {/* CPU */}
        <article className="flex min-w-0 flex-col justify-between gap-2 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3 shadow-[var(--shadow-card-sm)] sm:gap-2.5 sm:p-3.5">
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
              <Cpu aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{t('CPU 与负载', 'CPU & load')}</span>
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--color-text-soft)]">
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
            <span className="shrink-0 whitespace-nowrap">{t('负载', 'Load')}</span>
            <span className="truncate font-mono text-[10px]">
              {data.runtime.host.loadAvg.map((v) => v.toFixed(2)).join(' / ')}
            </span>
          </div>
        </article>

        {/* Memory */}
        <article className="flex min-w-0 flex-col justify-between gap-2 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3 shadow-[var(--shadow-card-sm)] sm:gap-2.5 sm:p-3.5">
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="truncate font-medium text-[var(--color-text-muted)]">
              {data.runtime.cgroupMemory
                ? t('容器工作集', 'Container RAM')
                : t('内存与 Swap', 'Memory & Swap')}
            </span>
            <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-[var(--color-text)]">
              {memPercent.toFixed(1)}%
            </span>
          </div>
          <HatchedMeterBar percent={memPercent} severity={memSeverity} size="sm" />
          <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums text-[var(--color-text-soft)]">
            <span className="truncate">
              {t('可用', 'Avail')} {formatBytes(data.runtime.host.memAvailableBytes)}
            </span>
            <span className="shrink-0 whitespace-nowrap">Swap {formatBytes(data.runtime.host.swapUsedBytes)}</span>
          </div>
        </article>

        {/* Disk */}
        <article className="flex min-w-0 flex-col justify-between gap-2 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3 shadow-[var(--shadow-card-sm)] sm:gap-2.5 sm:p-3.5">
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
              <HardDrive aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{t('磁盘余量', 'Disk space')}</span>
            </span>
            <span className={`shrink-0 whitespace-nowrap font-medium tabular-nums ${statusTextClass(data.storage.diskStatus)}`}>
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
            <span className="shrink-0 whitespace-nowrap">
              {t('总', 'Tot')} {formatBytes(data.storage.diskTotalBytes)}
            </span>
          </div>
        </article>

        {/* Network Traffic & Bandwidth */}
        <article className="flex min-w-0 flex-col justify-between gap-2 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3 shadow-[var(--shadow-card-sm)] sm:gap-2.5 sm:p-3.5">
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
              <Network aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{t('公网流量', 'Network')}</span>
            </span>
            <span className="shrink-0 font-mono text-[10px] text-[var(--color-text-soft)]">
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
                <span className="shrink-0 whitespace-nowrap">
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

      {/* Desktop xl+ (>=1280px wide & >=680px tall): 2x2 Four-Quadrant 24h Rolling Trends */}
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

      {/* Compressed (<1280px wide OR <680px tall): Single-Chart Switcher Card */}
      <section
        data-ops-rolling-trend=""
        className="flex shrink-0 flex-col rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)] sm:p-4 md:min-h-[240px] md:flex-1 [@media(min-width:1280px)_and_(min-height:680px)]:hidden"
      >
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

        <div className="flex h-[196px] shrink-0 flex-col md:h-auto md:min-h-0 md:flex-1">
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
        </div>
      </section>
    </div>
  );
}
