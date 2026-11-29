import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CompatibleSyncService } from '../adapters/local/imports/sync/legacy';
import { hash } from '../adapters/local/imports/identity';
import { estimateUsage, type BillingRate } from '../domain/usage-billing';
import type { TransferEvent } from '../domain/imports';
import { readPublishedBilling } from '../adapters/runtime/billing-publication';
import { publishPricingRules, readPricingRuntime, rebuildPricingState, readPricingRelease, withPricingWriter } from '../sync/billing-release';
import type { BillingRules } from '../sync/billing-rules';
import { approvePricingCandidate, readPricingDiscovery, runPricingDiscovery, pricingIntervalMs } from '../sync/pricing-discovery';
import { readManagedBillingCheckpoint, updateManagedBilling } from '../sync/managed-billing';
import { fromEvents } from './fixtures/events';

const now = Date.parse('2026-11-28T12:00:00Z');
const at = Date.parse('2026-11-27T12:00:00Z');
const owner = { role: 'owner', subject: 'test', reason: 'fixture' } as const;
const approval = { kind: 'owner', actor: 'test', evidence: 'fixture', at: new Date(at).toISOString() } as const;
const scope = { source: 'claudeCode', sessionId: 'pricing', originId: 'origin',
  deviceId: '02421821-b6f6-4292-8271-9546f7d65ddd' } as const;
const rate: BillingRate = { provider: 'fixture', model: 'known', currency: 'USD', evidence: 'fixture',
  effectiveFrom: at - 3600000, perMillion: { input: '2', output: '10', cacheRead: '0.2' } };
const emptyRules = (): BillingRules => ({ version: 1, normalizeV1: false, rates: [{ rate }],
  mappings: { version: 2, rules: [] }, evidence: { blocked: [], anchors: [], members: [] } });
const fakeAlgorithm = Buffer.from('fixture algorithm');
const folders: string[] = [];

function fixture(models: string[]) {
  const directory = mkdtempSync(join(tmpdir(), 'incept-automatic-pricing-'));
  folders.push(directory);
  const source = join(directory, 'v4.db'), root = join(directory, 'pricing');
  mkdirSync(root);
  const events: TransferEvent[] = models.map((modelName, i) => ({
    source: scope.source, sessionId: scope.sessionId, eventId: hash([i, modelName]), timestampMs: at + i,
    modelName, projectKey: 'fixture', projectName: 'Fixture', inputTokens: 9465, outputTokens: 80,
    cacheReadTokens: 16640, cacheCreationTokens: 0, reasoningTokens: 0,
  }));
  const batch = fromEvents(events, scope, undefined, 'first-pricing-batch');
  const service = new CompatibleSyncService(source);
  try {
    service.register(scope, 'fixture', owner);
    service.begin(batch.header, owner);
    service.stage(scope.deviceId, batch.header.batchId, 0, batch.records, owner);
    expect(service.commit(scope.deviceId, batch.header.batchId, owner).status).toBe('committed');
  } finally { service.close(); }
  return { root, source, events, batch };
}

const mockOfficial = `| kimi-k3.1-pro | $2.00 / MTok | $10.00 / MTok | $0.20 / MTok | $2.00 / MTok | $4.00 / MTok |
| kimi-k3.1-pro-highspeed | $4.00 / MTok | $20.00 / MTok | $0.20 / MTok | $4.00 / MTok | $8.00 / MTok |
Rates checked on October 24, 2026.`;
const mockCatalog = { moonshotai: { models: { 'kimi-k3.1-pro': { cost: { input: 2, output: 10, cache_read: 0.2, cache_write: 2 } },
  'kimi-k3.1-pro-highspeed': { cost: { input: 4, output: 20, cache_read: 0.2, cache_write: 4 } } } } };
const mockFetcher = () => vi.fn(async (url: URL | RequestInfo) => new Response(
  String(url).includes('models.dev') ? JSON.stringify(mockCatalog) : mockOfficial));
const publish = (f: ReturnType<typeof fixture>, rules = emptyRules()) => withPricingWriter(f.root,
  () => publishPricingRules({ ...f, rules, approval, algorithm: fakeAlgorithm, now }));

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

