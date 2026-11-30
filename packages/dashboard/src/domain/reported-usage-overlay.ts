import { resolveModelIdentity } from './model-registry';
import type { ReportedUsageBucket } from './sync';
import type {
  CcusageModelBreakdown,
  DailyUsagePoint,
  ModelUsageSummary,
  MonthlyUsagePoint,
  TokenDashboardData,
} from './types';

function structuredTotal(row: {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  reasoningTokens?: number;
  totalTokens?: number;
}): number {
  if (typeof row.totalTokens === 'number' && Number.isFinite(row.totalTokens)) {
    return Math.max(0, row.totalTokens);
  }
  return Math.max(
    0,
    (row.inputTokens || 0)
      + (row.outputTokens || 0)
      + (row.cacheCreationTokens || 0)
      + (row.cacheReadTokens || 0)
      + (row.reasoningTokens ?? 0),
  );
}

export function mergeReportedUsageBuckets(
  lists: ReadonlyArray<ReadonlyArray<ReportedUsageBucket> | undefined>,
): ReportedUsageBucket[] {
  const merged = new Map<string, ReportedUsageBucket>();
  for (const list of lists) {
    if (!list?.length) continue;
    for (const bucket of list) {
      if (bucket.source !== 'commandcode') continue;
      const model = bucket.model.trim();
      if (!model || model === 'unknown') continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bucket.date)) continue;
      if (!Number.isSafeInteger(bucket.hour) || bucket.hour < 0 || bucket.hour > 23) continue;
      if (!Number.isSafeInteger(bucket.records) || bucket.records <= 0) continue;
      if (!Number.isSafeInteger(bucket.reportedTokens) || bucket.reportedTokens <= 0) continue;
      const key = `${bucket.source}\0${bucket.date}\0${bucket.hour}\0${model}`;
      const existing = merged.get(key);
      if (existing) {
        existing.records += bucket.records;
        existing.reportedTokens += bucket.reportedTokens;
      } else {
        merged.set(key, {
          source: bucket.source,
          date: bucket.date,
          hour: bucket.hour,
          model,
          records: bucket.records,
          reportedTokens: bucket.reportedTokens,
        });
      }
    }
  }
  return Array.from(merged.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.model.localeCompare(b.model),
  );
}

/**
 * Pure read-time overlay for CommandCode unstructured subagent totals.
 * Never mutates input snapshots, structured 5-bucket counters, cache hit rates, or costs.
 */
