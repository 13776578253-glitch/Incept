import 'server-only';

import { createHash } from 'node:crypto';
import channelMappings from './pricing/channel-mappings.json';
import {
  dashboardDate,
  emptyDashboard,
  isExcludedBillingModelName,
  publicDashboardSummary,
  resolveModelIdentity,
  type BillingModelCost,
  type BillingReadResponse,
  type DailyUsagePoint,
  type ModelUsageSummary,
  type MonthlyUsagePoint,
  type TokenDashboardData,
  type TransferSource,
  type UsageRange,
} from '../domain';
import { readDashboardSnapshot } from '../adapters';
import { readPublishedBilling } from '../adapters/runtime/billing-publication';

export type ViewStamp = {
  dataset: string;
  ledgerRevision: number;
  day: string;
  pricingRelease: string | null;
  presentationConfig: string;
  diagnosticsRevision: string | null;
};

export type DashboardViewerRole = 'guest' | 'pro' | 'owner';

export type DashboardViewResult = {
  data: TokenDashboardData;
  hasSnapshot: boolean;
  stamp: ViewStamp;
  pricingGeneration?: number;
  excludedModels: ReadonlySet<string>;
};

type MappingRule = {
  channel: string;
  model: string;
  action: string;
  canonicalModel?: string;
};

const MODEL_ALIASES = new Map<string, string>();
for (const rule of channelMappings.rules as MappingRule[]) {
  if (rule.action === 'map' && rule.canonicalModel) {
    const raw = rule.model.trim().toLowerCase();
    const slash = raw.indexOf('/');
    const stripped = slash >= 0 ? raw.slice(slash + 1) : raw;
    const canonical = rule.canonicalModel.trim().toLowerCase();
    MODEL_ALIASES.set(raw, canonical);
    if (!MODEL_ALIASES.has(stripped)) MODEL_ALIASES.set(stripped, canonical);
  }
}

const SOURCE_LABEL_TO_CHANNEL = new Map<string, TransferSource>([
  ['Codex CLI', 'codex'],
  ['CommandCode', 'commandcode'],
  ['Antigravity', 'antigravity'],
  ['Claude Code', 'claudeCode'],
  ['DeepSeek Harness', 'deepseekHarness'],
  ['Kimi Code', 'kimiCode'],
  ['Gemini CLI', 'geminiCli'],
  ['OpenCode', 'opencode'],
  ['ZCode', 'zcode'],
]);

function resolveCanonicalBillingModel(modelName: string): string {
  const lower = modelName.trim().toLowerCase();
  const direct = MODEL_ALIASES.get(lower);
  if (direct) return direct;
  const slash = lower.indexOf('/');
  const stripped = slash >= 0 ? lower.slice(slash + 1) : lower;
  const strippedAlias = MODEL_ALIASES.get(stripped);
  if (strippedAlias) return strippedAlias;
  const canonical = resolveModelIdentity(lower).canonicalModelId.toLowerCase();
  return MODEL_ALIASES.get(canonical) ?? canonical;
}

function channelsForUsageModel(model: ModelUsageSummary): TransferSource[] {
  const labels = model.sourcesUsed?.length
    ? model.sourcesUsed
    : model.source
      ? model.source.split(' / ').map(item => item.trim()).filter(Boolean)
      : [];
  const channels: TransferSource[] = [];
  for (const label of labels) {
    const channel = SOURCE_LABEL_TO_CHANNEL.get(label);
    if (channel && !channels.includes(channel)) channels.push(channel);
  }
  return channels;
}

function isExcludedBreakdown(entry: BillingModelCost): boolean {
  return entry.excludedTokens > 0 && entry.estimatedTokens === 0 && entry.unpricedTokens === 0;
}

