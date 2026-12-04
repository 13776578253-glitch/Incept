import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  AgentHttp,
  AgentState,
  SyncEngine,
  buildCandidate,
  captureHome,
  reconcileHeadLag,
  resumeHeld,
  scopeKey,
} from '../dist/library.mjs';
import { fixtures as f } from './helpers.mjs';

const deviceId = '00000000-0000-4000-8000-000000000022';
const token = `isync_${'a'.repeat(43)}`;
const actor = { role: 'device', deviceId };

function scopeOf(capture) {
  return {
    deviceId,
    source: capture.source,
    sessionId: capture.sessionId,
    originId: f.hash(['incept-origin/1', capture.source, capture.sessionId]),
  };
}

async function sandbox(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'incept-wave22b-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function scan(home, dir, allowed = ['claudeCode'], parents = [], options = {}) {
  const snapshot = join(dir, `snap-${randomUUID()}`);
  try {
    return await captureHome(home, snapshot, allowed, parents, options);
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

function startLoopbackServer(handler) {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => {
        body += chunk.toString();
      });
      req.on('end', async () => {
        try {
          const parsed = body ? JSON.parse(body) : undefined;
          const reply = await handler(req.method ?? 'GET', req.url ?? '/', parsed);
          res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(reply.body));
        } catch (err) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: String(err) }));
        }
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        endpoint: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(done => server.close(() => done())),
      });
    });
  });
}

test('Bug 1 (loopback): HTTP 409 classifies batch review, admission review, and explicit lineage conflict accurately', () =>
  sandbox(async dir => {
    const home = join(dir, 'home');
    f.writePhase0Source(home, 'claudeCode', { session: 's-review', id: 'r1', at: f.PHASE0_AT });
    f.writePhase0Source(home, 'claudeCode', { session: 's-admit', id: 'r2', at: f.PHASE0_AT + 1000 });
    f.writePhase0Source(home, 'claudeCode', { session: 's-conflict', id: 'r3', at: f.PHASE0_AT + 2000 });

    const captured = await scan(home, dir, ['claudeCode']);
    const cReview = captured.captures.find(c => c.sessionId === 's-review');
    const cAdmit = captured.captures.find(c => c.sessionId === 's-admit');
    const cConflict = captured.captures.find(c => c.sessionId === 's-conflict');
    assert(cReview && cAdmit && cConflict);

    const candReview = buildCandidate(cReview, scopeOf(cReview), undefined, 'b-review');
    const candAdmit = buildCandidate(cAdmit, scopeOf(cAdmit), undefined, 'b-admit');
    const candConflict = buildCandidate(cConflict, scopeOf(cConflict), undefined, 'b-conflict');

    const reviewReceipt = {
      batchId: 'b-review',
      payloadHash: f.hash(candReview.header),
      generationId: candReview.header.manifest.generationId,
      manifestHash: candReview.header.manifest.manifestHash,
      dataRevision: 10,
      status: 'review-required',
      outcome: 'conflict',
      code: 'PREFIX_LOST',
    };

    const server = await startLoopbackServer((method, url, body) => {
      const path = url.replace('/api/dashboard/sync', '');
      if (path === '/scopes/resolve' && method === 'POST') {
        if (body.sessionId === 's-admit') {
          return {
            status: 409,
            body: {
              scope: candAdmit.header.manifest.scope,
              status: 'review-required',
              code: 'V1_ADOPTION_REVIEW_REQUIRED',
            },
          };
        }
        if (body.sessionId === 's-conflict') {
          return { status: 409, body: { error: 'ORIGIN_OWNERSHIP_CONFLICT' } };
        }
        return {
          status: 200,
          body: { scope: candReview.header.manifest.scope, status: 'registered', headManifest: null },
        };
      }
      if (path === '/batches/b-review' && method === 'GET') {
        return { status: 404, body: { error: 'BATCH_NOT_FOUND' } };
      }
      if (path === '/batches' && method === 'POST') {
        return { status: 200, body: { nextOffset: 0 } };
      }
      if (path.startsWith('/batches/b-review/pages/') && method === 'PUT') {
        return { status: 200, body: { nextOffset: body.records.length } };
      }
      if (path === '/batches/b-review/commit' && method === 'POST') {
        return { status: 409, body: { receipt: reviewReceipt } };
      }
      return { status: 404, body: { error: 'NOT_FOUND' } };
    });

    const state = new AgentState(join(dir, 'state'));
    try {
      state.enqueue(candReview, 'sig-review');
      state.enqueue(candAdmit, 'sig-admit');
      state.enqueue(candConflict, 'sig-conflict');

      const http = new AgentHttp(server.endpoint, token, { allowLoopbackHttp: true, paceMs: 0 });
      const config = { version: 1, endpoint: server.endpoint, deviceId, home, allowedSources: ['claudeCode'], allowLoopbackHttp: true };
      const engine = new SyncEngine(state, config, http);
      await engine.flush();

      const rowReview = state.db.prepare('SELECT state, error FROM outbox WHERE batch=?').get('b-review');
      const rowAdmit = state.db.prepare('SELECT state, error FROM outbox WHERE batch=?').get('b-admit');
      const rowConflict = state.db.prepare('SELECT state, error FROM outbox WHERE batch=?').get('b-conflict');

      assert.equal(rowReview.state, 'review', 'batch 409 with review receipt must become review, not lineage');
      assert.equal(rowReview.error, 'PREFIX_LOST');

      assert.equal(rowAdmit.state, 'review', 'resolve 409 with review-required must become review, not lineage');
      assert.equal(rowAdmit.error, 'V1_ADOPTION_REVIEW_REQUIRED');

      assert.equal(rowConflict.state, 'lineage', 'explicit ownership conflict 409 must become lineage');
      assert.equal(rowConflict.error, 'ORIGIN_OWNERSHIP_CONFLICT');
    } finally {
      state.close();
      await server.close();
    }
  }));