export function applyReportedUsageOverlay(
  data: TokenDashboardData,
  buckets: ReadonlyArray<ReportedUsageBucket> | undefined,
): TokenDashboardData {
  if (!buckets?.length) return data;

  const isAllRange = data.range === 'all';
  const rangeFrom = data.dateRange.from;
  const rangeTo = data.dateRange.to;

  const eligible = buckets.filter((bucket) => {
    if (bucket.source !== 'commandcode') return false;
    if (bucket.reportedTokens <= 0 || bucket.records <= 0) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bucket.date)) return false;
    if (!Number.isSafeInteger(bucket.hour) || bucket.hour < 0 || bucket.hour > 23) return false;
    if (!bucket.model.trim() || bucket.model.trim() === 'unknown') return false;
    if (rangeTo && bucket.date > rangeTo) return false;
    if (!isAllRange && rangeFrom && bucket.date < rangeFrom) return false;
    return true;
  });

  if (eligible.length === 0) return data;

  const dailyMap = new Map<string, DailyUsagePoint>();
  for (const day of data.daily) {
    dailyMap.set(day.date, {
      ...day,
      modelsUsed: [...day.modelsUsed],
      modelBreakdowns: day.modelBreakdowns.map((mb) => ({ ...mb })),
      ...(day.hourlyTokens ? { hourlyTokens: [...day.hourlyTokens] } : {}),
    });
  }

  const monthlyMap = new Map<string, MonthlyUsagePoint>();
  for (const month of data.monthly) {
    monthlyMap.set(month.month, {
      ...month,
      modelsUsed: [...month.modelsUsed],
      modelBreakdowns: month.modelBreakdowns.map((mb) => ({ ...mb })),
    });
  }

  const models = data.models.map((model) => ({
    ...model,
    ...(model.rawModels ? { rawModels: [...model.rawModels] } : {}),
    ...(model.providersUsed ? { providersUsed: [...model.providersUsed] } : {}),
    ...(model.sourcesUsed ? { sourcesUsed: [...model.sourcesUsed] } : {}),
  }));
  const modelIndexById = new Map<string, number>();
  for (let i = 0; i < models.length; i++) {
    modelIndexById.set(models[i].modelName, i);
    if (models[i].canonicalModelId) {
      modelIndexById.set(models[i].canonicalModelId!, i);
    }
  }

  const modelExistingDates = new Map<string, Set<string>>();
  for (const day of dailyMap.values()) {
    for (const mb of day.modelBreakdowns) {
      if (structuredTotal(mb) > 0) {
        const set = modelExistingDates.get(mb.modelName) ?? new Set<string>();
        set.add(day.date);
        modelExistingDates.set(mb.modelName, set);
      }
    }
  }

  const sources = data.sources.map((source) => ({
    ...source,
    modelsUsed: [...source.modelsUsed],
  }));

  let addedTokens = 0;
  let addedRuns = 0;
  let earliestDate = rangeFrom;

  const upsertBreakdown = (
    list: CcusageModelBreakdown[],
    canonicalModelId: string,
    tokens: number,
    records: number,
  ) => {
    let entry = list.find((item) => item.modelName === canonicalModelId);
    if (!entry) {
      entry = {
        modelName: canonicalModelId,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        unstructuredTokens: 0,
        unstructuredRuns: 0,
        cost: 0,
      };
      list.push(entry);
    }
    const baseTotal = structuredTotal(entry);
    entry.totalTokens = baseTotal + tokens;
    entry.unstructuredTokens = (entry.unstructuredTokens ?? 0) + tokens;
    entry.unstructuredRuns = (entry.unstructuredRuns ?? 0) + records;
  };

  for (const bucket of eligible) {
    const identity = resolveModelIdentity(bucket.model, 'commandcode');
    const canonicalModelId = identity.canonicalModelId;
    const tokens = bucket.reportedTokens;
    const records = bucket.records;

    addedTokens += tokens;
    addedRuns += records;
    if (!earliestDate || bucket.date < earliestDate) {
      earliestDate = bucket.date;
    }

    // 1. Daily
    let day = dailyMap.get(bucket.date);
    if (!day) {
      day = {
        date: bucket.date,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        cost: 0,
        modelsUsed: [],
        modelBreakdowns: [],
        hourlyTokens: Array<number>(24).fill(0),
        hourlyMeasuredTokens: 0,
      };
      dailyMap.set(bucket.date, day);
    }
    day.totalTokens += tokens;
    day.unstructuredTokens = (day.unstructuredTokens ?? 0) + tokens;
    day.unstructuredRuns = (day.unstructuredRuns ?? 0) + records;
    if (!day.modelsUsed.includes(canonicalModelId)) {
      day.modelsUsed.push(canonicalModelId);
    }
    upsertBreakdown(day.modelBreakdowns, canonicalModelId, tokens, records);
    const hourly = day.hourlyTokens ?? Array<number>(24).fill(0);
    hourly[bucket.hour] = (hourly[bucket.hour] ?? 0) + tokens;
    day.hourlyTokens = hourly;
    day.hourlyMeasuredTokens = (day.hourlyMeasuredTokens ?? 0) + tokens;

    // 2. Monthly
    const monthKey = bucket.date.slice(0, 7);
    let month = monthlyMap.get(monthKey);
    if (!month) {
      month = {
        month: monthKey,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        cost: 0,
        modelsUsed: [],
        modelBreakdowns: [],
      };
      monthlyMap.set(monthKey, month);
    }
    month.totalTokens += tokens;
    month.unstructuredTokens = (month.unstructuredTokens ?? 0) + tokens;
    month.unstructuredRuns = (month.unstructuredRuns ?? 0) + records;
    if (!month.modelsUsed.includes(canonicalModelId)) {
      month.modelsUsed.push(canonicalModelId);
    }
    upsertBreakdown(month.modelBreakdowns, canonicalModelId, tokens, records);

    // 3. Models
    let modelIdx = modelIndexById.get(canonicalModelId);
    if (modelIdx === undefined) {
      const nextModel: ModelUsageSummary = {
        modelName: canonicalModelId,
        displayName: identity.displayName,
        canonicalModelId,
        rawModels: [bucket.model],
        providersUsed: [identity.provider],
        provider: identity.providerFamily,
        source: 'CommandCode',
        sourcesUsed: ['CommandCode'],
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        unstructuredTokens: 0,
        unstructuredRuns: 0,
        totalTokens: 0,
        cost: 0,
        shareOfTokens: 0,
        shareOfCost: 0,
        cacheHitRate: 0,
        missingPricing: false,
        slotStatus: 'measured',
        sessionCount: 0,
        activeDays: 0,
      };
      modelIdx = models.length;
      models.push(nextModel);
      modelIndexById.set(canonicalModelId, modelIdx);
    }
    const model = models[modelIdx];
    model.totalTokens += tokens;
    model.unstructuredTokens = (model.unstructuredTokens ?? 0) + tokens;
    model.unstructuredRuns = (model.unstructuredRuns ?? 0) + records;
    if (model.slotStatus === 'configured') {
      model.slotStatus = 'measured';
    }
    if (model.sourcesUsed) {
      if (!model.sourcesUsed.includes('CommandCode')) {
        model.sourcesUsed.push('CommandCode');
        model.source = model.sourcesUsed.join(' / ');
      }
    } else if (!model.source || model.source === '—') {
      model.source = 'CommandCode';
      model.sourcesUsed = ['CommandCode'];
    } else if (!model.source.split(' / ').includes('CommandCode')) {
      model.sourcesUsed = [...model.source.split(' / '), 'CommandCode'];
      model.source = model.sourcesUsed.join(' / ');
    }
    if (model.rawModels && !model.rawModels.includes(bucket.model)) {
      model.rawModels.push(bucket.model);
    }
    const knownDates = modelExistingDates.get(canonicalModelId) ?? new Set<string>();
    if (!knownDates.has(bucket.date)) {
      knownDates.add(bucket.date);
      modelExistingDates.set(canonicalModelId, knownDates);
      model.activeDays = Math.max(model.activeDays + 1, knownDates.size);
    }

    // 4. Sources
    const ccSource = sources.find((src) => src.sourceId === 'commandcode');
    if (ccSource) {
      ccSource.totalTokens += tokens;
      ccSource.unstructuredTokens = (ccSource.unstructuredTokens ?? 0) + tokens;
      ccSource.unstructuredRuns = (ccSource.unstructuredRuns ?? 0) + records;
      ccSource.status = 'active';
      if (!ccSource.modelsUsed.includes(canonicalModelId)) {
        ccSource.modelsUsed.push(canonicalModelId);
      }
    }
  }

  const nextTotalTokens = data.totals.totalTokens + addedTokens;
  const nextDaily = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) => ({
      ...day,
      modelBreakdowns: [...day.modelBreakdowns].sort(
        (a, b) => structuredTotal(b) - structuredTotal(a),
      ),
    }));

  const nextMonthly = Array.from(monthlyMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((month) => ({
      ...month,
      modelBreakdowns: [...month.modelBreakdowns].sort(
        (a, b) => structuredTotal(b) - structuredTotal(a),
      ),
    }));

  for (const model of models) {
    model.shareOfTokens = nextTotalTokens > 0 ? model.totalTokens / nextTotalTokens : 0;
  }
  models.sort((a, b) => {
    const aConfigured = a.slotStatus === 'configured' && a.totalTokens <= 0 ? 1 : 0;
    const bConfigured = b.slotStatus === 'configured' && b.totalTokens <= 0 ? 1 : 0;
    return aConfigured - bConfigured || b.totalTokens - a.totalTokens;
  });

  for (const source of sources) {
    source.shareOfTokens = nextTotalTokens > 0 ? source.totalTokens / nextTotalTokens : 0;
  }

  const nextFrom = isAllRange && earliestDate && (!rangeFrom || earliestDate < rangeFrom)
    ? earliestDate
    : rangeFrom;
  const nextCalendarDays = nextFrom && rangeTo
    ? Math.max(1, Math.round((Date.parse(rangeTo) - Date.parse(nextFrom)) / 86_400_000) + 1)
    : data.dateRange.calendarDays;

  return {
    ...data,
    dateRange: {
      ...data.dateRange,
      from: nextFrom,
      activeDays: nextDaily.filter((day) => day.totalTokens > 0).length,
      ...(nextCalendarDays !== undefined ? { calendarDays: nextCalendarDays } : {}),
    },
    totals: {
      ...data.totals,
      totalTokens: nextTotalTokens,
      unstructuredTokens: (data.totals.unstructuredTokens ?? 0) + addedTokens,
      unstructuredRuns: (data.totals.unstructuredRuns ?? 0) + addedRuns,
    },
    daily: nextDaily,
    monthly: nextMonthly,
    models,
    sources,
  };
}
