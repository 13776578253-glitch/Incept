import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CompatibleSyncService } from '../sync/ledger';
import { SyncExecutor } from '../sync/executor';
import { hash } from '../adapters/local/imports/identity';
import { fromEvents } from './phase1/fixtures';

let home: string;
let database: string;
let cacheFile: string;
const executors: SyncExecutor[] = [];

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function seedCommittedLedger(dbPath: string) {
  const service = new CompatibleSyncService(dbPath);
  try {
    const scope = {
      deviceId: '00000000-0000-4000-8000-0000000000aa',
      source: 'codex' as const,
      sessionId: 'write-stop-session-1',
      originId: 'write-stop-origin-1',
    };
    const owner = { role: 'owner' as const, subject: 'owner', reason: 'write-stop lifecycle seed' };
    const device = { role: 'device' as const, deviceId: scope.deviceId };
    service.register(scope, 'Write-stop device', owner);

    const candidate = fromEvents(
      [
        {
          eventId: hash('write-stop-event-1'),
          source: scope.source,
          sessionId: scope.sessionId,
          timestampMs: Date.parse('2026-10-19T15:30:00Z'),
          modelName: 'gpt-5.4',
          projectKey: 'proj-write-stop',
          projectName: 'Write Stop Project',
          inputTokens: 1_200,
          outputTokens: 300,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          reasoningTokens: 0,
        },
      ],
      scope,
      undefined,
      'write-stop-batch-1',
    );

    service.begin(candidate.header, device);
    service.stage(scope.deviceId, candidate.header.batchId, 0, candidate.records, device);
    const committed = service.commit(scope.deviceId, candidate.header.batchId, device);
    expect(committed.status).toBe('committed');
  } finally {
    service.close();
  }
  // Checkpoint WAL cleanly so we can hash the quiesced V2 ledger file before write-stop.
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');
  } finally {
    db.close();
  }
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'wave24-write-stop-'));
  database = join(home, 'v4.db');
  cacheFile = join(home, 'dashboard-snapshots.json');
  seedCommittedLedger(database);

  vi.stubEnv('INCEPT_SYNC_ENABLED', '0');
  vi.stubEnv('INCEPT_SYNC_REMOTE_ENABLED', '0');
  vi.stubEnv('INCEPT_SYNC_TRUSTED_MODE', '1');
  vi.stubEnv('INCEPT_SYNC_READ_MODE', 'v2');
  vi.stubEnv('INCEPT_SYNC_DATABASE_FILE', database);
  vi.stubEnv('INCEPT_DASHBOARD_HOME', home);
  vi.stubEnv('INCEPT_DASHBOARD_CACHE_FILE', cacheFile);
  vi.stubEnv('INCEPT_DASHBOARD_OVERRIDES_FILE', join(home, 'overrides.json'));
});

afterEach(async () => {
  for (const executor of executors.splice(0)) {
    await executor.close();
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

describe('Wave 2.4 P1-03: read-only write-stop lifecycle', () => {
  it('blocks all write/maintenance ops while regenerating snapshots across cold start and UTC+8 midnight with zero DB writes', async () => {
    const dbHashBefore = sha256(database);
    const executor = new SyncExecutor(database, { trusted: true, readOnly: true });
    executors.push(executor);

    const owner = { role: 'owner' as const, subject: 'owner', reason: 'write-stop check' };
    await expect(executor.execute({ op: 'capacity', actor: owner })).rejects.toThrow('SYNC_READ_ONLY');
    await expect(executor.execute({ op: 'maintain', actor: owner })).rejects.toThrow('SYNC_READ_ONLY');

    const cache = await import('../adapters/runtime/snapshot-store');
    cache.configureTrustedDashboardExecutor(executor);

    // 1. Cold start with no snapshot cache file: read-only projection lane regenerates cleanly.
    let now = Date.parse('2026-10-19T15:59:58Z'); // 23:59:58 UTC+8
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    expect(existsSync(cacheFile)).toBe(false);

    const { loadDashboardView } = await import('../usage/publication');
    const { dashboardUsageGet } = await import('../next/usage-route');

    const ssrDay1 = await loadDashboardView({ range: 'all', role: 'guest', waitForFresh: false });
    expect(ssrDay1.data.totals.totalTokens).toBe(1_500);
    expect(ssrDay1.data.dateRange.to).toBe('2026-10-19');
    expect(existsSync(cacheFile)).toBe(true);

    const apiDay1 = await dashboardUsageGet(new Request('http://localhost/api/dashboard/usage?range=all'));
    expect(apiDay1.status).toBe(200);
    const apiBody1 = await apiDay1.json();
    expect(apiBody1.totals.totalTokens).toBe(1_500);
    expect(apiBody1.dateRange.to).toBe('2026-10-19');

    // 2. Cross UTC+8 midnight boundary: snapshots regenerate for the new day without enabling writes.
    now = Date.parse('2026-10-19T16:00:05Z'); // 00:00:05 UTC+8 -> 2026-10-20
    const refreshed = await cache.readDashboardSnapshot('all', { waitForFresh: true });
    expect(refreshed?.dateRange.to).toBe('2026-10-20');
    expect(refreshed?.totals.totalTokens).toBe(1_500);
    expect(refreshed?.sync?.dataRevision).toBe(1);

    // 3. Delete snapshot cache (simulating cold restart after cache loss): regenerates again cleanly.
    rmSync(cacheFile, { force: true });
    const afterCacheLoss = await cache.readDashboardSnapshot('30d', { waitForFresh: true });
    expect(afterCacheLoss?.dateRange.to).toBe('2026-10-20');
    expect(afterCacheLoss?.totals.totalTokens).toBe(1_500);

    // 4. Verify ZERO writes happened to the V2 SQLite ledger throughout write-stop.
    await executor.close();
    expect(existsSync(database + '-wal')).toBe(false);
    expect(sha256(database)).toBe(dbHashBefore);
  });
});