test('Bug 2: resumeHeld atomically updates existing local lineage anchor so subsequent ACK never throws LOCAL_PARENT_MISMATCH', () =>
  sandbox(async dir => {
    const home = join(dir, 'home');
    f.writePhase0Home(home, 1);
    const first = (await scan(home, dir, ['claudeCode'])).captures.find(c => c.source === 'claudeCode');
    assert(first);

    const service = new f.CompatibleSyncService(join(dir, 'cloud.db'));
    const state = new AgentState(join(dir, 'state'));
    try {
      const s = scopeOf(first);
      f.resolveScope(service, first, actor);
      // Generation 1 committed on both server & local lineage
      const gen1 = buildCandidate(first, s, undefined, 'gen-1');
      const r1 = service.ingest(gen1.header, gen1.records, actor);
      assert.equal(r1.status, 'committed');
      state.enqueue(gen1, 'sig-gen-1');
      state.acknowledge('gen-1', r1);

      // Generation 2 committed on server outside client's local lineage (e.g. Owner accepted review)
      f.writePhase0Home(home, 2);
      const second = (await scan(home, dir, ['claudeCode'], [gen1])).captures.find(c => c.source === 'claudeCode');
      const gen2 = buildCandidate(second, s, gen1, 'gen-2');
      const r2 = service.ingest(gen2.header, gen2.records, actor);
      assert.equal(r2.status, 'committed');

      // Client still has gen-1 in local scope_anchor (kind='lineage') and a held candidate for gen-3
      f.writePhase0Home(home, 3);
      const third = (await scan(home, dir, ['claudeCode'], [gen2])).captures.find(c => c.source === 'claudeCode');
      const heldCand = buildCandidate(third, s, gen1, 'held-stale');
      state.hold(heldCand, 'sig-held');

      const http = {
        request: async path => {
          assert.equal(path, '/scopes/resolve');
          return { scope: s, status: 'registered', headManifest: gen2.header.manifest.manifestHash, head: gen2.header };
        },
      };
      const config = { version: 1, endpoint: 'https://synthetic.invalid', deviceId, home, allowedSources: ['claudeCode'] };
      const resumed = await resumeHeld(state, http, config, 'held-stale');
      assert.equal(resumed.resumed, true);

      // Now commit the newly resumed pending batch and acknowledge -> MUST succeed without LOCAL_PARENT_MISMATCH!
      const pending = state.pending();
      assert.equal(pending.length, 1);
      const header = JSON.parse(String(pending[0].header_json));
      const r3 = service.ingest(header, state.page(pending[0].batch, 0), actor);
      assert.equal(r3.status, 'committed');
      assert.doesNotThrow(() => state.acknowledge(pending[0].batch, r3));
      assert.equal(state.status().confirmedScopes, 1);
      assert.equal(state.status().receiptCount, 2);
    } finally {
      state.close();
      service.close();
    }
  }));

