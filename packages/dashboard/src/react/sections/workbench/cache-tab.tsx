'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  buildGlobalCacheSeries,
  buildModelCacheSeries,
  computeAdaptiveRateDomain,
  resolveModelFamily,
} from '../../analytics/derive-analytics';
import { DonutChart } from '../../charts/donut-chart';
import { MultiLineChart } from '../../charts/multi-line-chart';
import {
  cacheHitLogBarPercent,
  formatCompactTokens,
  formatPercent,
} from '../../formatters';
import { TOKEN_TYPE_COLORS } from '../../model-colors';
import {
  computeScrollMinColWidth,
  deriveCacheHoverReadout,
  groupItemsByModelFamily,
  resolveEffectiveSelectedSet,
  type CacheScale,
  type CacheSubView,
  type WorkbenchTabContext,
} from './hover-inspector';
import { ModelFilterPicker, WorkbenchReadoutBar } from './workbench-primitives';

type CacheTabToolbarProps = {
  isSevenDayWeekly: boolean;
  cacheScale: CacheScale;
  onCacheScaleChange: (scale: CacheScale) => void;
  cacheSubView: CacheSubView;
  onCacheSubViewChange: (view: CacheSubView) => void;
};

export function CacheTabToolbar({
  isSevenDayWeekly,
  cacheScale,
  onCacheScaleChange,
  cacheSubView,
  onCacheSubViewChange,
}: CacheTabToolbarProps) {
  const t = useTranslations('dashboard');
  if (isSevenDayWeekly) return null;

  return (
    <>
      <div className="dashboard-wb-tabs" role="group" aria-label={t('workbench.cacheScaleAuto')}>
        <button
          type="button"
          aria-pressed={cacheScale === 'auto'}
          data-active={cacheScale === 'auto'}
          onClick={() => onCacheScaleChange('auto')}
          className="dashboard-wb-tab"
        >
          {t('workbench.cacheScaleAuto')}
        </button>
        <button
          type="button"
          aria-pressed={cacheScale === 'full'}
          data-active={cacheScale === 'full'}
          onClick={() => onCacheScaleChange('full')}
          className="dashboard-wb-tab"
        >
          {t('workbench.cacheScaleFull')}
        </button>
      </div>

      <div className="dashboard-wb-tabs" role="group" aria-label={t('workbench.tabCache')}>
        <button
          type="button"
          aria-pressed={cacheSubView === 'global'}
          data-active={cacheSubView === 'global'}
          onClick={() => onCacheSubViewChange('global')}
          className="dashboard-wb-tab"
        >
          {t('workbench.cacheGlobal')}
        </button>
        <button
          type="button"
          aria-pressed={cacheSubView === 'models'}
          data-active={cacheSubView === 'models'}
          onClick={() => onCacheSubViewChange('models')}
          className="dashboard-wb-tab"
        >
          {t('workbench.cacheByModel')}
        </button>
      </div>
    </>
  );
}

type CacheTabProps = {
  ctx: WorkbenchTabContext;
  cacheScale: CacheScale;
  cacheSubView: CacheSubView;
  selectedCacheModels: ReadonlySet<string> | null;
  onSelectedCacheModelsChange: (next: ReadonlySet<string> | null) => void;
  showCacheGlobalAvg: boolean;
  onToggleCacheGlobalAvg: () => void;
};

