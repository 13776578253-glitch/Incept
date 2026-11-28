import { DatabaseSync } from 'node:sqlite';
import { hash } from '../adapters/local/imports/identity';
import { initializeUsageRateCatalog, publishUsageRates, readUsageRates } from '../adapters/local/usage-rate-catalog';
import type { BillingRate, BillingUsage } from '../domain/usage-billing';
import { billingMappingDigest, parseBillingChannelMappings } from './usage-billing-channel-mappings';

type Anchor = { origin: string; kind: string; value: string };
type Member = { scope: string; position: number; observation: string; kind: string; value: string; event_id: string };
export type BillingRules = {
  version: 1;
  normalizeV1: boolean;
  rates: { rate: BillingRate; closeAt?: number }[];
  mappings: Parameters<typeof parseBillingChannelMappings>[0];
  evidence: {
    blocked: Anchor[];
    anchors: (Anchor & { event_id: string })[];
    members: Member[];
    usage?: Record<string, Pick<BillingUsage, 'timestampPrecision' | 'cacheWriteTtl' | 'cacheWriteTokensByTtl'>>;
    prices?: { model: string; url: string; catalogUrl: string; observedAt: string; officialDigest: string; catalogDigest: string }[];
  };
};

export function loadBillingRules(rules: BillingRules) {
  if (rules.version !== 1 || typeof rules.normalizeV1 !== 'boolean') throw Error('BILLING_RULES_VERSION_UNSUPPORTED');
  const db = new DatabaseSync(':memory:');
  try {
    initializeUsageRateCatalog(db);
    db.exec('BEGIN');
    for (const { rate, closeAt } of [...rules.rates].sort((a, b) => a.rate.effectiveFrom - b.rate.effectiveFrom)) {
      publishUsageRates(db, [rate]);
      if (closeAt !== undefined) {
        const row = db.prepare('SELECT version FROM usage_reference_rate_versions WHERE model=? AND effective_from=?')
          .get(rate.model, rate.effectiveFrom);
        publishUsageRates(db, [], [{ version: String(row?.version), at: closeAt }]);
      }
    }
    db.exec('COMMIT');
    const rates = readUsageRates(db);
    const mappings = parseBillingChannelMappings(rules.mappings);
    return { rates, mappings, digest: hash(['billing-rules/1', rules]), mappingDigest: billingMappingDigest(mappings) };
  } finally {
    db.close();
  }
}

export function exportReviewedBillingRules(db: DatabaseSync, run: string): BillingRules {
  const stored = db.prepare('SELECT result_json FROM usage_billing_runs WHERE id=?').get(run);
  if (!stored?.result_json) throw Error('BILLING_RUN_NOT_FOUND');
  const result = JSON.parse(String(stored.result_json));
  const rates = db.prepare('SELECT rate_json,effective_to FROM usage_reference_rate_versions ORDER BY model,effective_from').all().map(row => {
    const rate: BillingRate = JSON.parse(String(row.rate_json));
    return { rate, ...(row.effective_to !== null && row.effective_to !== rate.effectiveTo ? { closeAt: Number(row.effective_to) } : {}) };
  });
  const blocked = db.prepare('SELECT origin,kind,value FROM usage_identity_conflicts ORDER BY origin,kind,value').all() as Anchor[];
  // A normal V4 anchor has a deterministic ID. Only exceptions are input to a rebuild.
  const anchors = (db.prepare('SELECT origin,kind,value,event_id FROM usage_event_anchors ORDER BY origin,kind,value').all() as BillingRules['evidence']['anchors'])
    .filter(row => row.event_id !== hash(['usage-event/1', row.origin, JSON.stringify([row.kind, row.value])]));
  const members = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='usage_conflict_resolutions'").get() ? db.prepare(`
    SELECT DISTINCT l.scope,l.position,l.observation,l.anchor_kind kind,l.anchor_value value,l.event_id
      FROM usage_conflict_resolutions r JOIN json_each(r.decision_json) d
      JOIN usage_ledger_identity_disposition l ON l.scope=json_extract(d.value,'$.scope')
        AND l.position=json_extract(d.value,'$.position') AND l.observation=json_extract(d.value,'$.observation')
      WHERE l.disposition='mapped' ORDER BY l.scope,l.position,l.observation`).all() as Member[] : [];
  const rules: BillingRules = { version: 1, normalizeV1: false, rates,
    mappings: { version: 2, rules: result.channelMappings ?? [] }, evidence: { blocked, anchors, members } };
  if (loadBillingRules(rules).rates.version !== result.catalog) throw Error('BILLING_CATALOG_CHANGED');
  return rules;
}
