import channelMappings from '../sync/usage-billing-channel-mappings.json';
import {
  resolveModelIdentity,
  type BillingModelCost,
  type BillingReadResponse,
  type DailyUsagePoint,
  type ModelUsageSummary,
  type MonthlyUsagePoint,
  type TokenDashboardData,
  type TransferSource,
} from '../domain/index';
import type { BillingPreview } from './hooks/use-billing-preview';

type MappingRule = {
  channel: string;
  model: string;
  action: string;
  canonicalModel?: string;
};

const MODEL_ALIASES = new Map<string, string>();
const EXCLUDED_MODELS = new Set<string>(['codex-auto-review', 'codex-auto-review-unpriced']);

function stripPrefix(name: string): string {
  const slash = name.indexOf('/');
  return slash >= 0 ? name.slice(slash + 1) : name;
}

for (const rule of channelMappings.rules as MappingRule[]) {
  const raw = rule.model.trim().toLowerCase();
  const stripped = stripPrefix(raw);
  if (rule.action === 'exclude') {
    EXCLUDED_MODELS.add(raw);
    EXCLUDED_MODELS.add(stripped);
  } else if (rule.action === 'map' && rule.canonicalModel) {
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

export function isExcludedBillingModelName(modelName: string): boolean {
  const lower = modelName.trim().toLowerCase();
  return EXCLUDED_MODELS.has(lower)
    || EXCLUDED_MODELS.has(stripPrefix(lower))
    || EXCLUDED_MODELS.has(resolveModelIdentity(lower).canonicalModelId.toLowerCase());
}

function resolveCanonicalBillingModel(modelName: string): string {
  const lower = modelName.trim().toLowerCase();
  const directAlias = MODEL_ALIASES.get(lower);
  if (directAlias) return directAlias;

  const stripped = stripPrefix(lower);
  const strippedAlias = MODEL_ALIASES.get(stripped);
  if (strippedAlias) return strippedAlias;

  const canonical = resolveModelIdentity(lower).canonicalModelId.toLowerCase();
  return MODEL_ALIASES.get(canonical) ?? canonical;
}

function channelsForUsageModel(model: ModelUsageSummary): TransferSource[] {
  const labels = model.sourcesUsed && model.sourcesUsed.length > 0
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

function isExcludedBillingBreakdown(entry: BillingModelCost): boolean {
  return entry.excludedTokens > 0 && entry.estimatedTokens === 0 && entry.unpricedTokens === 0;
}

function allocateGroupCosts(
  group: ModelUsageSummary[],
  billingModel: BillingModelCost,
): Map<ModelUsageSummary, { cost: number; missingPricing: boolean }> {
  const updates = new Map<ModelUsageSummary, { cost: number; missingPricing: boolean }>();
  const matchedEntriesByMember = new Map<ModelUsageSummary, BillingModelCost['channels']>();
  const estimable: ModelUsageSummary[] = [];

  for (const member of group) {
    const memberChannels = channelsForUsageModel(member);
    const matched = memberChannels.length > 0
      ? billingModel.channels.filter(entry => memberChannels.includes(entry.channel))
      : [];
    matchedEntriesByMember.set(member, matched);

    const channelBlockedUnpriced = matched.length > 0
      && matched.every(entry => entry.estimatedTokens === 0 && entry.unpricedTokens > 0);
    if (channelBlockedUnpriced) {
      updates.set(member, { cost: 0, missingPricing: true });
    } else {
      estimable.push(member);
    }
  }

  if (!estimable.length) return updates;

  const totalBillingUsd = Number(billingModel.estimatedCostUsd);
  const usePriorCostWeights = estimable.every(member => !member.missingPricing && member.cost > 0);
  const weights = estimable.map(member =>
    usePriorCostWeights ? member.cost : Math.max(0, member.totalTokens - (member.unstructuredTokens ?? 0)),
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  for (let i = 0; i < estimable.length; i++) {
    const member = estimable[i];
    const matched = matchedEntriesByMember.get(member) ?? [];
    const missingPricing = matched.length > 0
      ? matched.some(entry => entry.unpricedTokens > 0)
      : billingModel.unpricedTokens > 0;
    const cost = estimable.length === 1
      ? totalBillingUsd
      : totalWeight > 0
        ? totalBillingUsd * (weights[i] / totalWeight)
        : 0;
    updates.set(member, { cost, missingPricing });
  }

  return updates;
}

function reconcileModels(
  models: ModelUsageSummary[],
  billingModels: BillingModelCost[],
  totalBillingCostUsd: number,
): { models: ModelUsageSummary[]; excludedModels: ReadonlySet<string> } {
  const billingByModel = new Map<string, BillingModelCost>();
  const excludedModels = new Set<string>();

  for (const entry of billingModels) {
    billingByModel.set(entry.model.trim().toLowerCase(), entry);
  }

  const groups = new Map<string, { billingModel: BillingModelCost; members: ModelUsageSummary[] }>();
  for (const model of models) {
    if (isExcludedBillingModelName(model.modelName)) {
      excludedModels.add(model.modelName);
      continue;
    }
    if (model.slotStatus === 'configured' || model.totalTokens <= 0) continue;

    const lower = model.modelName.trim().toLowerCase();
    const billingModel = billingByModel.get(lower)
      ?? billingByModel.get(resolveCanonicalBillingModel(model.modelName));
    if (!billingModel) continue;

    if (isExcludedBillingBreakdown(billingModel)) {
      excludedModels.add(model.modelName);
      continue;
    }

    const key = billingModel.model.trim().toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.members.push(model);
    } else {
      groups.set(key, { billingModel, members: [model] });
    }
  }

  const updates = new Map<ModelUsageSummary, { cost: number; missingPricing: boolean; unitPricing?: ModelUsageSummary['unitPricing'] }>();
  for (const { billingModel, members } of groups.values()) {
    for (const [member, update] of allocateGroupCosts(members, billingModel)) {
      updates.set(member, { ...update, unitPricing: billingModel.unitPricing });
    }
  }

  const totalCostDenominator = totalBillingCostUsd > 0
    ? totalBillingCostUsd
    : models.reduce((sum, model) => sum + (updates.get(model)?.cost ?? model.cost), 0);

  const reconciledModels = models.map((model) => {
    if (excludedModels.has(model.modelName)) {
      return { ...model, cost: 0, missingPricing: true, shareOfCost: 0 };
    }
    const update = updates.get(model);
    if (!update) return model;
    return {
      ...model,
      cost: update.cost,
      missingPricing: update.missingPricing,
      shareOfCost: totalCostDenominator > 0 ? update.cost / totalCostDenominator : 0,
      ...(update.unitPricing && { unitPricing: update.unitPricing }),
    };
  });

  return { models: reconciledModels, excludedModels };
}

function reconcileSources(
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

  return sources.map((source) => {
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

function reconcileBillingPeriods(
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

type ReconciledPeriodCost = { cost: number; unpricedTokens: number };

function reconcilePeriods<T extends DailyUsagePoint | MonthlyUsagePoint>(
  periods: T[],
  periodKey: (period: T) => string,
  periodTotals: ReadonlyMap<string, ReconciledPeriodCost>,
  reconciledModels: ModelUsageSummary[],
  excludedModels: ReadonlySet<string>,
): T[] {
  const modelByName = new Map<string, ModelUsageSummary>();
  for (const model of reconciledModels) {
    modelByName.set(model.modelName.trim().toLowerCase(), model);
  }
  return periods.map((period) => {
    const periodTotal = periodTotals.get(periodKey(period));
    const cost = periodTotal?.cost ?? period.cost;
    const modelBreakdowns = period.modelBreakdowns.map((mb) => {
      if (excludedModels.has(mb.modelName) || isExcludedBillingModelName(mb.modelName)) {
        return { ...mb, cost: 0, missingPricing: true, ...(mb.billing ? { billing: reconcileBillingPeriods(mb.billing, 0, 0) } : {}) };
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
        ...(mb.billing ? { billing: reconcileBillingPeriods(mb.billing, nextCost, tokens) } : {}),
      };
    });
    return { ...period, cost, missingPricing: periodTotal ? periodTotal.unpricedTokens > 0 : period.missingPricing, modelBreakdowns };
  });
}

function reconcileUnpricedModels(
  data: TokenDashboardData,
  breakdown: NonNullable<BillingReadResponse['breakdown']>,
): TokenDashboardData['costs']['unpricedModels'] {
  return breakdown.unpriced.map((group) => {
    const existing = data.costs.unpricedModels.find(model =>
      resolveCanonicalBillingModel(model.modelName) === resolveCanonicalBillingModel(group.model)
      && SOURCE_LABEL_TO_CHANNEL.get(model.source) === group.channel);
    const channel = breakdown.models
      .find(model => model.model === group.model)?.channels
      .find(entry => entry.channel === group.channel);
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
}

function reconcileCostCoverage(
  data: TokenDashboardData,
  billing: BillingReadResponse,
  excludedModels: ReadonlySet<string>,
): TokenDashboardData {
  const breakdown = billing.breakdown!;
  const totalCost = Number(billing.estimatedCostUsd);
  const billableModels = data.models.filter(model =>
    model.slotStatus !== 'configured' && model.totalTokens > 0
    && !excludedModels.has(model.modelName) && !isExcludedBillingModelName(model.modelName));
  const pricedModelCount = billableModels.filter(model => !model.missingPricing).length;
  const billableTokens = billing.estimatedTokens + billing.unpricedTokens;
  const calendarDays = data.dateRange.calendarDays ?? data.daily.length;
  const peakDay = data.daily.reduce<TokenDashboardData['costs']['peakDay'] | undefined>(
    (peak, day) => !peak || day.cost > peak.cost
      ? { date: day.date, cost: day.cost, tokens: day.totalTokens }
      : peak,
    undefined,
  );
  const monthTotals = new Map<string, ReconciledPeriodCost>();
  for (const day of breakdown.days) {
    const month = day.day.slice(0, 7);
    const current = monthTotals.get(month) ?? { cost: 0, unpricedTokens: 0 };
    current.cost += Number(day.estimatedCostUsd);
    current.unpricedTokens += day.unpricedTokens;
    monthTotals.set(month, current);
  }

  return {
    ...data,
    totals: { ...data.totals, cost: totalCost, missingPricing: billing.unpricedTokens > 0 },
    monthly: reconcilePeriods(data.monthly, month => month.month, monthTotals, data.models, excludedModels),
    costs: {
      ...data.costs,
      totalCost,
      avgDailyCost: calendarDays > 0 ? totalCost / calendarDays : 0,
      peakDay: peakDay ?? data.costs.peakDay,
      blendedCostPerMillion: billing.estimatedTokens > 0 ? totalCost / billing.estimatedTokens * 1_000_000 : 0,
      pricedTokens: billing.estimatedTokens,
      unpricedTokens: billing.unpricedTokens,
      tokenCoverageRate: billableTokens > 0 ? billing.estimatedTokens / billableTokens : 0,
      pricedModelCount,
      totalModelCount: billableModels.length,
      modelCoverageRate: billableModels.length > 0 ? pricedModelCount / billableModels.length : 0,
      unpricedModels: reconcileUnpricedModels(data, breakdown),
    },
  };
}

export function reconcileDashboardWithBilling(
  data: TokenDashboardData,
  billingPreview?: BillingPreview,
  filteredDaily: DailyUsagePoint[] = data.daily,
): { data: TokenDashboardData; filteredDaily: DailyUsagePoint[]; excludedModels: ReadonlySet<string> } {
  const baseExcluded = new Set<string>(
    data.models.filter(model => isExcludedBillingModelName(model.modelName)).map(model => model.modelName),
  );

  if (
    !billingPreview
    || billingPreview.status !== 'ready'
    || billingPreview.data.range !== data.range
    || !billingPreview.data.breakdown
  ) {
    return { data, filteredDaily, excludedModels: baseExcluded };
  }

  const { breakdown } = billingPreview.data;
  const totalBillingCostUsd = Number(billingPreview.data.estimatedCostUsd);
  const { models, excludedModels } = reconcileModels(data.models, breakdown.models, totalBillingCostUsd);
  const sources = reconcileSources(data.sources, breakdown.models, totalBillingCostUsd);

  const dayTotals = new Map(breakdown.days.map(day => [day.day, {
    cost: Number(day.estimatedCostUsd),
    unpricedTokens: day.unpricedTokens,
  }]));
  const daily = reconcilePeriods(data.daily, day => day.date, dayTotals, models, excludedModels);
  const reconciled = reconcileCostCoverage({ ...data, models, sources, daily }, billingPreview.data, excludedModels);

  return {
    data: reconciled,
    filteredDaily: filteredDaily === data.daily ? daily : reconcilePeriods(filteredDaily, day => day.date, dayTotals, models, excludedModels),
    excludedModels,
  };
}
