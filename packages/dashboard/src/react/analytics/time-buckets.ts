import type {
  CcusageModelBreakdown,
  DailyUsagePoint,
  ModelUsageSummary,
  MonthlyUsagePoint,
  TokenBreakdown,
} from '../../domain';
import {
  CHART_MUTED_COLOR,
  FAMILY_COLOR_PALETTES,
  MODEL_COLORS,
  normalizeModelColorKey,
  resolveFamilyModelColor,
  toColorFamilyKey,
  type ColorFamilyKey,
} from '../model-colors';

export type TimeGrain = 'day' | 'week' | 'month';

export type TimeBucket = TokenBreakdown & {
  key: string;
  label: string;
  fullLabel: string;
  grain: TimeGrain;
  dates: string[];
  isPartial: boolean;
  modelsUsed: string[];
  modelBreakdowns: CcusageModelBreakdown[];
};

export const OTHERS_SERIES_ID = '__others__';

export type DashboardColorOverrides = {
  themeMode?: 'light' | 'dark';
  familyColors?: Partial<Record<ColorFamilyKey, string>>;
  modelColors?: Record<string, string>;
};

export function getModelSeriesColor(index: number): string {
  return MODEL_COLORS[index % MODEL_COLORS.length] ?? CHART_MUTED_COLOR;
}

export function getFamilyPrimaryColor(
  family: string,
  familyColors?: Partial<Record<ColorFamilyKey, string>>,
): string {
  if (family === OTHERS_SERIES_ID) return CHART_MUTED_COLOR;
  const familyKey = toColorFamilyKey(family);
  return familyColors?.[familyKey] ?? FAMILY_COLOR_PALETTES[familyKey][0];
}

/**
 * Resolves a raw model identifier / provider hint into a clean high-level model family name
 * so migration area charts stay legible instead of fragmenting across 15+ point versions.
 */
export function resolveModelFamily(modelName: string, provider?: string): string {
  const name = modelName.toLowerCase();
  const prov = (provider ?? '').toLowerCase();

  if (name.includes('deepseek') || prov === 'deepseek') return 'DeepSeek';
  if (name.includes('claude') || prov === 'claude' || prov === 'anthropic') return 'Claude';
  if (
    name.includes('gpt') ||
    name.includes('codex') ||
    /^o[134](-|$)/.test(name) ||
    prov === 'openai'
  ) {
    return 'GPT';
  }
  if (name.includes('gemini') || prov === 'gemini' || prov === 'google') return 'Gemini';
  if (name.includes('qwen')) return 'Qwen';
  if (name.includes('glm') || name.includes('chatglm')) return 'GLM';
  if (name.includes('kimi') || name.includes('moonshot')) return 'Kimi';
  if (name.includes('minimax') || name.includes('abab')) return 'MiniMax';
  return OTHERS_SERIES_ID;
}

function resolveColorWithOverrides(
  modelName: string,
  canonicalId: string,
  provider: string | undefined,
  overrides?: DashboardColorOverrides,
): string {
  const normName = normalizeModelColorKey(modelName);
  const normCanonical = normalizeModelColorKey(canonicalId);
  const customModelColor =
    overrides?.modelColors?.[normName] ??
    overrides?.modelColors?.[normCanonical] ??
    overrides?.modelColors?.[modelName];
  if (customModelColor) {
    return customModelColor;
  }

  const family = resolveModelFamily(modelName, provider);
  const familyKey = toColorFamilyKey(family);
  const customFamilyColor = overrides?.familyColors?.[familyKey];

  return resolveFamilyModelColor(
    canonicalId,
    family,
    customFamilyColor,
    overrides?.themeMode ?? 'light',
  );
}

/**
 * Builds a deterministic, rank- and window-independent `modelName -> color` map
 * respecting explicit per-model and per-family custom overrides.
 */
export function buildStableModelColorMap(
  models: ReadonlyArray<ModelUsageSummary>,
  daily: ReadonlyArray<DailyUsagePoint>,
  overrides?: DashboardColorOverrides,
): Map<string, string> {
  const map = new Map<string, string>();
  const providerByModel = new Map<string, string>();
  const canonicalByModel = new Map<string, string>();

  for (const model of models) {
    providerByModel.set(model.modelName, model.provider);
    if (model.canonicalModelId) {
      canonicalByModel.set(model.modelName, model.canonicalModelId);
    }
    const identity = model.canonicalModelId || model.modelName;
    map.set(
      model.modelName,
      resolveColorWithOverrides(model.modelName, identity, model.provider, overrides),
    );
  }

  for (const day of daily) {
    for (const row of day.modelBreakdowns) {
      if (map.has(row.modelName)) continue;
      const identity = canonicalByModel.get(row.modelName) || row.modelName;
      map.set(
        row.modelName,
        resolveColorWithOverrides(
          row.modelName,
          identity,
          providerByModel.get(row.modelName),
          overrides,
        ),
      );
    }
  }

  return map;
}

