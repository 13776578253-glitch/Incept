'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  aggregateBillingDaysByGrain,
  computeBucketEwmaSeries,
  computeCostForecast,
  OTHERS_SERIES_ID,
} from '../../analytics/derive-analytics';
import { DonutChart } from '../../charts/donut-chart';
import { StackedBarChart, type StackedBarDatum } from '../../charts/stacked-bar-chart';
import { formatReferenceUsd, formatUsd } from '../../formatters';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import {
  CHART_MUTED_COLOR,
  CHART_TOTAL_LINE_COLOR,
  TOKEN_TYPE_COLORS,
} from '../../model-colors';
import {
  computeScrollMinColWidth,
  deriveCostHoverReadout,
  type WorkbenchTabContext,
} from './hover-inspector';
import { WorkbenchReadoutBar } from './workbench-primitives';

type CostTabProps = {
  ctx: WorkbenchTabContext;
  billingPreview?: BillingPreview;
  showCostTrend: boolean;
  onToggleCostTrend: () => void;
};

export function CostTab({
  ctx,
  billingPreview,
  showCostTrend,
  onToggleCostTrend,
}: CostTabProps) {
  const {
    data,
    sortedDaily,
    buckets,
    effectiveGrain,
    isSevenDayWeekly,
    weeklyDonutLabel,
    defaultSpan,
    getStableColor,
    onSelectDate,
  } = ctx;
  const t = useTranslations('dashboard');
  const [hoveredCostIdx, setHoveredCostIdx] = useState<number | null>(null);

  const billingDays =
    billingPreview?.status === 'ready' ? billingPreview.data.breakdown?.days ?? [] : [];
  const costDailyInputs = billingPreview
    ? [...billingDays]
        .sort((a, b) => a.day.localeCompare(b.day))
        .map((d) => {
          const parsed = Number(d.estimatedCostUsd);
          const hasData = d.estimatedTokens > 0 && Number.isFinite(parsed);
          return { key: d.day, cost: hasData ? parsed : 0, hasData };
        })
    : sortedDaily.map((d) => ({
        key: d.date,
        cost: d.cost || 0,
        hasData: (d.cost || 0) > 0,
      }));
  const costForecast = computeCostForecast(costDailyInputs, 0.25);

  const aggregatedBilling =
    billingPreview?.status === 'ready'
      ? aggregateBillingDaysByGrain(billingDays, effectiveGrain)
      : [];

  const costBars: StackedBarDatum[] = billingPreview
    ? aggregatedBilling.map((bucket) => ({
        key: bucket.key,
        label: bucket.label,
        fullLabel: bucket.fullLabel,
        total: bucket.numericUsd,
        formattedTotal: formatReferenceUsd(
          bucket.estimatedCostUsd,
          bucket.estimatedTokens,
          false,
        ),
        isPartial: bucket.isPartial,
        segments: [
          {
            id: 'usd',
            label: t('workbench.referenceCost'),
            value: bucket.numericUsd,
            color: TOKEN_TYPE_COLORS.cacheWrite,
          },
        ],
      }))
    : buckets.map((b) => ({
        key: b.key,
        label: b.label,
        fullLabel: b.fullLabel,
        total: b.cost,
        formattedTotal: formatUsd(b.cost),
        isPartial: b.isPartial,
        segments: [
          {
            id: 'cost',
            label: t('workbench.referenceCost'),
            value: b.cost,
            color: TOKEN_TYPE_COLORS.cacheWrite,
          },
        ],
      }));

  const costEwmaOverlay =
    showCostTrend && costBars.length >= 2
      ? computeBucketEwmaSeries(
          costBars.map((b) => b.total),
          0.3,
        )
      : undefined;

  const costScrollWidth = computeScrollMinColWidth(effectiveGrain, costBars.length);

  const readout = deriveCostHoverReadout({
    hoveredIdx: hoveredCostIdx,
    costBars,
    defaultSpan,
  });

  const renderSevenDayWeekly = () => {
    const pricedWeeklyModels = data.models
      .filter((m) => m.slotStatus !== 'configured' && !m.missingPricing && m.cost > 0)
      .sort((a, b) => b.cost - a.cost);
    const modelCostTotal = pricedWeeklyModels.reduce((sum, m) => sum + m.cost, 0);
    const billingTotal = billingPreview
      ? billingDays.reduce((sum, d) => sum + (Number(d.estimatedCostUsd) || 0), 0)
      : data.totals.cost || modelCostTotal;
    const top5Cost = pricedWeeklyModels.slice(0, 5);
    const otherCost = pricedWeeklyModels.slice(5).reduce((sum, m) => sum + m.cost, 0);
    const weeklyCostSlices = [
      ...top5Cost.map((m) => ({
        id: m.modelName,
        label: m.modelName,
        value: m.cost,
        share: modelCostTotal > 0 ? m.cost / modelCostTotal : 0,
        color: getStableColor(m.modelName),
      })),
      ...(otherCost > 0
        ? [
            {
              id: OTHERS_SERIES_ID,
              label: t('workbench.others'),
              value: otherCost,
              share: modelCostTotal > 0 ? otherCost / modelCostTotal : 0,
              color: CHART_MUTED_COLOR,
            },
          ]
        : []),
    ];

    return (
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-5 overflow-y-auto lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-3 lg:col-span-7">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[0.78rem]">
              <span className="font-medium text-[var(--color-text)]">
                {t('workbench.weeklyCostTitle')}
              </span>
              <span className="font-mono text-[0.72rem] tabular-nums text-[var(--color-text-muted)]">
                {formatUsd(billingTotal, billingTotal < 0.1 && billingTotal > 0 ? 3 : 2)}
              </span>
            </div>

            {weeklyCostSlices.length === 0 ? (
              <p className="rounded-[8px] border border-dashed border-[var(--color-border-subtle)] py-6 text-center text-[0.76rem] text-[var(--color-text-soft)]">
                {t('workbench.weeklyNoCostData')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {weeklyCostSlices.map((row) => {
                  const pct = Math.max(0, Math.min(100, row.share * 100));
                  return (
                    <div key={row.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[0.74rem]">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: row.color }}
                          />
                          <span className="truncate font-mono text-[var(--color-text)]">
                            {row.label}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]">
                          {formatUsd(row.value, row.value < 0.1 && row.value > 0 ? 3 : 2)} (
                          {pct.toFixed(1)}%)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-recessed-bg,var(--color-row-bg))]">
                        <div
                          className="h-full rounded-full transition-[width] duration-300 ease-out"
                          style={{
                            width: `${Math.max(2, pct)}%`,
                            backgroundColor: row.color,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {costForecast.weightedDailyUsd !== null && costForecast.weightedDailyUsd > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-faint)] pt-2 font-mono text-[0.69rem] tabular-nums text-[var(--color-text-muted)]">
              <span>
                {t('workbench.costWeightedDaily', {
                  value: formatUsd(
                    costForecast.weightedDailyUsd,
                    costForecast.weightedDailyUsd < 0.1 ? 3 : 2,
                  ),
                })}
              </span>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[var(--color-text)]">
                <span>
                  {t('workbench.costProjected30d', {
                    value: formatUsd(costForecast.projected30dUsd ?? 0),
                  })}
                </span>
                <span>
                  {t('workbench.costProjectedAnnual', {
                    value: formatUsd(costForecast.projectedAnnualUsd ?? 0, 0),
                  })}
                </span>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-center rounded-[12px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-4 lg:col-span-5">
          <DonutChart
            ariaLabel={t('workbench.weeklyCostTitle')}
            slices={weeklyCostSlices}
            centerLabel={weeklyDonutLabel}
            centerValue={formatUsd(billingTotal, billingTotal < 0.1 && billingTotal > 0 ? 3 : 2)}
            emptyLabel={t('workbench.weeklyNoCostData')}
            formatValue={(v) => formatUsd(v, v < 0.1 && v > 0 ? 3 : 2)}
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
            <button
              type="button"
              aria-pressed={showCostTrend}
              disabled={costBars.length < 2}
              onClick={onToggleCostTrend}
              className="dashboard-ghost-toggle"
            >
              <span
                aria-hidden="true"
                className="inline-block w-3.5 border-t-2 border-dashed"
                style={{ borderColor: CHART_TOTAL_LINE_COLOR }}
              />
              <span>{t('workbench.costTrendLine')}</span>
            </button>
          }
        />
      ) : null}

      <div className={`${isSevenDayWeekly ? 'mt-3.5' : 'mt-2.5'} flex flex-1 min-h-0 flex-col`}>
        {billingPreview?.status === 'loading' ? (
          <div className="flex flex-1 min-h-[210px] items-center justify-center text-[0.78rem] text-[var(--color-text-soft)]">
            {t('workbench.billingLoading')}
          </div>
        ) : billingPreview && billingPreview.status !== 'ready' ? (
          <div className="flex flex-1 min-h-[210px] items-center justify-center text-[0.78rem] text-[var(--color-text-soft)]">
            {t('workbench.billingUnavailable')}
          </div>
        ) : isSevenDayWeekly ? (
          renderSevenDayWeekly()
        ) : (
          <div className="flex flex-1 min-h-0 flex-col gap-2">
            <StackedBarChart
              ariaLabel={t('workbench.tabCost')}
              data={costBars}
              hideReadoutBar
              minColumnWidth={costScrollWidth}
              onHoverIndexChange={setHoveredCostIdx}
              overlayLine={costEwmaOverlay}
              overlayLabel={t('workbench.costTrendLine')}
              overlayColor={CHART_TOTAL_LINE_COLOR}
              formatYAxis={(val) => formatUsd(val, val < 0.1 && val > 0 ? 3 : 2)}
              partialLabel={t('workbench.partialBucket')}
              emptyLabel={
                billingPreview ? t('costs.reference.emptyBreakdown') : t('workbench.noData')
              }
              onSelectBar={(datum) => {
                if (billingPreview) {
                  const match = aggregatedBilling.find((b) => b.key === datum.key);
                  if (match?.drillDate) onSelectDate(match.drillDate);
                } else {
                  const matchBucket = buckets.find((b) => b.key === datum.key);
                  const drillDate = matchBucket?.dates[matchBucket.dates.length - 1];
                  if (drillDate) onSelectDate(drillDate);
                }
              }}
            />

            {costForecast.weightedDailyUsd !== null && costForecast.weightedDailyUsd > 0 ? (
              <div className="flex h-6 shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-faint)] pt-1.5 font-mono text-[0.69rem] tabular-nums text-[var(--color-text-muted)]">
                <span>
                  {t('workbench.costWeightedDaily', {
                    value: formatUsd(
                      costForecast.weightedDailyUsd,
                      costForecast.weightedDailyUsd < 0.1 ? 3 : 2,
                    ),
                  })}
                </span>
                <div className="flex items-center gap-4">
                  <span>
                    {t('workbench.costProjected30d', {
                      value: formatUsd(costForecast.projected30dUsd ?? 0),
                    })}
                  </span>
                  <span>
                    {t('workbench.costProjectedAnnual', {
                      value: formatUsd(costForecast.projectedAnnualUsd ?? 0, 0),
                    })}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </>
  );
}
