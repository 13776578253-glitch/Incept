// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpsHeaderTrigger } from '../ops-header-trigger';
import type { OpsOwnerFullResponse, OpsOwnerPopoverResponse, OpsProStatusResponse, OpsPublicStatusResponse } from '../types';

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
    { ts: '2026-11-29T03:53:00.000Z', hostCpuPercent: 10, hostMemPercent: 45, hostDiskFreePercent: 30, containers: { app: { cpu: 2, mem: 33 } } },
    { ts: '2026-11-29T03:58:00.000Z', hostCpuPercent: 11.2, hostMemPercent: 46.3, hostDiskFreePercent: 30, containers: { app: { cpu: 2.3, mem: 33.3 } } },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OpsHeaderTrigger', () => {
  it('renders public-only popover for guests without expand button', async () => {
    const publicPopover: OpsPublicStatusResponse = {
      view: 'popover',
      tier: 'public',
      overallStatus: 'healthy',
      uptimeSeconds: 7200,
      checkedAt: '2026-11-29T04:00:00.000Z',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes('view=badge')
            ? { view: 'badge', tier: 'public', overallStatus: 'healthy', checkedAt: '2026-11-29T04:00:00.000Z' }
            : publicPopover,
      })),
    );

    render(<OpsHeaderTrigger />);
    fireEvent.click(screen.getByRole('button', { name: '服务状态与运维' }));

    await waitFor(() => {
      expect(screen.getByText('运行正常')).toBeTruthy();
      expect(screen.getByText('2小时 0分')).toBeTruthy();
    });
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
      metrics: { dbStatus: 'ready', dbLatencyMs: 4, memUsedPercent: 32.3, diskFreePercent: 30, diskFreeBytes: 12 * 1024 ** 3 },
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

    await waitFor(() => {
      expect(screen.getByText('展开详情')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('展开详情'));

    await waitFor(() => {
      expect(screen.getByText('服务器与同步运维')).toBeTruthy();
      expect(screen.getByText('24 小时滚动资源趋势（5 分钟采样 / 288 点）')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: /容器与备份/ }));
    expect(screen.getByText('incept-app-1')).toBeTruthy();
    expect(screen.getByText('无健康检查')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByText('服务器与同步运维')).toBeNull();
    });
  });
});