test('Bug 3: reconcileHeadLag resolves held candidate without deadlocking and runs at most once per cycle', () =>
  sandbox(async dir => {
    const home = join(dir, 'home');
    f.writePhase0Home(home, 1);
    const capture = (await scan(home, dir, ['claudeCode'])).captures.find(c => c.source === 'claudeCode');
    assert(capture);

    const s = scopeOf(capture);
    const serverHead = buildCandidate(capture, s, undefined, 'server-head');
    const stale = buildCandidate(capture, s, undefined, 'stale-lineage');
    const heldLatest = buildCandidate(capture, s, serverHead, 'held-latest');

    const state = new AgentState(join(dir, 'state'));
    try {
      state.enqueue(stale, 'sig-stale');
      state.markLineageRecovery('stale-lineage', 'PARENT_MISMATCH');
      state.hold(heldLatest, 'sig-held-latest');

      let resolveCalls = 0;
      const http = {
        request: async path => {
          if (path === '/scopes/resolve') {
            resolveCalls++;
            return { scope: s, status: 'registered', headManifest: serverHead.header.manifest.manifestHash, head: serverHead.header };
          }
          throw new Error('UNEXPECTED_CALL');
        },
      };

      const recovered = await reconcileHeadLag(state, http);
      assert.equal(recovered.reconciled.length, 1);
      assert.equal(recovered.reconciled[0].keptBatch, 'held-latest');
      assert.equal(resolveCalls, 1);
      assert.equal(state.heldCount(), 0);
      assert.equal(state.pending().length, 1);
      assert.equal(state.pending()[0].batch, 'held-latest');
    } finally {
      state.close();
    }
  }));

test('Bug 4: aborted or failed collection sets partial/unavailable coverage, avoids false missing isolations, and does not advance lastCollectedAt', () =>
  sandbox(async dir => {
    const home = join(dir, 'home');
    f.writePhase0Source(home, 'claudeCode', { session: 'existing', id: 'e1', at: f.PHASE0_AT });

    const service = new f.CompatibleSyncService(join(dir, 'cloud.db'));
    const state = new AgentState(join(dir, 'state'));
    const batches = new Map();
    const mockHttp = {
      request: async (path, method = 'GET', body) => {
        if (path === '/scopes/resolve') return f.resolveScope(service, body, actor);
        if (path === '/batches') {
          batches.set(body.header.batchId, { header: body.header, records: [] });
          return { nextOffset: 0 };
        }
        if (path === '/agent/integrity') return { recorded: true };
        const match = /^\/batches\/([^/]+)(?:\/pages\/(\d+)|\/(commit))?$/.exec(path);
        const b = batches.get(match[1]);
        if (method === 'GET') return b?.receipt ? { receipt: b.receipt } : { state: 'missing' };
        if (match[2] !== undefined) {
          b.records.push(...body.records);
          return { nextOffset: b.records.length };
        }
        b.receipt = service.ingest(b.header, b.records, actor);
        return { receipt: b.receipt };
      },
    };

    try {
      const config = { version: 1, endpoint: 'https://synthetic.invalid', deviceId, home, allowedSources: ['claudeCode'] };
      const goodEngine = new SyncEngine(state, config, mockHttp, (h, a, parents) => scan(h, dir, a, parents));
      const baseline = await goodEngine.run();
      assert.equal(baseline.sent, 1);
      assert.equal(baseline.coverage, 'complete');
      const priorCollectedAt = state.get('lastCollectedAt');
      assert(typeof priorCollectedAt === 'string');

      // Case A: Collector throws failure -> coverage='unavailable', NO false MISSING_ORIGIN_RETAINED, lastCollectedAt unchanged.
      const failingEngine = new SyncEngine(state, config, mockHttp, async () => {
        throw new Error('SIMULATED_COLLECTOR_CRASH');
      });
      const failedResult = await failingEngine.run();
      assert.equal(failedResult.coverage, 'unavailable');
      assert.equal(state.get('lastCollectedAt'), priorCollectedAt);
      assert.equal(state.sessionIsolations().filter(i => i.active).length, 0);

      // Case B: Aborted via AbortSignal -> coverage='unavailable', NO false MISSING_ORIGIN_RETAINED, lastCollectedAt unchanged.
      const abort = new AbortController();
      abort.abort();
      const abortedResult = await goodEngine.run(abort.signal);
      assert.equal(abortedResult.coverage, 'unavailable');
      assert.equal(state.get('lastCollectedAt'), priorCollectedAt);
      assert.equal(state.sessionIsolations().filter(i => i.active).length, 0);
    } finally {
      state.close();
      service.close();
    }
  }));

