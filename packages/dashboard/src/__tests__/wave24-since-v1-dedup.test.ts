import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TransferBundle, TransferEvent } from '../domain';
import { hash } from '../adapters/local/imports/identity';
import { ImportStore } from '../adapters/local/imports/store';
import { CompatibleSyncService } from '../sync/ledger';
import { projection } from '../usage/read';
import { fromEvents } from './phase1/fixtures';

let dir: string;
let v1Path: string;
let v2Path: string;

const OWNER = { role: 'owner' as const, subject: 'owner', reason: 'wave24 straddling --since V1 dedup verification' };
const DEVICE_A = '00000000-0000-4000-8000-0000000000a1';
const DEVICE_B = '00000000-0000-4000-8000-0000000000b2';
const SESSION_ID = 'straddling-session-since-001';

function makeEvent(id: string, timestampMs: number, inputTokens: number): TransferEvent {
  return {
    eventId: hash(id),
    source: 'codex',
    sessionId: SESSION_ID,
    timestampMs,
    modelName: 'gpt-5.4',
    projectKey: 'proj-straddle',
    projectName: 'Straddle Project',
    inputTokens,
    outputTokens: 100,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
  };
}

function seedMigratedV1Batch(events: TransferEvent[], deviceId: string) {
  const checksum = hash(['bundle/1', deviceId, events]);
  const bundle: TransferBundle = {
    format: 'incept-token-transfer',
    version: 1,
    exportId: `exp-${deviceId.slice(-4)}`,
    exportedAt: '2026-11-25T00:00:00.000Z',
    device: { id: deviceId, label: 'Secondary Laptop', platform: 'win32' },
    events,
    prices: {},
    warnings: [],
    checksum,
  };
  const batchId = 'v1-manual-batch-001';
  const store = new ImportStore(v1Path);
  try {
    store.saveBatch(
      {
        receipt: {
          id: batchId,
          deviceId: bundle.device.id,
          deviceLabel: bundle.device.label,
          exportId: bundle.exportId,
          checksum,
          importedAt: '2026-11-25T01:00:00.000Z',
          status: 'active',
          received: events.length,
          added: events.length,
          duplicateLocal: 0,
          duplicateImported: 0,
          addedTokens: events.reduce((sum, e) => sum + e.inputTokens + e.outputTokens, 0),
        },
        bundle,
        mappings: {},
      },
      hash({}),
    );
  } finally {
    store.close();
  }
  const service = new CompatibleSyncService(v2Path);
  try {
    expect(service.migrateV1(v1Path, OWNER)).toBe(1);
  } finally {
    service.close();
  }
  return batchId;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wave24-since-v1-dedup-'));
  v1Path = join(dir, 'v1.db');
  v2Path = join(dir, 'v4.db');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('Wave 2.4: session-level --since straddling session vs V1 manually imported history', () => {
  it('same deviceId: blocks silent overlap, and after Owner owner-reviewed adoption emits [E1,E2,E3] exactly once with zero double-counting', () => {
    const e1 = makeEvent('ev-before-1', Date.parse('2026-11-20T08:00:00Z'), 1_000); // 1,100 tokens
    const e2 = makeEvent('ev-before-2', Date.parse('2026-11-22T08:00:00Z'), 2_000); // 2,100 tokens
    const e3 = makeEvent('ev-after-since', Date.parse('2026-12-03T08:00:00Z'), 4_000); // 4,100 tokens
    const batchId = seedMigratedV1Batch([e1, e2], DEVICE_A);

    const service = new CompatibleSyncService(v2Path);
    try {
      // Baseline before Sync v2 upload: only V1 [E1, E2] = 3,200 tokens.
      expect(projection(service, dir, 'all').totals.totalTokens).toBe(3_200);

      // 1. Secondary agent runs --since 2026-12-01, sees straddling session [E1, E2, E3], tries resolveScope:
      //    Must NOT silently admit over V1 history!
      const devActor = { role: 'device' as const, deviceId: DEVICE_A };
      const admission = service.resolveScope({ source: 'codex', sessionId: SESSION_ID }, devActor);
      expect(admission.status).toBe('review-required');
      expect('code' in admission && admission.code).toBe('V1_ADOPTION_REVIEW_REQUIRED');

      // 2. Owner registers scope and stages full straddling session [E1, E2, E3]:
      //    Without adoption grant, commit MUST refuse with V1_ADOPTION_REVIEW_REQUIRED (zero double count).
      const scope = { deviceId: DEVICE_A, source: 'codex' as const, sessionId: SESSION_ID, originId: 'origin-straddle-a' };
      service.register(scope, 'Secondary Laptop', OWNER);
      const cand = fromEvents([e1, e2, e3], scope, undefined, 'batch-straddle-1');
      service.begin(cand.header, OWNER);
      service.stage(DEVICE_A, cand.header.batchId, 0, cand.records, OWNER);
      const blocked = service.commit(DEVICE_A, cand.header.batchId, OWNER);
      expect(blocked.status).toBe('review-required');
      expect(blocked.code).toBe('V1_ADOPTION_REVIEW_REQUIRED');
      expect(projection(service, dir, 'all').totals.totalTokens).toBe(3_200);

      // 3. Owner performs owner-reviewed adoption (since [E1, E2, E3] is a superset of V1 [E1, E2]) and commits:
      const cand2 = fromEvents([e1, e2, e3], scope, undefined, 'batch-straddle-2');
      service.begin(cand2.header, OWNER);
      service.stage(DEVICE_A, cand2.header.batchId, 0, cand2.records, OWNER);
      service.adopt(cand2.header, batchId, OWNER, 'owner-reviewed');
      const committed = service.commit(DEVICE_A, cand2.header.batchId, OWNER);
      expect(committed.status).toBe('committed');

      // 4. V1 [E1, E2] is suppressed by sync_adoptions; V2 emits [E1, E2, E3] ONCE = 7,300 tokens (ZERO double counting!).
      const after = projection(service, dir, 'all');
      expect(after.totals.totalTokens).toBe(7_300);
      expect(after.totals.inputTokens).toBe(7_000);
      expect(after.totals.outputTokens).toBe(300);
      expect(after.sessions).toHaveLength(1);
    } finally {
      service.close();
    }
  });

  it('different deviceId in TRUSTED_MODE=1 (no externalLegacyPath): blocks BOTH resolveScope and direct commit with V1_ADOPTION_REVIEW_REQUIRED (zero silent double-counting)', () => {
    const e1 = makeEvent('ev-cross-1', Date.parse('2026-11-20T08:00:00Z'), 1_000);
    const e2 = makeEvent('ev-cross-2', Date.parse('2026-11-22T08:00:00Z'), 2_000);
    const e3 = makeEvent('ev-cross-3', Date.parse('2026-12-03T08:00:00Z'), 4_000);
    seedMigratedV1Batch([e1, e2], DEVICE_A);

    // Pure trusted-mode V2 service (externalLegacyPath === undefined)
    const service = new CompatibleSyncService(v2Path);
    try {
      const devB = { role: 'device' as const, deviceId: DEVICE_B };
      const admission = service.resolveScope({ source: 'codex', sessionId: SESSION_ID }, devB);
      expect(admission.status).toBe('review-required');
      expect('code' in admission && admission.code).toBe('V1_ADOPTION_REVIEW_REQUIRED');

      // Even if scope was directly registered under DEVICE_B, commit MUST still refuse active V1 overlap!
      const scopeB = { deviceId: DEVICE_B, source: 'codex' as const, sessionId: SESSION_ID, originId: 'origin-straddle-b' };
      service.register(scopeB, 'Secondary Laptop (new UUID)', OWNER);
      const cand = fromEvents([e1, e2, e3], scopeB, undefined, 'batch-cross-device-1');
      service.begin(cand.header, devB);
      service.stage(DEVICE_B, cand.header.batchId, 0, cand.records, devB);
      const blocked = service.commit(DEVICE_B, cand.header.batchId, devB);
      expect(blocked.status).toBe('review-required');
      expect(blocked.code).toBe('V1_ADOPTION_REVIEW_REQUIRED');

      // Totals remain strictly V1 [E1, E2] = 3,200 tokens (ZERO double counting!).
      expect(projection(service, dir, 'all').totals.totalTokens).toBe(3_200);
    } finally {
      service.close();
    }
  });
});
