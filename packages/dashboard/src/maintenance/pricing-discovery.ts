import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hash } from '../adapters/local/imports/identity';
import { TRANSFER_SOURCES, type TransferSource } from '../domain/imports';
import type { BillingRate } from '../domain/usage-billing';
import { atomicPricingFile, publishPricingRules, readPricingPointer, readPricingRuntime, rebuildPricingState, type PricingApproval } from '../usage/pricing-release';
import type { BillingRules } from '../usage/pricing';
import { readManagedBillingCheckpoint } from '../sync/managed-billing';
import { modelsDevUrl, pricingProviders } from './pricing-sources';

export const pricingIntervalMs = 15 * 60_000;
const cacheLifetimeMs = 6 * 60 * 60_000;
const batchSize = 32;
type Missing = { source: TransferSource; model: string; observations: number; tokens: number; firstSeen: number };
type Candidate = { id: string; provider: string; missing: Missing; rate: BillingRate; exact: boolean;
  verifiedFrom?: number; observedAt: string; url: string; officialDigest: string; catalogDigest: string };
type Discovery = { release: string; checkedAt: string; nextAt: number; failureCount: number; error?: string;
  missing: Missing[]; candidates: Candidate[]; reviewRequired?: boolean };
type Decision = { id: string; actor: string; effectiveFrom: number; at: string };
type Policy = NonNullable<PricingApproval['policy']>;
type CachedResponse = { observedAt: string; etag?: string; body: string };

function readOptional<T>(file: string): T | undefined {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

const discoveryPath = (root: string) => join(root, 'discovery.json');
const decisionPath = (root: string, id: string) => join(root, 'decisions', id + '.json');

export function readPricingDiscovery(root: string) {
  const report = readOptional<Discovery>(discoveryPath(root));
  return report?.release === readPricingPointer(root)?.id ? report : undefined;
}

export function approvePricingCandidate(root: string, id: string, effectiveFrom: number, actor: string) {
  if (!/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(effectiveFrom) || effectiveFrom <= 0
    || effectiveFrom > Date.now() || !actor.trim()) throw Error('INVALID_PRICING_DECISION');
  const candidate = readPricingDiscovery(root)?.candidates.find(row => row.id === id);
  if (!candidate || effectiveFrom > candidate.missing.firstSeen) throw Error('PRICING_CANDIDATE_CHANGED');
  mkdirSync(join(root, 'decisions'), { recursive: true, mode: 0o700 });
  const at = new Date().toISOString();
  atomicPricingFile(decisionPath(root, id), JSON.stringify({ id, actor, effectiveFrom, at } satisfies Decision));
  return { id, at };
}

function missingGroups(state: string): Missing[] {
  const db = new DatabaseSync(state, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');
    return db.prepare(`SELECT source,model,COUNT(*) observations,SUM(tokens) tokens,MIN(timestamp) firstSeen
      FROM billing_members WHERE status='unpriced' AND reason='RATE_NOT_FOUND' AND silent=0
      GROUP BY source,model ORDER BY tokens DESC,source,model`).all() as Missing[];
  } finally { db.close(); }
}

async function cachedResponse(root: string, name: string, url: string, capacity: number, fetcher: typeof fetch, now: number) {
  const file = join(root, name + '.json');
  const saved = readOptional<CachedResponse>(file);
  if (saved && now - Date.parse(saved.observedAt) < cacheLifetimeMs) return { value: saved, save() {} };
  const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: saved?.etag ? { 'If-None-Match': saved.etag } : undefined });
  const observedAt = new Date(now).toISOString();
  if (response.status === 304 && saved) {
    const renewed = { ...saved, observedAt };
    return { value: renewed, save: () => atomicPricingFile(file, JSON.stringify(renewed)) };
  }
  if (!response.ok || !response.body) throw Error('PRICING_UPSTREAM_' + response.status);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.length;
      if (bytes > capacity) throw Error('PRICING_RESPONSE_LIMIT');
      chunks.push(chunk.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const fresh = { observedAt, etag: response.headers.get('etag') ?? undefined, body: Buffer.concat(chunks).toString('utf8') };
  return { value: fresh, save: () => atomicPricingFile(file, JSON.stringify(fresh)) };
}

function approvalBatch(root: string, candidates: Candidate[], rules: BillingRules, now: number) {
  const policy = readOptional<Policy>(join(root, 'policy.json'));
  const known = new Set(rules.rates.map(row => row.rate.model));
  const manual = candidates.flatMap(candidate => {
    const decision = readOptional<Decision>(decisionPath(root, candidate.id));
    const missingAlias = !candidate.exact
      && !rules.mappings.rules.some(r => r.channel === candidate.missing.source && r.model === candidate.missing.model);
    return decision?.id === candidate.id && (!known.has(candidate.rate.model) || missingAlias) ? [{ candidate, decision }] : [];
  });
  if (manual.length) {
    // Keep independently approved rate boundaries separate.
    const { candidate, decision } = manual[0];
    return { candidates: [candidate], decision, approval: { kind: 'owner', actor: decision.actor,
      at: decision.at, evidence: candidate.id, candidates: [candidate.id] } satisfies PricingApproval };
  }
  if (!policy?.actor.trim() || !Number.isSafeInteger(policy.maxBackfillDays) || policy.maxBackfillDays < 0
    || !(now < Date.parse(policy.expiresAt))) return undefined;
  const allowed = candidates.filter(row => row.exact && row.verifiedFrom !== undefined
    && row.missing.firstSeen >= row.verifiedFrom && now - row.missing.firstSeen <= policy.maxBackfillDays * 86_400_000
    && policy.providers.includes(row.provider) && !known.has(row.rate.model));
  if (!allowed.length) return undefined;
  return { candidates: allowed, decision: undefined, approval: { kind: 'policy', actor: policy.actor, at: new Date(now).toISOString(),
    evidence: hash(['pricing-owner-policy/1', policy, allowed.map(row => row.id)]), policy,
    candidates: allowed.map(row => row.id) } satisfies PricingApproval };
}

