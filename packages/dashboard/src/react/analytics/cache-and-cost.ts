import type { BillingDailyCost } from '../../domain';
import { resolveFamilyModelColor } from '../model-colors';
import {
  getModelSeriesColor,
  getMondayDateKey,
  resolveBreakdownTokens,
  resolveModelFamily,
  type TimeBucket,
  type TimeGrain,
} from './time-buckets';

export type GlobalCachePoint = {
  key: string;
  label: string;
  fullLabel: string;
  hitRate: number | null;
  outputToInputRatio: number | null;
  cacheReadTokens: number;
  promptTokens: number;
  totalTokens: number;
  isPartial: boolean;
};

export type ModelCacheBucketPoint = {
  key: string;
  label: string;
  fullLabel: string;
  hitRate: number | null;
  cacheReadTokens: number;
  promptTokens: number;
  totalTokens: number;
};

export type ModelCacheSeries = {
  modelName: string;
  color: string;
  windowHitRate: number | null;
  minHitRate: number | null;
  maxHitRate: number | null;
  cacheReadTokens: number;
  promptTokens: number;
  totalTokens: number;
  activeBuckets: number;
  points: ModelCacheBucketPoint[];
};

export type AggregatedBillingBucket = {
  key: string;
  label: string;
  fullLabel: string;
  drillDate: string;
  estimatedCostUsd: string;
  numericUsd: number;
  estimatedTokens: number;
  unpricedTokens: number;
  excludedTokens: number;
  isPartial: boolean;
};

export type CostForecastResult = {
  ewmaSeries: Array<number | null>;
  weightedDailyUsd: number | null;
  projected30dUsd: number | null;
  projectedAnnualUsd: number | null;
};

/**
 * Derives weighted cache efficiency trend (`ΣR / Σ(I+R+W)`) per bucket, returning null when prompt denominator is zero.
 */
export function buildGlobalCacheSeries(buckets: ReadonlyArray<TimeBucket>): GlobalCachePoint[] {
  return buckets.map((bucket) => {
    const promptTokens =
      (bucket.inputTokens || 0) +
      (bucket.cacheReadTokens || 0) +
      (bucket.cacheCreationTokens || 0);
    const cacheReadTokens = bucket.cacheReadTokens || 0;
    const outputPlusReasoning = (bucket.outputTokens || 0) + (bucket.reasoningTokens || 0);

    return {
      key: bucket.key,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      hitRate: promptTokens > 0 ? cacheReadTokens / promptTokens : null,
      outputToInputRatio: promptTokens > 0 ? outputPlusReasoning / promptTokens : null,
      cacheReadTokens,
      promptTokens,
      totalTokens: bucket.totalTokens,
      isPartial: bucket.isPartial,
    };
  });
}

/**
 * Tracks per-model weighted cache hit rate over time (`cacheRead / (input + cacheRead + cacheWrite)`),
 * preserving `null` gaps for buckets where a model had zero prompt context.
 */
export function buildModelCacheSeries(
  buckets: ReadonlyArray<TimeBucket>,
  orderedModels: ReadonlyArray<string>,
  colorMap?: ReadonlyMap<string, string>,
): ModelCacheSeries[] {
  return orderedModels.map((modelName, index) => {
    let totalCacheRead = 0;
    let totalPrompt = 0;
    let totalTokens = 0;
    let activeBuckets = 0;
    let minHitRate: number | null = null;
    let maxHitRate: number | null = null;

    const points: ModelCacheBucketPoint[] = buckets.map((bucket) => {
      let cacheRead = 0;
      let input = 0;
      let cacheWrite = 0;
      let bucketModelTokens = 0;

      for (const row of bucket.modelBreakdowns) {
        if (row.modelName === modelName) {
          cacheRead += row.cacheReadTokens || 0;
          input += row.inputTokens || 0;
          cacheWrite += row.cacheCreationTokens || 0;
          bucketModelTokens += resolveBreakdownTokens(row);
        }
      }

      const prompt = input + cacheRead + cacheWrite;
      const hitRate = prompt > 0 ? cacheRead / prompt : null;

      if (hitRate !== null) {
        activeBuckets += 1;
        totalCacheRead += cacheRead;
        totalPrompt += prompt;
        minHitRate = minHitRate === null ? hitRate : Math.min(minHitRate, hitRate);
        maxHitRate = maxHitRate === null ? hitRate : Math.max(maxHitRate, hitRate);
      }
      totalTokens += bucketModelTokens;

      return {
        key: bucket.key,
        label: bucket.label,
        fullLabel: bucket.fullLabel,
        hitRate,
        cacheReadTokens: cacheRead,
        promptTokens: prompt,
        totalTokens: bucketModelTokens,
      };
    });

    const resolvedColor =
      colorMap?.get(modelName) ??
      resolveFamilyModelColor(modelName, resolveModelFamily(modelName), undefined) ??
      getModelSeriesColor(index);

    return {
      modelName,
      color: resolvedColor,
      windowHitRate: totalPrompt > 0 ? totalCacheRead / totalPrompt : null,
      minHitRate,
      maxHitRate,
      cacheReadTokens: totalCacheRead,
      promptTokens: totalPrompt,
      totalTokens,
      activeBuckets,
      points,
    };
  });
}

/**
 * Aggregates BillingDailyCost rows into day, Monday-start week, or multi-month buckets.
 * Falls back to daily buckets when `grain === 'month'` spans fewer than 2 distinct months so short windows stay informative.
 */