function applyExactModelCosts(
  models: ModelUsageSummary[],
  billingModels: BillingModelCost[],
  totalBillingCostUsd: number,
): { models: ModelUsageSummary[]; excludedModels: ReadonlySet<string> } {
  const billingByModel = new Map<string, BillingModelCost>();
  const excludedModels = new Set<string>();
  for (const entry of billingModels) {
    billingByModel.set(entry.model.trim().toLowerCase(), entry);
  }

  const matchedMembersByKey = new Map<string, { billingModel: BillingModelCost; members: ModelUsageSummary[] }>();
  for (const model of models) {
    if (isExcludedBillingModelName(model.modelName)) {
      excludedModels.add(model.modelName);
      continue;
    }
    if (model.slotStatus === 'configured' || model.totalTokens <= 0) continue;

    const lower = model.modelName.trim().toLowerCase();
    const billingModel = billingByModel.get(lower) ?? billingByModel.get(resolveCanonicalBillingModel(model.modelName));
    if (!billingModel) continue;

    if (isExcludedBreakdown(billingModel)) {
      excludedModels.add(model.modelName);
      continue;
    }

    const key = billingModel.model.trim().toLowerCase();
    const group = matchedMembersByKey.get(key) ?? { billingModel, members: [] };
    group.members.push(model);
    matchedMembersByKey.set(key, group);
  }

  const updates = new Map<ModelUsageSummary, { cost: number; missingPricing: boolean; unitPricing?: ModelUsageSummary['unitPricing'] }>();
  for (const { billingModel, members } of matchedMembersByKey.values()) {
    const totalBillingUsd = Number(billingModel.estimatedCostUsd);
    const estimable: ModelUsageSummary[] = [];
    const matchedChannels = new Map<ModelUsageSummary, BillingModelCost['channels']>();

    for (const member of members) {
      const channels = channelsForUsageModel(member);
      const matched = channels.length > 0
        ? billingModel.channels.filter(entry => channels.includes(entry.channel))
        : [];
      matchedChannels.set(member, matched);

      const channelUnpricedOnly = matched.length > 0
        && matched.every(entry => entry.estimatedTokens === 0 && entry.unpricedTokens > 0);
      if (channelUnpricedOnly) {
        updates.set(member, { cost: 0, missingPricing: true, unitPricing: billingModel.unitPricing });
      } else {
        estimable.push(member);
      }
    }

    if (!estimable.length) continue;

    // Exact 1-to-1 channel cost assignment when estimable members occupy disjoint channels;
    // when multiple display rows share a channel under one canonical billing model, split by
    // prior cost share (or structured token count if prior costs are unavailable).
    const channelRefCount = new Map<TransferSource, number>();
    for (const member of estimable) {
      for (const entry of matchedChannels.get(member) ?? []) {
        channelRefCount.set(entry.channel, (channelRefCount.get(entry.channel) ?? 0) + 1);
      }
    }
    const channelsAreDisjoint = estimable.length > 1
      && estimable.every(member => {
        const matched = matchedChannels.get(member) ?? [];
        return matched.length > 0 && matched.every(entry => channelRefCount.get(entry.channel) === 1);
      });

    const usePriorCostWeights = estimable.every(member => !member.missingPricing && member.cost > 0);
    const weights = estimable.map(member =>
      usePriorCostWeights
        ? member.cost
        : Math.max(0, member.totalTokens - (member.unstructuredTokens ?? 0)),
    );
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);

    for (let i = 0; i < estimable.length; i++) {
      const member = estimable[i];
      const matched = matchedChannels.get(member) ?? [];
      const missingPricing = matched.length > 0
        ? matched.some(entry => entry.unpricedTokens > 0)
        : billingModel.unpricedTokens > 0;
      const cost = estimable.length === 1
        ? totalBillingUsd
        : channelsAreDisjoint
          ? matched.reduce((sum, entry) => sum + Number(entry.estimatedCostUsd), 0)
          : totalWeight > 0
            ? totalBillingUsd * (weights[i] / totalWeight)
            : 0;
      updates.set(member, { cost, missingPricing, unitPricing: billingModel.unitPricing });
    }
  }

  const denominator = totalBillingCostUsd > 0
    ? totalBillingCostUsd
    : models.reduce((sum, model) => sum + (updates.get(model)?.cost ?? model.cost), 0);

  const nextModels = models.map(model => {
    if (excludedModels.has(model.modelName)) {
      return { ...model, cost: 0, missingPricing: true, shareOfCost: 0 };
    }
    const update = updates.get(model);
    if (!update) return model;
    return {
      ...model,
      cost: update.cost,
      missingPricing: update.missingPricing,
      shareOfCost: denominator > 0 ? update.cost / denominator : 0,
      ...(update.unitPricing ? { unitPricing: update.unitPricing } : {}),
    };
  });

  return { models: nextModels, excludedModels };
}

