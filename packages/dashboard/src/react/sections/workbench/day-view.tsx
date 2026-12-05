'use client';

import { useTranslations } from 'next-intl';
import type { DailyUsagePoint } from '../../../domain';
import type { ModelPerformance, PerformanceView } from '../../../performance/types';
import {
  deriveTokenComposition,
  OTHERS_SERIES_ID,
  resolveBreakdownTokens,
} from '../../analytics/derive-analytics';
import { CompactCalendarPicker } from '../../charts/compact-calendar-picker';
import { DonutChart } from '../../charts/donut-chart';
import { HourlyHeatmapStrip } from '../../charts/hourly-heatmap-strip';
import {
  formatCompactTokens,
  formatPercent,
  formatReferenceUsd,
} from '../../formatters';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import { CHART_MUTED_COLOR } from '../../model-colors';
import type { TokenLabelMap } from './hover-inspector';
import { PerformanceRanking } from './performance-charts';
import { IconCalendar, IconChevronLeft, IconChevronRight } from './workbench-icons';
import { AnimatedUsageBarList } from './workbench-primitives';

type TrendDayViewProps = {
  locale: 'zh' | 'en';
  sortedDaily: ReadonlyArray<DailyUsagePoint>;
  selectedDay: DailyUsagePoint | null;
  billingPreview?: BillingPreview;
  performance?: PerformanceView;
  dayPerformanceModels: ModelPerformance[];
  showPerformanceTab: boolean;
  showDayPerformance: boolean;
  onShowDayPerformanceChange: (show: boolean) => void;
  dayDonutMode: 'models' | 'tokens';
  onDayDonutModeChange: (mode: 'models' | 'tokens') => void;
  calendarPopoverOpen: boolean;
  onToggleCalendarPopover: () => void;
  onCloseCalendarPopover: () => void;
  tokenLabels: TokenLabelMap;
  getStableColor: (modelName: string) => string;
  onSelectDate: (date: string) => void;
  onExitSingleDay: () => void;
};