export function resolveBreakdownTokens(row: {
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
    (row.inputTokens || 0) +
      (row.outputTokens || 0) +
      (row.cacheCreationTokens || 0) +
      (row.cacheReadTokens || 0) +
      (row.reasoningTokens ?? 0),
  );
}

export function getMondayDateKey(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateStr;
  }
  const [year, month, day] = parts;
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = utcDate.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const offsetToMonday = (dayOfWeek + 6) % 7;
  utcDate.setUTCDate(utcDate.getUTCDate() - offsetToMonday);
  return utcDate.toISOString().slice(0, 10);
}

function mergeModelBreakdowns(
  items: ReadonlyArray<CcusageModelBreakdown[]>,
): CcusageModelBreakdown[] {
  const map = new Map<string, CcusageModelBreakdown>();
  for (const list of items) {
    for (const row of list) {
      const prev = map.get(row.modelName);
      const rowTotal = resolveBreakdownTokens(row);
      if (!prev) {
        map.set(row.modelName, {
          modelName: row.modelName,
          inputTokens: row.inputTokens || 0,
          outputTokens: row.outputTokens || 0,
          cacheCreationTokens: row.cacheCreationTokens || 0,
          cacheReadTokens: row.cacheReadTokens || 0,
          reasoningTokens: row.reasoningTokens ?? 0,
          ...(row.unstructuredTokens ? { unstructuredTokens: row.unstructuredTokens } : {}),
          ...(row.unstructuredRuns ? { unstructuredRuns: row.unstructuredRuns } : {}),
          totalTokens: rowTotal,
          cost: row.cost || 0,
          missingPricing: row.missingPricing,
        });
      } else {
        prev.inputTokens += row.inputTokens || 0;
        prev.outputTokens += row.outputTokens || 0;
        prev.cacheCreationTokens += row.cacheCreationTokens || 0;
        prev.cacheReadTokens += row.cacheReadTokens || 0;
        prev.reasoningTokens = (prev.reasoningTokens ?? 0) + (row.reasoningTokens ?? 0);
        if (row.unstructuredTokens) {
          prev.unstructuredTokens = (prev.unstructuredTokens ?? 0) + row.unstructuredTokens;
        }
        if (row.unstructuredRuns) {
          prev.unstructuredRuns = (prev.unstructuredRuns ?? 0) + row.unstructuredRuns;
        }
        prev.totalTokens = (prev.totalTokens ?? 0) + rowTotal;
        prev.cost += row.cost || 0;
        prev.missingPricing = Boolean(prev.missingPricing || row.missingPricing);
      }
    }
  }
  return Array.from(map.values());
}

function aggregateDaysIntoBucket(
  days: DailyUsagePoint[],
  meta: Pick<TimeBucket, 'key' | 'label' | 'fullLabel' | 'grain' | 'isPartial'>,
): TimeBucket {
  const modelSet = new Set<string>();
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreationTokens = 0;
  let cacheReadTokens = 0;
  let reasoningTokens = 0;
  let unstructuredTokens = 0;
  let unstructuredRuns = 0;
  let totalTokens = 0;
  let cost = 0;
  let missingPricing = false;

  for (const day of days) {
    inputTokens += day.inputTokens || 0;
    outputTokens += day.outputTokens || 0;
    cacheCreationTokens += day.cacheCreationTokens || 0;
    cacheReadTokens += day.cacheReadTokens || 0;
    reasoningTokens += day.reasoningTokens || 0;
    unstructuredTokens += day.unstructuredTokens ?? 0;
    unstructuredRuns += day.unstructuredRuns ?? 0;
    totalTokens += resolveBreakdownTokens(day);
    cost += day.cost || 0;
    if (day.missingPricing) missingPricing = true;
    for (const modelName of day.modelsUsed) {
      modelSet.add(modelName);
    }
  }

  return {
    ...meta,
    dates: days.map((d) => d.date),
    inputTokens,
    outputTokens,
    cacheCreationTokens,
    cacheReadTokens,
    reasoningTokens,
    ...(unstructuredTokens > 0 ? { unstructuredTokens } : {}),
    ...(unstructuredRuns > 0 ? { unstructuredRuns } : {}),
    totalTokens,
    cost,
    missingPricing,
    modelsUsed: Array.from(modelSet),
    modelBreakdowns: mergeModelBreakdowns(days.map((d) => d.modelBreakdowns)),
  };
}