function applySourceCosts(
  sources: TokenDashboardData['sources'],
  billingModels: BillingModelCost[],
  totalBillingCostUsd: number,
): TokenDashboardData['sources'] {
  const channelTotals = new Map<TransferSource, { cost: number; unpricedTokens: number; hasTokens: boolean }>();
  for (const model of billingModels) {
    for (const entry of model.channels) {
      const current = channelTotals.get(entry.channel) ?? { cost: 0, unpricedTokens: 0, hasTokens: false };
      current.cost += Number(entry.estimatedCostUsd);
      current.unpricedTokens += entry.unpricedTokens;
      if (entry.estimatedTokens + entry.unpricedTokens + entry.excludedTokens > 0) {
        current.hasTokens = true;
      }
      channelTotals.set(entry.channel, current);
    }
  }

  return sources.map(source => {
    if (source.status !== 'active') return source;
    const channel = channelTotals.get(source.sourceId as TransferSource);
    if (!channel || !channel.hasTokens) return source;
    return {
      ...source,
      cost: channel.cost,
      missingPricing: channel.unpricedTokens > 0,
      shareOfCost: totalBillingCostUsd > 0 ? channel.cost / totalBillingCostUsd : 0,
    };
  });
}

function scaleBillingPeriods(
  billing: DailyUsagePoint['modelBreakdowns'][number]['billing'],
  nextCost: number,
  totalTokens: number,
) {
  if (!billing) return undefined;
  const periods = ['standard', 'offPeak', 'peak'] as const;
  const weightSum = periods.reduce((sum, key) => sum + (billing[key]?.totalTokens ?? 0), 0);
  const denom = weightSum > 0 ? weightSum : totalTokens;
  const next = { ...billing };
  for (const key of periods) {
    const part = billing[key];
    if (!part) continue;
    next[key] = {
      ...part,
      cost: denom > 0 ? nextCost * (part.totalTokens / denom) : 0,
    };
  }
  return next;
}

function applyPeriodCosts<T extends DailyUsagePoint | MonthlyUsagePoint>(
  periods: T[],
  keyOf: (period: T) => string,
  periodTotals: ReadonlyMap<string, { cost: number; unpricedTokens: number }>,
  reconciledModels: ModelUsageSummary[],
  excludedModels: ReadonlySet<string>,
): T[] {
  const modelByName = new Map<string, ModelUsageSummary>();
  for (const model of reconciledModels) {
    modelByName.set(model.modelName.trim().toLowerCase(), model);
  }
  return periods.map(period => {
    const periodTotal = periodTotals.get(keyOf(period));
    const cost = periodTotal?.cost ?? period.cost;
    const modelBreakdowns = period.modelBreakdowns.map(mb => {
      if (excludedModels.has(mb.modelName) || isExcludedBillingModelName(mb.modelName)) {
        return {
          ...mb,
          cost: 0,
          missingPricing: true,
          ...(mb.billing ? { billing: scaleBillingPeriods(mb.billing, 0, 0) } : {}),
        };
      }
      const matched = modelByName.get(mb.modelName.trim().toLowerCase());
      const matchedStructuredTokens = matched ? Math.max(0, matched.totalTokens - (matched.unstructuredTokens ?? 0)) : 0;
      if (!matched || matched.missingPricing || matchedStructuredTokens <= 0) return mb;
      const tokens = mb.inputTokens + mb.outputTokens + mb.cacheReadTokens + mb.cacheCreationTokens + (mb.reasoningTokens ?? 0);
      const nextCost = tokens > 0 ? matched.cost * (tokens / matchedStructuredTokens) : 0;
      return {
        ...mb,
        cost: nextCost,
        missingPricing: false,
        ...(mb.billing ? { billing: scaleBillingPeriods(mb.billing, nextCost, tokens) } : {}),
      };
    });
    return {
      ...period,
      cost,
      missingPricing: periodTotal ? periodTotal.unpricedTokens > 0 : period.missingPricing,
      modelBreakdowns,
    };
  });
}

