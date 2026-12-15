import type { DailyUsagePoint, TokenDashboardData, UsageRange } from '../../../domain';
import type { ModelPerformance, PerformanceBucket } from '../../../performance/types';
import type {
  GlobalCachePoint,
  ModelCacheSeries,
  ModelMigrationBucket,
  TimeBucket,
  TimeGrain,
} from '../../analytics/derive-analytics';
import type { StackedBarDatum } from '../../charts/stacked-bar-chart';
import { formatCompactTokens, formatPercent } from '../../formatters';
import {
  formatPerformanceMetric,
  getPerformanceBucketMetricSummary,
  type PerformanceHistoryMetric,
} from './performance-charts';

export type WorkbenchTrendTab =
  | 'volume'
  | 'cache'
  | 'performance'
  | 'migration'
  | 'cost'
  | 'calendar';

export type CacheSubView = 'global' | 'models';
export type VolumeMode = 'models' | 'tokens';
export type CacheScale = 'auto' | 'full';
export type MigrationMode = 'absolute' | 'share';
export type MigrationGroup = 'family' | 'model';

export type TokenLabelMap = {
  input: string;
  cacheRead: string;
  cacheWrite: string;
  output: string;
  reasoning: string;
  unstructured: string;
};

export type WorkbenchTabContext = {
  locale: 'zh' | 'en';
  data: TokenDashboardData;
  sortedDaily: ReadonlyArray<DailyUsagePoint>;
  buckets: ReadonlyArray<TimeBucket>;
  effectiveGrain: TimeGrain;
  isSevenDayWeekly: boolean;
  weeklySpanLabel: string;
  weeklyDonutLabel: string;
  defaultSpan: string;
  orderedModelNames: ReadonlyArray<string>;
  modelColorMap: ReadonlyMap<string, string>;
  tokenLabels: TokenLabelMap;
  getStableColor: (modelName: string) => string;
  onSelectDate: (date: string) => void;
};

export type HoverReadout = {
  kind: 'default' | 'active';
  primary: string;
  strong?: string;
  trailing?: string;
  secondary?: string;
};

export function defaultGrainForRange(range: UsageRange): TimeGrain {
  if (range === 'all') return 'month';
  if (range === '90d') return 'week';
  return 'day';
}

export function computeScrollMinColWidth(
  grain: TimeGrain,
  bucketCount: number,
): number | undefined {
  if (
    (grain === 'month' && bucketCount > 18) ||
    (grain === 'week' && bucketCount > 26) ||
    (grain === 'day' && bucketCount > 35)
  ) {
    return 34;
  }
  return undefined;
}

export function resolveEffectiveSelectedSet(
  selected: ReadonlySet<string> | null,
  availableIds: ReadonlyArray<string>,
  defaultIds: ReadonlyArray<string>,
): Set<string> {
  if (selected === null) {
    return new Set(defaultIds);
  }
  if (selected.size === 0) {
    return new Set<string>();
  }
  const availableSet = new Set(availableIds);
  const valid = new Set(Array.from(selected).filter((id) => availableSet.has(id)));
  return valid.size > 0 ? valid : new Set(defaultIds);
}

const FAMILY_GROUP_ORDER = ['DeepSeek', 'Gemini', 'GPT', 'Claude', 'Other'] as const;

export function groupItemsByModelFamily<T>(
  items: ReadonlyArray<T>,
  getFamilyKey: (item: T) => string,
  otherLabel: string,
): Array<{ key: string; label: string; items: T[] }> {
  const grouped = new Map<string, T[]>();
  for (const familyKey of FAMILY_GROUP_ORDER) {
    grouped.set(familyKey, []);
  }
  for (const item of items) {
    const rawFamily = getFamilyKey(item);
    const key = rawFamily === '__others__' ? 'Other' : rawFamily;
    const list = grouped.get(key) ?? grouped.get('Other')!;
    list.push(item);
  }
  return FAMILY_GROUP_ORDER.map((key) => ({
    key,
    label: key === 'Other' ? otherLabel : key,
    items: grouped.get(key) ?? [],
  })).filter((group) => group.items.length > 0);
}

export function deriveDefaultSpanReadout(from: string, to: string): HoverReadout {
  return {
    kind: 'default',
    primary: `${from} — ${to}`,
  };
}

