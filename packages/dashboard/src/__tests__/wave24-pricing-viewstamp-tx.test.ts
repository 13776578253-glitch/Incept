import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  emptyDashboard,
  type BillingReadResponse,
  type TokenDashboardData,
} from '../domain';
import type { SyncBasis, SyncRecord, SyncScope } from '../domain/sync';
import { hash } from '../adapters/local/imports/identity';
import { CompatibleSyncService } from '../sync/ledger';
import { makeManifest, syncEnvelope } from '../sync/wire';
import { fromEvents } from './fixtures/events';
import {
  normalizeRateMap,
  priceSyncRecord,
  projectionAllRanges,
  visitEffectiveMembers,
} from '../usage/read';
import {
  applyOfficialBillingToDashboard,
  buildViewStamp,
  dashboardViewRepresentation,
  loadDashboardView,
} from '../usage/publication';

const mocks = vi.hoisted(() => ({
  readSnapshot: vi.fn(),
  readBilling: vi.fn(),
}));
vi.mock('../adapters', () => ({
  readDashboardSnapshot: mocks.readSnapshot,
  refreshDashboardSnapshot: vi.fn(),
}));
vi.mock('../adapters/runtime/billing-publication', () => ({
  readPublishedBilling: mocks.readBilling,
  pricingReleaseRoot: () => process.env.INCEPT_BILLING_PRICING_ROOT,
}));

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.readSnapshot.mockReset();
  mocks.readBilling.mockReset();
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeScope(): SyncScope {
  return {
    deviceId: '00000000-0000-4000-8000-000000000001',
    originId: 'origin-p0-01',
    source: 'codex',
    sessionId: 'sess-p0-01',
  };
}

function makeRecord(modelName: string, timestampMs = Date.parse('2026-11-10T10:00:00+08:00')): SyncRecord {
  const event = {
    eventId: hash(['wave24-event', modelName, timestampMs]),
    source: 'codex' as const,
    sessionId: 'sess-p0-01',
    timestampMs,
    modelName,
    projectKey: 'proj-1',
    projectName: 'Incept',
    inputTokens: 1_000_000,
    outputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
  };
  const rec: SyncRecord = {
    event,
    envelopeHash: '',
    nativeKey: {
      source: 'codex',
      keyHash: hash(['nk', event.eventId]),
    },
  };
  rec.envelopeHash = syncEnvelope(rec);
  return rec;
}

function makeV2Snapshot(overrides: Partial<TokenDashboardData> = {}): TokenDashboardData {
  const base = emptyDashboard('30d', Date.parse('2026-11-10T12:00:00+08:00'));
  return {
    ...base,
    updatedAt: '2026-11-10T04:00:00.000Z',
    dateRange: { from: '2026-10-12', to: '2026-11-10', activeDays: 1, calendarDays: 30 },
    sync: {
      readMode: 'v2',
      dataRevision: 42,
      ledger: 'a'.repeat(64),
    },
    totals: {
      ...base.totals,
      inputTokens: 1000,
      totalTokens: 1000,
      cost: 0,
      missingPricing: true,
    },
    models: [{
      modelName: 'gpt-5.4',
      displayName: 'GPT-5.4',
      provider: 'openai',
      source: 'Codex CLI',
      sourcesUsed: ['Codex CLI'],
      inputTokens: 1000,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      totalTokens: 1000,
      cost: 0,
      shareOfTokens: 1,
      shareOfCost: 0,
      cacheHitRate: 0,
      missingPricing: true,
      sessionCount: 1,
      activeDays: 1,
    }],
    sources: [{
      sourceId: 'codex',
      label: 'Codex CLI',
      descriptionKey: 'codex',
      inputTokens: 1000,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      totalTokens: 1000,
      cost: 0,
      shareOfTokens: 1,
      shareOfCost: 0,
      sessionCount: 1,
      modelsUsed: ['gpt-5.4'],
      status: 'active',
    }],
    daily: [{
      date: '2026-11-10',
      inputTokens: 1000,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      totalTokens: 1000,
      cost: 0,
      modelsUsed: ['gpt-5.4'],
      modelBreakdowns: [{
        modelName: 'gpt-5.4',
        inputTokens: 1000,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        totalTokens: 1000,
        cost: 0,
        missingPricing: true,
      }],
    }],
    monthly: [{
      month: '2026-11',
      inputTokens: 1000,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      totalTokens: 1000,
      cost: 0,
      modelsUsed: ['gpt-5.4'],
      modelBreakdowns: [{
        modelName: 'gpt-5.4',
        inputTokens: 1000,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        totalTokens: 1000,
        cost: 0,
        missingPricing: true,
      }],
    }],
    ...overrides,
  };
}