export function aggregateBillingDaysByGrain(
  days: ReadonlyArray<BillingDailyCost>,
  grain: TimeGrain,
): AggregatedBillingBucket[] {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  if (sorted.length === 0) return [];

  const distinctMonths = new Set(sorted.map((d) => d.day.slice(0, 7)));
  const effectiveGrain: TimeGrain =
    grain === 'month' && distinctMonths.size < 2 ? 'day' : grain;

  if (effectiveGrain === 'day') {
    return sorted.map((d) => {
      const parsed = Number(d.estimatedCostUsd);
      const numericUsd = Number.isFinite(parsed) && d.estimatedTokens > 0 ? parsed : 0;
      return {
        key: d.day,
        label: d.day.length >= 10 ? d.day.slice(5) : d.day,
        fullLabel: d.day,
        drillDate: d.day,
        estimatedCostUsd: d.estimatedCostUsd,
        numericUsd,
        estimatedTokens: d.estimatedTokens,
        unpricedTokens: d.unpricedTokens,
        excludedTokens: d.excludedTokens,
        isPartial: false,
      };
    });
  }

  const groups = new Map<string, BillingDailyCost[]>();
  for (const d of sorted) {
    const groupKey = effectiveGrain === 'week' ? getMondayDateKey(d.day) : d.day.slice(0, 7);
    const list = groups.get(groupKey);
    if (list) list.push(d);
    else groups.set(groupKey, [d]);
  }

  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([groupKey, items]) => {
      let sumUsd = 0;
      let estimatedTokens = 0;
      let unpricedTokens = 0;
      let excludedTokens = 0;
      for (const row of items) {
        const parsed = Number(row.estimatedCostUsd);
        if (Number.isFinite(parsed) && row.estimatedTokens > 0) {
          sumUsd += parsed;
        }
        estimatedTokens += row.estimatedTokens;
        unpricedTokens += row.unpricedTokens;
        excludedTokens += row.excludedTokens;
      }
      const first = items[0]?.day ?? groupKey;
      const last = items[items.length - 1]?.day ?? groupKey;
      return {
        key: groupKey,
        label: effectiveGrain === 'week' && first.length >= 10 ? first.slice(5) : groupKey,
        fullLabel: effectiveGrain === 'week'
          ? (first === last ? first : `${first} ~ ${last}`)
          : groupKey,
        drillDate: last,
        estimatedCostUsd: sumUsd.toFixed(4),
        numericUsd: sumUsd,
        estimatedTokens,
        unpricedTokens,
        excludedTokens,
        isPartial: effectiveGrain === 'week' && items.length < 7,
      };
    });
}

/**
 * Computes an EWMA daily run-rate trend and forward 30d / annual spend projection
 * strictly over measured positive/recorded cost days.
 */
export function computeCostForecast(
  dailyCosts: ReadonlyArray<{ key: string; cost: number; hasData: boolean }>,
  alpha = 0.25,
): CostForecastResult {
  const ewmaSeries: Array<number | null> = [];
  let ewma: number | null = null;

  for (const item of dailyCosts) {
    if (!item.hasData || !Number.isFinite(item.cost)) {
      ewmaSeries.push(ewma);
      continue;
    }
    ewma = ewma === null ? item.cost : alpha * item.cost + (1 - alpha) * ewma;
    ewmaSeries.push(ewma);
  }

  if (ewma === null) {
    return {
      ewmaSeries,
      weightedDailyUsd: null,
      projected30dUsd: null,
      projectedAnnualUsd: null,
    };
  }

  return {
    ewmaSeries,
    weightedDailyUsd: ewma,
    projected30dUsd: ewma * 30,
    projectedAnnualUsd: ewma * 365,
  };
}

/**
 * Computes EWMA trend overlay across aggregated bar buckets (daily, weekly, or monthly cost bars).
 */
export function computeBucketEwmaSeries(
  values: ReadonlyArray<number>,
  alpha = 0.3,
): Array<number | null> {
  const result: Array<number | null> = [];
  let ewma: number | null = null;
  for (const val of values) {
    if (!Number.isFinite(val)) {
      result.push(ewma);
      continue;
    }
    if (ewma === null && val <= 0) {
      result.push(null);
      continue;
    }
    ewma = ewma === null ? val : alpha * val + (1 - alpha) * ewma;
    result.push(ewma);
  }
  return result;
}

/**
 * Computes an adaptive linear Y-axis domain in [0, 1] snapped cleanly to 5% increments
 * with a guaranteed >= 10% span so 80%–99% cache hit curves stay easy to distinguish.
 */
export function computeAdaptiveRateDomain(
  values: ReadonlyArray<number | null>,
): { yMin: number; yMax: number } {
  const valid = values.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1,
  );
  if (valid.length === 0) {
    return { yMin: 0, yMax: 1 };
  }
  const minVal = Math.min(...valid);
  const maxVal = Math.max(...valid);
  let yMin = Math.max(0, Math.floor((minVal - 0.04) * 20) / 20);
  const yMax = Math.min(1, Math.ceil((maxVal + 0.01) * 20) / 20);
  if (yMax - yMin < 0.1) {
    yMin = Math.max(0, Number((yMax - 0.1).toFixed(4)));
  }
  return {
    yMin: Number(yMin.toFixed(4)),
    yMax: Number(yMax.toFixed(4)),
  };
}
