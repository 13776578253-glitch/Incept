import { emptyDashboard } from './empty-dashboard';
import type { BillingBreakdown, CcusageModelBreakdown, TokenBreakdown, TokenDashboardData } from './types';

function billingSummary(billing?: BillingBreakdown): BillingBreakdown | undefined {
  if (!billing) return undefined;
  const result: BillingBreakdown = {};
  for (const key of ['peak', 'offPeak', 'standard'] as const) {
    const part = billing[key];
    if (part) result[key] = { totalTokens: part.totalTokens, cost: part.cost,
      nominalCost: part.nominalCost, requests: part.requests };
  }
  return result;
}

// Public data is constructed from an allowlist; never spread collected records.
function positiveInt(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function tokens(value: TokenBreakdown): TokenBreakdown {
  const unstructuredTokens = positiveInt(value.unstructuredTokens);
  const unstructuredRuns = positiveInt(value.unstructuredRuns);
  return {
    inputTokens: value.inputTokens, outputTokens: value.outputTokens,
    cacheReadTokens: value.cacheReadTokens, cacheCreationTokens: value.cacheCreationTokens,
    reasoningTokens: value.reasoningTokens, totalTokens: value.totalTokens, cost: value.cost,
    missingPricing: value.missingPricing,
    ...(unstructuredTokens !== undefined ? { unstructuredTokens } : {}),
    ...(unstructuredRuns !== undefined ? { unstructuredRuns } : {}),
  };
}

function modelBreakdowns(values: CcusageModelBreakdown[]) {
  return values.map(value => {
    const unstructuredTokens = positiveInt(value.unstructuredTokens);
    const unstructuredRuns = positiveInt(value.unstructuredRuns);
    return { modelName: value.modelName, inputTokens: value.inputTokens,
      outputTokens: value.outputTokens, cacheCreationTokens: value.cacheCreationTokens,
      cacheReadTokens: value.cacheReadTokens, reasoningTokens: value.reasoningTokens,
      totalTokens: value.totalTokens, cost: value.cost, billing: billingSummary(value.billing), missingPricing: value.missingPricing,
      ...(unstructuredTokens !== undefined ? { unstructuredTokens } : {}),
      ...(unstructuredRuns !== undefined ? { unstructuredRuns } : {}) };
  });
}

function hourlyTokensSummary(values?: number[]): number[] | undefined {
  if (!Array.isArray(values) || values.length !== 24) return undefined;
  return values.map(value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0));
}