/**
 * Server-side authoritative USD cost attachment. Never runs on the client and
 * requires complete ViewStamp proof (v2 dataset, valid matching revision,
 * matching logical ledger digest when present, and matching UTC+8 day window).
 */
export function applyOfficialBillingToDashboard(
  data: TokenDashboardData,
  billing: BillingReadResponse | undefined,
): { data: TokenDashboardData; excludedModels: ReadonlySet<string>; aligned: boolean } {
  const baseExcluded = new Set<string>(
    (data.models ?? []).filter(model => isExcludedBillingModelName(model.modelName)).map(model => model.modelName),
  );

  if (!billing || billing.range !== data.range || !billing.breakdown) {
    return { data, excludedModels: baseExcluded, aligned: false };
  }

  // Closed ViewStamp guard: Usage must prove V2 ledger provenance with a valid non-negative integer revision.
  if (
    data.sync?.readMode !== 'v2'
    || typeof data.sync.dataRevision !== 'number'
    || !Number.isSafeInteger(data.sync.dataRevision)
    || data.sync.dataRevision < 0
    || typeof billing.revision !== 'number'
    || !Number.isSafeInteger(billing.revision)
    || billing.revision < 0
    || billing.revision !== data.sync.dataRevision
  ) {
    return { data, excludedModels: baseExcluded, aligned: false };
  }

  // Dataset identity guard: refuse to stitch distinct ledgers that happen to share the same revision.
  if ((data.sync.ledger || billing.ledger) && data.sync.ledger !== billing.ledger) {
    return { data, excludedModels: baseExcluded, aligned: false };
  }

  // Calendar day boundary guard (Asia/Singapore UTC+8): refuse to stitch Usage and Billing anchored to different days.
  const billingAsOfMs = Date.parse(billing.asOf);
  if (!Number.isFinite(billingAsOfMs) || !data.dateRange?.to || dashboardDate(billingAsOfMs) !== data.dateRange.to) {
    return { data, excludedModels: baseExcluded, aligned: false };
  }

  const { breakdown } = billing;
  const totalCost = Number(billing.estimatedCostUsd);
  const { models, excludedModels } = applyExactModelCosts(data.models, breakdown.models, totalCost);
  const sources = applySourceCosts(data.sources, breakdown.models, totalCost);

  const dayTotals = new Map(
    breakdown.days.map(day => [
      day.day,
      { cost: Number(day.estimatedCostUsd), unpricedTokens: day.unpricedTokens },
    ]),
  );
  const monthTotals = new Map<string, { cost: number; unpricedTokens: number }>();
  for (const day of breakdown.days) {
    const month = day.day.slice(0, 7);
    const current = monthTotals.get(month) ?? { cost: 0, unpricedTokens: 0 };
    current.cost += Number(day.estimatedCostUsd);
    current.unpricedTokens += day.unpricedTokens;
    monthTotals.set(month, current);
  }

  const daily = applyPeriodCosts(data.daily, day => day.date, dayTotals, models, excludedModels);
  const monthly = applyPeriodCosts(data.monthly, month => month.month, monthTotals, models, excludedModels);

  const billableModels = models.filter(
    model =>
      model.slotStatus !== 'configured'
      && model.totalTokens > 0
      && !excludedModels.has(model.modelName)
      && !isExcludedBillingModelName(model.modelName),
  );
  const pricedModelCount = billableModels.filter(model => !model.missingPricing).length;
  const billableTokens = billing.estimatedTokens + billing.unpricedTokens;
  const calendarDays = data.dateRange.calendarDays ?? daily.length;
  const peakDay = daily.reduce<TokenDashboardData['costs']['peakDay'] | undefined>(
    (peak, day) => (!peak || day.cost > peak.cost ? { date: day.date, cost: day.cost, tokens: day.totalTokens } : peak),
    undefined,
  );

  const unpricedModels = breakdown.unpriced.map(group => {
    const existing = data.costs.unpricedModels.find(
      model =>
        resolveCanonicalBillingModel(model.modelName) === resolveCanonicalBillingModel(group.model)
        && SOURCE_LABEL_TO_CHANNEL.get(model.source) === group.channel,
    );
    const channel = breakdown.models
      .find(model => model.model === group.model)
      ?.channels.find(entry => entry.channel === group.channel);
    return {
      modelName: existing?.modelName ?? group.model,
      source: existing?.source ?? group.channel,
      inputTokens: existing?.inputTokens ?? 0,
      outputTokens: existing?.outputTokens ?? 0,
      cacheReadTokens: existing?.cacheReadTokens ?? 0,
      totalTokens: channel?.unpricedTokens ?? 0,
      sessionCount: group.observations,
    };
  });

  const nextData: TokenDashboardData = {
    ...data,
    totals: { ...data.totals, cost: totalCost, missingPricing: billing.unpricedTokens > 0 },
    models,
    sources,
    daily,
    monthly,
    costs: {
      ...data.costs,
      totalCost,
      avgDailyCost: calendarDays > 0 ? totalCost / calendarDays : 0,
      peakDay: peakDay ?? data.costs.peakDay,
      blendedCostPerMillion: billing.estimatedTokens > 0 ? (totalCost / billing.estimatedTokens) * 1_000_000 : 0,
      pricedTokens: billing.estimatedTokens,
      unpricedTokens: billing.unpricedTokens,
      tokenCoverageRate: billableTokens > 0 ? billing.estimatedTokens / billableTokens : 0,
      pricedModelCount,
      totalModelCount: billableModels.length,
      modelCoverageRate: billableModels.length > 0 ? pricedModelCount / billableModels.length : 0,
      unpricedModels,
    },
  };

  return { data: nextData, excludedModels, aligned: true };
}