function makeBilling(overrides: Partial<BillingReadResponse> = {}): BillingReadResponse {
  const ch = { channel: 'codex' as const, estimatedCostUsd: '12.00', estimatedTokens: 1000, unpricedTokens: 0, excludedTokens: 0 };
  return {
    run: 'wave24-run',
    range: '30d',
    revision: 42,
    ledger: 'a'.repeat(64),
    catalog: 'cat-1',
    asOf: '2026-11-10T08:00:00.000Z',
    pricingGeneration: 2,
    pricingRelease: 'rel-2',
    members: 1,
    tokens: 1000,
    estimatedCostUsd: '12.00',
    estimatedTokens: 1000,
    unpricedTokens: 0,
    excludedTokens: 0,
    recordedUnknownCurrency: 0,
    breakdown: {
      days: [{ day: '2026-11-10', estimatedCostUsd: '12.00', estimatedTokens: 1000, unpricedTokens: 0, excludedTokens: 0 }],
      models: [{ model: 'gpt-5.4', ...ch, channels: [ch] }],
      unpriced: [],
    },
    ...overrides,
  };
}

describe('P0-01: historical basis rate normalization and canonical-first lookup priority', () => {
  it('matches mixed-case historical basis rate keys without losing pricing', () => {
    const scope = makeScope();
    const record = makeRecord('Claude-Opus-5-5');
    const basis: SyncBasis = {
      aliases: {},
      rates: { 'Claude-Opus-5-5': { inputPerMillion: 5, outputPerMillion: 25 } },
      schedule: 'commandcode-peak-v1',
    };

    const priced = priceSyncRecord(scope, record, basis, {}, 'Laptop');
    expect(priced.missingPricing).toBe(false);
    expect(priced.cost).toBe(5);
  });

  it('prefers canonical model rate over raw model rate when both exist, and falls back to raw rate when canonical is absent', () => {
    const scope = makeScope();
    const record = makeRecord('Raw-Alias-Model');

    const bothBasis: SyncBasis = {
      aliases: { 'raw-alias-model': 'Canonical-Target' },
      rates: {
        'Raw-Alias-Model': { inputPerMillion: 100, outputPerMillion: 0 },
        'Canonical-Target': { inputPerMillion: 1, outputPerMillion: 0 },
      },
      schedule: 'commandcode-peak-v1',
    };
    const both = priceSyncRecord(scope, record, bothBasis, {}, 'Laptop');
    expect(both.modelName).toBe('Canonical-Target');
    expect(both.cost).toBe(1);
    expect(both.missingPricing).toBe(false);

    const rawOnlyBasis: SyncBasis = {
      aliases: { 'raw-alias-model': 'Canonical-Missing' },
      rates: {
        'Raw-Alias-Model': { inputPerMillion: 7, outputPerMillion: 0 },
      },
      schedule: 'commandcode-peak-v1',
    };
    const rawOnly = priceSyncRecord(scope, record, rawOnlyBasis, {}, 'Laptop');
    expect(rawOnly.modelName).toBe('Canonical-Missing');
    expect(rawOnly.cost).toBe(7);
    expect(rawOnly.missingPricing).toBe(false);

    const neitherBasis: SyncBasis = {
      aliases: { 'raw-alias-model': 'Canonical-Missing' },
      rates: {},
      schedule: 'commandcode-peak-v1',
    };
    const neither = priceSyncRecord(scope, record, neitherBasis, {}, 'Laptop');
    expect(neither.cost).toBe(0);
    expect(neither.missingPricing).toBe(true);
  });

  it('normalizes mixed-case rates and lets stored basis override receiver fallback in visitEffectiveMembers', () => {
    const dir = makeTempDir('wave24-p0-01-');
    const service = new CompatibleSyncService(join(dir, 'sync.db'));
    try {
      const scope = makeScope();
      const record = makeRecord('Raw-Mixed');
      const basis: SyncBasis = {
        aliases: { 'raw-mixed': 'Canon-Mixed' },
        rates: {
          'Raw-Mixed': { inputPerMillion: 100, outputPerMillion: 0 },
          'Canon-Mixed': { inputPerMillion: 2, outputPerMillion: 0 },
        },
        schedule: 'commandcode-peak-v1',
      };
      const actor = { role: 'device' as const, deviceId: scope.deviceId };
      service.register(scope, 'Laptop', { role: 'owner', subject: 'owner', reason: 'wave24 test' });
      const batchId = '11111111-1111-4111-8111-111111111111';
      const built = fromEvents([record.event], scope, undefined, batchId);
      const manifest = makeManifest({
        ...built.header.manifest,
        basisHash: hash(basis),
      });
      service.begin({ ...built.header, manifest, basis }, actor);
      service.stage(scope.deviceId, batchId, 0, built.records, actor);
      service.commit(scope.deviceId, batchId, actor);

      const fallback = new Map([['canon-mixed', { inputPerMillion: 99, outputPerMillion: 0 }]]);
      const view = visitEffectiveMembers(service, { receiver: fallback });
      expect(view.events).toHaveLength(1);
      expect(view.events[0].modelName).toBe('Canon-Mixed');
      expect(view.events[0].cost).toBe(2);
      expect(view.events[0].missingPricing).toBe(false);

      expect(normalizeRateMap({ 'Canon-Mixed': { inputPerMillion: 2, outputPerMillion: 0 } }, fallback).get('canon-mixed'))
        .toEqual({ inputPerMillion: 2, outputPerMillion: 0 });
    } finally {
      service.close();
    }
  });
});

