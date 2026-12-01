'use client';

import { useEffect, useMemo, useState } from 'react';
import type { MetricSummary, ModelPerformance, PerformanceBucket, PerformanceView } from '../../../performance/types';
import type { TimeGrain } from '../../analytics/derive-analytics';
import { MultiLineChart } from '../../charts/multi-line-chart';
import { IconChevronLeft, IconChevronRight } from './workbench-icons';

type Locale = 'zh' | 'en';
export type PerformanceHistoryMetric = 'tps' | 'ttft';
export type PerformanceRankingSortMode = 'tps' | 'ttft';

export function getPerformanceMetricValue(model: ModelPerformance, metric: PerformanceHistoryMetric): number | null {
  const value = model[metric]?.p50;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function getPerformanceBucketMetricSummary(
  bucket: PerformanceBucket,
  windowModel: ModelPerformance,
  metric: PerformanceHistoryMetric,
): MetricSummary | null {
  const bucketModel = bucket.models.find((model) => model.modelId === windowModel.modelId);
  const chosen = windowModel[metric];
  if (!bucketModel || !chosen) return null;
  const measured = chosen.groupKey
    ? bucketModel.groups.find((group) => group.key === chosen.groupKey)?.[metric]
    : bucketModel[metric];
  if (!measured || measured.definition !== chosen.definition || measured.source !== chosen.source) return null;
  return measured;
}

function bucketMetricValue(
  bucket: PerformanceBucket,
  windowModel: ModelPerformance,
  metric: PerformanceHistoryMetric,
): number | null {
  const value = getPerformanceBucketMetricSummary(bucket, windowModel, metric)?.p50;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function getPerformanceHistoryModels(
  view: PerformanceView | undefined,
  grain: TimeGrain,
  metric: PerformanceHistoryMetric,
): ModelPerformance[] {
  const snapshot = view?.status === 'ready' ? view.data : null;
  if (!snapshot) return [];
  const buckets = snapshot.buckets[grain] ?? [];
  const seen = new Map<string, ModelPerformance>();
  for (const model of snapshot.models) seen.set(model.modelId, model);
  for (const bucket of buckets) {
    for (const model of bucket.models) {
      if (!seen.has(model.modelId)) seen.set(model.modelId, model);
    }
  }
  return [...seen.values()]
    .filter((model) => buckets.some((bucket) => bucketMetricValue(bucket, model, metric) !== null))
    .sort((a, b) => (b[metric]?.n ?? 0) - (a[metric]?.n ?? 0) || a.modelId.localeCompare(b.modelId));
}

export function performanceMetricLabel(metric: PerformanceHistoryMetric, locale: Locale): string {
  return metric === 'tps'
    ? locale === 'zh' ? '有效 TPS' : 'Effective TPS'
    : locale === 'zh' ? '首输出延迟 TTFT' : 'First output latency TTFT';
}

export function formatPerformanceMetric(value: number | null, metric: PerformanceHistoryMetric): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (metric === 'tps') return `${value.toFixed(1)} tok/s`;
  if (value >= 10_000) return `${(value / 1000).toFixed(1)} s`;
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

function niceAxisMax(rawMax: number, metric: PerformanceHistoryMetric): number {
  const padded = Math.max(metric === 'tps' ? 10 : 500, rawMax * 1.12);
  const magnitude = 10 ** Math.floor(Math.log10(padded));
  const normalized = padded / magnitude;
  const step = normalized <= 1.2 ? 1.2 : normalized <= 1.5 ? 1.5 : normalized <= 2 ? 2 : normalized <= 3 ? 3 : normalized <= 5 ? 5 : normalized <= 8 ? 8 : 10;
  return step * magnitude;
}

function measuredBucketCount(
  snapshot: Extract<PerformanceView, { status: 'ready' }>['data'] | null,
  grain: TimeGrain,
  metric: PerformanceHistoryMetric,
): number {
  if (!snapshot) return 0;
  const buckets = snapshot.buckets[grain] ?? [];
  const models = snapshot.models;
  let count = 0;
  for (const bucket of buckets) {
    if (models.some((model) => bucketMetricValue(bucket, model, metric) !== null)) count++;
  }
  return count;
}

export function resolveDefaultPerformanceMetric(
  view: PerformanceView | undefined,
  grain: TimeGrain,
): PerformanceHistoryMetric {
  const snapshot = view?.status === 'ready' ? view.data : null;
  const tpsPoints = measuredBucketCount(snapshot, grain, 'tps');
  const ttftPoints = measuredBucketCount(snapshot, grain, 'ttft');
  if (tpsPoints <= 1 && ttftPoints >= 2) return 'ttft';
  return 'tps';
}

function stateLabel(view: PerformanceView | undefined, locale: Locale): string {
  if (view?.status === 'loading') return locale === 'zh' ? '正在加载性能数据' : 'Loading performance data';
  if (view?.status === 'error') return locale === 'zh' ? '性能数据暂时不可用' : 'Performance data is temporarily unavailable';
  if (view?.status === 'ready' && view.data.collecting) return locale === 'zh' ? '正在采集性能样本' : 'Collecting performance samples';
  return locale === 'zh' ? '当前范围暂无性能样本' : 'No performance samples in this period';
}

function EmptyState({ view, locale }: { view?: PerformanceView; locale: Locale }) {
  return (
    <div className="flex min-h-[120px] flex-1 items-center justify-center rounded-[10px] border border-dashed border-[var(--color-border-subtle)] p-3 text-center text-[0.76rem] text-[var(--color-text-soft)]">
      {stateLabel(view, locale)}
    </div>
  );
}

function computeMedian(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function computeSoftScaledPct(value: number, maxValue: number, useSoftCurve: boolean): number {
  if (maxValue <= 0 || value <= 0) return 0;
  const ratio = Math.min(1, value / maxValue);
  const scaled = useSoftCurve ? Math.pow(ratio, 0.65) : ratio;
  return Math.max(5, Math.min(100, scaled * 100));
}

export function PerformanceRanking({
  view,
  models,
  locale,
  getColor,
  pageSize = 7,
}: {
  view?: PerformanceView;
  models: ModelPerformance[];
  locale: Locale;
  getColor: (modelName: string) => string;
  pageSize?: number;
}) {
  const [sortMode, setSortMode] = useState<PerformanceRankingSortMode>('tps');
  const [page, setPage] = useState(1);
  const [barsReady, setBarsReady] = useState(false);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => setBarsReady(true));
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const ranked = useMemo(() => {
    const measured = models.filter(
      (model) => getPerformanceMetricValue(model, 'tps') !== null || getPerformanceMetricValue(model, 'ttft') !== null,
    );
    return [...measured].sort((left, right) => {
      const leftTps = getPerformanceMetricValue(left, 'tps');
      const rightTps = getPerformanceMetricValue(right, 'tps');
      const leftTtft = getPerformanceMetricValue(left, 'ttft');
      const rightTtft = getPerformanceMetricValue(right, 'ttft');

      if (sortMode === 'ttft') {
        if (leftTtft !== null || rightTtft !== null) {
          if (leftTtft === null) return 1;
          if (rightTtft === null) return -1;
          if (leftTtft !== rightTtft) return leftTtft - rightTtft;
        }
        if (leftTps !== null || rightTps !== null) {
          if (leftTps === null) return 1;
          if (rightTps === null) return -1;
          if (leftTps !== rightTps) return rightTps - leftTps;
        }
      } else {
        if (leftTps !== null || rightTps !== null) {
          if (leftTps === null) return 1;
          if (rightTps === null) return -1;
          if (leftTps !== rightTps) return rightTps - leftTps;
        }
        if (leftTtft !== null || rightTtft !== null) {
          if (leftTtft === null) return 1;
          if (rightTtft === null) return -1;
          if (leftTtft !== rightTtft) return leftTtft - rightTtft;
        }
      }

      return (right.tps?.n ?? 0) - (left.tps?.n ?? 0)
        || (right.ttft?.n ?? 0) - (left.ttft?.n ?? 0)
        || left.modelId.localeCompare(right.modelId);
    });
  }, [models, sortMode]);

  if (!ranked.length) return <EmptyState view={view} locale={locale} />;

  const tpsValues = ranked
    .map((model) => getPerformanceMetricValue(model, 'tps'))
    .filter((v): v is number => v !== null);
  const ttftValues = ranked
    .map((model) => getPerformanceMetricValue(model, 'ttft'))
    .filter((v): v is number => v !== null);

  const maxTps = Math.max(1, ...tpsValues);
  const maxTtft = Math.max(1, ...ttftValues);
  const medianTtft = computeMedian(ttftValues);
  const useSoftTtftScale = ttftValues.length >= 3 && medianTtft > 0 && maxTtft > medianTtft * 2.5;
  const effectivePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(ranked.length / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRanked = ranked.slice(
    (safePage - 1) * effectivePageSize,
    safePage * effectivePageSize,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col justify-between gap-2 overflow-hidden">
      <div className="min-h-0 flex-1 space-y-2.5 overflow-hidden">
        {visibleRanked.map((model) => {
          const color = getColor(model.modelId);
          const tpsVal = getPerformanceMetricValue(model, 'tps');
          const ttftVal = getPerformanceMetricValue(model, 'ttft');
          const tpsPct = tpsVal === null ? 0 : Math.max(6, Math.min(100, (tpsVal / maxTps) * 100));
          const ttftPct = ttftVal === null ? 0 : computeSoftScaledPct(ttftVal, maxTtft, useSoftTtftScale);
          const animatedTpsPct = barsReady ? tpsPct : 0;
          const animatedTtftPct = barsReady ? ttftPct : 0;
          const tooltip = [
            model.tps ? `TPS P50 ${formatPerformanceMetric(tpsVal, 'tps')} (${model.tps.source} · ${model.tps.definition} · n=${model.tps.n})` : null,
            model.ttft ? `TTFT P50 ${formatPerformanceMetric(ttftVal, 'ttft')} (${model.ttft.source} · ${model.ttft.definition} · n=${model.ttft.n})` : null,
          ].filter(Boolean).join(' | ');

          return (
            <div key={model.modelId} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[0.74rem] leading-[18px]">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                  <span className="truncate text-[var(--color-text)]">{model.modelName}</span>
                </span>
                <span
                  className="shrink-0 font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]"
                  title={tooltip}
                >
                  <span className={tpsVal !== null ? 'text-[var(--color-text)]' : 'text-[var(--color-text-soft)]'}>
                    {formatPerformanceMetric(tpsVal, 'tps')}
                  </span>
                  {model.tps ? <span className="text-[0.63rem] text-[var(--color-text-soft)]"> n={model.tps.n}</span> : null}
                  <span className="mx-1 text-[var(--color-text-soft)]">·</span>
                  <span className={ttftVal !== null ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-soft)]'}>
                    {formatPerformanceMetric(ttftVal, 'ttft')}
                  </span>
                  {model.ttft ? <span className="text-[0.63rem] text-[var(--color-text-soft)]"> n={model.ttft.n}</span> : null}
                </span>
              </div>

              <div
                className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-recessed-bg,var(--color-row-bg))]"
                title={tooltip}
              >
                {tpsVal !== null ? (
                  <div
                    role="img"
                    aria-label={`${performanceMetricLabel('tps', locale)} ${formatPerformanceMetric(tpsVal, 'tps')}`}
                    className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-out"
                    style={{
                      width: `${animatedTpsPct}%`,
                      backgroundImage: `repeating-linear-gradient(-45deg, color-mix(in oklab, ${color} 64%, var(--color-surface)) 0 3.5px, color-mix(in oklab, ${color} 22%, var(--color-surface)) 3.5px 7px)`,
                    }}
                  />
                ) : null}

                {ttftVal !== null ? (
                  <div
                    role="img"
                    aria-label={`${performanceMetricLabel('ttft', locale)} ${formatPerformanceMetric(ttftVal, 'ttft')}`}
                    className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-out"
                    style={{
                      width: `${animatedTtftPct}%`,
                      backgroundColor: color,
                    }}
                  />
                ) : (
                  <span className="sr-only" aria-label={`${performanceMetricLabel('ttft', locale)} —`} />
                )}

                {tpsVal !== null && ttftVal !== null && ttftPct > tpsPct ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 transition-[left] duration-500 ease-out"
                    style={{
                      left: `${animatedTpsPct}%`,
                      backgroundColor: 'var(--color-surface-card, #ffffff)',
                    }}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[var(--color-border-faint)] pt-1.5 text-[0.65rem] text-[var(--color-text-soft)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-1.5 w-4 shrink-0 rounded-full"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(-45deg, color-mix(in oklab, var(--color-text-muted) 60%, var(--color-surface)) 0 3px, color-mix(in oklab, var(--color-text-muted) 20%, var(--color-surface)) 3px 6px)',
              }}
            />
            {performanceMetricLabel('tps', locale)} · tok/s
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-1.5 w-4 shrink-0 rounded-full bg-[var(--color-text-muted)]"
            />
            {performanceMetricLabel('ttft', locale)} · ms / s
          </span>
        </div>

        <div className="inline-flex items-center gap-1.5 text-[0.65rem]">
          <button
            type="button"
            aria-pressed={sortMode === 'tps'}
            onClick={() => {
              setSortMode('tps');
              setPage(1);
            }}
            className={`cursor-pointer rounded px-1 py-0.5 transition-colors ${
              sortMode === 'tps'
                ? 'font-medium text-[var(--color-text)]'
                : 'text-[var(--color-text-soft)] hover:text-[var(--color-text)]'
            }`}
          >
            {locale === 'zh' ? '按 TPS' : 'By TPS'}
          </button>
          <span aria-hidden="true" className="opacity-45">·</span>
          <button
            type="button"
            aria-pressed={sortMode === 'ttft'}
            onClick={() => {
              setSortMode('ttft');
              setPage(1);
            }}
            className={`cursor-pointer rounded px-1 py-0.5 transition-colors ${
              sortMode === 'ttft'
                ? 'font-medium text-[var(--color-text)]'
                : 'text-[var(--color-text-soft)] hover:text-[var(--color-text)]'
            }`}
          >
            {locale === 'zh' ? '按 TTFT' : 'By TTFT'}
          </button>
          <span aria-hidden="true" className="opacity-45">·</span>
          <span>P50</span>
          {totalPages > 1 ? (
            <span className="ml-1 inline-flex items-center gap-1 border-l border-[var(--color-border-faint)] pl-2">
              <button
                type="button"
                aria-label={locale === 'zh' ? '上一页' : 'Previous page'}
                disabled={safePage <= 1}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded-[5px] border border-[var(--color-border-subtle)] bg-[var(--color-surface)] text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)] disabled:cursor-default disabled:opacity-35"
              >
                <IconChevronLeft className="size-3" />
              </button>
              <span className="min-w-[28px] text-center font-mono text-[0.64rem] tabular-nums text-[var(--color-text-muted)]">
                {safePage}/{totalPages}
              </span>
              <button
                type="button"
                aria-label={locale === 'zh' ? '下一页' : 'Next page'}
                disabled={safePage >= totalPages}
                onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded-[5px] border border-[var(--color-border-subtle)] bg-[var(--color-surface)] text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)] disabled:cursor-default disabled:opacity-35"
              >
                <IconChevronRight className="size-3" />
              </button>
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function PerformanceHistory({
  view,
  grain,
  locale,
  getColor,
  metric: controlledMetric,
  onMetricChange,
  hideMetricControls = false,
  selectedModelIds,
  onSelectedModelIdsChange,
  onHoverIndexChange,
  hideChrome = false,
}: {
  view?: PerformanceView;
  grain: TimeGrain;
  locale: Locale;
  getColor: (modelName: string) => string;
  metric?: PerformanceHistoryMetric;
  onMetricChange?: (metric: PerformanceHistoryMetric) => void;
  hideMetricControls?: boolean;
  selectedModelIds?: ReadonlySet<string> | null;
  onSelectedModelIdsChange?: (next: ReadonlySet<string>) => void;
  onHoverIndexChange?: (index: number | null) => void;
  hideChrome?: boolean;
}) {
  const [internalMetric, setInternalMetric] = useState<PerformanceHistoryMetric | null>(null);
  const [visibility, setVisibility] = useState<ReadonlySet<string> | null>(null);
  const snapshot = view?.status === 'ready' ? view.data : null;
  const metric = controlledMetric ?? internalMetric ?? resolveDefaultPerformanceMetric(view, grain);
  const setMetric = (next: PerformanceHistoryMetric) => {
    setInternalMetric(next);
    onMetricChange?.(next);
  };
  const buckets: PerformanceBucket[] = snapshot?.buckets[grain] ?? [];
  const models = useMemo(
    () => getPerformanceHistoryModels(view, grain, metric),
    [view, grain, metric],
  );

  const selected = useMemo(() => {
    const source = selectedModelIds !== undefined ? selectedModelIds : visibility;
    if (source === null) {
      return new Set(models.slice(0, 5).map((model) => model.modelId));
    }
    if (source.size === 0) {
      return new Set<string>();
    }
    const valid = new Set(models.filter((model) => source.has(model.modelId)).map((model) => model.modelId));
    return valid.size > 0 ? valid : new Set(models.slice(0, 5).map((model) => model.modelId));
  }, [models, selectedModelIds, visibility]);

  const hidden = new Set(models.filter((model) => !selected.has(model.modelId)).map((model) => model.modelId));
  const visible = models.filter((model) => selected.has(model.modelId));
  const rawMax = buckets.reduce((maximum, bucket) => visible.reduce(
    (value, model) => Math.max(value, bucketMetricValue(bucket, model, metric) ?? 0),
    maximum,
  ), 0);
  const yMax = niceAxisMax(rawMax, metric);

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-2">
      {!hideMetricControls ? (
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div className="dashboard-wb-tabs" role="group" aria-label={locale === 'zh' ? '性能指标' : 'Performance metric'}>
            {(['tps', 'ttft'] as const).map((item) => (
              <button
                key={item}
                type="button"
                className="dashboard-wb-tab"
                aria-pressed={metric === item}
                data-active={metric === item}
                onClick={() => setMetric(item)}
              >
                {performanceMetricLabel(item, locale)}
              </button>
            ))}
          </div>
          <span className="text-[0.67rem] text-[var(--color-text-soft)]">P50 · {metric === 'tps' ? 'tok/s' : 'ms / s'}</span>
        </div>
      ) : null}
      {!models.length ? <EmptyState view={view} locale={locale} /> : (
        <MultiLineChart
          ariaLabel={performanceMetricLabel(metric, locale)}
          xAxis={buckets.map((bucket) => ({
            key: `${bucket.from}/${bucket.to}`,
            label: bucket.from.slice(5),
            fullLabel: bucket.from === bucket.to ? bucket.from : `${bucket.from} — ${bucket.to}`,
          }))}
          series={models.map((model) => ({
            id: model.modelId,
            label: model.modelName,
            color: getColor(model.modelId),
            values: buckets.map((bucket) => bucketMetricValue(bucket, model, metric)),
            denominators: buckets.map((bucket) => getPerformanceBucketMetricSummary(bucket, model, metric)?.n ?? 0),
            summaryValue: formatPerformanceMetric(getPerformanceMetricValue(model, metric), metric),
          }))}
          hiddenSeriesIds={hidden}
          onToggleSeries={(id) => {
            const next = new Set(selected);
            if (next.has(id) && next.size > 1) next.delete(id); else next.add(id);
            if (onSelectedModelIdsChange) {
              onSelectedModelIdsChange(next);
            } else {
              setVisibility(next);
            }
          }}
          onHoverIndexChange={onHoverIndexChange}
          showArea
          preferLatestMeasured
          minColumnWidth={buckets.length > 35 ? 34 : undefined}
          yMax={yMax}
          hideSeriesChips={hideChrome}
          hideReadoutBar={hideChrome}
          formatValue={(value) => formatPerformanceMetric(value, metric)}
          formatDenominator={(value) => `n=${value}`}
          emptyLabel={locale === 'zh' ? '请选择模型或时段' : 'Select a model or period'}
        />
      )}
    </div>
  );
}