it('discovers and manually confirms the observed Kimi alias, then rebuilds with only frozen inputs', async () => {
  const f = fixture(['k3.1-pro']);
  const baseline = await publish(f);
  expect(baseline.status).toBe('published');
  const old = readPricingRuntime(f.root, f.source)!;
  const fetcher = mockFetcher();
  const discover = () => withPricingWriter(f.root, () => runPricingDiscovery({ ...f, algorithm: fakeAlgorithm, fetcher, now }));
  expect(await discover()).toEqual({ status: 'discovered', candidates: 1 });
  const [candidate] = readPricingDiscovery(f.root)!.candidates;
  expect(candidate).toMatchObject({ exact: false, rate: { model: 'kimi-k3.1-pro' } });
  await withPricingWriter(f.root, () => approvePricingCandidate(f.root, candidate.id, candidate.verifiedFrom!, 'test'));
  const updated = await discover();
  expect(updated).toMatchObject({ status: 'published', impact: { filled: 1, identityChanges: 0, otherChanges: 0 } });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const active = readPricingRuntime(f.root, f.source)!;
  expect(active.input.state).not.toBe(old.input.state);
  expect(active.release.revision).toBe(old.release.revision);
  expect(readManagedBillingCheckpoint(old.input, 'all')).toMatchObject({ estimatedCostUsd: '0', unpricedTokens: 26185 });
  const result = readManagedBillingCheckpoint(active.input, 'all');
  expect(result).toMatchObject({ estimatedCostUsd: '0.023058', estimatedTokens: 26185, pricingRelease: active.release.id });
  vi.stubEnv('INCEPT_BILLING_PRICING_ROOT', f.root);
  vi.stubEnv('INCEPT_BILLING_PUBLICATION_MODE', 'managed');
  const published = await readPublishedBilling('all', f.source, '');
  expect(published.breakdown?.models[0]).toMatchObject({ model: 'kimi-k3.1-pro', estimatedCostUsd: '0.023058',
    unitPricing: { inputPerMillion: 2, outputPerMillion: 10, cacheReadPerMillion: 0.2,
      cacheWriteTtlPerMillion: { '5m': 2, '1h': 4 }, basis: 'published' } });
  expect(readManagedBillingCheckpoint({ ...old.input, state: active.input.state }, 'all')).toBeUndefined();
  const fresh = fixture(['k3.1-pro']);
  const rebuiltRoot = join(fresh.root, 'offline');
  mkdirSync(rebuiltRoot);
  mkdirSync(join(rebuiltRoot, 'releases'));
  writeFileSync(join(rebuiltRoot, 'active.json'), readFileSync(join(f.root, 'active.json')));
  writeFileSync(join(rebuiltRoot, 'releases', active.release.id + '.json'), JSON.stringify(active.release));
  await withPricingWriter(rebuiltRoot, () => rebuildPricingState(rebuiltRoot, f.source, now, fakeAlgorithm));
  const rebuilt = readPricingRuntime(rebuiltRoot, f.source)!;
  expect(readManagedBillingCheckpoint(rebuilt.input, 'all')).toEqual(result);
  expect(await withPricingWriter(f.root, () => publishPricingRules({ ...f, rules: old.release.rules, approval,
    algorithm: fakeAlgorithm, now, rollback: true }))).toMatchObject({ status: 'published' });
  expect(readManagedBillingCheckpoint(readPricingRuntime(f.root, f.source)!.input, 'all')?.estimatedCostUsd).toBe('0');
  const rolledBack = await readPublishedBilling('all', f.source, '');
  expect(rolledBack.breakdown?.models.every(model => model.unitPricing === undefined)).toBe(true);
});

