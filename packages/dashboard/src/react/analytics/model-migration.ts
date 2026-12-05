import type { DailyUsagePoint, ModelUsageSummary } from '../../domain';
import {
  CHART_MUTED_COLOR,
  resolveFamilyModelColor,
  type ColorFamilyKey,
} from '../model-colors';
import {
  getFamilyPrimaryColor,
  getModelSeriesColor,
  OTHERS_SERIES_ID,
  resolveBreakdownTokens,
  resolveModelFamily,
  type TimeBucket,
} from './time-buckets';

export type ModelMigrationBucket = {
  key: string;
  label: string;
  fullLabel: string;
  totalTokens: number;
  shares: Record<string, number>;
  tokensBySeries: Record<string, number>;
};

export type ModelMigrationData = {
  seriesIds: string[];
  hasOthers: boolean;
  colors: Record<string, string>;
  buckets: ModelMigrationBucket[];
};

export type ModelLifecycleSummary = {
  modelName: string;
  displayName: string;
  firstActiveDate: string | null;
  lastActiveDate: string | null;
  activeDays: number;
  meanTokensPerSession: number | null;
  totalTokens: number;
  shareOfTokens: number;
  cacheHitRate: number;
};

export type PerBucketModelBarSegment = {
  id: string;
  label: string;
  value: number;
  color: string;
};

export type PerBucketModelBarEntry = {
  key: string;
  label: string;
  fullLabel: string;
  total: number;
  isPartial: boolean;
  segments: PerBucketModelBarSegment[];
};

/**
 * Computes normalized per-bucket share trajectories for Top N models + Others.
 */
export function buildModelMigrationSeries(
  buckets: ReadonlyArray<TimeBucket>,
  orderedModels: ReadonlyArray<string>,
  topN = 5,
): ModelMigrationData {
  const topModels = orderedModels.slice(0, topN);
  const colors: Record<string, string> = {};
  topModels.forEach((name, idx) => {
    colors[name] = getModelSeriesColor(idx);
  });

  let hasOthers = false;
  const parsedBuckets: ModelMigrationBucket[] = buckets.map((bucket) => {
    const tokensByModel = new Map<string, number>();
    let bucketSum = 0;

    for (const row of bucket.modelBreakdowns) {
      const value = resolveBreakdownTokens(row);
      if (value <= 0) continue;
      tokensByModel.set(row.modelName, (tokensByModel.get(row.modelName) ?? 0) + value);
      bucketSum += value;
    }

    const shares: Record<string, number> = {};
    const tokensBySeries: Record<string, number> = {};
    let topSum = 0;

    for (const modelName of topModels) {
      const val = tokensByModel.get(modelName) ?? 0;
      tokensBySeries[modelName] = val;
      shares[modelName] = bucketSum > 0 ? val / bucketSum : 0;
      topSum += val;
    }

    const othersTokens = Math.max(0, bucketSum - topSum);
    if (othersTokens > 0) {
      hasOthers = true;
    }
    tokensBySeries[OTHERS_SERIES_ID] = othersTokens;
    shares[OTHERS_SERIES_ID] = bucketSum > 0 ? othersTokens / bucketSum : 0;

    return {
      key: bucket.key,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      totalTokens: bucketSum,
      shares,
      tokensBySeries,
    };
  });

  const seriesIds = hasOthers ? [...topModels, OTHERS_SERIES_ID] : [...topModels];
  if (hasOthers) {
    colors[OTHERS_SERIES_ID] = CHART_MUTED_COLOR;
  }

  return {
    seriesIds,
    hasOthers,
    colors,
    buckets: parsedBuckets,
  };
}

/**
 * Computes observed first/last active dates and per-session mean throughput per model within the current window.
 */
export function buildModelLifecycles(
  daily: ReadonlyArray<DailyUsagePoint>,
  models: ReadonlyArray<ModelUsageSummary>,
): ModelLifecycleSummary[] {
  const sortedDaily = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  const spanByModel = new Map<string, { first: string; last: string; days: Set<string> }>();

  for (const day of sortedDaily) {
    for (const row of day.modelBreakdowns) {
      if (resolveBreakdownTokens(row) <= 0) continue;
      const entry = spanByModel.get(row.modelName);
      if (!entry) {
        spanByModel.set(row.modelName, {
          first: day.date,
          last: day.date,
          days: new Set([day.date]),
        });
      } else {
        entry.last = day.date;
        entry.days.add(day.date);
      }
    }
  }

  return models
    .filter((model) => model.slotStatus !== 'configured' && model.totalTokens > 0)
    .map((model) => {
      const span = spanByModel.get(model.modelName);
      return {
        modelName: model.modelName,
        displayName: model.displayName || model.modelName,
        firstActiveDate: span?.first ?? null,
        lastActiveDate: span?.last ?? null,
        activeDays: span ? span.days.size : model.activeDays,
        meanTokensPerSession:
          model.sessionCount > 0 ? model.totalTokens / model.sessionCount : null,
        totalTokens: model.totalTokens,
        shareOfTokens: model.shareOfTokens,
        cacheHitRate: model.cacheHitRate,
      };
    });
}

