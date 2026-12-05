import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { collectAntigravityEvents } from '../adapters/local/collectors/antigravity';
import { captureHome } from '../agent/capture';
import { CompatibleSyncService } from '../sync/ledger';
import { hash } from '../adapters/local/imports/identity';
import { fromEvents } from './phase1/fixtures';
import type { SyncScope } from '../domain/sync';
import type { TransferEvent } from '../domain';

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

// Minimal protobuf encoder matching Antigravity's gen_metadata / steps binary layout.
function varint(value: number): number[] {
  let n = BigInt(Math.trunc(value));
  const out: number[] = [];
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    out.push(byte);
  } while (n > 0n);
  return out;
}

function pb(...entries: Array<[number, number | string | Uint8Array]>): Buffer {
  const chunks: Buffer[] = [];
  for (const [field, value] of entries) {
    if (typeof value === 'number') {
      chunks.push(Buffer.from([...varint((field << 3) | 0), ...varint(value)]));
    } else {
      const payload = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
      chunks.push(Buffer.from([...varint((field << 3) | 2), ...varint(payload.length)]), payload);
    }
  }
  return Buffer.concat(chunks);
}

function createConversationDb(
  home: string,
  sessionId: string,
  populate: (db: DatabaseSync) => void,
  ageMs = 120_000,
): string {
  const dir = join(home, '.gemini', 'antigravity', 'conversations');
  mkdirSync(dir, { recursive: true });
  const dbPath = join(dir, `${sessionId}.db`);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE gen_metadata (idx INTEGER, data BLOB);
      CREATE TABLE steps (idx INTEGER, metadata BLOB);
      CREATE TABLE trajectory_metadata_blob (data BLOB);
    `);
    populate(db);
  } finally {
    db.close();
  }
  const mtime = new Date(Date.now() - ageMs);
  utimesSync(dbPath, mtime, mtime);
  return dbPath;
}

describe('Wave 3.2 Part A: Antigravity drift root-cause fixes', () => {
  it('skips actively written Antigravity .db and .db-wal files during the 60s quiet cooldown without isolating them', async () => {
    const dir = makeTempDir('wave32-ag-cooldown-');
    const home = join(dir, 'home');
    const snapshot = join(dir, 'snapshot');
    const atSec = Math.floor(Date.parse('2026-11-20T10:00:00Z') / 1000);

    const dbPath = createConversationDb(
      home,
      'active-session',
      db => {
        const usage = pb([1, 100], [2, 500], [3, 120], [11, 'resp-active-1']);
        db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(
          0,
          pb([1, pb([3, 100], [19, 'gemini-2.5-pro'], [4, usage], [9, pb([4, pb([1, atSec])])])], [2, 0]),
        );
      },
      5_000, // 5 seconds old (< 60s cooldown)
    );

    const freshResult = await captureHome(home, join(snapshot, 'run-1'), ['antigravity']);
    expect(freshResult.captures).toHaveLength(0);
    expect(freshResult.isolations ?? []).toHaveLength(0);
    expect(freshResult.issues).toHaveLength(0);
    expect(freshResult.deferredScopes).toEqual([{ source: 'antigravity', sessionId: 'active-session' }]);

    // Backdate .db past 60s, but attach a fresh -wal file -> still deferred
    const quiet = new Date(Date.now() - 120_000);
    utimesSync(dbPath, quiet, quiet);
    const walPath = `${dbPath}-wal`;
    writeFileSync(walPath, Buffer.alloc(0));
    const recentWal = new Date(Date.now() - 10_000);
    utimesSync(walPath, recentWal, recentWal);

    const walActiveResult = await captureHome(home, join(snapshot, 'run-2'), ['antigravity']);
    expect(walActiveResult.captures).toHaveLength(0);
    expect(walActiveResult.deferredScopes).toEqual([{ source: 'antigravity', sessionId: 'active-session' }]);

    // Once both .db and -wal are quiet (>= 60s), capture succeeds cleanly
    utimesSync(walPath, quiet, quiet);
    const quietResult = await captureHome(home, join(snapshot, 'run-3'), ['antigravity']);
    expect(quietResult.captures).toHaveLength(1);
    expect(quietResult.captures[0].sessionId).toBe('active-session');
    expect(quietResult.captures[0].records).toHaveLength(1);
    expect(quietResult.deferredScopes).toBeUndefined();
  });

  it('scopes deduplicateRequests to same generation and same model while preserving legacy IDs and stable attemptKey fallback', () => {
    const dir = makeTempDir('wave32-ag-dedupe-');
    const home = join(dir, 'home');
    const atSec = Math.floor(Date.parse('2026-11-20T10:00:00Z') / 1000);

    createConversationDb(home, 'dedupe-session', db => {
      // Gen 0 + Step 0: same model & same response ID -> MUST deduplicate into 1 event
      const step0Usage = pb([1, 10], [2, 100], [3, 20], [11, 'shared-req']);
      db.prepare('INSERT INTO steps VALUES (?, ?)').run(
        0,
        pb([1, pb([1, atSec])], [9, step0Usage], [24, pb([1, 10], [12, 'gemini-2.5-pro'])]),
      );
      // Gen 0 also contains a SECOND model (modelId=20) reusing the exact same response ID -> MUST NOT merge or drop
      const gen0UsageSame = pb([1, 10], [2, 150], [3, 30], [11, 'shared-req']);
      const gen0UsageOtherModel = pb([1, 20], [2, 400], [3, 80], [11, 'shared-req']);
      db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(
        0,
        pb(
          [1, pb([3, 10], [19, 'gemini-2.5-pro'], [4, gen0UsageSame], [4, gen0UsageOtherModel], [9, pb([4, pb([1, atSec])])])],
          [2, 0],
        ),
      );
      // Step 1 teaches modelId=20 name and belongs to Gen 1 which ALSO reuses 'shared-req' -> separate generation MUST NOT merge
      const gen1Usage = pb([1, 10], [2, 200], [3, 40], [11, 'shared-req']);
      db.prepare('INSERT INTO steps VALUES (?, ?)').run(
        1,
        pb([1, pb([1, atSec + 5])], [24, pb([1, 20], [12, 'claude-sonnet-4-5'])]),
      );
      db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(
        1,
        pb([1, pb([3, 10], [19, 'gemini-2.5-pro'], [4, gen1Usage], [9, pb([4, pb([1, atSec + 5])])])], [2, 1]),
      );

      // Gen 2: two calls WITHOUT response/provider/message IDs and identical timestamp+tokens -> stable distinct attemptKey IDs
      const noIdA = pb([1, 10], [2, 300], [3, 50]);
      const noIdB = pb([1, 10], [2, 300], [3, 50]);
      db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(
        2,
        pb([1, pb([3, 10], [19, 'gemini-2.5-pro'], [4, noIdA], [4, noIdB], [9, pb([4, pb([1, atSec + 10])])])], [2, 2]),
      );
    });

    const collected = collectAntigravityEvents(home);
    expect(collected.errors).toEqual([]);
    // 1 (gen0+step0 merged gemini) + 1 (gen0 claude) + 1 (gen1 gemini) + 2 (gen2 no-id attempts) = 5 events
    expect(collected.events).toHaveLength(5);

    // Gen 0 + Step 0 merged with max tokens (150 input, 30 output) and kept the EXACT legacy primary key!
    const gen0Gemini = collected.events[0];
    expect(gen0Gemini.modelName).toBe('gemini-2.5-pro');
    expect(gen0Gemini.inputTokens).toBe(150);
    expect(gen0Gemini.outputTokens).toBe(30);
    expect(gen0Gemini.eventId).toBe(hash(['antigravity', 'dedupe-session', 'response:shared-req']));

    // Cross-model call in Gen 0 preserved with distinct eventId
    const gen0Claude = collected.events[1];
    expect(gen0Claude.modelName).toBe('claude-sonnet-4-5');
    expect(gen0Claude.inputTokens).toBe(400);
    expect(gen0Claude.eventId).not.toBe(gen0Gemini.eventId);

    // Cross-generation call in Gen 1 preserved with distinct eventId
    const gen1Gemini = collected.events[2];
    expect(gen1Gemini.inputTokens).toBe(200);
    expect(gen1Gemini.eventId).not.toBe(gen0Gemini.eventId);
    expect(gen1Gemini.eventId).not.toBe(gen0Claude.eventId);

    // Missing-ID events get distinct, structural attemptKey IDs (not colliding timestamp+tokens hash)
    const [attempt0, attempt1] = collected.events.slice(3);
    expect(attempt0.eventId).toBe(hash(['antigravity', 'attempt/1', 'dedupe-session', 'generation:2:usage:0']));
    expect(attempt1.eventId).toBe(hash(['antigravity', 'attempt/1', 'dedupe-session', 'generation:2:usage:1']));
    expect(attempt0.eventId).not.toBe(attempt1.eventId);
  });

  it('tolerates monotonic finalization of up to 2 trailing Antigravity records while rejecting prefix edits or token decreases', () => {
    const dir = makeTempDir('wave32-ag-evidence-');
    const service = new CompatibleSyncService(join(dir, 'sync.db'));
    const owner = { role: 'owner' as const, subject: 'owner', reason: 'wave32 antigravity evidence test' };
    const device = { role: 'device' as const, deviceId: '02421821-b6f6-4292-8271-9546f7d65ddd' };
    const scope: SyncScope = {
      deviceId: device.deviceId,
      source: 'antigravity',
      sessionId: 'tail-session',
      originId: 'tail-origin',
    };
    const baseAt = 1793000000000;

    const makeEvent = (id: string, offsetSec: number, inputTokens = 100, outputTokens = 20): TransferEvent => ({
      eventId: hash([scope.sessionId, id]),
      source: 'antigravity',
      sessionId: scope.sessionId,
      timestampMs: baseAt + offsetSec * 1000,
      modelName: 'gemini-2.5-pro',
      projectKey: 'proj',
      projectName: 'Proj',
      workspacePath: 'D:\\Proj',
      inputTokens,
      outputTokens,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      reasoningTokens: 0,
    });

    const ingest = (events: TransferEvent[], parent: ReturnType<typeof fromEvents>['header'] | undefined, batch: string) => {
      const candidate = fromEvents(events, scope, parent, batch);
      service.begin(candidate.header, device);
      service.stage(device.deviceId, batch, 0, candidate.records, device);
      return { header: candidate.header, receipt: service.commit(device.deviceId, batch, device) };
    };

    try {
      service.register(scope, 'Antigravity tail test', owner);
      const e0 = makeEvent('r0', 0, 100, 20);
      const e1 = makeEvent('r1', 1, 100, 20);
      const e2 = makeEvent('r2', 2, 100, 20);
      const e3 = makeEvent('r3', 3, 100, 20);
      const base = ingest([e0, e1, e2, e3], undefined, 'b-base');
      expect(base.receipt.status).toBe('committed');

      // 1. Tampering with a locked prefix record (index 0 or 1 of 4), even with higher tokens -> REJECTED
      const tamperPrefix = ingest([e0, makeEvent('r1', 1, 200, 20), e2, e3], base.header, 'b-tamper-prefix');
      expect(tamperPrefix.receipt.status).toBe('review-required');
      expect(tamperPrefix.receipt.code).toBe('SOURCE_REVISION_UNVERIFIED');

      // 2. Deleting a locked prefix record (r1) even while appending r4 -> REJECTED
      const dropPrefix = ingest([e0, e2, e3, makeEvent('r4', 4, 500, 50)], base.header, 'b-drop-prefix');
      expect(dropPrefix.receipt.status).toBe('review-required');
      expect(dropPrefix.receipt.code).toBe('NATIVE_ANCHOR_CHANGED');

      // 3. Decreasing total tokens on a tail record (r3: 100 -> 80) -> REJECTED
      const shrinkTokens = ingest([e0, e1, e2, makeEvent('r3', 3, 80, 20)], base.header, 'b-shrink-tokens');
      expect(shrinkTokens.receipt.status).toBe('review-required');
      expect(shrinkTokens.receipt.code).toBe('SOURCE_REVISION_UNVERIFIED');

      // 4. Decreasing record count (4 -> 3) -> REJECTED
      const shrinkCount = ingest([e0, e1, e2], base.header, 'b-shrink-count');
      expect(shrinkCount.receipt.status).toBe('review-required');
      expect(shrinkCount.receipt.code).toBe('PREFIX_LOST');

      // 5. Monotonic finalization of the last 2 records (r2 finalized tokens, r3 finalized nativeKey + tokens) + new r4 -> COMMITTED
      const finalized = ingest(
        [e0, e1, makeEvent('r2', 2, 130, 30), makeEvent('r3-final-id', 3, 140, 40), makeEvent('r4', 4, 100, 20)],
        base.header,
        'b-tail-finalized',
      );
      expect(finalized.receipt.status).toBe('committed');
    } finally {
      service.close();
    }
  });
});
