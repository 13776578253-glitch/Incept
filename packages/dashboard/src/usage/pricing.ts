import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { hash } from '../adapters/local/imports/identity';
import {
  initializeUsageRateCatalog,
  publishUsageRates,
  readUsageRates,
} from '../adapters/local/usage-rate-catalog';
import { TRANSFER_SOURCES, type TransferSource } from '../domain/imports';
import {
  billingComponents,
  estimateUsage,
  usageComponentRates,
  type BillingRate,
  type BillingUsage,
} from '../domain/usage-billing';
import defaultChannelMappings from './pricing/channel-mappings.json';
import defaultReferenceCatalog from './pricing/reference-catalog.json';

export { defaultChannelMappings, defaultReferenceCatalog };

export type ChannelMapping = {
  channel: TransferSource;
  model: string;
  evidence: string;
} & (
  | { action: 'map'; canonicalModel: string }
  | { action: 'exclude' }
  | { action: 'silence-missing-cache-write' }
);

export const kimiPricingModels = ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'] as const;
export type KimiPricingModel = (typeof kimiPricingModels)[number];

type Anchor = { origin: string; kind: string; value: string };
type Member = {
  scope: string;
  position: number;
  observation: string;
  kind: string;
  value: string;
  event_id: string;
};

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
    prices?: {
      model: string;
      url: string;
      catalogUrl: string;
      observedAt: string;
      officialDigest: string;
      catalogDigest: string;
    }[];
  };
};

const mappingKey = (channel: TransferSource, model: string) => JSON.stringify([channel, model]);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value && value === value.trim();

export function readBillingChannelMappings(path?: string) {
  return parseBillingChannelMappings(
    path === undefined
      ? (defaultChannelMappings as { version: number; rules: ChannelMapping[] })
      : JSON.parse(readFileSync(path, 'utf8')),
  );
}

export function parseBillingChannelMappings(input: { version: number; rules: ChannelMapping[] }) {
  const rules = new Map<string, ChannelMapping>();
  if (input?.version !== 2 || !Array.isArray(input.rules)) {
    throw new Error('INVALID_BILLING_CHANNEL_MAPPINGS');
  }

  for (const rule of input.rules) {
    if (!rule || !TRANSFER_SOURCES.includes(rule.channel) || !isText(rule.model) || !isText(rule.evidence)) {
      throw new Error('INVALID_BILLING_CHANNEL_MAPPING');
    }
    const { channel, model, evidence, action } = rule;
    const id = mappingKey(channel, model);
    if (rules.has(id)) throw new Error('DUPLICATE_BILLING_CHANNEL_MAPPING');
    if (action === 'map' && isText(rule.canonicalModel) && rule.canonicalModel !== model) {
      rules.set(id, { channel, model, evidence, action, canonicalModel: rule.canonicalModel });
    } else if (action === 'exclude' || action === 'silence-missing-cache-write') {
      rules.set(id, { channel, model, evidence, action });
    } else {
      throw new Error('INVALID_BILLING_CHANNEL_MAPPING');
    }
  }

  return {
    rules: [...rules.keys()].sort().map(id => rules.get(id)!),
    get: (channel: TransferSource, model: string) => rules.get(mappingKey(channel, model)),
  };
}

export function billingMappingDigest(mappings: Pick<ReturnType<typeof readBillingChannelMappings>, 'rules'>): string {
  return hash(['billing-mappings/1', mappings.rules]);
}

export function kimiPricingIdentity(value: string) {
  const match = /^(?:moonshotai\/)?(kimi-k3\.1-pro(?:-highspeed)?)(?:-(low|high|max))?$/.exec(
    value.trim().toLowerCase(),
  );
  if (!match) return undefined;
  return { model: match[1] as KimiPricingModel, effort: match[2] };
}

export function resolveBillingModel(
  source: TransferSource,
  raw: string,
  mappings: ReturnType<typeof readBillingChannelMappings>,
  normalizeV1 = false,
) {
  const mapping = mappings.get(source, raw);
  const identity = normalizeV1 ? kimiPricingIdentity(raw) : undefined;
  return { model: mapping?.action === 'map' ? mapping.canonicalModel : (identity?.model ?? raw), mapping };
}