describe('P0-02: closed ViewStamp consistency guard across public/pro/owner entrypoints', () => {
  it('attaches billing only when V2 readMode, revision, ledger digest, range, and UTC+8 day all align', () => {
    const valid = applyOfficialBillingToDashboard(makeV2Snapshot(), makeBilling());
    expect(valid.aligned).toBe(true);
    expect(valid.data.totals.cost).toBe(12);

    // Different revision
    expect(applyOfficialBillingToDashboard(makeV2Snapshot(), makeBilling({ revision: 43 })).aligned).toBe(false);

    // Missing sync / empty dashboard
    expect(applyOfficialBillingToDashboard(emptyDashboard('30d'), makeBilling()).aligned).toBe(false);

    // Local V1 dataset
    expect(
      applyOfficialBillingToDashboard(makeV2Snapshot({ sync: { readMode: 'v1', dataRevision: 42 } }), makeBilling()).aligned,
    ).toBe(false);

    // Missing or invalid dataRevision
    for (const bad of [undefined, -1, 1.5, Number.NaN]) {
      expect(
        applyOfficialBillingToDashboard(
          makeV2Snapshot({ sync: { readMode: 'v2', dataRevision: bad as number, ledger: 'a'.repeat(64) } }),
          makeBilling(),
        ).aligned,
      ).toBe(false);
    }

    // Distinct ledger datasets sharing the exact same revision
    expect(
      applyOfficialBillingToDashboard(
        makeV2Snapshot({ sync: { readMode: 'v2', dataRevision: 42, ledger: 'b'.repeat(64) } }),
        makeBilling({ ledger: 'a'.repeat(64) }),
      ).aligned,
    ).toBe(false);

    // Midnight crossing (UTC+8 day mismatch: 2026-11-10T17:00:00Z is 2026-11-11 in UTC+8)
    expect(
      applyOfficialBillingToDashboard(
        makeV2Snapshot(),
        makeBilling({ asOf: '2026-11-10T17:00:00.000Z' }),
      ).aligned,
    ).toBe(false);
  });

  it('keeps identical ViewStamp and pricing release invalidation across Guest, Pro, and Owner via loadDashboardView', async () => {
    vi.stubEnv('INCEPT_BILLING_PRICING_ROOT', '/tmp/pricing');
    vi.stubEnv('INCEPT_SYNC_DATABASE_FILE', '/tmp/sync.db');

    // Empty / missing snapshot must never attach V2 billing
    mocks.readSnapshot.mockResolvedValue(null);
    mocks.readBilling.mockResolvedValue(makeBilling());
    const emptyGuest = await loadDashboardView({ range: '30d', role: 'guest' });
    expect(emptyGuest.hasSnapshot).toBe(false);
    expect(emptyGuest.data.totals.cost).toBe(0);
    expect(emptyGuest.stamp.dataset).toBe('local');
    expect(emptyGuest.stamp.ledgerRevision).toBe(0);

    // Aligned V2 snapshot attaches identically across guest/pro/owner and preserves real V2 stamp
    mocks.readSnapshot.mockResolvedValue(makeV2Snapshot());
    mocks.readBilling.mockResolvedValue(makeBilling({ pricingGeneration: 2, pricingRelease: 'rel-2' }));
    const guest = await loadDashboardView({ range: '30d', role: 'guest' });
    const pro = await loadDashboardView({ range: '30d', role: 'pro' });
    const owner = await loadDashboardView({ range: '30d', role: 'owner' });

    expect(guest.data.totals.cost).toBe(12);
    expect(pro.data.totals.cost).toBe(12);
    expect(owner.data.totals.cost).toBe(12);
    expect(guest.stamp).toEqual(owner.stamp);
    expect(pro.stamp).toEqual(owner.stamp);
    expect(guest.stamp.ledgerRevision).toBe(42);
    expect(guest.stamp.dataset).toContain('ledger-v2:');
    expect(guest.stamp.pricingRelease).toBe('2:rel-2');
    expect(guest.data.sync).toBeUndefined();

    // Pricing release switch changes ViewStamp and ETag validator
    const tag1 = dashboardViewRepresentation(guest.data, false, guest.pricingGeneration, guest.stamp).validator;
    mocks.readBilling.mockResolvedValue(makeBilling({ pricingGeneration: 3, pricingRelease: 'rel-3' }));
    const guestAfterSwitch = await loadDashboardView({ range: '30d', role: 'guest' });
    const tag2 = dashboardViewRepresentation(
      guestAfterSwitch.data,
      false,
      guestAfterSwitch.pricingGeneration,
      guestAfterSwitch.stamp,
    ).validator;
    expect(tag2).not.toBe(tag1);
    expect(buildViewStamp(owner.data, '2:rel-2').ledgerRevision).toBe(42);
  });
});