test('C1 atomic migration consolidates lineage+heads+lineage_tokens, adds receipts.seq, preserves backup, and purges superseded records', () =>
  sandbox(async dir => {
    const stateDir = join(dir, 'state');
    mkdirSync(stateDir, { recursive: true });
    const dbPath = join(stateDir, 'state.db');

    // Construct an exact legacy pre-C1 state.db
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE lineage(scope TEXT PRIMARY KEY, parent_json TEXT NOT NULL, signature TEXT NOT NULL, receipt_json TEXT NOT NULL);
      CREATE TABLE heads(scope TEXT PRIMARY KEY, parent_json TEXT NOT NULL, signature TEXT NOT NULL);
      CREATE TABLE lineage_tokens(scope TEXT PRIMARY KEY, token_total INTEGER NOT NULL);
      CREATE TABLE outbox(serial INTEGER PRIMARY KEY, batch TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, header_json TEXT NOT NULL, proof_json TEXT NOT NULL, signature TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_retry INTEGER NOT NULL DEFAULT 0, error TEXT, admitted INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE records(batch TEXT NOT NULL, position INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(batch, position));
      CREATE TABLE receipts(batch TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE commands(id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE remote_jobs(id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, state TEXT NOT NULL, cursor INTEGER, result_json TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_retry INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE session_isolations(id TEXT PRIMARY KEY, source TEXT NOT NULL, session_id TEXT NOT NULL, reason TEXT NOT NULL, detail_json TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, occurrences INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE historical_seals(scope TEXT PRIMARY KEY, seal_json TEXT NOT NULL, created_at TEXT NOT NULL);
    `);

    legacy.prepare('INSERT INTO meta VALUES(?, ?)').run('dataRevision', '42');
    legacy.prepare('INSERT INTO lineage VALUES(?, ?, ?, ?)').run('s1', '{"header":{"batchId":"b1","manifest":{}},"proofs":[]}', 'sig1', '{"batchId":"b1"}');
    legacy.prepare('INSERT INTO lineage_tokens VALUES(?, ?)').run('s1', 12345);
    legacy.prepare('INSERT INTO heads VALUES(?, ?, ?)').run('s2', '{"header":{"batchId":"b2","manifest":{}},"proofs":[]}', 'sig2');
    legacy.prepare('INSERT INTO receipts VALUES(?, ?)').run('b1', '{"batchId":"b1","dataRevision":1}');
    legacy.prepare('INSERT INTO receipts VALUES(?, ?)').run('b-old', '{"batchId":"b-old","dataRevision":2}');
    legacy.prepare('INSERT INTO remote_jobs VALUES(?, ?, ?, ?, ?, ?, ?)').run('job-1', Date.now() + 60000, 'completed', 2, null, 0, 0);
    legacy.prepare("INSERT INTO outbox VALUES(1, 'b-sup', 's1', '{}', '[]', 'sig', 'superseded', 0, 0, 'DONE', 1)").run();
    legacy.prepare("INSERT INTO outbox VALUES(2, 'b-pend', 's2', '{}', '[]', 'sig', 'pending', 0, 0, NULL, 0)").run();
    legacy.prepare("INSERT INTO records VALUES('b-sup', 0, '{\"stale\":true}')").run();
    legacy.prepare("INSERT INTO records VALUES('b-sup', 1, '{\"stale\":true}')").run();
    legacy.prepare("INSERT INTO records VALUES('b-pend', 0, '{\"active\":true}')").run();
    legacy.prepare("INSERT INTO historical_seals VALUES('s1', '{\"scope\":\"s1\"}', '2026-01-01T00:00:00Z')").run();
    legacy.prepare("INSERT INTO session_isolations VALUES('iso-1', 'codex', 'sess', 'REASON', '{\"source\":\"codex\",\"sessionId\":\"sess\"}', '2026-01-01', '2026-01-01', 1, 1)").run();
    legacy.close();

    // Opening AgentState triggers one-shot atomic C1 migration
    const migrated = new AgentState(stateDir);
    try {
      assert.equal(migrated.migration.migrated, true);
      assert(migrated.migration.backupPath && existsSync(migrated.migration.backupPath), 'pre-C1 backup must be preserved in place');
      assert.equal(migrated.migration.anchors, 2);
      assert.equal(migrated.migration.receipts, 2);
      assert.equal(migrated.migration.historicalSeals, 1);
      assert.equal(migrated.migration.sessionIsolations, 1);
      assert.equal(migrated.migration.purgedSupersededRecords, 2);

      // Verify C1 tables and values
      assert.equal(migrated.confirmedTokenTotal('s1'), 12345);
      const anchors = migrated.db.prepare('SELECT scope, kind, token_total FROM scope_anchor ORDER BY scope').all();
      assert.deepEqual(
        anchors.map(a => ({ scope: a.scope, kind: a.kind, token_total: a.token_total })),
        [
          { scope: 's1', kind: 'lineage', token_total: 12345 },
          { scope: 's2', kind: 'head', token_total: null },
        ],
      );

      // Verify explicit seq matches old rowids so remote_jobs.cursor remains valid
      const receipts = migrated.db.prepare('SELECT seq, batch FROM receipts ORDER BY seq').all();
      assert.deepEqual(receipts.map(r => [r.seq, r.batch]), [[1, 'b1'], [2, 'b-old']]);

      // Verify superseded records purged while active pending record retained
      const remainingRecords = migrated.db.prepare('SELECT batch FROM records').all();
      assert.deepEqual(remainingRecords.map(r => r.batch), ['b-pend']);

      // Verify hasActiveOutbox returns false once only superseded rows remain
      assert.equal(migrated.hasActiveOutbox(), true);
      migrated.supersedeBatch('b-pend', 'DONE');
      assert.equal(migrated.hasActiveOutbox(), false);

      // Verify backup file is intact and untouched in stateDir
      const backups = readdirSync(stateDir).filter(name => name.startsWith('state.db.pre-c1-'));
      assert.equal(backups.length, 1);
    } finally {
      migrated.close();
    }
  }));

test('--since (minObservedAtMs) skips pre-cutoff new sessions while keeping post-cutoff sessions and empty client rates', () =>
  sandbox(async dir => {
    const home = join(dir, 'home');
    const oldAt = Date.parse('2026-01-01T00:00:00Z');
    const cutoff = Date.parse('2026-06-01T00:00:00Z');
    const newAt = Date.parse('2026-06-15T00:00:00Z');

    f.writePhase0Pricing(home);
    f.writePhase0Source(home, 'claudeCode', { session: 'old-session', id: 'old-1', at: oldAt });
    f.writePhase0Source(home, 'claudeCode', { session: 'new-session', id: 'new-1', at: newAt });

    const result = await scan(home, dir, ['claudeCode'], [], { minObservedAtMs: cutoff });
    assert.deepEqual(result.captures.map(c => c.sessionId), ['new-session']);
    assert.deepEqual(result.captures[0].rates, {}, 'client capture must emit empty rates (server is sole pricing authority)');

    const cand = buildCandidate(result.captures[0], scopeOf(result.captures[0]), undefined, 'since-batch');
    assert.deepEqual(cand.header.basis.rates, {});
  }));