it('automatically publishes exact Kimi tiers and retains the active pointer on source or publication failure', async () => {
  const f = fixture(['kimi-k3.1-pro-high', 'kimi-k3.1-pro-highspeed']);
  await publish(f);
  const active = readPricingRuntime(f.root, f.source)!;
  writeFileSync(join(f.root, 'policy.json'), JSON.stringify({ actor: 'test', providers: ['moonshotai'],
    expiresAt: new Date('2100-01-01T00:00:00Z').toISOString(), maxBackfillDays: 365 }));
  const run = (fetcher: typeof fetch, time: number) => withPricingWriter(f.root,
    () => runPricingDiscovery({ ...f, algorithm: fakeAlgorithm, fetcher, now: time }));
  const failing = vi.fn(async () => new Response(null, { status: 429 }));
  expect(await run(failing, now)).toMatchObject({ status: 'source-unavailable' });
  expect(await run(failing, now + 1)).toMatchObject({ status: 'waiting' });
  expect(readPricingRuntime(f.root, f.source)?.pointer).toEqual(active.pointer);
  const fetcher = mockFetcher();
  expect(await run(fetcher, now + pricingIntervalMs)).toMatchObject({ status: 'published', impact: { filled: 2, otherChanges: 0 } });
  const updated = readPricingRuntime(f.root, f.source)!;
  expect(readManagedBillingCheckpoint(updated.input, 'all')?.estimatedCostUsd).toBe('0.065846');
  expect(readPricingRelease(f.root, updated.release.id).rules.evidence.prices).toHaveLength(2);
  expect(await run(fetcher, now + 2 * pricingIntervalMs)).toMatchObject({ status: 'discovered', candidates: 0 });
  expect(await publish(f, updated.release.rules)).toMatchObject({ status: 'unchanged' });
  await expect(withPricingWriter(f.root, () => publishPricingRules({ ...f, rules: active.release.rules, now,
    algorithm: fakeAlgorithm, approval, rollback: true, beforeActivate: () => { throw Error('INTERRUPTED'); } }))).rejects.toThrow('INTERRUPTED');
  expect(readPricingRuntime(f.root, f.source)?.pointer).toEqual(updated.pointer);
});

it('gates automatic publication on member differences and isolates old workers after a concurrent V4 commit', async () => {
  const f = fixture(['known', 'unpriced']);
  await publish(f);
  const old = readPricingRuntime(f.root, f.source)!;
  const newRate = { ...rate, model: 'unpriced' };
  const bad = emptyRules();
  bad.rates = [{ rate: { ...rate, perMillion: { ...rate.perMillion, input: '4' } } }, { rate: newRate }];
  const policy = { ...approval, kind: 'policy' as const };
  expect(await withPricingWriter(f.root, () => publishPricingRules({ ...f, rules: bad, approval: policy, now,
    algorithm: fakeAlgorithm }))).toMatchObject({ status: 'review-required', impact: { filled: 1, otherChanges: 1 } });
  const next = emptyRules();
  next.rates.push({ rate: newRate });
  const append = fromEvents([...f.events, { ...f.events[0], timestampMs: at + 2, eventId: hash('appended') }], scope, f.batch.header, 'concurrent');
  await withPricingWriter(f.root, () => publishPricingRules({ ...f, rules: next, approval: policy, now, algorithm: fakeAlgorithm,
    beforeActivate() {
      const service = new CompatibleSyncService(f.source);
      try {
        service.begin(append.header, owner);
        service.stage(scope.deviceId, append.header.batchId, 0, append.records, owner);
        expect(service.commit(scope.deviceId, append.header.batchId, owner).status).toBe('committed');
      } finally { service.close(); }
    } }));
  const active = readPricingRuntime(f.root, f.source)!;
  updateManagedBilling(old.input, now);
  updateManagedBilling(active.input, now);
  vi.stubEnv('INCEPT_BILLING_PRICING_ROOT', f.root);
  vi.stubEnv('INCEPT_BILLING_PUBLICATION_MODE', 'managed');
  const visible = await readPublishedBilling('all', f.source, '');
  expect(visible).toMatchObject({ estimatedTokens: 78555, pricingGeneration: 2, pricingRelease: active.release.id });
  expect(readManagedBillingCheckpoint(old.input, 'all')?.unpricedTokens).toBe(26185);
});

it('uses and annotates the 5m default, explicit 1h and split cache-write evidence', async () => {
  const { events: [raw] } = fixture(['kimi-k3.1-pro']);
  const usage = { ...raw, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 1_000_000 };
  const selected = { version: 'kimi', rate: { ...rate, cacheWriteTtl: { '5m': '2', '1h': '4' } } };
  expect(estimateUsage(usage, selected)).toMatchObject({ amount: '2', cacheWriteBasis: 'default-5m' });
  expect(estimateUsage({ ...usage, cacheWriteTtl: '1h' }, selected)).toMatchObject({ amount: '4', cacheWriteBasis: '1h' });
  expect(estimateUsage({ ...usage, cacheWriteTokensByTtl: { '5m': 500_000, '1h': 500_000 } }, selected))
    .toMatchObject({ amount: '3', cacheWriteBasis: 'split' });
});