export function TrendDayView({
  locale,
  sortedDaily,
  selectedDay,
  billingPreview,
  performance,
  dayPerformanceModels,
  showPerformanceTab,
  showDayPerformance,
  onShowDayPerformanceChange,
  dayDonutMode,
  onDayDonutModeChange,
  calendarPopoverOpen,
  onToggleCalendarPopover,
  onCloseCalendarPopover,
  tokenLabels,
  getStableColor,
  onSelectDate,
  onExitSingleDay,
}: TrendDayViewProps) {
  const t = useTranslations('dashboard');
  const dayIndex = selectedDay
    ? sortedDaily.findIndex((d) => d.date === selectedDay.date)
    : -1;
  const prevDay = dayIndex > 0 ? sortedDaily[dayIndex - 1] : null;
  const nextDay =
    dayIndex >= 0 && dayIndex < sortedDaily.length - 1 ? sortedDaily[dayIndex + 1] : null;

  const dayTotal = selectedDay ? resolveBreakdownTokens(selectedDay) : 0;
  const dayModels = selectedDay
    ? [...selectedDay.modelBreakdowns]
        .map((row) => ({
          modelName: row.modelName,
          tokens: resolveBreakdownTokens(row),
          prompt:
            (row.inputTokens || 0) +
            (row.cacheReadTokens || 0) +
            (row.cacheCreationTokens || 0),
          cacheRead: row.cacheReadTokens || 0,
          unstructuredTokens: row.unstructuredTokens ?? 0,
          unstructuredRuns: row.unstructuredRuns ?? 0,
        }))
        .filter((r) => r.tokens > 0)
        .sort((a, b) => b.tokens - a.tokens)
    : [];

  const top5DayModels = dayModels.slice(0, 5);
  const otherDayTokens = dayModels
    .slice(5)
    .reduce((sum, item) => sum + item.tokens, 0);

  const modelDonutSlices = [
    ...top5DayModels.map((item) => ({
      id: item.modelName,
      label: item.modelName,
      value: item.tokens,
      share: dayTotal > 0 ? item.tokens / dayTotal : 0,
      color: getStableColor(item.modelName),
    })),
    ...(otherDayTokens > 0
      ? [
          {
            id: OTHERS_SERIES_ID,
            label: t('workbench.others'),
            value: otherDayTokens,
            share: dayTotal > 0 ? otherDayTokens / dayTotal : 0,
            color: CHART_MUTED_COLOR,
          },
        ]
      : []),
  ];

  const tokenDonutSlices = selectedDay
    ? deriveTokenComposition(selectedDay).map((part) => ({
        id: part.id,
        label: tokenLabels[part.id],
        value: part.tokens,
        share: part.share,
        color: part.color,
      }))
    : [];

  const dayBillingPoint =
    selectedDay && billingPreview?.status === 'ready'
      ? billingPreview.data.breakdown?.days.find((d) => d.day === selectedDay.date)
      : undefined;
  const dayUnstructuredTokens = selectedDay?.unstructuredTokens ?? 0;
  const dayUnstructuredTooltip =
    dayUnstructuredTokens > 0
      ? t('workbench.unstructuredTooltip', {
          tokens: formatCompactTokens(dayUnstructuredTokens),
          runs: selectedDay?.unstructuredRuns ?? 0,
        })
      : undefined;

  return (
    <section className="dashboard-wb-stage dashboard-wb-stage-fixed p-4 sm:p-5">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-faint)] pb-3">
        <div className="flex h-8 min-w-0 flex-nowrap items-center gap-2.5 overflow-x-auto whitespace-nowrap">
          <h2 className="text-[0.95rem] font-semibold text-[var(--color-text)]">
            {t('workbench.singleDayTitle')}
          </h2>
          {selectedDay ? (
            <span className="rounded-full bg-[var(--surface-chip-bg,var(--color-row-bg))] px-2.5 py-0.5 font-mono text-[0.74rem] font-medium tabular-nums text-[var(--color-text)]">
              {selectedDay.date}
            </span>
          ) : null}
          {dayBillingPoint ? (
            <span
              title={dayUnstructuredTooltip}
              className="rounded-full border border-[var(--color-border-subtle)] px-2 py-0.5 font-mono text-[0.7rem] tabular-nums text-[var(--color-text-muted)]"
            >
              {t('workbench.dayCostPoint', {
                cost: (() => {
                  const base = formatReferenceUsd(
                    dayBillingPoint.estimatedCostUsd,
                    dayBillingPoint.estimatedTokens,
                    false,
                  );
                  return dayUnstructuredTokens > 0
                    ? base === '—'
                      ? '?'
                      : `~${base}`
                    : base;
                })(),
              })}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-label={t('workbench.prevDay')}
            disabled={!prevDay}
            onClick={() => prevDay && onSelectDate(prevDay.date)}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[8px] border border-[var(--color-border)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-row-bg)] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <IconChevronLeft className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={t('workbench.nextDay')}
            disabled={!nextDay}
            onClick={() => nextDay && onSelectDate(nextDay.date)}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[8px] border border-[var(--color-border)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-row-bg)] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <IconChevronRight className="size-3.5" />
          </button>
          <button
            type="button"
            aria-expanded={calendarPopoverOpen}
            onClick={onToggleCalendarPopover}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--color-border)] px-2.5 text-[0.74rem] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-row-bg)]"
          >
            <IconCalendar className="size-3.5 text-[var(--color-text-muted)]" />
            <span>{t('workbench.pickDate')}</span>
          </button>
          <button
            type="button"
            onClick={onExitSingleDay}
            className="inline-flex h-8 cursor-pointer items-center rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-[0.74rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
          >
            {t('workbench.backToRange')}
          </button>
        </div>
      </div>

      {calendarPopoverOpen ? (
        <div className="mt-3 flex-1 overflow-y-auto rounded-[12px] border border-[var(--color-border-subtle)] bg-[var(--color-surface)] p-3.5">
          <CompactCalendarPicker
            points={sortedDaily}
            selectedDate={selectedDay?.date ?? null}
            onSelectDate={(date) => {
              onSelectDate(date);
              onCloseCalendarPopover();
            }}
            locale={locale}
            prevMonthLabel={t('overview.trend.previousMonth')}
            nextMonthLabel={t('overview.trend.nextMonth')}
            lessLabel={t('overview.trend.calendarLess')}
            moreLabel={t('overview.trend.calendarMore')}
          />
        </div>
      ) : !selectedDay ? (
        <div className="mt-4 flex flex-1 items-center justify-center rounded-[10px] border border-dashed border-[var(--color-border-subtle)] text-[0.8rem] text-[var(--color-text-soft)]">
          {t('workbench.noData')}
        </div>
      ) : (
        <div className="mt-4 grid flex-1 min-h-0 grid-cols-1 gap-5 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
          <div className="flex flex-col gap-4 lg:col-span-7">
            <div className="flex h-[220px] shrink-0 flex-col overflow-hidden">
              <div className="flex h-6 shrink-0 items-center justify-between gap-2 text-[0.78rem]">
                {showPerformanceTab ? (
                  <div
                    className="dashboard-nav-tabs is-compact"
                    role="group"
                    aria-label={t('workbench.dayModelsBarTitle')}
                  >
                    <button
                      type="button"
                      aria-pressed={!showDayPerformance}
                      data-active={!showDayPerformance}
                      onClick={() => onShowDayPerformanceChange(false)}
                      className="dashboard-nav-tab"
                    >
                      {t('workbench.dayModelsBarTitle')}
                    </button>
                    <button
                      type="button"
                      aria-pressed={showDayPerformance}
                      data-active={showDayPerformance}
                      onClick={() => onShowDayPerformanceChange(true)}
                      className="dashboard-nav-tab"
                    >
                      {locale === 'zh' ? '性能视图' : 'Performance'}
                    </button>
                  </div>
                ) : (
                  <span className="font-medium text-[var(--color-text)]">
                    {t('workbench.dayModelsBarTitle')}
                  </span>
                )}
                <span className="font-mono text-[0.72rem] tabular-nums text-[var(--color-text-muted)]">
                  {showDayPerformance
                    ? null
                    : t('workbench.dayKnownSummary', {
                        tokens: formatCompactTokens(dayTotal),
                        models: dayModels.length,
                      })}
                </span>
              </div>

              {showDayPerformance ? (
                <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
                  <PerformanceRanking
                    view={performance}
                    models={dayPerformanceModels}
                    locale={locale}
                    getColor={getStableColor}
                    pageSize={4}
                  />
                </div>
              ) : dayModels.length === 0 ? (
                <p className="mt-2.5 rounded-[8px] border border-dashed border-[var(--color-border-subtle)] py-6 text-center text-[0.76rem] text-[var(--color-text-soft)]">
                  {t('workbench.noData')}
                </p>
              ) : (
                <AnimatedUsageBarList
                  key={`day-bars-${selectedDay.date}`}
                  className="mt-2 space-y-1.5 overflow-hidden"
                  rows={[
                    ...dayModels.slice(0, 5).map((row) => {
                      const pct = dayTotal > 0 ? (row.tokens / dayTotal) * 100 : 0;
                      const hitRate = row.prompt > 0 ? row.cacheRead / row.prompt : null;
                      const hitSuffix =
                        hitRate !== null
                          ? ` · Hit ${row.unstructuredTokens > 0 ? '~' : ''}${formatPercent(hitRate)}`
                          : row.unstructuredTokens > 0
                            ? ' · Hit ?'
                            : '';
                      return {
                        id: row.modelName,
                        label: row.modelName,
                        color: getStableColor(row.modelName),
                        pct,
                        rightText: `${formatCompactTokens(row.tokens)} (${pct.toFixed(1)}%)${hitSuffix}`,
                        rightTitle:
                          row.unstructuredTokens > 0
                            ? t('workbench.unstructuredTooltip', {
                                tokens: formatCompactTokens(row.unstructuredTokens),
                                runs: row.unstructuredRuns,
                              })
                            : undefined,
                      };
                    }),
                    ...(otherDayTokens > 0
                      ? [
                          {
                            id: OTHERS_SERIES_ID,
                            label: t('workbench.others'),
                            color: CHART_MUTED_COLOR,
                            pct: dayTotal > 0 ? (otherDayTokens / dayTotal) * 100 : 0,
                            rightText: `${formatCompactTokens(otherDayTokens)} (${(dayTotal > 0 ? (otherDayTokens / dayTotal) * 100 : 0).toFixed(1)}%)`,
                            mutedLabel: true,
                          },
                        ]
                      : []),
                  ]}
                />
              )}
            </div>

            <HourlyHeatmapStrip
              date={selectedDay.date}
              hourlyTokens={selectedDay.hourlyTokens}
              hourlyMeasuredTokens={selectedDay.hourlyMeasuredTokens}
              dayTotalTokens={dayTotal}
              title={t('workbench.hourlyReadyTitle')}
              emptyLabel={t('workbench.hourlyReadyDesc')}
              peakSummaryLabel={(hour, tokens) =>
                t('workbench.hourlyPeakSummary', { hour, tokens })
              }
              activeDetailLabel={(range, tokens, share) =>
                t('workbench.hourlyCellDetail', { range, tokens, share })
              }
              quietHourLabel={(range) => t('workbench.hourlyCellQuiet', { range })}
              coverageLabel={(percent) => t('workbench.hourlyCoverage', { percent })}
              activeHoursLabel={(count) => t('workbench.hourlyActiveHours', { count })}
              lessLabel={t('overview.trend.calendarLess')}
              moreLabel={t('overview.trend.calendarMore')}
            />
          </div>

          <div className="flex h-[440px] flex-col rounded-[12px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.22)] sm:h-[272px] lg:col-span-5 lg:h-full">
            <div className="shrink-0 flex items-center justify-between gap-2">
              <div className="dashboard-wb-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={dayDonutMode === 'models'}
                  data-active={dayDonutMode === 'models'}
                  onClick={() => onDayDonutModeChange('models')}
                  className="dashboard-wb-tab"
                >
                  {t('workbench.dayDonutModels')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dayDonutMode === 'tokens'}
                  data-active={dayDonutMode === 'tokens'}
                  onClick={() => onDayDonutModeChange('tokens')}
                  className="dashboard-wb-tab"
                >
                  {t('workbench.dayDonutTokens')}
                </button>
              </div>
            </div>

            <div className="flex flex-1 min-h-0 items-center justify-center py-2">
              <DonutChart
                ariaLabel={
                  dayDonutMode === 'models'
                    ? t('workbench.dayDonutModels')
                    : t('workbench.dayDonutTokens')
                }
                slices={dayDonutMode === 'models' ? modelDonutSlices : tokenDonutSlices}
                centerLabel={selectedDay.date}
                centerValue={formatCompactTokens(dayTotal)}
                emptyLabel={t('workbench.noData')}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