/**
 * Computes normalized per-bucket share trajectories grouped by high-level model family
 * (keeping top N families descending by total window volume, collapsing tail into Others).
 */
export function buildModelFamilyMigrationSeries(
  buckets: ReadonlyArray<TimeBucket>,
  models: ReadonlyArray<ModelUsageSummary>,
  maxFamilies = 5,
  familyColors?: Partial<Record<ColorFamilyKey, string>>,
): ModelMigrationData {
  const providerByModel = new Map<string, string>();
  for (const model of models) {
    providerByModel.set(model.modelName, model.provider);
  }

  const totalByFamily = new Map<string, number>();
  for (const bucket of buckets) {
    for (const row of bucket.modelBreakdowns) {
      const val = resolveBreakdownTokens(row);
      if (val <= 0) continue;
      const family = resolveModelFamily(row.modelName, providerByModel.get(row.modelName));
      if (family === OTHERS_SERIES_ID) continue;
      totalByFamily.set(family, (totalByFamily.get(family) ?? 0) + val);
    }
  }

  const topFamilies = Array.from(totalByFamily.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxFamilies)
    .map(([family]) => family);

  const colors: Record<string, string> = {};
  topFamilies.forEach((family) => {
    colors[family] = getFamilyPrimaryColor(family, familyColors);
  });

  let hasOthers = false;
  const parsedBuckets: ModelMigrationBucket[] = buckets.map((bucket) => {
    const tokensByFamily = new Map<string, number>();
    let bucketSum = 0;

    for (const row of bucket.modelBreakdowns) {
      const value = resolveBreakdownTokens(row);
      if (value <= 0) continue;
      const family = resolveModelFamily(row.modelName, providerByModel.get(row.modelName));
      tokensByFamily.set(family, (tokensByFamily.get(family) ?? 0) + value);
      bucketSum += value;
    }

    const shares: Record<string, number> = {};
    const tokensBySeries: Record<string, number> = {};
    let topSum = 0;

    for (const family of topFamilies) {
      const val = tokensByFamily.get(family) ?? 0;
      tokensBySeries[family] = val;
      shares[family] = bucketSum > 0 ? val / bucketSum : 0;
      topSum += val;
    }

    const othersTokens = Math.max(0, bucketSum - topSum);
    if (othersTokens > 0) {
      hasOthers = true;
    }
    tokensBySeries[OTHERS_SERIES_ID] = othersTokens;
    shares[OTHERS_SERIES_ID] = bucketSum > 0 ? othersTokens / bucketSum : 0;

    return {
      key: bucket.key,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      totalTokens: bucketSum,
      shares,
      tokensBySeries,
    };
  });

  const seriesIds = hasOthers ? [...topFamilies, OTHERS_SERIES_ID] : [...topFamilies];
  if (hasOthers) {
    colors[OTHERS_SERIES_ID] = CHART_MUTED_COLOR;
  }

  return {
    seriesIds,
    hasOthers,
    colors,
    buckets: parsedBuckets,
  };
}

/**
 * Computes per-bucket independent Top N models + Others so historical phase leaders
 * always render with their permanent model colors instead of vanishing into Others.
 */
export function buildPerBucketModelBars(
  buckets: ReadonlyArray<TimeBucket>,
  colorMap: ReadonlyMap<string, string>,
  othersLabel: string,
  topN = 5,
): PerBucketModelBarEntry[] {
  return buckets.map((bucket) => {
    const byModel = new Map<string, number>();
    let breakdownSum = 0;

    for (const row of bucket.modelBreakdowns) {
      const val = resolveBreakdownTokens(row);
      if (val <= 0) continue;
      byModel.set(row.modelName, (byModel.get(row.modelName) ?? 0) + val);
      breakdownSum += val;
    }

    const sortedModels = Array.from(byModel.entries()).sort((a, b) => b[1] - a[1]);
    const topModels = sortedModels.slice(0, topN);
    const segments: PerBucketModelBarSegment[] = topModels.map(([modelName, value]) => ({
      id: modelName,
      label: modelName,
      value,
      color:
        colorMap.get(modelName) ??
        resolveFamilyModelColor(modelName, resolveModelFamily(modelName), undefined),
    }));

    const topSum = segments.reduce((sum, s) => sum + s.value, 0);
    const total = breakdownSum || bucket.totalTokens;
    const othersVal = Math.max(0, total - topSum);
    if (othersVal > 0) {
      segments.push({
        id: OTHERS_SERIES_ID,
        label: othersLabel,
        value: othersVal,
        color: CHART_MUTED_COLOR,
      });
    }

    return {
      key: bucket.key,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      total,
      isPartial: bucket.isPartial,
      segments,
    };
  });
}

/**
 * Builds area-chart series combining Global Top 5, historical stage heroes (per-bucket Top 2 / >= 25% peak),
 * and any user-pinned models up to `maxSeries` (default 8), strictly conserving totals via Others.
 */
