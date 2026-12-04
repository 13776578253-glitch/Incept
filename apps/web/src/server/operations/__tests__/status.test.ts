import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@incept/db', () => ({ prisma: {} }));

import { buildOpsStatusResponse, collectOwnerOpsFull } from '../status';
import type { HostTelemetryReadResult } from '../host-telemetry';

const NOW_MS = Date.parse('2026-11-29T04:00:00.000Z');

function makeFreshHostSnapshot(overrides?: Partial<NonNullable<HostTelemetryReadResult['data']>>): HostTelemetryReadResult {
  return {
    state: 'ok',
    ageMinutes: 2,
    data: {
      version: 1,
      collectedAt: '2026-11-29T03:58:00.000Z',
      intervalSeconds: 300,
      host: {
        cpuCount: 2,
        loadAvg: [0.22, 0.16, 0.11],
        cpuUsagePercent: 12.5,
        memTotalBytes: 2048 * 1024 ** 2,
        memAvailableBytes: 1100 * 1024 ** 2,
        memUsedPercent: 46.3,
        swapTotalBytes: 4096 * 1024 ** 2,
        swapUsedBytes: 54 * 1024 ** 2,
        diskTotalBytes: 40 * 1024 ** 3,
        diskFreeBytes: 12 * 1024 ** 3,
        diskFreePercent: 30.0,
      },
      containersStatus: 'ok',
      containersCollectedAt: '2026-11-29T03:58:00.000Z',
      containers: [
        {
          name: 'incept-app-1',
          role: 'app',
          state: 'running',
          health: 'healthy',
          restartCount: 0,
          oomKilled: false,
          startedAt: '2026-11-28T03:02:00.000Z',
          cpuPercent: 2.1,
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
          memUsageBytes: 28 * 1024 ** 2,
          memLimitBytes: 96 * 1024 ** 2,
          memPercent: 29.2,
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
        rxMbps: 1.4,
        txMbps: 0.6,
        dayKey: '2026-11-29',
        monthKey: '2026-11',
        todayRxBytes: 120 * 1024 ** 2,
        todayTxBytes: 40 * 1024 ** 2,
        monthRxBytes: 40 * 1024 ** 3,
        monthTxBytes: 12 * 1024 ** 3,
        monthlyQuotaBytes: 1000 * 1024 ** 3,
      },
      access: {
        dayKey: '2026-11-29',
        todayPv: 142,
        todayUv: 38,
        totalPv: 12840,
        totalUv: 2910,
        windowPv: 6,
        windowUv: 3,
      },
      ssh: {
        port: 22,
        dayKey: '2026-11-29',
        activeConnections: 1,
        windowSessions: 0,
        todaySessions: 4,
        totalSessions: 215,
        lastAcceptedAt: '2026-11-29T03:12:00.000Z',
      },
      probes: {
        healthy: true,
        failingCheck: null,
        localBackup: {
          status: 'ok',
          createdAt: '2026-11-29T03:02:00.000Z',
          ageMinutes: 58,
          imageTag: 'incept-v4-release:20261128',
          filesCount: 4,
        },
        offsiteBackup: {
          status: 'ok',
          verifiedAt: '2026-11-29T03:06:00.000Z',
          backupCreatedAt: '2026-11-29T03:02:00.000Z',
          ageMinutes: 54,
          snapshotId: 'd5ef3171abcdef12',
        },
        proxy504: {
          status: 'ok',
          collectedAt: '2026-11-29T03:58:00.000Z',
          windowMinutes: 15,
          sync504Count: 0,
        },
        snapshotLag: { ledgerRevision: 4615, snapshotRevision: 4615, lagRevisions: 0, lagSeconds: 0 },
        isolation: { actionableSessions: 0, totalBlockedTokens: 0 },
      },
      history: [
        {
          ts: '2026-11-29T03:53:00.000Z',
          hostCpuPercent: 10.1,
          hostMemPercent: 45.0,
          hostDiskFreePercent: 30.1,
          containers: { app: { cpu: 1.8, mem: 32.5 } },
        },
        {
          ts: '2026-11-29T03:58:00.000Z',
          hostCpuPercent: 12.5,
          hostMemPercent: 46.3,
          hostDiskFreePercent: 30.0,
          containers: { app: { cpu: 2.1, mem: 33.3 } },
        },
      ],
      ...overrides,
    },
  };
}

function makeDeps(snapshot: HostTelemetryReadResult = makeFreshHostSnapshot()) {
  return {
    nowMs: NOW_MS,
    env: {
      NODE_ENV: 'production' as const,
      INCEPT_DATA_DIR: '/data',
      INCEPT_SYNC_ENABLED: '1',
      INCEPT_SYNC_DATABASE_FILE: '/data/dashboard/sync-v4.db',
    },
    readText: async () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
    statFile: async () => null,
    statfs: async () => ({ blocks: 10_000_000, bavail: 3_000_000, bsize: 4096 }),
    readLedgerRevision: () => 4615,
    readHostSnapshot: async () => snapshot,
    probeDatabaseLight: async () => ({ status: 'ready' as const, latencyMs: 3 }),
    probeDatabaseFull: async () => ({
      status: 'ready' as const,
      latencyMs: 3,
      postgresVersion: 'PostgreSQL 16.13',
      databaseSizeBytes: 12 * 1024 ** 2,
      counts: { activeSessions: 2, activeGrants: 1, agentDevices: 1, syncJobs24h: 6, failedSyncJobs24h: 0 },
    }),
    loadSyncRecords: async () => ({
      devices: [
        {
          id: 'dev-secret-uuid',
          name: 'Private Desktop',
          revokedAt: null,
          lastUsedAt: new Date(NOW_MS - 60_000),
          allowedSources: ['codex'],
        },
      ],
      recentJobs: [],
    }),
  };
}

describe('three-tier operations status projection', () => {
  it('clamps guest requests (even view=full) to strictly public fields', async () => {
    const res = await buildOpsStatusResponse({ role: 'guest', view: 'full', deps: makeDeps() });
    expect(res.tier).toBe('public');
    expect(Object.keys(res).sort()).toEqual(['checkedAt', 'overallStatus', 'tier', 'uptimeSeconds', 'view']);
    expect(res.overallStatus).toBe('healthy');
  });

  it('clamps pro requests (even view=full) to sanitized metrics without hostnames, containers, or device IDs', async () => {
    const res = await buildOpsStatusResponse({ role: 'pro', view: 'full', deps: makeDeps() });
    expect(res.tier).toBe('pro');
    expect(res.view).toBe('popover');
    if (res.tier !== 'pro' || res.view !== 'popover') throw new Error('Expected pro');
    expect(res.metrics.dbStatus).toBe('ready');
    expect(res.metrics.dbLatencyMs).toBe(3);
    expect(res.metrics.diskFreePercent).toBe(30);
    expect(res.sync.state).toBe('caught_up');
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('incept-app-1');
    expect(serialized).not.toContain('dev-secret-uuid');
    expect(serialized).not.toContain('Private Desktop');
    expect(serialized).not.toContain('todayPv');
    expect(serialized).not.toContain('activeConnections');
  });

  it('returns owner popover quick glance and owner full modal telemetry with stale/container alerts', async () => {
    const popover = await buildOpsStatusResponse({ role: 'owner', view: 'popover', deps: makeDeps() });
    expect(popover.tier).toBe('owner');
    expect(popover.view).toBe('popover');
    if (popover.tier === 'owner' && popover.view === 'popover') {
      expect(popover.containers).toHaveLength(2);
      expect(popover.sync.ledgerRevision).toBe(4615);
    }

    const staleSnapshot = makeFreshHostSnapshot({
      containers: [
        {
          name: 'incept-postgres-1',
          role: 'postgres',
          state: 'exited',
          health: 'unhealthy',
          restartCount: 3,
          oomKilled: true,
          startedAt: null,
          cpuPercent: null,
          memUsageBytes: null,
          memLimitBytes: 384 * 1024 ** 2,
          memPercent: null,
        },
      ],
    });
    const staleResult: HostTelemetryReadResult = { state: 'stale', ageMinutes: 25, data: staleSnapshot.data! };

    const full = await collectOwnerOpsFull(makeDeps(staleResult));
    expect(full.telemetrySource).toBe('host_snapshot_stale');
    expect(full.overallStatus).toBe('critical');
    expect(full.alerts.map((a) => a.code)).toEqual(
      expect.arrayContaining(['HOST_TELEMETRY_STALE', 'CONTAINER_NOT_RUNNING']),
    );
    expect(full.access?.todayPv).toBe(142);
    expect(full.ssh?.activeConnections).toBe(1);
    expect(full.history).toHaveLength(2);
  });

  it('gracefully falls back to local sampling when host snapshot is missing', async () => {
    const full = await collectOwnerOpsFull(makeDeps({ state: 'missing', ageMinutes: null, data: null }));
    expect(full.telemetrySource).toBe('local_fallback');
    expect(full.containersStatus).toBe('unconfigured');
    expect(full.containers).toEqual([]);
    expect(full.history.length).toBeGreaterThanOrEqual(1);
  });
});