export function CacheTab({
  ctx,
  cacheScale,
  cacheSubView,
  selectedCacheModels,
  onSelectedCacheModelsChange,
  showCacheGlobalAvg,
  onToggleCacheGlobalAvg,
}: CacheTabProps) {
  const {
    locale,
    data,
    buckets,
    effectiveGrain,
    isSevenDayWeekly,
    weeklySpanLabel,
    defaultSpan,
    orderedModelNames,
    modelColorMap,
    tokenLabels,
    getStableColor,
  } = ctx;
  const t = useTranslations('dashboard');
  const [hoveredCacheIdx, setHoveredCacheIdx] = useState<number | null>(null);

  const scrollMinColWidth = computeScrollMinColWidth(effectiveGrain, buckets.length);
  const globalCachePoints = buildGlobalCacheSeries(buckets);
  const defaultTopCacheModels = orderedModelNames.slice(0, 3);
  const effectiveSelectedCacheModels = resolveEffectiveSelectedSet(
    selectedCacheModels,
    orderedModelNames,
    defaultTopCacheModels,
  );
  const selectedCacheModelNames = orderedModelNames.filter((name) =>
    effectiveSelectedCacheModels.has(name),
  );
  const selectedModelCacheSeries = buildModelCacheSeries(
    buckets,
    selectedCacheModelNames,
    modelColorMap,
  );

  const cacheModelGroups = groupItemsByModelFamily(
    orderedModelNames.map((modelName) => {
      const summary = data.models.find((m) => m.modelName === modelName);
      return {
        id: modelName,
        label: modelName,
        provider: summary?.provider,
        metricText: summary?.cacheHitRate !== undefined ? formatPercent(summary.cacheHitRate) : '—',
        color: getStableColor(modelName),
      };
    }),
    (item) => resolveModelFamily(item.label, item.provider),
    t('workbench.familyOther'),
  );

  const toggleCacheModelItem = (modelName: string) => {
    const next = new Set(effectiveSelectedCacheModels);
    if (next.has(modelName)) {
      next.delete(modelName);
    } else {
      next.add(modelName);
    }
    onSelectedCacheModelsChange(next);
  };

  const visibleCacheValues =
    cacheSubView === 'global'
      ? globalCachePoints.map((p) => p.hitRate)
      : [
          ...selectedModelCacheSeries.flatMap((s) => s.points.map((p) => p.hitRate)),
          ...(showCacheGlobalAvg ? [data.totals.cacheHitRate] : []),
        ];

  const cacheDomain =
    cacheScale === 'full' ? { yMin: 0, yMax: 1 } : computeAdaptiveRateDomain(visibleCacheValues);

  const readout = deriveCacheHoverReadout({
    hoveredIdx: hoveredCacheIdx,
    buckets,
    cacheSubView,
    globalCachePoints,
    selectedModelCacheSeries,
    defaultSpan,
  });

  const renderSevenDayWeekly = () => {
    const weeklyCacheModels = data.models
      .filter((m) => m.slotStatus !== 'configured' && m.totalTokens > 0)
      .sort((a, b) => b.totalTokens - a.totalTokens)
      .slice(0, 7);
    const totalPrompt =
      (data.totals.inputTokens || 0) +
      (data.totals.cacheReadTokens || 0) +
      (data.totals.cacheCreationTokens || 0);
    const promptDonutSlices = [
      {
        id: 'cacheRead',
        label: tokenLabels.cacheRead,
        value: data.totals.cacheReadTokens || 0,
        share: totalPrompt > 0 ? (data.totals.cacheReadTokens || 0) / totalPrompt : 0,
        color: TOKEN_TYPE_COLORS.cacheRead,
      },
      {
        id: 'input',
        label: tokenLabels.input,
        value: data.totals.inputTokens || 0,
        share: totalPrompt > 0 ? (data.totals.inputTokens || 0) / totalPrompt : 0,
        color: TOKEN_TYPE_COLORS.input,
      },
      {
        id: 'cacheWrite',
        label: tokenLabels.cacheWrite,
        value: data.totals.cacheCreationTokens || 0,
        share: totalPrompt > 0 ? (data.totals.cacheCreationTokens || 0) / totalPrompt : 0,
        color: TOKEN_TYPE_COLORS.cacheWrite,
      },
    ].filter((slice) => slice.value > 0);
    const cacheHitCenterText =
      totalPrompt > 0
        ? `${(data.totals.unstructuredTokens ?? 0) > 0 ? '~' : ''}${formatPercent(data.totals.cacheHitRate)}`
        : '—';

    return (
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-5 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-2.5 lg:col-span-7">
          <div className="flex h-6 shrink-0 items-center justify-between gap-2 text-[0.78rem]">
            <span className="font-medium text-[var(--color-text)]">
              {t('workbench.weeklyCacheTitle')}
            </span>
            <span className="font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]">
              {tokenLabels.cacheRead} {formatCompactTokens(data.totals.cacheReadTokens)} ·{' '}
              {weeklySpanLabel}
            </span>
          </div>
          {weeklyCacheModels.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-[var(--color-border-subtle)] py-6 text-center text-[0.76rem] text-[var(--color-text-soft)]">
              {t('workbench.noData')}
            </p>
          ) : (
            <div className="min-h-0 flex-1 space-y-2.5 overflow-hidden">
              {weeklyCacheModels.map((m) => {
                const ratePct = cacheHitLogBarPercent(m.cacheHitRate || 0);
                const color = getStableColor(m.modelName);
                return (
                  <div key={m.modelName} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[0.74rem] leading-[18px]">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                        <span className="truncate text-[var(--color-text)]">{m.modelName}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]">
                        {formatPercent(m.cacheHitRate)} · {formatCompactTokens(m.cacheReadTokens)}
                      </span>
                    </div>
                    <div
                      title={
                        locale === 'zh'
                          ? '对数刻度 · 90%≈半格 · 99%满格'
                          : 'Log scale · 90% = 63% · 97.5% = 100%'
                      }
                      className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-recessed-bg,var(--color-row-bg))]"
                    >
                      <div
                        className="h-full rounded-full transition-[width] duration-300 ease-out"
                        style={{
                          width: `${Math.max(2, ratePct)}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-center rounded-[12px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-4 lg:col-span-5">
          <DonutChart
            ariaLabel={t('workbench.weightedCacheHit')}
            slices={promptDonutSlices}
            centerLabel={t('workbench.weightedCacheHit')}
            centerValue={cacheHitCenterText}
            emptyLabel={t('workbench.noData')}
            centerTransitionKey="weekly-cache-prompt"
            modeTransitionKey="weekly-cache-prompt"
          />
        </div>
      </div>
    );
  };

  return (
    <>
      {!isSevenDayWeekly ? (
        <WorkbenchReadoutBar
          readout={readout}
          left={
            cacheSubView === 'models' ? (
              <div className="flex shrink-0 items-center gap-2">
                <ModelFilterPicker
                  monoLabel
                  selectedColors={selectedModelCacheSeries.map((s) => ({
                    id: s.modelName,
                    color: s.color,
                  }))}
                  selectedCount={selectedCacheModelNames.length}
                  totalCount={orderedModelNames.length}
                  groups={cacheModelGroups}
                  selectedIds={effectiveSelectedCacheModels}
                  onReset={() => onSelectedCacheModelsChange(null)}
                  onSelectAll={() => onSelectedCacheModelsChange(new Set(orderedModelNames))}
                  onClear={() => onSelectedCacheModelsChange(new Set())}
                  onToggle={toggleCacheModelItem}
                />

                <button
                  type="button"
                  aria-pressed={showCacheGlobalAvg}
                  onClick={onToggleCacheGlobalAvg}
                  className="dashboard-ghost-toggle"
                >
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 border-t-2 border-dashed border-[var(--color-text-soft)]"
                  />
                  <span>{t('workbench.cacheGlobalAvgLine')}</span>
                  <span className="font-mono tabular-nums">
                    {formatPercent(data.totals.cacheHitRate)}
                  </span>
                </button>
              </div>
            ) : null
          }
        />
      ) : null}

      <div className={`${isSevenDayWeekly ? 'mt-3.5' : 'mt-2.5'} flex flex-1 min-h-0 flex-col`}>
        {isSevenDayWeekly ? (
          renderSevenDayWeekly()
        ) : cacheSubView === 'global' ? (
          <MultiLineChart
            ariaLabel={t('workbench.cacheGlobal')}
            showArea
            hideReadoutBar
            minColumnWidth={scrollMinColWidth}
            onHoverIndexChange={setHoveredCacheIdx}
            yMin={cacheDomain.yMin}
            yMax={cacheDomain.yMax}
            formatValue={(v) => formatPercent(v)}
            formatDenominator={(d) =>
              t('workbench.promptDenominator', { value: formatCompactTokens(d) })
            }
            emptyLabel={t('workbench.noData')}
            xAxis={globalCachePoints.map((p) => ({
              key: p.key,
              label: p.label,
              fullLabel: p.fullLabel,
            }))}
            series={[
              {
                id: 'global-cache-hit',
                label: t('workbench.weightedCacheHit'),
                color: TOKEN_TYPE_COLORS.cacheRead,
                values: globalCachePoints.map((p) => p.hitRate),
                denominators: globalCachePoints.map((p) => p.promptTokens),
                summaryValue: formatPercent(data.totals.cacheHitRate),
              },
            ]}
          />
        ) : (
          <MultiLineChart
            ariaLabel={t('workbench.cacheByModel')}
            showArea
            hideSeriesChips
            hideReadoutBar
            minColumnWidth={scrollMinColWidth}
            onHoverIndexChange={setHoveredCacheIdx}
            yMin={cacheDomain.yMin}
            yMax={cacheDomain.yMax}
            referenceLine={
              showCacheGlobalAvg
                ? { value: data.totals.cacheHitRate, label: t('workbench.cacheGlobalAvgLine') }
                : undefined
            }
            formatValue={(v) => formatPercent(v)}
            formatDenominator={(d) =>
              t('workbench.promptDenominator', { value: formatCompactTokens(d) })
            }
            emptyLabel={
              selectedCacheModelNames.length === 0
                ? t('workbench.cachePickerEmpty')
                : t('workbench.noData')
            }
            xAxis={buckets.map((b) => ({
              key: b.key,
              label: b.label,
              fullLabel: b.fullLabel,
            }))}
            series={selectedModelCacheSeries.map((item) => ({
              id: item.modelName,
              label: item.modelName,
              color: item.color,
              values: item.points.map((p) => p.hitRate),
              denominators: item.points.map((p) => p.promptTokens),
              summaryValue:
                item.windowHitRate !== null ? formatPercent(item.windowHitRate) : '—',
            }))}
          />
        )}
      </div>
    </>
  );
}