export function buildViewStamp(
  data: TokenDashboardData,
  pricingRelease?: string | number | null,
  presentationConfig = 'official-usd/v1',
): ViewStamp {
  const isV2 = data.sync?.readMode === 'v2';
  const revision = isV2 && typeof data.sync?.dataRevision === 'number' && Number.isSafeInteger(data.sync.dataRevision) && data.sync.dataRevision >= 0
    ? data.sync.dataRevision
    : 0;
  return {
    dataset: isV2 ? (data.sync?.ledger ? `ledger-v2:${data.sync.ledger.slice(0, 16)}` : 'ledger-v2') : 'local',
    ledgerRevision: revision,
    day: data.dateRange.to,
    pricingRelease: pricingRelease === undefined || pricingRelease === null ? null : String(pricingRelease),
    presentationConfig,
    diagnosticsRevision: data.totals.unstructuredTokens ? String(data.totals.unstructuredTokens) : null,
  };
}

export function dashboardViewRepresentation(
  data: TokenDashboardData,
  canViewDetails: boolean,
  pricingGeneration?: number,
  explicitStamp?: ViewStamp,
) {
  const body = JSON.stringify(data);
  const stamp = explicitStamp ?? buildViewStamp(data, pricingGeneration);
  const digest = createHash('sha256')
    .update(canViewDetails ? 'pro:' : 'public:')
    .update(`pricing:${stamp.pricingRelease ?? pricingGeneration ?? 'legacy'}:`)
    .update(`stamp:${JSON.stringify(stamp)}:`)
    .update(body)
    .digest('base64url');
  return { body, validator: `"${digest}"`, stamp };
}