export function estimateLedgerUsage(
  event: BillingUsage,
  rates: ReturnType<typeof readUsageRates>,
  mappings: ReturnType<typeof readBillingChannelMappings>,
  normalizeV1 = false,
) {
  const counters = {
    input: event.inputTokens,
    output: event.outputTokens,
    cacheRead: event.cacheReadTokens,
    cacheWrite: event.cacheCreationTokens,
    reasoning: event.reasoningTokens,
  };
  const tokens = Object.values(counters).reduce((sum, count) => sum + count, 0);
  const { model: resolved, mapping } = resolveBillingModel(event.source, event.modelName, mappings, normalizeV1);
  const exact = !mapping && resolved !== event.modelName ? rates.select(event.modelName, event) : undefined;
  const model = exact ? event.modelName : resolved;
  const selected = exact ?? rates.select(model, event);
  const charge = mapping?.action === 'exclude'
    ? { status: 'excluded' as const, reason: 'CHANNEL_ROUTE_EXCLUDED' }
    : estimateUsage(event, selected);
  const perMillion = selected && usageComponentRates(event, selected.rate);
  const silent = charge.status === 'unpriced'
    && charge.reason === 'RATE_COMPONENT_MISSING'
    && mapping?.action === 'silence-missing-cache-write'
    && perMillion
    && counters.cacheWrite > 0
    && perMillion.cacheWrite === undefined
    && billingComponents.every(
      component => component === 'cacheWrite' || counters[component] === 0 || perMillion[component] !== undefined,
    );

  return { counters, tokens, model, charge, silent: !!silent };
}

export function loadBillingRules(rules: BillingRules) {
  if (rules.version !== 1 || typeof rules.normalizeV1 !== 'boolean') {
    throw new Error('BILLING_RULES_VERSION_UNSUPPORTED');
  }
  const db = new DatabaseSync(':memory:');
  try {
    initializeUsageRateCatalog(db);
    db.exec('BEGIN');
    for (const { rate, closeAt } of [...rules.rates].sort((a, b) => a.rate.effectiveFrom - b.rate.effectiveFrom)) {
      publishUsageRates(db, [rate]);
      if (closeAt !== undefined) {
        const row = db
          .prepare('SELECT version FROM usage_reference_rate_versions WHERE model=? AND effective_from=?')
          .get(rate.model, rate.effectiveFrom);
        publishUsageRates(db, [], [{ version: String(row?.version), at: closeAt }]);
      }
    }
    db.exec('COMMIT');
    const rates = readUsageRates(db);
    const mappings = parseBillingChannelMappings(rules.mappings);
    return {
      rates,
      mappings,
      digest: hash(['billing-rules/1', rules]),
      mappingDigest: billingMappingDigest(mappings),
    };
  } finally {
    db.close();
  }
}

export function exportReviewedBillingRules(db: DatabaseSync, run: string): BillingRules {
  const stored = db.prepare('SELECT result_json FROM usage_billing_runs WHERE id=?').get(run);
  if (!stored?.result_json) throw new Error('BILLING_RUN_NOT_FOUND');

  const result = JSON.parse(String(stored.result_json));
  const rates = db
    .prepare('SELECT rate_json, effective_to FROM usage_reference_rate_versions ORDER BY model, effective_from')
    .all()
    .map(row => {
      const rate: BillingRate = JSON.parse(String(row.rate_json));
      return {
        rate,
        ...(row.effective_to !== null && row.effective_to !== rate.effectiveTo ? { closeAt: Number(row.effective_to) } : {}),
      };
    });

  const blocked = db
    .prepare('SELECT origin, kind, value FROM usage_identity_conflicts ORDER BY origin, kind, value')
    .all() as Anchor[];
  const anchors = (
    db
      .prepare('SELECT origin, kind, value, event_id FROM usage_event_anchors ORDER BY origin, kind, value')
      .all() as BillingRules['evidence']['anchors']
  ).filter(row => row.event_id !== hash(['usage-event/1', row.origin, JSON.stringify([row.kind, row.value])]));

  const members = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='usage_conflict_resolutions'").get()
    ? (db.prepare(`
        SELECT DISTINCT l.scope, l.position, l.observation, l.anchor_kind kind, l.anchor_value value, l.event_id
        FROM usage_conflict_resolutions r
        JOIN json_each(r.decision_json) d
        JOIN usage_ledger_identity_disposition l
          ON l.scope = json_extract(d.value, '$.scope')
         AND l.position = json_extract(d.value, '$.position')
         AND l.observation = json_extract(d.value, '$.observation')
        WHERE l.disposition = 'mapped'
        ORDER BY l.scope, l.position, l.observation
      `).all() as Member[])
    : [];

  const rules: BillingRules = {
    version: 1,
    normalizeV1: false,
    rates,
    mappings: { version: 2, rules: result.channelMappings ?? [] },
    evidence: { blocked, anchors, members },
  };
  if (loadBillingRules(rules).rates.version !== result.catalog) {
    throw new Error('BILLING_CATALOG_CHANGED');
  }
  return rules;
}