/**
 * Aggregates daily/monthly series into chronological day, Monday-start week, or month buckets.
 */
export function buildTimeBuckets(
  daily: DailyUsagePoint[],
  monthly: MonthlyUsagePoint[],
  grain: TimeGrain,
): TimeBucket[] {
  const sortedDaily = [...daily].sort((a, b) => a.date.localeCompare(b.date));

  if (grain === 'day') {
    return sortedDaily.map((item) => ({
      key: item.date,
      label: item.date.length >= 10 ? item.date.slice(5) : item.date,
      fullLabel: item.date,
      grain: 'day',
      dates: [item.date],
      isPartial: false,
      inputTokens: item.inputTokens || 0,
      outputTokens: item.outputTokens || 0,
      cacheCreationTokens: item.cacheCreationTokens || 0,
      cacheReadTokens: item.cacheReadTokens || 0,
      reasoningTokens: item.reasoningTokens || 0,
      ...(item.unstructuredTokens ? { unstructuredTokens: item.unstructuredTokens } : {}),
      ...(item.unstructuredRuns ? { unstructuredRuns: item.unstructuredRuns } : {}),
      totalTokens: resolveBreakdownTokens(item),
      cost: item.cost || 0,
      missingPricing: item.missingPricing,
      modelsUsed: item.modelsUsed,
      modelBreakdowns: item.modelBreakdowns,
    }));
  }

  if (grain === 'week') {
    const groups = new Map<string, DailyUsagePoint[]>();
    for (const day of sortedDaily) {
      const mondayKey = getMondayDateKey(day.date);
      const list = groups.get(mondayKey);
      if (list) {
        list.push(day);
      } else {
        groups.set(mondayKey, [day]);
      }
    }

    return Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([mondayKey, days]) => {
        const first = days[0]?.date ?? mondayKey;
        const last = days[days.length - 1]?.date ?? mondayKey;
        return aggregateDaysIntoBucket(days, {
          key: mondayKey,
          label: first.length >= 10 ? first.slice(5) : first,
          fullLabel: first === last ? first : `${first} ~ ${last}`,
          grain: 'week',
          isPartial: days.length < 7,
        });
      });
  }

  if (monthly.length > 0) {
    const sortedMonthly = [...monthly].sort((a, b) => a.month.localeCompare(b.month));
    return sortedMonthly.map((item) => {
      const matchingDates = sortedDaily
        .filter((d) => d.date.startsWith(item.month))
        .map((d) => d.date);
      return {
        key: item.month,
        label: item.month,
        fullLabel: item.month,
        grain: 'month',
        dates: matchingDates,
        isPartial: false,
        inputTokens: item.inputTokens || 0,
        outputTokens: item.outputTokens || 0,
        cacheCreationTokens: item.cacheCreationTokens || 0,
        cacheReadTokens: item.cacheReadTokens || 0,
        reasoningTokens: item.reasoningTokens || 0,
        ...(item.unstructuredTokens ? { unstructuredTokens: item.unstructuredTokens } : {}),
        ...(item.unstructuredRuns ? { unstructuredRuns: item.unstructuredRuns } : {}),
        totalTokens: resolveBreakdownTokens(item),
        cost: item.cost || 0,
        missingPricing: item.missingPricing,
        modelsUsed: item.modelsUsed,
        modelBreakdowns: item.modelBreakdowns,
      };
    });
  }

  const byMonth = new Map<string, DailyUsagePoint[]>();
  for (const day of sortedDaily) {
    const monthKey = day.date.slice(0, 7);
    const list = byMonth.get(monthKey);
    if (list) list.push(day);
    else byMonth.set(monthKey, [day]);
  }
  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monthKey, days]) =>
      aggregateDaysIntoBucket(days, {
        key: monthKey,
        label: monthKey,
        fullLabel: monthKey,
        grain: 'month',
        isPartial: false,
      }),
    );
}

/**
 * Computes a trailing rolling average for trend verification overlays without mutating series length.
 */
export function computeMovingAverage(
  values: ReadonlyArray<number>,
  windowSize = 7,
): Array<number | null> {
  if (values.length === 0 || windowSize <= 0) {
    return [];
  }
  const result: Array<number | null> = [];
  let runningSum = 0;
  for (let i = 0; i < values.length; i += 1) {
    runningSum += values[i];
    if (i >= windowSize) {
      runningSum -= values[i - windowSize];
    }
    const count = Math.min(i + 1, windowSize);
    result.push(runningSum / count);
  }
  return result;
}