export function publicDashboardSummary(data: TokenDashboardData, canViewDetails = false): TokenDashboardData {
  const result = emptyDashboard(data.range);
  return {
    ...result,
    updatedAt: data.updatedAt,
    checkedAt: data.checkedAt,
    dateRange: { from: data.dateRange.from, to: data.dateRange.to,
      activeDays: data.dateRange.activeDays, calendarDays: data.dateRange.calendarDays },
    totals: { ...tokens(data.totals), cacheHitRate: data.totals.cacheHitRate,
      outputToInputRatio: data.totals.outputToInputRatio, sessionCount: data.totals.sessionCount,
      projectCount: data.totals.projectCount },
    daily: data.daily.map(day => {
      const hourlyTokens = hourlyTokensSummary(day.hourlyTokens);
      const hourlyMeasuredTokens = hourlyTokens && typeof day.hourlyMeasuredTokens === 'number'
        && Number.isFinite(day.hourlyMeasuredTokens) && day.hourlyMeasuredTokens > 0
        ? day.hourlyMeasuredTokens
        : undefined;
      return {
        ...tokens(day),
        date: day.date,
        modelsUsed: [...day.modelsUsed],
        modelBreakdowns: modelBreakdowns(day.modelBreakdowns),
        ...(hourlyTokens ? { hourlyTokens } : {}),
        ...(hourlyMeasuredTokens !== undefined ? { hourlyMeasuredTokens } : {}),
      };
    }),
    monthly: data.monthly.map(month => ({ ...tokens(month), month: month.month, modelsUsed: [...month.modelsUsed], modelBreakdowns: modelBreakdowns(month.modelBreakdowns) })),
    models: data.models.map(model => ({ ...tokens(model), modelName: model.modelName, displayName: model.displayName,
      canonicalModelId: model.canonicalModelId, rawModels: model.rawModels ? [...model.rawModels] : undefined,
      providersUsed: model.providersUsed ? [...model.providersUsed] : undefined,
      provider: model.provider, source: model.source, billing: billingSummary(model.billing), sourcesUsed: model.sourcesUsed ? [...model.sourcesUsed] : undefined,
      shareOfTokens: model.shareOfTokens, shareOfCost: model.shareOfCost, cacheHitRate: model.cacheHitRate,
      missingPricing: model.missingPricing, slotStatus: model.slotStatus, sessionCount: model.sessionCount, activeDays: model.activeDays,
      unitPricing: model.unitPricing ? { inputPerMillion: model.unitPricing.inputPerMillion, outputPerMillion: model.unitPricing.outputPerMillion,
        cacheReadPerMillion: model.unitPricing.cacheReadPerMillion, cacheWritePerMillion: model.unitPricing.cacheWritePerMillion,
        cacheWriteTtlPerMillion: model.unitPricing.cacheWriteTtlPerMillion ? {
          '5m': model.unitPricing.cacheWriteTtlPerMillion['5m'], '1h': model.unitPricing.cacheWriteTtlPerMillion['1h'],
        } : undefined, basis: model.unitPricing.basis } : undefined })),
    sources: data.sources.map(source => ({ ...tokens(source), sourceId: source.sourceId, label: source.label,
      descriptionKey: source.descriptionKey, collectionMode: source.collectionMode, shareOfTokens: source.shareOfTokens,
      shareOfCost: source.shareOfCost, sessionCount: source.sessionCount, modelsUsed: [...source.modelsUsed], status: source.status })),
    costs: { ...result.costs, totalCost: data.costs.totalCost, avgDailyCost: data.costs.avgDailyCost,
      peakDay: { date: data.costs.peakDay.date, cost: data.costs.peakDay.cost, tokens: data.costs.peakDay.tokens },
      blendedCostPerMillion: data.costs.blendedCostPerMillion, estimatedCacheSavings: data.costs.estimatedCacheSavings,
      pricedTokens: data.costs.pricedTokens, unpricedTokens: data.costs.unpricedTokens,
      tokenCoverageRate: data.costs.tokenCoverageRate, pricedModelCount: data.costs.pricedModelCount,
      totalModelCount: data.costs.totalModelCount, modelCoverageRate: data.costs.modelCoverageRate,
      unpricedModels: data.costs.unpricedModels.map(model => ({ modelName: model.modelName, source: model.source,
        inputTokens: model.inputTokens, outputTokens: model.outputTokens, cacheReadTokens: model.cacheReadTokens,
        totalTokens: model.totalTokens, sessionCount: model.sessionCount })) },
    projects: canViewDetails ? data.projects.map(project => ({ ...tokens(project), projectKey: project.projectKey,
      projectName: project.projectName, sessionCount: project.sessionCount, shareOfTokens: project.shareOfTokens,
      shareOfCost: project.shareOfCost, lastActivity: project.lastActivity, modelsUsed: [...project.modelsUsed] })) : [],
    sessions: canViewDetails ? data.sessions.map(session => ({ ...tokens(session), sessionKey: session.sessionKey,
      sessionId: session.sessionId, projectKey: session.projectKey, projectName: session.projectName, title: session.title,
      source: session.source, timestampPrecision: session.timestampPrecision, historyIncomplete: session.historyIncomplete, firstActivity: session.firstActivity,
      lastActivity: session.lastActivity, durationMinutes: session.durationMinutes, modelsUsed: [...session.modelsUsed],
      modelBreakdowns: modelBreakdowns(session.modelBreakdowns) })) : [],
  };
}