describe('P1-05: read transaction rollback safety and atomic generational metadata', () => {
  it('rolls back cleanly on mid-transaction error and keeps the SQLite connection reusable', () => {
    const dir = makeTempDir('wave24-p1-05-');
    const service = new CompatibleSyncService(join(dir, 'sync.db'));
    try {
      const scope = makeScope();
      const record = makeRecord('gpt-5.4');
      const actor = { role: 'device' as const, deviceId: scope.deviceId };
      service.register(scope, 'Laptop', { role: 'owner', subject: 'owner', reason: 'wave24 test' });
      const batchId = '22222222-2222-4222-8222-222222222222';
      const built = fromEvents([record.event], scope, undefined, batchId);
      service.begin(built.header, actor);
      service.stage(scope.deviceId, batchId, 0, built.records, actor);
      service.commit(scope.deviceId, batchId, actor);

      // Force exception mid-read transaction in visitEffectiveMembers
      expect(() =>
        visitEffectiveMembers(service, {
          onMember: () => {
            throw new Error('SIMULATED_READ_ABORT');
          },
        }),
      ).toThrow('SIMULATED_READ_ABORT');

      // Connection must NOT be stuck inside an open transaction; subsequent reads & writes succeed
      expect(() => service.db.exec('BEGIN; COMMIT;')).not.toThrow();

      // Same check for SyncLedger.currentPage on revision mismatch error
      expect(() => service.currentPage(scope, 0, 10, actor, 9999)).toThrow('READ_REVISION_CHANGED');
      expect(() => service.db.exec('BEGIN; COMMIT;')).not.toThrow();
    } finally {
      service.close();
    }
  });

  it('reads dataRevision, ledger digest, and lastCommittedAt from the same atomic snapshot', () => {
    const dir = makeTempDir('wave24-p1-05-atomic-');
    const service = new CompatibleSyncService(join(dir, 'sync.db'));
    try {
      const scope = makeScope();
      const record = makeRecord('gpt-5.4');
      const actor = { role: 'device' as const, deviceId: scope.deviceId };
      service.register(scope, 'Laptop', { role: 'owner', subject: 'owner', reason: 'wave24 test' });
      const batchId = '33333333-3333-4333-8333-333333333333';
      const built = fromEvents([record.event], scope, undefined, batchId);
      service.begin(built.header, actor);
      service.stage(scope.deviceId, batchId, 0, built.records, actor);
      service.commit(scope.deviceId, batchId, actor);

      const snapshots = projectionAllRanges(service, dir, ['30d'], 0, undefined, Date.parse('2026-11-10T12:00:00+08:00'));
      const snap = snapshots['30d']!;
      expect(snap.sync?.readMode).toBe('v2');
      expect(snap.sync?.dataRevision).toBe(1);
      expect(snap.sync?.ledger).toMatch(/^[a-f0-9]{64}$/);
      expect(snap.sync?.lastCommittedAt).toBeDefined();
    } finally {
      service.close();
    }
  });
});
