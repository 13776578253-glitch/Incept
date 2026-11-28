import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@incept/db', () => ({ prisma: {} }));
vi.mock('@incept/dashboard/adapters/billing', () => ({
  readPublishedBilling: vi.fn(),
  readBillingPublication: vi.fn(),
}));

import { collectOpsOverview } from '../overview';

const NOW_MS = Date.parse('2026-11-28T12:00:00.000Z');

describe('collectOpsOverview', () => {
  it('returns healthy status when probes are within thresholds', async () => {
    const files: Record<string, string> = {
      '/sys/fs/cgroup/memory.current': String(400 * 1024 ** 2),
      '/sys/fs/cgroup/memory.max': String(960 * 1024 ** 2),
      '/sys/fs/cgroup/memory.stat': 'inactive_file 104857600\n',
      '/srv/incept/latest-backup-manifest.json': JSON.stringify({
        createdAt: '2026-11-28T03:02:00.000Z',
        image: 'incept-v4-release:20261128',
        files: [{ name: 'database.dump' }, { name: 'data.tar.gz' }],
      }),
      '/srv/incept/latest-offsite-receipt.json': JSON.stringify({
        version: 1,
        verifiedAt: '2026-11-28T03:10:00.000Z',
        backupCreatedAt: '2026-11-28T03:02:00.000Z',
        snapshotId: 'd5ef3171abcd1234',
      }),
      '/srv/incept/monitor/sync-proxy-504.json': JSON.stringify({
        version: 1,
        collectedAt: '2026-11-28T11:58:00.000Z',
        windowMinutes: 15,
        sync504Count: 0,
      }),
      '/srv/incept/monitor/state.json': JSON.stringify({
        status: 'ok',
        check: null,
        since: '2026-11-28T00:00:00.000Z',
      }),
      '/data/dashboard/snapshots.json': JSON.stringify({
        sync: { revision: 4527 },
        updatedAt: '2026-11-28T11:59:00.000Z',
      }),
    };

    const overview = await collectOpsOverview({
      nowMs: NOW_MS,
      env: {
        NODE_ENV: 'production',
        INCEPT_DATA_DIR: '/data',
        INCEPT_SYNC_ENABLED: '1',
        INCEPT_SYNC_REMOTE_ENABLED: '1',
        INCEPT_SYNC_READ_MODE: 'v2',
        INCEPT_SYNC_TRUSTED_MODE: '1',
        INCEPT_SYNC_DATABASE_FILE: '/data/sync/v4.db',
        INCEPT_DASHBOARD_CACHE_FILE: '/data/dashboard/snapshots.json',
        INCEPT_LAST_BACKUP_MANIFEST: '/srv/incept/latest-backup-manifest.json',
        INCEPT_LAST_OFFSITE_RECEIPT: '/srv/incept/latest-offsite-receipt.json',
        INCEPT_SYNC_504_SUMMARY_FILE: '/srv/incept/monitor/sync-proxy-504.json',
        INCEPT_MONITOR_STATE_FILE: '/srv/incept/monitor/state.json',
      },
      readText: async (target) => {
        if (target in files) return files[target];
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
      statFile: async (target) =>
        target === '/data/sync/v4.db' || target === '/data/dashboard/snapshots.json'
          ? { size: 1024 * 1024, mtimeMs: NOW_MS - 30_000 }
          : null,
      statfs: async () => ({ blocks: 10_000_000, bavail: 4_000_000, bsize: 4096 }),
      readLedgerRevision: () => 4527,
      probeDatabase: async () => ({
        status: 'ready',
        latencyMs: 3,
        postgresVersion: 'PostgreSQL 16.13',
        databaseSizeBytes: 12 * 1024 ** 2,
        counts: { activeSessions: 2, activeGrants: 1, agentDevices: 2, syncJobs24h: 10, failedSyncJobs24h: 0 },
      }),
      loadSyncRecords: async () => ({
        devices: [
          {
            id: 'dev-1',
            name: 'Windows Workstation',
            revokedAt: null,
            lastUsedAt: new Date(NOW_MS - 60_000),
            allowedSources: ['codex', 'claudeCode'],
          },
        ],
        recentJobs: [
          {
            id: 'job-1',
            deviceId: 'dev-1',
            status: 'completed',
            errorCode: null,
            dataRevision: BigInt(4527),
            createdAt: new Date(NOW_MS - 90_000),
            finishedAt: new Date(NOW_MS - 80_000),
            device: { name: 'Windows Workstation' },
          },
        ],
      }),
      readBilling: async () => ({
        readMode: 'owner',
        publicationMode: 'managed',
        status: 'ready',
        run: 'owner-r4520',
        revision: 4527,
        liveRevision: 4527,
        asOf: '2026-11-28T11:55:00.000Z',
        window30d: {
          estimatedCostUsd: '142.85',
          estimatedTokens: 980_000,
          unpricedTokens: 20_000,
          excludedTokens: 0,
          totalTokens: 1_000_000,
          coveragePercent: 98,
        },
      }),
    });

    expect(overview.overallStatus).toBe('healthy');
    expect(overview.alerts).toEqual([]);
    expect(overview.storage.diskStatus).toBe('ok');
    expect(overview.backupsAndProbes.localBackup.status).toBe('ok');
    expect(overview.backupsAndProbes.offsiteBackup.status).toBe('ok');
    expect(overview.backupsAndProbes.proxy504.status).toBe('ok');
    expect(overview.sync.snapshotLagRevisions).toBe(0);
    expect(overview.billing.window30d?.estimatedCostUsd).toBe('142.85');
  });

  it('escalates to critical when disk is critically low, DB is down, or sync 504 fires', async () => {
    const files: Record<string, string> = {
      '/srv/incept/latest-backup-manifest.json': JSON.stringify({
        createdAt: '2026-11-26T00:00:00.000Z',
      }),
      '/srv/incept/monitor/sync-proxy-504.json': JSON.stringify({
        version: 1,
        collectedAt: '2026-11-28T11:59:00.000Z',
        windowMinutes: 15,
        sync504Count: 3,
      }),
    };

    const overview = await collectOpsOverview({
      nowMs: NOW_MS,
      env: {
        NODE_ENV: 'production',
        INCEPT_DATA_DIR: '/data',
        INCEPT_LAST_BACKUP_MANIFEST: '/srv/incept/latest-backup-manifest.json',
        INCEPT_SYNC_504_SUMMARY_FILE: '/srv/incept/monitor/sync-proxy-504.json',
      },
      readText: async (target) => {
        if (target in files) return files[target];
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
      statFile: async () => null,
      // Free space < 2 GiB
      statfs: async () => ({ blocks: 10_000_000, bavail: 200_000, bsize: 4096 }),
      readLedgerRevision: () => null,
      probeDatabase: async () => ({
        status: 'unavailable',
        latencyMs: null,
        postgresVersion: null,
        databaseSizeBytes: null,
        counts: null,
      }),
      loadSyncRecords: async () => null,
      readBilling: async () => ({
        readMode: 'disabled',
        publicationMode: 'static',
        status: 'unconfigured',
        run: null,
        revision: null,
        liveRevision: null,
        asOf: null,
        window30d: null,
      }),
    });

    expect(overview.overallStatus).toBe('critical');
    expect(overview.alerts.map((a) => a.code)).toEqual(
      expect.arrayContaining(['DATABASE_UNAVAILABLE', 'DISK_SPACE_CRITICAL', 'LOCAL_BACKUP_OVERDUE', 'SYNC_PROXY_504']),
    );
    expect(overview.backupsAndProbes.offsiteBackup.status).toBe('unconfigured');
  });
});