export function deriveVolumeHoverReadout(params: {
  hoveredIdx: number | null;
  volumeBarData: ReadonlyArray<StackedBarDatum>;
  volumeMode: VolumeMode;
  movingAvgValues?: ReadonlyArray<number | null>;
  movingAvgShortTag: string;
  defaultSpan: string;
}): HoverReadout {
  const { hoveredIdx, volumeBarData, volumeMode, movingAvgValues, movingAvgShortTag, defaultSpan } =
    params;
  if (hoveredIdx === null || !volumeBarData[hoveredIdx]) {
    return { kind: 'default', primary: defaultSpan };
  }
  const bar = volumeBarData[hoveredIdx];
  const avg = movingAvgValues?.[hoveredIdx];
  const topSegments = bar.segments
    .filter((s) => s.value > 0)
    .slice(0, 2)
    .map(
      (s) =>
        `${s.label} ${
          volumeMode === 'tokens' && bar.total > 0
            ? `${((s.value / bar.total) * 100).toFixed(1)}%`
            : formatCompactTokens(s.value)
        }`,
    )
    .join(' · ');

  return {
    kind: 'active',
    primary: `${bar.fullLabel} · `,
    strong: bar.formattedTotal,
    trailing:
      avg !== null && avg !== undefined
        ? ` · ${movingAvgShortTag} ${formatCompactTokens(avg)}`
        : undefined,
    secondary: topSegments || undefined,
  };
}

export function deriveCacheHoverReadout(params: {
  hoveredIdx: number | null;
  buckets: ReadonlyArray<TimeBucket>;
  cacheSubView: CacheSubView;
  globalCachePoints: ReadonlyArray<GlobalCachePoint>;
  selectedModelCacheSeries: ReadonlyArray<ModelCacheSeries>;
  defaultSpan: string;
}): HoverReadout {
  const {
    hoveredIdx,
    buckets,
    cacheSubView,
    globalCachePoints,
    selectedModelCacheSeries,
    defaultSpan,
  } = params;
  if (hoveredIdx === null || !buckets[hoveredIdx]) {
    return { kind: 'default', primary: defaultSpan };
  }
  const bucket = buckets[hoveredIdx];
  if (cacheSubView === 'global') {
    const globalPt = globalCachePoints[hoveredIdx];
    return {
      kind: 'active',
      primary: `${bucket.fullLabel} · `,
      strong:
        globalPt?.hitRate !== null && globalPt?.hitRate !== undefined
          ? formatPercent(globalPt.hitRate)
          : '—',
    };
  }
  const summary = selectedModelCacheSeries
    .slice(0, 3)
    .map((series) => {
      const val = series.points[hoveredIdx]?.hitRate;
      return `${series.modelName} ${val !== null && val !== undefined ? formatPercent(val) : '—'}`;
    })
    .join(' · ');

  return {
    kind: 'active',
    primary: bucket.fullLabel,
    secondary: summary || undefined,
  };
}

export function derivePerformanceHoverReadout(params: {
  hoveredIdx: number | null;
  buckets: ReadonlyArray<PerformanceBucket>;
  selectedModels: ReadonlyArray<ModelPerformance>;
  metric: PerformanceHistoryMetric;
  defaultSpan: string;
}): HoverReadout {
  const { hoveredIdx, buckets, selectedModels, metric, defaultSpan } = params;
  if (hoveredIdx === null || !buckets[hoveredIdx]) {
    return { kind: 'default', primary: defaultSpan };
  }
  const bucket = buckets[hoveredIdx];
  const bucketLabel = bucket.from === bucket.to ? bucket.from : `${bucket.from} — ${bucket.to}`;
  const summary = selectedModels
    .slice(0, 3)
    .map((model) => {
      const measured = getPerformanceBucketMetricSummary(bucket, model, metric);
      const val = measured?.p50 ?? null;
      const formatted = formatPerformanceMetric(
        typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null,
        metric,
      );
      return `${model.modelName} ${formatted}${measured && measured.n > 0 ? ` (n=${measured.n})` : ''}`;
    })
    .join(' · ');

  return {
    kind: 'active',
    primary: bucketLabel,
    secondary: summary || undefined,
  };
}

export function deriveMigrationHoverReadout(params: {
  hoveredIdx: number | null;
  buckets: ReadonlyArray<ModelMigrationBucket>;
  defaultSpan: string;
}): HoverReadout {
  const { hoveredIdx, buckets, defaultSpan } = params;
  if (hoveredIdx === null || !buckets[hoveredIdx]) {
    return { kind: 'default', primary: defaultSpan };
  }
  const bucket = buckets[hoveredIdx];
  return {
    kind: 'active',
    primary: `${bucket.fullLabel} · `,
    strong: formatCompactTokens(bucket.totalTokens),
  };
}

export function deriveCostHoverReadout(params: {
  hoveredIdx: number | null;
  costBars: ReadonlyArray<StackedBarDatum>;
  defaultSpan: string;
}): HoverReadout {
  const { hoveredIdx, costBars, defaultSpan } = params;
  if (hoveredIdx === null || !costBars[hoveredIdx]) {
    return { kind: 'default', primary: defaultSpan };
  }
  const bar = costBars[hoveredIdx];
  return {
    kind: 'active',
    primary: `${bar.fullLabel} · `,
    strong: bar.formattedTotal,
  };
}
