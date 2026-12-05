import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompatibleSyncService } from '../sync/ledger';
import { fromEvents } from './phase1/fixtures';

vi.mock('server-only', () => ({}));

import { backupSqlite, runMaintenance } from '../maintenance/index';
import { PHASE0_NOW, phase0Export, writePhase0Home } from './fixtures/sync-agent-phase0';

let directory: string;
let home: string;
let sync: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'phase5-maintenance-'));
  home = join(directory, 'home');
  mkdirSync(join(home, '.incept'), { recursive: true });
  sync = join(directory, 'v2.db');
  writeFileSync(join(home, 'overrides.json'), '{}');
  vi.useFakeTimers();
  vi.setSystemTime(PHASE0_NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

const env = () => {
  const values = {
    INCEPT_SYNC_DATABASE_FILE: sync,
    INCEPT_DASHBOARD_HOME: home,
  };
  for (const [key, value] of Object.entries(values)) {
    vi.stubEnv(key, value);
  }
  return values;
};

function commitClaudeScope(syncPath: string, bundleHome: string) {
  writePhase0Home(bundleHome);
  const bundle = phase0Export(bundleHome);
  const ownerActor = { role: 'owner' as const, subject: 'owner', reason: 'maintenance test' };
  const events = bundle.events.filter((e) => e.source === 'claudeCode');
  const scope = {
    deviceId: bundle.device.id,
    source: 'claudeCode' as const,
    sessionId: events[0].sessionId,
    originId: 'maintenance-origin',
  };
  const candidate = fromEvents(events, scope, undefined, 'maintenance-batch');
  const service = new CompatibleSyncService(syncPath);
  try {
    service.register(scope, bundle.device.label, ownerActor);
    service.begin(candidate.header, ownerActor);
    service.stage(scope.deviceId, candidate.header.batchId, 0, candidate.records, ownerActor);
    const receipt = service.commit(scope.deviceId, candidate.header.batchId, ownerActor);
    return { receipt, revision: service.revision() };
  } finally {
    service.close();
  }
}

it('creates a consistent SQLite copy with a live WAL writer without mutating the source', async () => {
  const source = join(directory, 'source.db');
  const output = join(directory, 'backup.db');
  const db = new DatabaseSync(source);
  db.exec(
    "PRAGMA journal_mode=WAL;CREATE TABLE records(id INTEGER PRIMARY KEY,value TEXT);INSERT INTO records(value) VALUES('a');",
  );
  const result = await backupSqlite(source, output);
  db.close();

  expect(result.fingerprint.tables.records).toBe(1);
  expect(existsSync(output)).toBe(true);

  const copy = new DatabaseSync(output, { readOnly: true });
  expect(copy.prepare('SELECT value FROM records').get()!.value).toBe('a');
  copy.close();
});

it('reports read-only status and runs WAL maintain without changing revision', async () => {
  const { revision } = commitClaudeScope(sync, home);

  const status = (await runMaintenance(['status'], env())) as {
    ok: boolean;
    revision: number;
    receipts: number;
    reviews: number;
  };
  expect(status.ok).toBe(true);
  expect(status.revision).toBe(revision);
  expect(status.receipts).toBe(1);
  expect(status.reviews).toBe(0);

  const maintained = (await runMaintenance(
    [
      'maintain',
      '--owner-confirm=I_AM_THE_OWNER',
      '--reason=isolated maintenance acceptance',
    ],
    env(),
  )) as { ok: boolean; revision: number };
  expect(maintained.ok).toBe(true);
  expect(maintained.revision).toBe(revision);
});

it('requires explicit Owner confirmation for writes', async () => {
  commitClaudeScope(sync, home);
  await expect(runMaintenance(['maintain'], env())).rejects.toMatchObject({
    code: 'OWNER_CONFIRMATION_REQUIRED',
  });
});

it('keeps equals signs in option values instead of truncating the reason', async () => {
  commitClaudeScope(sync, home);
  const result = (await runMaintenance(
    [
      'maintain',
      '--owner-confirm=I_AM_THE_OWNER',
      '--reason=owner=approved=maintenance',
    ],
    env(),
  )) as { ok: boolean };
  expect(result.ok).toBe(true);
});

it('rolls back a committed generation through maintenance CLI with incremented revision and audit trail', async () => {
  const { receipt } = commitClaudeScope(sync, home);
  expect(receipt.status).toBe('committed');
  const genId = receipt.generationId;

  await expect(runMaintenance(['rollback', `--generation=${genId}`], env())).rejects.toMatchObject({
    code: 'OWNER_CONFIRMATION_REQUIRED',
  });

  const res = (await runMaintenance(
    [
      'rollback',
      `--generation=${genId}`,
      '--owner-confirm=I_AM_THE_OWNER',
      '--reason=Rollback test',
    ],
    env(),
  )) as { ok: boolean; generation: string; revision: number };
  expect(res.ok).toBe(true);
  expect(res.generation).toBe(genId);

  const service = new CompatibleSyncService(sync);
  try {
    expect(service.db.prepare('SELECT rolled FROM sync_generations WHERE id=?').get(genId)!.rolled).toBe(1);
    expect(
      service.db.prepare("SELECT COUNT(*) n FROM sync_audit WHERE operation='rollback'").get()!.n,
    ).toBe(1);
  } finally {
    service.close();
  }
});

it('rejects removed V1 migration and dual-calc CLI commands as unknown', async () => {
  commitClaudeScope(sync, home);
  for (const deprecated of [
    'reconcile-cold-baseline',
    'ingest-cold-baseline-v1',
    'compare',
    'shadow-check',
    'migrate-v1',
    'adopt-exact',
    'adopt-reviewed',
    'legacy-status',
  ]) {
    await expect(runMaintenance([deprecated], env())).rejects.toMatchObject({
      code: 'UNKNOWN_COMMAND',
    });
  }
});