type DiscoveryOptions = { root: string; source: string; algorithm: Uint8Array; now?: number; fetcher?: typeof fetch };

/** The independent scheduler holds the publisher lock while invoking this function. */
export async function runPricingDiscovery({ root, source, algorithm, now = Date.now(), fetcher = fetch }: DiscoveryOptions) {
  const runtime = readPricingRuntime(root, source);
  if (!runtime) return { status: 'unconfigured' };
  let checkpoint;
  try { checkpoint = existsSync(runtime.input.state) ? readManagedBillingCheckpoint(runtime.input, 'all') : undefined; }
  catch (error) {
    if (![11, 26].includes((error as { errcode?: number }).errcode ?? 0)) throw error;
  }
  if (!checkpoint) return { status: 'rebuilt', ...await rebuildPricingState(root, source, now, algorithm) };
  const old = readPricingDiscovery(root);
  const ownerDecision = old?.candidates.some(c => existsSync(decisionPath(root, c.id))
    && (!runtime.release.rules.rates.some(r => r.rate.model === c.rate.model)
      || !c.exact && !runtime.release.rules.mappings.rules.some(r => r.channel === c.missing.source && r.model === c.missing.model)));
  if (old?.release === runtime.release.id && now < old.nextAt && !ownerDecision) return { status: 'waiting', nextAt: old.nextAt };
  const missing = missingGroups(runtime.input.state);
  const directory = join(root, 'upstream');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const candidates: Candidate[] = [];
  const report: Discovery = { release: runtime.release.id, checkedAt: new Date(now).toISOString(),
    nextAt: now + pricingIntervalMs, failureCount: 0, missing: missing.slice(0, 256), candidates };
  try {
    for (const provider of pricingProviders) {
      const eligible = missing.flatMap(row => {
        if (!TRANSFER_SOURCES.includes(row.source)) return [];
        const match = provider.match(row.model);
        return match ? [{ row, match }] : [];
      }).slice(0, batchSize);
      if (!eligible.length) continue;
      const catalog = await cachedResponse(directory, 'models-dev', modelsDevUrl, 16 * 1024 ** 2, fetcher, now);
      const official = await cachedResponse(directory, provider.id, provider.url, 2 * 1024 ** 2, fetcher, now);
      const quotes = provider.validate(JSON.parse(catalog.value.body), official.value.body, official.value.observedAt);
      catalog.save();
      official.save();
      for (const { row, match } of eligible) {
        const quote = quotes.get(match.model);
        if (!quote) continue;
        const { model, cacheWriteTtl, perMillion, observedAt, officialDigest, catalogDigest, url, confirmedFrom } = quote;
        const rate: BillingRate = { model, provider: quote.provider, currency: 'USD', effectiveFrom: confirmedFrom ?? Date.parse(observedAt),
          perMillion, cacheWriteTtl, evidence: url };
        candidates.push({ id: hash(['pricing-candidate/1', row.source, row.model, model, confirmedFrom, perMillion, cacheWriteTtl]),
          provider: provider.id, missing: row, rate, exact: match.exact, verifiedFrom: confirmedFrom, observedAt, url, officialDigest, catalogDigest });
      }
    }
  } catch (error) {
    const failureCount = (old?.failureCount ?? 0) + 1;
    const code = error instanceof Error && /^[A-Z0-9_]{3,64}$/.test(error.message) ? error.message : 'PRICING_SOURCE_UNAVAILABLE';
    atomicPricingFile(discoveryPath(root), JSON.stringify({ ...report, candidates: old?.candidates ?? [],
      nextAt: now + pricingIntervalMs * 2 ** Math.min(failureCount - 1, 3), error: code, failureCount }));
    return { status: 'source-unavailable', error: code };
  }
  atomicPricingFile(discoveryPath(root), JSON.stringify(report));
  const batch = approvalBatch(root, candidates, runtime.release.rules, now);
  if (!batch) return { status: 'discovered', candidates: candidates.length };
  const rules = structuredClone(runtime.release.rules);
  rules.normalizeV1 = true;
  const prices = rules.evidence.prices ??= [];
  for (const row of batch.candidates) {
    const { id, missing: raw, observedAt, url, officialDigest, catalogDigest } = row;
    if (!rules.rates.some(entry => entry.rate.model === row.rate.model)) {
      rules.rates.push({ rate: { ...row.rate, effectiveFrom: batch.decision?.effectiveFrom ?? row.rate.effectiveFrom } });
      prices.push({ model: row.rate.model, catalogUrl: modelsDevUrl, observedAt, url, officialDigest, catalogDigest });
    }
    if (!row.exact && batch.decision) {
      if (rules.mappings.rules.some(r => r.channel === raw.source && r.model === raw.model)) throw Error('PRICE_MAPPING_REVIEW_REQUIRED');
      rules.mappings.rules.push({ channel: raw.source, model: raw.model, action: 'map', canonicalModel: row.rate.model,
        evidence: id + ' ' + url });
    }
  }
  const result = await publishPricingRules({ root, source, rules, algorithm, approval: batch.approval, now, onlyFill: true,
    beforeActivate() {
      const effective = approvalBatch(root, candidates, runtime.release.rules, Date.now());
      if (effective?.approval.evidence !== batch.approval.evidence) throw Error('PRICING_APPROVAL_CHANGED');
    } });
  if (result.status === 'review-required') atomicPricingFile(discoveryPath(root), JSON.stringify({ ...report, reviewRequired: true }));
  return result;
}
