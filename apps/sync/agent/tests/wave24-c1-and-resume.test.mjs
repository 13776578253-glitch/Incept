import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, openSync, closeSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AgentState, buildCandidate, captureHome, ensureC1MigratedInPlace, resumeHeld, scopeKey } from '../dist/library.mjs';
import { fixtures as f } from './helpers.mjs';

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function createPreC1Db(dbPath, options = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA wal_autocheckpoint=0;
    CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE lineage(scope TEXT PRIMARY KEY, parent_json TEXT NOT NULL, signature TEXT NOT NULL, receipt_json TEXT NOT NULL);
    CREATE TABLE heads(scope TEXT PRIMARY KEY, parent_json TEXT NOT NULL, signature TEXT NOT NULL);
    CREATE TABLE lineage_tokens(scope TEXT PRIMARY KEY, token_total INTEGER NOT NULL);
    CREATE TABLE outbox(
      serial INTEGER PRIMARY KEY, batch TEXT NOT NULL UNIQUE, scope TEXT NOT NULL,
      header_json TEXT NOT NULL, proof_json TEXT NOT NULL, signature TEXT NOT NULL,
      state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_retry INTEGER NOT NULL DEFAULT 0,
      error TEXT, admitted INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE records(batch TEXT NOT NULL, position INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(batch, position));
    CREATE TABLE receipts(batch TEXT NOT NULL UNIQUE, json TEXT NOT NULL);
    CREATE TABLE commands(id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE remote_jobs(
      id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, state TEXT NOT NULL, cursor INTEGER,
      result_json TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_retry INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE session_isolations(
      id TEXT PRIMARY KEY, source TEXT NOT NULL, session_id TEXT NOT NULL, reason TEXT NOT NULL,
      detail_json TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
      occurrences INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE historical_seals(scope TEXT PRIMARY KEY, seal_json TEXT NOT NULL, created_at TEXT NOT NULL);
  `);
  db.prepare("INSERT INTO meta VALUES('paused', 'false')").run();
  db.prepare("INSERT INTO lineage VALUES('sc-1', '{\"header\":1}', 'sig-1', '{\"batchId\":\"b-1\"}')").run();
  db.prepare("INSERT INTO lineage_tokens VALUES('sc-1', 12345)").run();
  db.prepare("INSERT INTO heads VALUES('sc-2', '{\"header\":2}', 'sig-2')").run();
  db.prepare("INSERT INTO receipts(rowid, batch, json) VALUES(10, 'b-1', '{\"batchId\":\"b-1\",\"dataRevision\":1}')").run();
  db.prepare("INSERT INTO receipts(rowid, batch, json) VALUES(25, 'b-2', '{\"batchId\":\"b-2\",\"dataRevision\":2}')").run();
  db.prepare("INSERT INTO remote_jobs VALUES('job-1', 9999999999999, 'running', 10, NULL, 1, 0)").run();
  db.prepare("INSERT INTO outbox VALUES(1, 'b-sup', 'sc-1', '{}', '[]', 's', 'superseded', 0, 0, NULL, 1)").run();
  db.prepare("INSERT INTO records VALUES('b-sup', 0, '{\"stale\":true}')").run();
  db.prepare("INSERT INTO outbox VALUES(2, 'b-pend', 'sc-1', '{}', '[]', 's2', 'pending', 0, 0, NULL, 1)").run();
  db.prepare("INSERT INTO records VALUES('b-pend', 0, '{\"active\":true}')").run();

  if (options.leaveUncheckpointedWal) {
    // Write an additional WAL frame without checkpointing before closing/holding.
    db.prepare("INSERT INTO meta VALUES('walMarker', '\"present-in-wal\"')").run();
    db.prepare("INSERT INTO receipts(rowid, batch, json) VALUES(40, 'b-wal', '{\"batchId\":\"b-wal\",\"dataRevision\":3}')").run();
  }
  if (!options.keepOpen) {
    db.close();
    return null;
  }
  return db;
}

test('P0-03: readOnly status and allowMigration=false never migrate pre-C1 state.db or touch WAL', () => {
  const dir = makeTempDir('wave24-c1-readonly-');
  const dbPath = join(dir, 'state.db');
  try {
    createPreC1Db(dbPath, { leaveUncheckpointedWal: true });

    const ro = new AgentState(dir, { readOnly: true });
    try {
      const st = ro.status();
      assert.equal(st.confirmedScopes, 1);
      assert.equal(st.receiptCount, 3);
      assert.equal(ro.get('walMarker'), 'present-in-wal');
      assert.equal(ro.migration.migrated, false);
    } finally {
      ro.close();
    }

    // pause/resume style non-migrating control handle must preserve pre-C1 schema.
    const ctrl = new AgentState(dir, { allowMigration: false });
    try {
      ctrl.set('paused', true);
      assert.equal(ctrl.migration.migrated, false);
      assert.equal(ctrl.get('paused'), true);
      const hasLegacy = ctrl.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lineage'").get();
      const hasNew = ctrl.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scope_anchor'").get();
      assert.ok(hasLegacy);
      assert.equal(hasNew, undefined);
    } finally {
      ctrl.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P0-03: migration fails closed when old daemon holds write lock, when lockfile exists, or when rename fails, and preserves WAL + backup', () => {
  const dir = makeTempDir('wave24-c1-faults-');
  const dbPath = join(dir, 'state.db');
  let held = null;
  try {
    // 1. Old daemon holding an open write transaction -> must fail fast without touching state.db or WAL.
    held = createPreC1Db(dbPath, { leaveUncheckpointedWal: true, keepOpen: true });
    held.exec('BEGIN IMMEDIATE');
    assert.throws(() => ensureC1MigratedInPlace(dir, dbPath), /C1_MIGRATION_BUSY_STOP_AGENT/);
    held.exec('COMMIT');
    held.close();
    held = null;

    // 2. Concurrent lockfile -> must fail fast with C1_MIGRATION_IN_PROGRESS.
    const lockFile = `${dbPath}.c1.lock`;
    const fd = openSync(lockFile, 'wx');
    closeSync(fd);
    assert.throws(() => ensureC1MigratedInPlace(dir, dbPath), /C1_MIGRATION_IN_PROGRESS/);
    rmSync(lockFile, { force: true });

    // 3. Simulated Windows rename failure -> cleans temp files, preserves original DB + WAL + backup.
    assert.throws(
      () =>
        ensureC1MigratedInPlace(dir, dbPath, {
          rename: () => {
            throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
          },
        }),
      /EBUSY/,
    );
    const leftTmps = readdirSync(dir).filter(f => f.includes('.tmp'));
    assert.deepEqual(leftTmps, []);
    const baksAfterFail = readdirSync(dir).filter(f => f.startsWith('state.db.pre-c1-') && f.endsWith('.bak'));
    assert.equal(baksAfterFail.length, 1);

    // Original DB is still intact with uncheckpointed WAL marker.
    const checkPre = new AgentState(dir, { readOnly: true });
    try {
      assert.equal(checkPre.get('walMarker'), 'present-in-wal');
      assert.equal(checkPre.status().receiptCount, 3);
    } finally {
      checkPre.close();
    }

    // 4. Clean migration succeeds with contentDigest, preserves rowid->seq & remote_jobs.cursor, purges superseded records.
    const state = new AgentState(dir, { allowMigration: true });
    try {
      assert.equal(state.migration.migrated, true);
      assert.match(state.migration.contentDigest ?? '', /^[a-f0-9]{64}$/);
      assert.equal(state.migration.anchors, 2);
      assert.equal(state.migration.receipts, 3);
      assert.equal(state.migration.purgedSupersededRecords, 1);
      assert.equal(state.get('walMarker'), 'present-in-wal');
      assert.equal(state.confirmedTokenTotal('sc-1'), 12345);

      // Verify exact rowid -> seq mapping matches remote_jobs.cursor=10 -> consumes seq 25, 40 in order!
      const job = state.db.prepare("SELECT cursor FROM remote_jobs WHERE id='job-1'").get();
      assert.equal(Number(job.cursor), 10);
      const afterCursor = state.db.prepare('SELECT seq, batch FROM receipts WHERE seq>? ORDER BY seq').all(job.cursor);
      assert.deepEqual(
        afterCursor.map(r => [Number(r.seq), String(r.batch)]),
        [[25, 'b-2'], [40, 'b-wal']],
      );

      // Pending record preserved, superseded record purged.
      const remaining = state.db.prepare('SELECT batch FROM records').all().map(r => String(r.batch));
      assert.deepEqual(remaining, ['b-pend']);

      // Re-opening is idempotent.
      assert.ok(state.migration.backupPath && existsSync(state.migration.backupPath));
    } finally {
      state.close();
    }

    const second = new AgentState(dir, { allowMigration: true });
    try {
      assert.equal(second.migration.migrated, false);
    } finally {
      second.close();
    }
  } finally {
    held?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P1-06: resumeHeld shares recoveryRanges, autoReviewSessions, minObservedAtMs, collector, and AbortSignal', async () => {
  const dir = makeTempDir('wave24-resume-held-');
  const home = join(dir, 'home');
  const snap = join(dir, 'snap');
  const state = new AgentState(dir, { allowMigration: true });
  try {
    f.writePhase0Source(home, 'claudeCode', { session: 'sess-held-1', id: 'r1', at: f.PHASE0_AT });
    const realCaptured = await captureHome(home, snap, ['claudeCode'], []);
    const rawCapture = realCaptured.captures.find(c => c.sessionId === 'sess-held-1');
    assert.ok(rawCapture);

    const scope = {
      deviceId: '00000000-0000-4000-8000-000000000001',
      originId: f.hash(['origin', rawCapture.source, rawCapture.sessionId]),
      source: rawCapture.source,
      sessionId: rawCapture.sessionId,
    };
    const built = buildCandidate(rawCapture, scope, undefined, 'held-parent');
    const headHeader = built.header;
    const manifest = headHeader.manifest;
    const heldHeader = { ...headHeader, batchId: 'held-batch-1' };

    state.set('recoveryRanges', [{ source: 'codex', sessionId: 'other-codex', afterTimestampMs: 1_700_000_000_000 }]);
    state.db
      .prepare("INSERT INTO outbox(batch, scope, header_json, proof_json, signature, state, admitted) VALUES(?,?,?,?,?,'held',1)")
      .run('held-batch-1', scopeKey(scope.source, scope.sessionId), JSON.stringify(heldHeader), '[]', 'sig-held');

    const fakeHttp = {
      request: async () => ({
        scope,
        status: 'ready',
        headManifest: manifest.manifestHash,
        head: headHeader,
      }),
    };

    const config = {
      version: 1,
      endpoint: 'https://example.invalid',
      deviceId: scope.deviceId,
      home,
      allowedSources: ['claudeCode'],
      autoReviewSessions: ['auto-rev-1'],
      since: '2026-11-01T00:00:00.000Z',
    };

    let received = null;
    const controller = new AbortController();
    const fakeCollector = async (cHome, allowed, parents, signal, options) => {
      received = { home: cHome, allowed, parents, signal, options };
      return {
        captures: [rawCapture],
        issues: [],
      };
    };

    const res = await resumeHeld(state, fakeHttp, config, 'held-batch-1', {
      collector: fakeCollector,
      signal: controller.signal,
    });
    assert.equal(res.resumed, true);
    assert.ok(received);
    assert.deepEqual(received.allowed, ['claudeCode']);
    assert.equal(received.signal, controller.signal);
    assert.deepEqual(received.options.recoveryRanges, [{ source: 'codex', sessionId: 'other-codex', afterTimestampMs: 1_700_000_000_000 }]);
    assert.deepEqual(received.options.autoReviewSessions, ['auto-rev-1']);
    assert.equal(received.options.minObservedAtMs, Date.parse('2026-11-01T00:00:00.000Z'));

    // Also verify abort signal cancels cleanly without mutating state.
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    await assert.rejects(
      () =>
        resumeHeld(state, fakeHttp, config, 'held-batch-1', {
          collector: async (_h, _a, _p, sig) => {
            if (sig?.aborted) throw new Error('CAPTURE_STOPPED');
            return { captures: [], issues: [] };
          },
          signal: abortCtrl.signal,
        }),
      /REVIEW_BATCH_REQUIRED|CAPTURE_STOPPED/,
    );
  } finally {
    state.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