/**
 * Attach published official USD billing to a snapshot on the server.
 * Refuses to join Usage and Billing across mismatched V2 ViewStamps.
 */
export async function attachPublishedBilling(data: TokenDashboardData): Promise<{
  data: TokenDashboardData;
  pricingGeneration?: number;
  pricingRelease?: string;
  excludedModels: ReadonlySet<string>;
}> {
  const baseExcluded: ReadonlySet<string> = new Set(
    (data.models ?? []).filter(model => isExcludedBillingModelName(model.modelName)).map(model => model.modelName),
  );
  if (process.env.INCEPT_BILLING_READ_MODE !== 'owner') {
    return { data, excludedModels: baseExcluded };
  }
  try {
    const billing = await readPublishedBilling(
      data.range ?? '30d',
      process.env.INCEPT_SYNC_DATABASE_FILE ?? '',
      process.env.INCEPT_BILLING_PUBLICATION_FILE ?? '',
    );
    const applied = applyOfficialBillingToDashboard(data, billing);
    if (!applied.aligned) {
      return { data, excludedModels: baseExcluded };
    }
    return {
      data: applied.data,
      pricingGeneration: billing.pricingGeneration,
      pricingRelease: billing.pricingRelease,
      excludedModels: applied.excludedModels,
    };
  } catch {
    // Pricing overlay is an enhancement; never take the usage view down with it.
    return { data, excludedModels: baseExcluded };
  }
}

/**
 * Apply the approved release before the public allowlist, never exposing raw Billing breakdowns.
 */
export async function publicDashboardWithBilling(
  data: TokenDashboardData,
  canViewDetails = false,
): Promise<{ data: TokenDashboardData; pricingGeneration?: number; stamp: ViewStamp }> {
  const attached = await attachPublishedBilling(data);
  const pricingTag = attached.pricingGeneration !== undefined
    ? (attached.pricingRelease ? `${attached.pricingGeneration}:${attached.pricingRelease}` : String(attached.pricingGeneration))
    : attached.pricingRelease ?? null;
  const stamp = buildViewStamp(attached.data, pricingTag);
  return {
    data: publicDashboardSummary(attached.data, canViewDetails),
    pricingGeneration: attached.pricingGeneration,
    stamp,
  };
}

/**
 * Single shared server reader for SSR TokenDashboardPage and /api/dashboard/usage.
 * Ensures identical ViewStamp, official USD pricing alignment, role projection, and ETag.
 */
export async function loadDashboardView(options: {
  range?: UsageRange;
  role: DashboardViewerRole;
  waitForFresh?: boolean;
}): Promise<DashboardViewResult> {
  const range = options.range ?? '30d';
  const history = await readDashboardSnapshot(range, { waitForFresh: options.waitForFresh ?? false });
  const base = history ?? emptyDashboard(range);
  const attached = await attachPublishedBilling(base);
  const pricingTag = attached.pricingGeneration !== undefined
    ? (attached.pricingRelease ? `${attached.pricingGeneration}:${attached.pricingRelease}` : String(attached.pricingGeneration))
    : attached.pricingRelease ?? null;

  // Compute ViewStamp before publicDashboardSummary strips internal sync provenance.
  const stamp = buildViewStamp(attached.data, pricingTag);
  const visibleData = options.role === 'owner'
    ? attached.data
    : publicDashboardSummary(attached.data, options.role === 'pro');

  return {
    data: visibleData,
    hasSnapshot: history !== null,
    stamp,
    pricingGeneration: attached.pricingGeneration,
    excludedModels: attached.excludedModels,
  };
}
