import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompatibleSyncService } from '../adapters/local/imports/sync/legacy';
import { hash } from '../adapters/local/imports/identity';
import { SyncExecutor } from '../sync/executor';
import { auditAcceptedReviews } from '../sync/review-audit';
import { publishPricingRules } from '../sync/billing-release';
import { runMaintenance } from '../sync/maintenance';
import { fromEvents } from './fixtures/events';
import type { TransferEvent } from '../domain';
import type { SyncScope } from '../domain/sync';
import type { BillingRules } from '../sync/billing-rules';

const OWNER = { role: 'owner' as const, subject: 'owner', reason: 'wave21 regression' };
const DEVICE_ID = '00000000-0000-4000-8000-000000000211';
const DEVICE = { role: 'device' as const, deviceId: DEVICE_ID };

function makeEvent(id: string, at: number, extra: Partial<TransferEvent> = {}): TransferEvent {
  return {
    eventId: hash([id, at]),
    source: 'claudeCode',
    sessionId: 'wave21-session',
    timestampMs: at,
    modelName: 'claude-sonnet-4-5',
    projectKey: 'proj',
    projectName: 'Proj',
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
    ...extra,
  };
}

describe('Wave 2.1 deterministic server bug regressions', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wave21-server-bugs-'));
    dbPath = join(dir, 'v4.db');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('Bug 2: billing release triggers a new release when algorithmDigest changes with identical rules', async () => {
    const service = new CompatibleSyncService(dbPath);
    service.close();
    const pricingRoot = join(dir, 'pricing');
    const rules: BillingRules = {
      version: 1,
      normalizeV1: false,
      rates: [],
      mappings: { version: 2, rules: [] },
      evidence: { blocked: [], anchors: [], members: [] },
    };
    const approval = { kind: 'owner' as const, actor: 'owner', evidence: 'test', at: '2026-12-01T00:00:00Z' };
    const maintenanceBundle = readFileSync(resolve(import.meta.dirname, '../../dist/sync-maintenance.mjs'));
    const algoV1 = maintenanceBundle;
    const algoV2 = Buffer.concat([maintenanceBundle, Buffer.from('\n// algorithm-v2\n')]);

    const first = await publishPricingRules({ root: pricingRoot, source: dbPath, rules, approval, algorithm: algoV1, now: Date.UTC(2026, 11, 1) });
    expect(first.status).toBe('published');

    const same = await publishPricingRules({ root: pricingRoot, source: dbPath, rules, approval, algorithm: algoV1, now: Date.UTC(2026, 11, 1, 1) });
    expect(same.status).toBe('unchanged');

    const changedAlgo = await publishPricingRules({ root: pricingRoot, source: dbPath, rules, approval, algorithm: algoV2, now: Date.UTC(2026, 11, 1, 2) });
    expect(changedAlgo.status).toBe('published');
    if (changedAlgo.status === 'published' && first.status === 'published') {
      expect(changedAlgo.id).not.toBe(first.id);
      expect(changedAlgo.generation).toBe(first.generation + 1);
    }
  });

  it('Bug 3 & Bug 4: cross-batch review link resolves status and same-manifest new code avoids UNIQUE 503', async () => {
    const service = new CompatibleSyncService(dbPath);
    const scope: SyncScope = { deviceId: DEVICE_ID, source: 'claudeCode', sessionId: 'wave21-session', originId: 'origin-wave21' };
    service.register(scope, 'Test Device', OWNER);

    const e1 = makeEvent('e1', Date.UTC(2026, 10, 1));
    const e2 = makeEvent('e2', Date.UTC(2026, 10, 2));
    const base = fromEvents([e1, e2], scope, undefined, 'batch-base');
    const r0 = service.ingest(base.header, base.records, DEVICE);
    expect(r0.status).toBe('committed');

    // Submit a shrinking/conflicting candidate with batch-b1 -> review-required
    const conflict1 = fromEvents([e1], scope, base.header, 'batch-b1');
    const r1 = service.ingest(conflict1.header, conflict1.records, DEVICE);
    expect(r1.status).toBe('review-required');

    // Mutate stored review code to simulate an earlier different review code on the same (scope_id, manifest_id)
    service.db.prepare('UPDATE sync_reviews SET code=? WHERE manifest_id=?').run('PREFIX_LOST', conflict1.header.manifest.manifestHash);

    // Re-submit the SAME manifest under a different batchId (batch-b2): must NOT throw UNIQUE 503
    const conflict2 = { ...conflict1, header: { ...conflict1.header, batchId: 'batch-b2' } };
    const r2 = service.ingest(conflict2.header, conflict2.records, DEVICE);
    expect(r2.status).toBe('review-required');
    expect(r2.code).toBe('PREFIX_LOST');

    // Resolve the review (dismiss)
    const reviewRow = service.db.prepare('SELECT id FROM sync_reviews WHERE manifest_id=?').get(conflict1.header.manifest.manifestHash) as { id: number };
    service.resolveReview(reviewRow.id, OWNER);
    service.close();

    // Query status via real SyncExecutor for batch-b2: must find linked review & resolution via review-receipt-link/1
    const executor = new SyncExecutor(dbPath, { trusted: true });
    try {
      const status = await executor.execute<{ state: string; review: { id: number; resolution: { disposition: string } | null } | null }>({
        op: 'status',
        device: DEVICE_ID,
        batch: 'batch-b2',
        actor: DEVICE,
      });
      expect(status.state).toBe('review-required');
      expect(status.review?.id).toBe(reviewRow.id);
      expect(status.review?.resolution?.disposition).toBe('dismissed');
    } finally {
      await executor.close();
    }
  });

  it('Bug 5: resolveReview rejects parent manifest as successor and auditAcceptedReviews fails on sequenceHash mismatch', () => {
    const service = new CompatibleSyncService(dbPath);
    try {
      const scope: SyncScope = { deviceId: DEVICE_ID, source: 'claudeCode', sessionId: 'wave21-session', originId: 'origin-wave21-b5' };
      service.register(scope, 'Test Device', OWNER);

      const e1 = makeEvent('e1', Date.UTC(2026, 10, 1));
      const e2 = makeEvent('e2', Date.UTC(2026, 10, 2));
      const base = fromEvents([e1, e2], scope, undefined, 'batch-base');
      expect(service.ingest(base.header, base.records, DEVICE).status).toBe('committed');

      const conflict = fromEvents([e1], scope, base.header, 'batch-conflict');
      expect(service.ingest(conflict.header, conflict.records, DEVICE).status).toBe('review-required');
      const reviewRow = service.db.prepare('SELECT id FROM sync_reviews WHERE manifest_id=?').get(conflict.header.manifest.manifestHash) as { id: number };

      // 5a: Passing parent manifest hash as committedSuccessor must fail
      expect(() => service.resolveReview(reviewRow.id, OWNER, base.header.manifest.manifestHash)).toThrow('COMMITTED_SUCCESSOR_REQUIRED');

      // 5b: Force an accepted-successor resolution on a review with tampered manifest.sequenceHash -> audit must FAIL
      const next = fromEvents([e1, e2, makeEvent('e3', Date.UTC(2026, 10, 3))], scope, base.header, 'batch-next');
      expect(service.ingest(next.header, next.records, DEVICE).status).toBe('committed');
      service.resolveReview(reviewRow.id, OWNER, next.header.manifest.manifestHash);

      // Build a review whose ranges & records would otherwise pass, then tamper sequenceHash -> must FAIL
      const goodHeader = JSON.parse(JSON.stringify(next.header));
      goodHeader.manifest.sequenceHash = hash(['tampered']);
      service.db.prepare('DELETE FROM sync_review_members WHERE review_id=?').run(reviewRow.id);
      next.records.forEach((rec, idx) => {
        const obsId = hash(rec);
        service.db.prepare('INSERT OR IGNORE INTO sync_observations VALUES(?,?,?,?,?)').run(obsId, JSON.stringify(rec), rec.event.timestampMs, rec.event.source, rec.event.sessionId);
        service.db.prepare('INSERT INTO sync_review_members VALUES(?,?,?)').run(reviewRow.id, idx, obsId);
      });
      service.db.prepare('UPDATE sync_reviews SET header_json=? WHERE id=?').run(JSON.stringify(goodHeader), reviewRow.id);

      const audited = auditAcceptedReviews(service.db, { id: reviewRow.id });
      expect(audited).toHaveLength(1);
      expect(audited[0].members.sequenceHash).toBe(false);
      expect(audited[0].result).toBe('fail');
      expect(audited[0].resultCode).toBe('SEQUENCE_HASH_MISMATCH');
    } finally {
      service.close();
    }
  });

  it('Bug 6: cleanup removes orphan stage pages/records and review CLI reports true total recordCount/hasMore', async () => {
    const service = new CompatibleSyncService(dbPath);
    const scope: SyncScope = { deviceId: DEVICE_ID, source: 'claudeCode', sessionId: 'wave21-session', originId: 'origin-wave21-b6' };
    let base!: ReturnType<typeof fromEvents>;
    let bigConflict!: ReturnType<typeof fromEvents>;
    let reviewId = 0;
    try {
      service.register(scope, 'Test Device', OWNER);

      // Seed orphan rows in sync_stage_pages and sync_stage_records without any header in sync_staging
      service.db.prepare('INSERT INTO sync_stage_pages VALUES(?,?,?,?,?)').run(DEVICE_ID, 'orphan-b1', 0, hash('p1'), 2);
      service.db.prepare('INSERT INTO sync_stage_records VALUES(?,?,?,?)').run(DEVICE_ID, 'orphan-b1', 0, '{}');
      service.db.prepare('INSERT INTO sync_stage_records VALUES(?,?,?,?)').run(DEVICE_ID, 'orphan-b2', 0, '{}');

      const cleaned = service.cleanup();
      expect(cleaned).toBe(2);
      expect(Number(service.db.prepare('SELECT COUNT(*) n FROM sync_stage_pages').get()!.n)).toBe(0);
      expect(Number(service.db.prepare('SELECT COUNT(*) n FROM sync_stage_records').get()!.n)).toBe(0);

      // Create a review whose records exceed 512 KiB so page 0 stops early due to SYNC_LIMITS.pageBytes
      const e1 = makeEvent('e1', Date.UTC(2026, 10, 1));
      base = fromEvents([e1, makeEvent('e2', Date.UTC(2026, 10, 2))], scope, undefined, 'b6-base');
      expect(service.ingest(base.header, base.records, DEVICE).status).toBe('committed');

      const longWorkspace = 'D:/workspace/' + 'nested/'.repeat(130) + 'proj';
      const longProject = 'Project-' + 'p'.repeat(100);
      const longModel = 'claude-sonnet-' + 'm'.repeat(90);
      const bigEvents = Array.from({ length: 500 }, (_, i) =>
        makeEvent(`big-${i}`, Date.UTC(2026, 10, 1) + i * 1000, {
          workspacePath: longWorkspace,
          projectName: longProject,
          modelName: longModel,
        }),
      );
      bigConflict = fromEvents(bigEvents, scope, base.header, 'b6-big');
      const r = service.ingest(bigConflict.header, bigConflict.records, DEVICE);
      expect(r.status).toBe('review-required');
      const reviewRow = service.db.prepare('SELECT id FROM sync_reviews WHERE manifest_id=?').get(bigConflict.header.manifest.manifestHash) as { id: number };
      reviewId = reviewRow.id;
    } finally {
      service.close();
    }

    const env = {
      INCEPT_SYNC_DATABASE_FILE: dbPath,
      INCEPT_DASHBOARD_IMPORTS_FILE: join(dir, 'legacy.db'),
      INCEPT_DASHBOARD_HOME: dir,
    };
    const info = await runMaintenance(['review', `--id=${reviewId}`, '--owner-confirm=I_AM_THE_OWNER', '--reason=check'], env) as {
      recordCount: number;
      pageCount: number;
      hasMore: boolean;
    };
    expect(info.recordCount).toBe(500);
    expect(info.pageCount).toBeLessThan(500);
    expect(info.hasMore).toBe(true);

    // Also verify rebase-scope handles >512 KiB candidate cleanly via byte-bounded pagination
    const candidatePath = join(dir, 'rebase-candidate.json');
    const rebaseHeader = { ...bigConflict.header, batchId: 'b6-big-rebase' };
    writeFileSync(candidatePath, JSON.stringify({ header: rebaseHeader, records: bigConflict.records }));
    const rebaseResult = await runMaintenance([
      'rebase-scope',
      `--candidate=${candidatePath}`,
      `--device=${DEVICE_ID}`,
      '--source=claudeCode',
      '--session=wave21-session',
      `--manifest=${bigConflict.header.manifest.manifestHash}`,
      `--expect-head=${base.header.manifest.manifestHash}`,
      '--apply',
      '--owner-confirm=I_AM_THE_OWNER',
      '--reason=byte-paged rebase test',
    ], env) as { ok: boolean; records: number };
    expect(rebaseResult.ok).toBe(true);
    expect(rebaseResult.records).toBe(500);

    const verifyDb = new DatabaseSync(dbPath, { readOnly: true });
    try {
      expect(Number(verifyDb.prepare('SELECT COUNT(*) n FROM sync_current').get()!.n)).toBe(500);
    } finally {
      verifyDb.close();
    }
  });
});
