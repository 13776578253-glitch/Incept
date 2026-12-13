// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpsHeaderTrigger } from '../ops-header-trigger';
import type { OpsOwnerFullResponse, OpsOwnerPopoverResponse, OpsProStatusResponse } from '../types';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/hooks/use-language', () => ({
  useLanguage: () => ({ language: 'zh' as const }),
}));

vi.mock('@/hooks/use-mounted', () => ({
  useMounted: () => true,
}));

const sampleOwnerFull: OpsOwnerFullResponse = {
  view: 'full',
  tier: 'owner',
  overallStatus: 'healthy',
  checkedAt: '2026-11-29T04:00:00.000Z',
  telemetrySource: 'host_snapshot',
  snapshotCollectedAt: '2026-11-29T03:58:00.000Z',
  snapshotAgeMinutes: 2,
  alerts: [],
  runtime: {
    nodeVersion: 'v24.15.0',
    platform: 'linux',
    arch: 'x64',
    hostname: 'incept-prod',
    environment: 'production',
    uptimeSeconds: 86400 * 3,
    processMemory: { rssBytes: 256 * 1024 ** 2, heapUsedBytes: 110 * 1024 ** 2, heapTotalBytes: 160 * 1024 ** 2 },
    host: {
      cpuCount: 2,
      loadAvg: [0.18, 0.14, 0.09],
      cpuUsagePercent: 11.2,
      memTotalBytes: 2048 * 1024 ** 2,
      memAvailableBytes: 1100 * 1024 ** 2,
      memUsedPercent: 46.3,
      swapTotalBytes: 4096 * 1024 ** 2,
      swapUsedBytes: 40 * 1024 ** 2,
    },
    cgroupMemory: {
      currentBytes: 380 * 1024 ** 2,
      maximumBytes: 960 * 1024 ** 2,
      percent: 39.6,
      workingSetBytes: 310 * 1024 ** 2,
      workingSetPercent: 32.3,
    },
  },
  database: {
    status: 'ready',
    latencyMs: 4,
    postgresVersion: 'PostgreSQL 16.13',
    databaseSizeBytes: 12 * 1024 ** 2,
    counts: { activeSessions: 2, activeGrants: 1, agentDevices: 1, syncJobs24h: 8, failedSyncJobs24h: 0 },
  },
  storage: {
    dataDirLabel: '/data',
    diskTotalBytes: 40 * 1024 ** 3,
    diskFreeBytes: 12 * 1024 ** 3,
    diskUsedBytes: 28 * 1024 ** 3,
    diskFreePercent: 30,
    diskStatus: 'ok',
    files: [{ key: 'v4_db', label: 'V4 Ledger (v4.db)', exists: true, sizeBytes: 230 * 1024 ** 2, updatedAt: '2026-11-29T03:55:00.000Z' }],
  },
  containersStatus: 'ok',
  containers: [
    {
      name: 'incept-app-1',
      role: 'app',
      state: 'running',
      health: 'healthy',
      restartCount: 0,
      oomKilled: false,
      startedAt: '2026-11-28T03:02:00.000Z',
      cpuPercent: 2.3,
      memUsageBytes: 320 * 1024 ** 2,
      memLimitBytes: 960 * 1024 ** 2,
      memPercent: 33.3,
    },
    {
      name: 'incept-proxy-1',
      role: 'proxy',
      state: 'running',
      health: 'none',
      restartCount: 0,
      oomKilled: false,
      startedAt: '2026-11-28T03:02:00.000Z',
      cpuPercent: 0.2,
      memUsageBytes: 24 * 1024 ** 2,
      memLimitBytes: 96 * 1024 ** 2,
      memPercent: 25.0,
    },
  ],
  services: [
    {
      kind: 'systemd',
      name: 'napcat.service',
      label: 'NapCat',
      state: 'running',
      subState: 'running',
      memUsageBytes: 128 * 1024 ** 2,
      restartCount: 0,
    },
  ],
  network: {
    iface: 'eth0',
    rxMbps: 2.4,
    txMbps: 1.1,
    dayKey: '2026-11-29',
    monthKey: '2026-11',
    todayRxBytes: 250 * 1024 ** 2,
    todayTxBytes: 80 * 1024 ** 2,
    monthRxBytes: 42 * 1024 ** 3,
    monthTxBytes: 18 * 1024 ** 3,
    monthlyQuotaBytes: 1000 * 1024 ** 3,
  },
  access: {
    dayKey: '2026-11-29',
    todayPv: 186,
    todayUv: 42,
    totalPv: 14920,
    totalUv: 3180,
    windowPv: 8,
    windowUv: 4,
  },
  ssh: {
    port: 22,
    dayKey: '2026-11-29',
    activeConnections: 1,
    windowSessions: 0,
    todaySessions: 3,
    totalSessions: 192,
    lastAcceptedAt: '2026-11-29T03:12:00.000Z',
  },
  backupsAndProbes: {
    localBackup: { status: 'ok', createdAt: '2026-11-29T03:02:00.000Z', ageMinutes: 58, imageTag: 'v20261128', filesCount: 4 },
    offsiteBackup: { status: 'ok', verifiedAt: '2026-11-29T03:06:00.000Z', backupCreatedAt: '2026-11-29T03:02:00.000Z', ageMinutes: 54, snapshotId: 'd5ef3171abcdef' },
    proxy504: { status: 'ok', collectedAt: '2026-11-29T03:58:00.000Z', windowMinutes: 15, sync504Count: 0 },
    monitorState: { status: 'ok', failingCheck: null },
  },
  sync: {
    enabled: true,
    remoteEnabled: true,
    readMode: 'v2',
    trustedMode: true,
    ledgerRevision: 4615,
    snapshotRevision: 4615,
    snapshotUpdatedAt: '2026-11-29T03:59:00.000Z',
    snapshotLagRevisions: 0,
    snapshotLagSeconds: 0,
    isolation: { actionableSessions: 0, totalBlockedTokens: 0, totalBlockedRecords: 0, earliestAffectedAt: null, affectedDevices: 0 },
    devices: { total: 1, active: 1, revoked: 0, rows: [] },
    recentJobs: [],
  },
  history: [
    { ts: '2026-11-29T03:53:00.000Z', hostCpuPercent: 10, hostMemPercent: 45, hostDiskFreePercent: 30, netRxMbps: 1.8, netTxMbps: 0.9, sitePv: 5, siteUv: 3, sshActive: 1, sshSessions: 0, containers: { app: { cpu: 2, mem: 33 } } },
    { ts: '2026-11-29T03:58:00.000Z', hostCpuPercent: 11.2, hostMemPercent: 46.3, hostDiskFreePercent: 30, netRxMbps: 2.4, netTxMbps: 1.1, sitePv: 8, siteUv: 4, sshActive: 1, sshSessions: 1, containers: { app: { cpu: 2.3, mem: 33.3 } } },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OpsHeaderTrigger', () => {
  it('renders compact hover tooltip pill for guests without heavy popover card or expand button', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          view: 'badge',
          tier: 'public',
          overallStatus: 'healthy',
          uptimeSeconds: 7200,
          checkedAt: '2026-11-29T04:00:00.000Z',
        }),
      }),
    );

    render(<OpsHeaderTrigger />);

    const trigger = await screen.findByRole('button', { name: '服务状态' });
    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.focus(trigger);

    await waitFor(() => {
      expect(screen.getByText('已在线 2小时 0分')).toBeTruthy();
    });
    expect(screen.queryByText('运行正常')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('展开详情')).toBeNull();
    expect(screen.queryByText('数据库')).toBeNull();
  });

  it('renders sanitized Pro popover with metrics and sync state but without expand button', async () => {
    const proPopover: OpsProStatusResponse = {
      view: 'popover',
      tier: 'pro',
      overallStatus: 'healthy',
      uptimeSeconds: 9000,
      checkedAt: '2026-11-29T04:00:00.000Z',
      metrics: { dbStatus: 'ready', dbLatencyMs: 5, memUsedPercent: 44.2, diskFreePercent: 31.5 },
      sync: { state: 'caught_up', updatedAt: '2026-11-29T03:59:00.000Z', activeDevices: 1 },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes('view=badge')
            ? { view: 'badge', tier: 'pro', overallStatus: 'healthy', checkedAt: '2026-11-29T04:00:00.000Z' }
            : proPopover,
      })),
    );

    render(<OpsHeaderTrigger />);
    fireEvent.click(screen.getByRole('button', { name: '服务状态与运维' }));

    await waitFor(() => {
      expect(screen.getByText('5ms')).toBeTruthy();
      expect(screen.getByText('44.2%')).toBeTruthy();
      expect(screen.getByText('已追齐')).toBeTruthy();
    });
    expect(screen.queryByText('展开详情')).toBeNull();
  });

  it('opens Owner popover and expands centered detail modal with 3 tabs', async () => {
    const ownerPopover: OpsOwnerPopoverResponse = {
      view: 'popover',
      tier: 'owner',
      overallStatus: 'healthy',
      uptimeSeconds: 86400 * 3,
      checkedAt: '2026-11-29T04:00:00.000Z',
      telemetrySource: 'host_snapshot',
      snapshotAgeMinutes: 2,
      alertCount: 0,
      topAlerts: [],
      metrics: { dbStatus: 'ready', dbLatencyMs: 4, cpuUsagePercent: 11.2, memUsedPercent: 32.3, diskFreePercent: 30, diskFreeBytes: 12 * 1024 ** 3 },
      containers: [{ role: 'app', name: 'incept-app-1', state: 'running', health: 'healthy', memPercent: 33.3, restartCount: 0 }],
      sync: { ledgerRevision: 4615, snapshotRevision: 4615, lagRevisions: 0, activeDevices: 1, actionableSessions: 0, blockedTokens: 0 },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => {
          if (url.includes('view=badge')) {
            return { view: 'badge', tier: 'owner', overallStatus: 'healthy', checkedAt: '2026-11-29T04:00:00.000Z' };
          }
          if (url.includes('view=full')) return sampleOwnerFull;
          return ownerPopover;
        },
      })),
    );

    render(<OpsHeaderTrigger />);
    fireEvent.click(screen.getByRole('button', { name: '服务状态与运维' }));

    const expandButton = await screen.findByRole('button', { name: '展开详情' });
    fireEvent.click(expandButton);

    await waitFor(() => {
      expect(screen.getByText('宿主机资源走势')).toBeTruthy();
      expect(screen.getByText('公网吞吐走势')).toBeTruthy();
      expect(screen.getByText('容器走势')).toBeTruthy();
      expect(screen.getByText('访问与连接统计')).toBeTruthy();
      expect(screen.getByText('24 小时滚动趋势')).toBeTruthy();
      expect(screen.getByRole('button', { name: '访问统计' })).toBeTruthy();
      expect(document.documentElement.style.overflow).toBe('hidden');
      expect(document.body.style.overflow).toBe('hidden');
    });

    fireEvent.click(screen.getByRole('tab', { name: /服务与容器/ }));
    expect(screen.getByText('incept-app-1')).toBeTruthy();
    expect(screen.getByText('NapCat')).toBeTruthy();
    expect(screen.getByText(/无健康检查/)).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.documentElement.style.overflow).toBe('');
    });
  });

  it('localizes active alert codes and details cleanly in Owner popover and modal', async () => {
    const staleAlert = {
      id: 'host-stale',
      severity: 'warning' as const,
      category: 'telemetry' as const,
      code: 'HOST_TELEMETRY_STALE',
      detail: 'Last host sample 28m ago',
    };
    const ownerPopover: OpsOwnerPopoverResponse = {
      view: 'popover',
      tier: 'owner',
      overallStatus: 'degraded',
      uptimeSeconds: 86400 * 3,
      checkedAt: '2026-11-29T04:00:00.000Z',
      telemetrySource: 'host_snapshot_stale',
      snapshotAgeMinutes: 28,
      alertCount: 1,
      topAlerts: [staleAlert],
      metrics: { dbStatus: 'ready', dbLatencyMs: 4, cpuUsagePercent: 11.2, memUsedPercent: 32.3, diskFreePercent: 30, diskFreeBytes: 12 * 1024 ** 3 },
      containers: [{ role: 'app', name: 'incept-app-1', state: 'running', health: 'healthy', memPercent: 33.3, restartCount: 0 }],
      sync: { ledgerRevision: 4615, snapshotRevision: 4615, lagRevisions: 0, activeDevices: 1, actionableSessions: 0, blockedTokens: 0 },
    };
    const ownerFullWithAlert: OpsOwnerFullResponse = {
      ...sampleOwnerFull,
      overallStatus: 'degraded',
      telemetrySource: 'host_snapshot_stale',
      snapshotAgeMinutes: 28,
      alerts: [staleAlert],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => {
          if (url.includes('view=badge')) {
            return { view: 'badge', tier: 'owner', overallStatus: 'degraded', checkedAt: '2026-11-29T04:00:00.000Z' };
          }
          if (url.includes('view=full')) return ownerFullWithAlert;
          return ownerPopover;
        },
      })),
    );

    render(<OpsHeaderTrigger />);
    fireEvent.click(screen.getByRole('button', { name: '服务状态与运维' }));

    await waitFor(() => {
      expect(screen.getAllByText('宿主机快照已过期').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('HOST_TELEMETRY_STALE')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '展开详情' }));
    await waitFor(() => {
      expect(screen.getByText('· 最后采样 28 分钟前')).toBeTruthy();
    });
    expect(screen.queryByText('HOST_TELEMETRY_STALE')).toBeNull();
    expect(screen.queryByText(/Last host sample/)).toBeNull();

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('h-[100dvh]');
    expect(dialog.className).toContain('w-full');
    expect(dialog.className).toContain('rounded-none');
    expect(dialog.className).toContain('md:rounded-[18px]');
    expect(dialog.parentElement?.className).toContain('p-0');
    expect(dialog.parentElement?.className).toContain('md:p-6');
    const kpiGrid = dialog.querySelector('[data-ops-kpi-grid]');
    expect(kpiGrid?.className).toContain('grid-cols-2');
    const trendCard = dialog.querySelector('[data-ops-rolling-trend]');
    expect(trendCard?.className).toContain('shrink-0');
    expect(trendCard?.className).toContain('md:flex-1');
    expect(trendCard?.className).not.toMatch(/(?:^|\s)flex-1(?:\s|$)/);
    const sidebar = dialog.querySelector('aside');
    expect(sidebar?.className).toContain('w-[216px]');
    const servicesTab = screen.getByRole('tab', { name: /服务与容器/ });
    expect(servicesTab.querySelector('.whitespace-nowrap')).not.toBeNull();
  });
});
