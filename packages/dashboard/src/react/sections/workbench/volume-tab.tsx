'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type {
  ModelPerformance,
  PerformanceBucket,
  PerformanceView,
} from '../../../performance/types';
import {
  buildPerBucketModelBars,
  computeMovingAverage,
  deriveTokenComposition,
  OTHERS_SERIES_ID,
  type TimeGrain,
} from '../../analytics/derive-analytics';
import { DonutChart } from '../../charts/donut-chart';
import { StackedBarChart, type StackedBarDatum } from '../../charts/stacked-bar-chart';
import { formatCompactTokens, formatPercent } from '../../formatters';
import { CHART_MUTED_COLOR, CHART_TOTAL_LINE_COLOR } from '../../model-colors';
import {
  computeScrollMinColWidth,
  deriveVolumeHoverReadout,
  type VolumeMode,
  type WorkbenchTabContext,
} from './hover-inspector';
import { PerformanceRanking } from './performance-charts';
import { AnimatedUsageBarList, WorkbenchReadoutBar } from './workbench-primitives';

type VolumeTabToolbarProps = {
  locale: 'zh' | 'en';
  volumeMode: VolumeMode;
  effectiveGrain: TimeGrain;
  isSevenDayWeekly: boolean;
  showPerformanceTab: boolean;
  showWeeklyPerformance: boolean;
  onVolumeModeChange: (mode: VolumeMode) => void;
  onShowWeeklyPerformanceChange: (show: boolean) => void;
};

export function VolumeTabToolbar({
  locale,
  volumeMode,
  effectiveGrain,
  isSevenDayWeekly,
  showPerformanceTab,
  showWeeklyPerformance,
  onVolumeModeChange,
  onShowWeeklyPerformanceChange,
}: VolumeTabToolbarProps) {
  const t = useTranslations('dashboard');

  return (
    <div className="dashboard-wb-tabs" role="group" aria-label={t('overview.trend.metric')}>
      {(
        [
          ['models', t('workbench.modeByModel')],
          ['tokens', t('workbench.modeByToken')],
        ] as const
      ).map(([modeId, modeLabel]) => {
        const isActive =
          volumeMode === modeId &&
          !(effectiveGrain === 'week' && !isSevenDayWeekly && showWeeklyPerformance);
        return (
          <button
            key={modeId}
            type="button"
            aria-pressed={isActive}
            data-active={isActive}
            onClick={() => {
              onVolumeModeChange(modeId);
              if (modeId === 'tokens' || !isSevenDayWeekly) {
                onShowWeeklyPerformanceChange(false);
              }
            }}
            className="dashboard-wb-tab"
          >
            {modeLabel}
          </button>
        );
      })}
      {showPerformanceTab && effectiveGrain === 'week' && !isSevenDayWeekly ? (
        <button
          type="button"
          aria-pressed={showWeeklyPerformance}
          data-active={showWeeklyPerformance}
          onClick={() => {
            onVolumeModeChange('models');
            onShowWeeklyPerformanceChange(true);
          }}
          className="dashboard-wb-tab"
        >
          {locale === 'zh' ? '性能视图' : 'Performance'}
        </button>
      ) : null}
    </div>
  );
}

type VolumeTabProps = {
  ctx: WorkbenchTabContext;
  volumeMode: VolumeMode;
  showMovingAvg: boolean;
  onToggleMovingAvg: () => void;
  performance?: PerformanceView;
  showPerformanceTab: boolean;
  showWeeklyPerformance: boolean;
  onShowWeeklyPerformanceChange: (show: boolean) => void;
  performanceWeeks: ReadonlyArray<PerformanceBucket>;
  selectedPerformanceWeek?: PerformanceBucket;
  onSelectPerformanceWeek: (from: string) => void;
  weeklyPerformanceModels: ModelPerformance[];
};