export function buildStageHeroMigrationSeries(
  buckets: ReadonlyArray<TimeBucket>,
  models: ReadonlyArray<ModelUsageSummary>,
  colorMap: ReadonlyMap<string, string>,
  options?: { pinnedModels?: ReadonlyArray<string>; maxSeries?: number },
): ModelMigrationData {
  const maxSeries = Math.max(1, options?.maxSeries ?? 8);
  const pinnedModels = options?.pinnedModels ?? [];

  const totalByModel = new Map<string, number>();
  const peakShareByModel = new Map<string, number>();
  const top2CountByModel = new Map<string, number>();

  for (const bucket of buckets) {
    const entries = new Map<string, number>();
    let bucketSum = 0;
    for (const row of bucket.modelBreakdowns) {
      const val = resolveBreakdownTokens(row);
      if (val <= 0) continue;
      entries.set(row.modelName, (entries.get(row.modelName) ?? 0) + val);
      totalByModel.set(row.modelName, (totalByModel.get(row.modelName) ?? 0) + val);
      bucketSum += val;
    }

    if (bucketSum <= 0) continue;
    const ranked = Array.from(entries.entries()).sort((a, b) => b[1] - a[1]);
    ranked.forEach(([name, val], rankIdx) => {
      const share = val / bucketSum;
      const prevPeak = peakShareByModel.get(name) ?? 0;
      if (share > prevPeak) {
        peakShareByModel.set(name, share);
      }
      if (rankIdx < 2 && share >= 0.15) {
        top2CountByModel.set(name, (top2CountByModel.get(name) ?? 0) + 1);
      }
    });
  }

  const availableModelSet = new Set(totalByModel.keys());
  const selected: string[] = [];
  const selectedSet = new Set<string>();

  const pushUnique = (name: string) => {
    if (selected.length >= maxSeries || selectedSet.has(name) || !availableModelSet.has(name)) {
      return;
    }
    selected.push(name);
    selectedSet.add(name);
  };

  // Priority 1: explicit user-pinned models present in window
  for (const pin of pinnedModels) {
    pushUnique(pin);
  }

  // Priority 2: Global Top 5 cumulative models in current window
  const globalRanked = Array.from(totalByModel.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  for (const name of globalRanked.slice(0, 5)) {
    pushUnique(name);
  }

  // Priority 3: Historical stage heroes ranked by peak share and recurring top-2 appearances
  const stageCandidates = Array.from(availableModelSet)
    .filter((name) => {
      if (selectedSet.has(name)) return false;
      const peak = peakShareByModel.get(name) ?? 0;
      const top2Count = top2CountByModel.get(name) ?? 0;
      return top2Count >= 1 || peak >= 0.25;
    })
    .map((name) => {
      const peak = peakShareByModel.get(name) ?? 0;
      const top2Count = top2CountByModel.get(name) ?? 0;
      const score = peak * 0.6 + Math.min(1, top2Count / 4) * 0.4;
      return { name, score, total: totalByModel.get(name) ?? 0 };
    })
    .sort((a, b) => b.score - a.score || b.total - a.total);

  for (const cand of stageCandidates) {
    pushUnique(cand.name);
  }

  // Backfill if window has fewer than maxSeries total models
  for (const name of globalRanked) {
    pushUnique(name);
  }

  const providerByModel = new Map<string, string>(
    models.map((m) => [m.modelName, m.provider]),
  );
  const colors: Record<string, string> = {};
  for (const name of selected) {
    colors[name] =
      colorMap.get(name) ??
      resolveFamilyModelColor(name, resolveModelFamily(name, providerByModel.get(name)), undefined);
  }

  let hasOthers = false;
  const parsedBuckets: ModelMigrationBucket[] = buckets.map((bucket) => {
    const byModel = new Map<string, number>();
    let bucketSum = 0;

    for (const row of bucket.modelBreakdowns) {
      const val = resolveBreakdownTokens(row);
      if (val <= 0) continue;
      byModel.set(row.modelName, (byModel.get(row.modelName) ?? 0) + val);
      bucketSum += val;
    }

    const shares: Record<string, number> = {};
    const tokensBySeries: Record<string, number> = {};
    let selectedSum = 0;

    for (const name of selected) {
      const val = byModel.get(name) ?? 0;
      tokensBySeries[name] = val;
      shares[name] = bucketSum > 0 ? val / bucketSum : 0;
      selectedSum += val;
    }

    const othersTokens = Math.max(0, bucketSum - selectedSum);
    if (othersTokens > 0) {
      hasOthers = true;
    }
    tokensBySeries[OTHERS_SERIES_ID] = othersTokens;
    shares[OTHERS_SERIES_ID] = bucketSum > 0 ? othersTokens / bucketSum : 0;

    return {
      key: bucket.key,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      totalTokens: bucketSum,
      shares,
      tokensBySeries,
    };
  });

  const seriesIds = hasOthers ? [...selected, OTHERS_SERIES_ID] : [...selected];
  if (hasOthers) {
    colors[OTHERS_SERIES_ID] = CHART_MUTED_COLOR;
  }

  return {
    seriesIds,
    hasOthers,
    colors,
    buckets: parsedBuckets,
  };
}