export function VolumeTab({
  ctx,
  volumeMode,
  showMovingAvg,
  onToggleMovingAvg,
  performance,
  showPerformanceTab,
  showWeeklyPerformance,
  onShowWeeklyPerformanceChange,
  performanceWeeks,
  selectedPerformanceWeek,
  onSelectPerformanceWeek,
  weeklyPerformanceModels,
}: VolumeTabProps) {
  const {
    locale,
    data,
    buckets,
    effectiveGrain,
    isSevenDayWeekly,
    weeklySpanLabel,
    weeklyDonutLabel,
    defaultSpan,
    orderedModelNames,
    modelColorMap,
    tokenLabels,
    getStableColor,
    onSelectDate,
  } = ctx;
  const t = useTranslations('dashboard');
  const [hoveredVolumeIdx, setHoveredVolumeIdx] = useState<number | null>(null);

  const perBucketBars = useMemo(
    () => buildPerBucketModelBars(buckets, modelColorMap, t('workbench.others'), 5),
    [buckets, modelColorMap, t],
  );

  const scrollMinColWidth = computeScrollMinColWidth(effectiveGrain, buckets.length);

  const volumeBarData: StackedBarDatum[] =
    volumeMode === 'models'
      ? perBucketBars.map((entry) => ({
          key: entry.key,
          label: entry.label,
          fullLabel: entry.fullLabel,
          total: entry.total,
          formattedTotal: formatCompactTokens(entry.total),
          isPartial: entry.isPartial,
          segments: entry.segments,
        }))
      : buckets.map((bucket) => {
          const parts = deriveTokenComposition(bucket);
          const partSum = parts.reduce((sum, p) => sum + p.tokens, 0);
          return {
            key: bucket.key,
            label: bucket.label,
            fullLabel: bucket.fullLabel,
            total: partSum,
            formattedTotal: formatCompactTokens(partSum),
            isPartial: bucket.isPartial,
            segments: parts.map((p) => ({
              id: p.id,
              label: tokenLabels[p.id],
              value: p.tokens,
              color: p.color,
            })),
          };
        });

  const modelLegendItems = (() => {
    const total = Math.max(1, data.totals.totalTokens);
    const items = orderedModelNames.slice(0, 5).map((name) => {
      const found = data.models.find((m) => m.modelName === name);
      const val = found?.totalTokens ?? 0;
      return {
        id: name,
        label: name,
        color: getStableColor(name),
        share: val / total,
      };
    });
    const topVal = orderedModelNames
      .slice(0, 5)
      .reduce(
        (acc, name) => acc + (data.models.find((m) => m.modelName === name)?.totalTokens ?? 0),
        0,
      );
    const rem = Math.max(0, data.totals.totalTokens - topVal);
    if (rem > 0) {
      items.push({
        id: OTHERS_SERIES_ID,
        label: t('workbench.others'),
        color: CHART_MUTED_COLOR,
        share: rem / total,
      });
    }
    return items;
  })();

  const activeTokenBucket =
    hoveredVolumeIdx !== null && hoveredVolumeIdx >= 0 && hoveredVolumeIdx < buckets.length
      ? buckets[hoveredVolumeIdx]
      : null;

  const animatedTokenSlices = deriveTokenComposition(activeTokenBucket ?? data.totals);

  const movingAvgConfig =
    effectiveGrain === 'day'
      ? { window: 7, label: t('workbench.movingAvg7d'), shortTag: '7D' }
      : effectiveGrain === 'week'
        ? { window: 4, label: t('workbench.movingAvg4w'), shortTag: '4W' }
        : { window: 3, label: t('workbench.movingAvg3m'), shortTag: '3M' };

  const canOverlayMovingAvg = volumeMode === 'models' && buckets.length >= 2;
  const movingAvgValues =
    canOverlayMovingAvg && showMovingAvg
      ? computeMovingAverage(
          buckets.map((b) => b.totalTokens),
          movingAvgConfig.window,
        )
      : undefined;

  const readout = deriveVolumeHoverReadout({
    hoveredIdx: hoveredVolumeIdx,
    volumeBarData,
    volumeMode,
    movingAvgValues,
    movingAvgShortTag: movingAvgConfig.shortTag,
    defaultSpan,
  });

  const renderSevenDayWeekly = () => {
    const activeWeeklyModels = data.models
      .filter((m) => m.slotStatus !== 'configured' && m.totalTokens > 0)
      .sort((a, b) => b.totalTokens - a.totalTokens);
    const weeklyTotal = Math.max(
      data.totals.totalTokens,
      activeWeeklyModels.reduce((sum, item) => sum + item.totalTokens, 0),
    );
    const top5WeeklyModels = activeWeeklyModels.slice(0, 5);
    const otherWeeklyTokens = activeWeeklyModels
      .slice(5)
      .reduce((sum, item) => sum + item.totalTokens, 0);
    const weeklyModelSlices = [
      ...top5WeeklyModels.map((item) => ({
        id: item.modelName,
        label: item.modelName,
        value: item.totalTokens,
        share: weeklyTotal > 0 ? item.totalTokens / weeklyTotal : 0,
        color: getStableColor(item.modelName),
      })),
      ...(otherWeeklyTokens > 0
        ? [
            {
              id: OTHERS_SERIES_ID,
              label: t('workbench.others'),
              value: otherWeeklyTokens,
              share: weeklyTotal > 0 ? otherWeeklyTokens / weeklyTotal : 0,
              color: CHART_MUTED_COLOR,
            },
          ]
        : []),
    ];
    const weeklyTokenSlices = deriveTokenComposition(data.totals).map((part) => ({
      id: part.id,
      label: tokenLabels[part.id],
      value: part.tokens,
      share: part.share,
      color: part.color,
    }));
    const activeSlices = volumeMode === 'models' ? weeklyModelSlices : weeklyTokenSlices;
    const top6WeeklyModels = activeWeeklyModels.slice(0, 6);
    const otherWeeklyBarTokens = activeWeeklyModels
      .slice(6)
      .reduce((sum, item) => sum + item.totalTokens, 0);
    const weeklyBarRows =
      volumeMode === 'models'
        ? [
            ...top6WeeklyModels.map((item) => ({
              id: item.modelName,
              label: item.modelName,
              value: item.totalTokens,
              share: weeklyTotal > 0 ? item.totalTokens / weeklyTotal : 0,
              color: getStableColor(item.modelName),
            })),
            ...(otherWeeklyBarTokens > 0
              ? [
                  {
                    id: OTHERS_SERIES_ID,
                    label: t('workbench.others'),
                    value: otherWeeklyBarTokens,
                    share: weeklyTotal > 0 ? otherWeeklyBarTokens / weeklyTotal : 0,
                    color: CHART_MUTED_COLOR,
                  },
                ]
              : []),
          ]
        : weeklyTokenSlices;

    return (
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-5 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-7">
          <div className="flex h-6 shrink-0 items-center justify-between gap-2 text-[0.78rem]">
            {showPerformanceTab && volumeMode === 'models' ? (
              <div
                className="dashboard-nav-tabs is-compact"
                role="group"
                aria-label={t('workbench.weeklyModelsTitle')}
              >
                <button
                  type="button"
                  aria-pressed={!showWeeklyPerformance}
                  data-active={!showWeeklyPerformance}
                  onClick={() => onShowWeeklyPerformanceChange(false)}
                  className="dashboard-nav-tab"
                >
                  {t('workbench.weeklyModelsTitle')}
                </button>
                <button
                  type="button"
                  aria-pressed={showWeeklyPerformance}
                  data-active={showWeeklyPerformance}
                  onClick={() => onShowWeeklyPerformanceChange(true)}
                  className="dashboard-nav-tab"
                >
                  {locale === 'zh' ? '性能视图' : 'Performance'}
                </button>
              </div>
            ) : (
              <span className="font-medium text-[var(--color-text)]">
                {volumeMode === 'models'
                  ? t('workbench.weeklyModelsTitle')
                  : t('workbench.weeklyTokensTitle')}
              </span>
            )}
            <span className="font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]">
              {volumeMode === 'models' && showWeeklyPerformance
                ? weeklySpanLabel
                : `${t('workbench.dayKnownSummary', {
                    tokens: formatCompactTokens(weeklyTotal),
                    models: activeWeeklyModels.length,
                  })} · ${weeklySpanLabel}`}
            </span>
          </div>
          {volumeMode === 'models' && showWeeklyPerformance ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <PerformanceRanking
                view={performance}
                models={weeklyPerformanceModels}
                locale={locale}
                getColor={getStableColor}
              />
            </div>
          ) : weeklyBarRows.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-[var(--color-border-subtle)] py-6 text-center text-[0.76rem] text-[var(--color-text-soft)]">
              {t('workbench.noData')}
            </p>
          ) : (
            <AnimatedUsageBarList
              key={`weekly-bars-${volumeMode}`}
              rows={weeklyBarRows.map((row) => {
                const pct = Math.max(0, Math.min(100, row.share * 100));
                return {
                  id: row.id,
                  label: row.label,
                  color: row.color,
                  pct,
                  rightText: `${formatCompactTokens(row.value)} (${pct.toFixed(1)}%)`,
                };
              })}
            />
          )}
        </div>

        <div className="flex items-center justify-center rounded-[12px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-4 lg:col-span-5">
          <DonutChart
            ariaLabel={
              volumeMode === 'models'
                ? t('workbench.weeklyModelsTitle')
                : t('workbench.weeklyTokensTitle')
            }
            slices={activeSlices}
            centerLabel={weeklyDonutLabel}
            centerValue={formatCompactTokens(weeklyTotal)}
            emptyLabel={t('workbench.noData')}
            centerTransitionKey={`weekly-volume-${volumeMode}`}
            modeTransitionKey={`weekly-volume-${volumeMode}`}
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
            <>
              {volumeMode === 'models' && !(effectiveGrain === 'week' && showWeeklyPerformance) ? (
                <button
                  type="button"
                  aria-pressed={showMovingAvg}
                  disabled={!canOverlayMovingAvg}
                  onClick={onToggleMovingAvg}
                  className="dashboard-ghost-toggle"
                >
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 border-t-2 border-dashed"
                    style={{ borderColor: CHART_TOTAL_LINE_COLOR }}
                  />
                  <span>{movingAvgConfig.label}</span>
                </button>
              ) : null}

              {effectiveGrain === 'week' && showWeeklyPerformance && performanceWeeks.length > 0 ? (
                <label className="inline-flex items-center gap-1.5 text-[0.7rem] text-[var(--color-text-muted)]">
                  <span>{locale === 'zh' ? '周区间' : 'Week'}</span>
                  <select
                    className="h-6 cursor-pointer rounded-[7px] border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-2 font-mono text-[0.68rem] text-[var(--color-text)]"
                    value={selectedPerformanceWeek?.from ?? ''}
                    onChange={(event) => onSelectPerformanceWeek(event.target.value)}
                  >
                    {performanceWeeks.map((bucket) => (
                      <option key={bucket.from} value={bucket.from}>
                        {bucket.from} — {bucket.to}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </>
          }
        />
      ) : null}

      <div className={`${isSevenDayWeekly ? 'mt-3.5' : 'mt-2.5'} flex flex-1 min-h-0 flex-col`}>
        {effectiveGrain === 'week' &&
        !isSevenDayWeekly &&
        volumeMode === 'models' &&
        showWeeklyPerformance ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <PerformanceRanking
              view={performance}
              models={weeklyPerformanceModels}
              locale={locale}
              getColor={getStableColor}
            />
          </div>
        ) : isSevenDayWeekly ? (
          renderSevenDayWeekly()
        ) : volumeMode === 'models' ? (
          <StackedBarChart
            ariaLabel={t('workbench.tabVolume')}
            data={volumeBarData}
            hideReadoutBar
            enableSeriesSpotlight
            minColumnWidth={scrollMinColWidth}
            onHoverIndexChange={setHoveredVolumeIdx}
            legendItems={modelLegendItems}
            formatYAxis={(val) => formatCompactTokens(val)}
            overlayLine={movingAvgValues}
            overlayLabel={movingAvgConfig.label}
            overlayColor={CHART_TOTAL_LINE_COLOR}
            partialLabel={t('workbench.partialBucket')}
            emptyLabel={t('workbench.noData')}
            onSelectBar={(datum) => {
              const bucket = buckets.find((b) => b.key === datum.key);
              const drillDate = bucket?.dates[bucket.dates.length - 1];
              if (drillDate) onSelectDate(drillDate);
            }}
          />
        ) : (
          <div className="flex flex-1 min-h-0 flex-col gap-2">
            <StackedBarChart
              ariaLabel={t('workbench.tabVolume')}
              data={volumeBarData}
              normalized
              hideReadoutBar
              minColumnWidth={scrollMinColWidth}
              onHoverIndexChange={setHoveredVolumeIdx}
              formatYAxis={(val) => formatCompactTokens(val)}
              partialLabel={t('workbench.partialBucket')}
              emptyLabel={t('workbench.noData')}
              onSelectBar={(datum) => {
                const bucket = buckets.find((b) => b.key === datum.key);
                const drillDate = bucket?.dates[bucket.dates.length - 1];
                if (drillDate) onSelectDate(drillDate);
              }}
            />

            <div
              aria-label={t('workbench.modeByToken')}
              className="flex shrink-0 flex-wrap items-center gap-1.5 pl-[52px]"
            >
              {animatedTokenSlices.map((part) => {
                const pct = Math.max(0, Math.min(100, part.share * 100));
                return (
                  <div key={part.id} className="dashboard-hatched-bar is-micro">
                    {pct > 0 ? (
                      <span
                        aria-hidden="true"
                        className="dashboard-hatched-fill"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: `color-mix(in oklab, ${part.color} 11%, var(--color-bg))`,
                        }}
                      />
                    ) : null}
                    <span className="relative z-[1] inline-flex items-center gap-1 text-[0.66rem] font-medium text-[var(--color-text-muted)]">
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: part.color }}
                      />
                      <span>{tokenLabels[part.id]}</span>
                    </span>
                    <span className="relative z-[1] font-mono text-[0.65rem] tabular-nums text-[var(--color-text)]">
                      {formatPercent(part.share)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
