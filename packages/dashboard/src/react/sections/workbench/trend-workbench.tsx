'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { DailyUsagePoint, TokenDashboardData, UsageRange } from '../../../domain';
import type { PerformanceView } from '../../../performance/types';
import {
  buildStableModelColorMap,
  buildTimeBuckets,
  resolveModelFamily,
  type TimeGrain,
} from '../../analytics/derive-analytics';
import type { DashboardPreferences } from '../../dashboard-preferences';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import { resolveFamilyModelColor, toColorFamilyKey } from '../../model-colors';
import { CacheTab, CacheTabToolbar } from './cache-tab';
import { CalendarTab } from './calendar-tab';
import { CostTab } from './cost-tab';
import { TrendDayView } from './day-view';
import {
  defaultGrainForRange,
  type CacheScale,
  type CacheSubView,
  type MigrationGroup,
  type MigrationMode,
  type VolumeMode,
  type WorkbenchTabContext,
  type WorkbenchTrendTab,
} from './hover-inspector';
import { MigrationTab, MigrationTabToolbar } from './migration-tab';
import {
  resolveDefaultPerformanceMetric,
  type PerformanceHistoryMetric,
} from './performance-charts';
import { PerformanceTab, PerformanceTabToolbar } from './performance-tab';
import { VolumeTab, VolumeTabToolbar } from './volume-tab';

export type { CacheSubView, WorkbenchTrendTab };

type TrendWorkbenchProps = {
  data: TokenDashboardData;
  performance?: PerformanceView;
  billingPreview?: BillingPreview;
  preferences?: DashboardPreferences;
  themeMode?: 'light' | 'dark';
  rangePreset: UsageRange;
  viewMode: 'range' | 'day';
  selectedDay: DailyUsagePoint | null;
  onSelectDate: (date: string) => void;
  onExitSingleDay: () => void;
  activeTab: WorkbenchTrendTab;
  onTabChange: (tab: WorkbenchTrendTab) => void;
  cacheSubView: CacheSubView;
  onCacheSubViewChange: (view: CacheSubView) => void;
  selectedCacheModels: ReadonlySet<string> | null;
  onSelectedCacheModelsChange: (next: ReadonlySet<string> | null) => void;
};

export function TrendWorkbench({
  data,
  performance,
  billingPreview,
  preferences,
  themeMode = 'light',
  rangePreset,
  viewMode,
  selectedDay,
  onSelectDate,
  onExitSingleDay,
  activeTab: requestedTab,
  onTabChange,
  cacheSubView,
  onCacheSubViewChange,
  selectedCacheModels,
  onSelectedCacheModelsChange,
}: TrendWorkbenchProps) {
  const t = useTranslations('dashboard');
  const locale = useLocale() === 'zh' ? 'zh' : 'en';
  const showCacheTab = preferences?.modules ? preferences.modules.cacheHitRate : true;
  const showCostTab = preferences?.modules ? preferences.modules.referenceCost : true;
  const showPerformanceTab =
    Boolean(performance) && (preferences?.modules ? preferences.modules.performance : true);
  const activeTab: WorkbenchTrendTab =
    (requestedTab === 'cache' && !showCacheTab) ||
    (requestedTab === 'performance' && !showPerformanceTab) ||
    (requestedTab === 'cost' && !showCostTab)
      ? 'volume'
      : requestedTab;

  const [grainState, setGrainState] = useState<{ range: UsageRange; grain: TimeGrain }>({
    range: rangePreset,
    grain: defaultGrainForRange(rangePreset),
  });
  const requestedGrain: TimeGrain =
    grainState.range === rangePreset ? grainState.grain : defaultGrainForRange(rangePreset);
  const isRegularGrain =
    rangePreset === '90d' ||
    requestedGrain === 'week' ||
    (rangePreset === 'all' ? requestedGrain === 'month' : requestedGrain === 'day');
  const effectiveGrain: TimeGrain =
    activeTab !== 'performance' && !isRegularGrain
      ? defaultGrainForRange(rangePreset)
      : requestedGrain;

  const [volumeMode, setVolumeMode] = useState<VolumeMode>('models');
  const [showMovingAvg, setShowMovingAvg] = useState(false);
  const [cacheScale, setCacheScale] = useState<CacheScale>('auto');
  const [showCacheGlobalAvg, setShowCacheGlobalAvg] = useState(false);
  const [migrationMode, setMigrationMode] = useState<MigrationMode>('absolute');
  const [migrationGroup, setMigrationGroup] = useState<MigrationGroup>('family');
  const [showCostTrend, setShowCostTrend] = useState(true);
  const [dayDonutMode, setDayDonutMode] = useState<'models' | 'tokens'>('models');
  const [dayPerformanceSelected, setShowDayPerformance] = useState(false);
  const [weeklyPerformanceSelected, setShowWeeklyPerformance] = useState(false);
  const [selectedPerformanceMetric, setSelectedPerformanceMetric] =
    useState<PerformanceHistoryMetric | null>(null);
  const [performanceWeek, setPerformanceWeek] = useState<string | null>(null);
  const [selectedPerformanceModels, setSelectedPerformanceModels] =
    useState<ReadonlySet<string> | null>(null);
  const [calendarPopoverOpen, setCalendarPopoverOpen] = useState(false);

  const showDayPerformance = showPerformanceTab && dayPerformanceSelected;
  const showWeeklyPerformance = showPerformanceTab && weeklyPerformanceSelected;

  const sortedDaily = useMemo(
    () => [...data.daily].sort((a, b) => a.date.localeCompare(b.date)),
    [data.daily],
  );
  const colorOverrides = useMemo(
    () => ({
      themeMode,
      familyColors: preferences?.familyColors,
      modelColors: preferences?.modelColors,
    }),
    [themeMode, preferences?.familyColors, preferences?.modelColors],
  );
  const modelColorMap = useMemo(
    () => buildStableModelColorMap(data.models, sortedDaily, colorOverrides),
    [data.models, sortedDaily, colorOverrides],
  );
  const orderedModelNames = useMemo(
    () =>
      data.models
        .filter((m) => m.slotStatus !== 'configured' && m.totalTokens > 0)
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .map((m) => m.modelName),
    [data.models],
  );
  const buckets = useMemo(
    () => buildTimeBuckets(sortedDaily, data.monthly, effectiveGrain),
    [sortedDaily, data.monthly, effectiveGrain],
  );
  const tokenLabels = useMemo(
    () => ({
      input: t('workbench.tokenLabels.input'),
      cacheRead: t('workbench.tokenLabels.cacheRead'),
      cacheWrite: t('workbench.tokenLabels.cacheWrite'),
      output: t('workbench.tokenLabels.output'),
      reasoning: t('workbench.tokenLabels.reasoning'),
      unstructured: t('workbench.tokenLabels.unstructured'),
    }),
    [t],
  );
  const getStableColor = (modelName: string) => {
    const cached = modelColorMap.get(modelName);
    if (cached) return cached;
    const family = resolveModelFamily(modelName);
    return resolveFamilyModelColor(
      modelName,
      family,
      preferences?.familyColors?.[toColorFamilyKey(family)],
      themeMode,
    );
  };

  const performanceData = performance?.status === 'ready' ? performance.data : null;
  const dayPerformanceModels = selectedDay
    ? (performanceData?.buckets.day.find((bucket) => bucket.from === selectedDay.date)?.models ??
      (performanceData?.from === selectedDay.date && performanceData.to === selectedDay.date
        ? performanceData.models
        : []))
    : [];
  const performanceWeeks = performanceData?.buckets.week ?? [];
  const selectedPerformanceWeek =
    performanceWeeks.find((bucket) => bucket.from === performanceWeek) ??
    performanceWeeks[performanceWeeks.length - 1];
  const weeklyPerformanceModels =
    rangePreset === '7d' ? (performanceData?.models ?? []) : (selectedPerformanceWeek?.models ?? []);

  if (viewMode === 'day') {
    return (
      <TrendDayView
        locale={locale}
        sortedDaily={sortedDaily}
        selectedDay={selectedDay}
        billingPreview={billingPreview}
        performance={performance}
        dayPerformanceModels={dayPerformanceModels}
        showPerformanceTab={showPerformanceTab}
        showDayPerformance={showDayPerformance}
        onShowDayPerformanceChange={setShowDayPerformance}
        dayDonutMode={dayDonutMode}
        onDayDonutModeChange={setDayDonutMode}
        calendarPopoverOpen={calendarPopoverOpen}
        onToggleCalendarPopover={() => setCalendarPopoverOpen((prev) => !prev)}
        onCloseCalendarPopover={() => setCalendarPopoverOpen(false)}
        tokenLabels={tokenLabels}
        getStableColor={getStableColor}
        onSelectDate={onSelectDate}
        onExitSingleDay={onExitSingleDay}
      />
    );
  }

  const grainOptions: ReadonlyArray<TimeGrain> =
    activeTab === 'performance'
      ? rangePreset === 'all' || rangePreset === '90d'
        ? ['day', 'week', 'month']
        : ['day', 'week']
      : rangePreset === 'all'
        ? ['month', 'week']
        : rangePreset === '90d'
          ? ['day', 'week', 'month']
          : ['day', 'week'];
  const activePerformanceMetric =
    selectedPerformanceMetric ?? resolveDefaultPerformanceMetric(performance, effectiveGrain);
  const isGrainDisabled = activeTab === 'calendar';
  const isSevenDayWeekly = rangePreset === '7d' && effectiveGrain === 'week';
  const defaultSpan = `${data.dateRange.from} — ${data.dateRange.to}`;
  const tabCtx: WorkbenchTabContext = {
    locale,
    data,
    sortedDaily,
    buckets,
    effectiveGrain,
    isSevenDayWeekly,
    weeklySpanLabel:
      data.dateRange.from === data.dateRange.to ? data.dateRange.from : defaultSpan,
    weeklyDonutLabel:
      data.dateRange.from === data.dateRange.to
        ? data.dateRange.from.slice(5)
        : `${data.dateRange.from.slice(5)} ~ ${data.dateRange.to.slice(5)}`,
    defaultSpan,
    orderedModelNames,
    modelColorMap,
    tokenLabels,
    getStableColor,
    onSelectDate,
  };

  const navTabs = (
    [
      ['volume', t('workbench.tabVolume')],
      ['cache', t('workbench.tabCache')],
      ['performance', locale === 'zh' ? '性能' : 'Performance'],
      ['migration', t('workbench.tabMigration')],
      ['cost', t('workbench.tabCost')],
      ['calendar', t('workbench.tabCalendar')],
    ] as const
  ).filter(([id]) => {
    if (id === 'cache') return showCacheTab;
    if (id === 'performance') return showPerformanceTab;
    if (id === 'cost') return showCostTab;
    return true;
  });

  return (
    <section className="dashboard-wb-stage dashboard-wb-stage-fixed relative p-4 sm:p-5">
      <h2 className="sr-only">{t('workbench.trendTitle')}</h2>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border-faint)]">
        <div className="dashboard-nav-tabs" role="tablist" aria-label={t('workbench.trendTitle')}>
          {navTabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              data-active={activeTab === id}
              onClick={() => onTabChange(id)}
              className="dashboard-nav-tab"
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 pb-1.5">
          {activeTab === 'volume' ? (
            <VolumeTabToolbar
              locale={locale}
              volumeMode={volumeMode}
              effectiveGrain={effectiveGrain}
              isSevenDayWeekly={isSevenDayWeekly}
              showPerformanceTab={showPerformanceTab}
              showWeeklyPerformance={showWeeklyPerformance}
              onVolumeModeChange={setVolumeMode}
              onShowWeeklyPerformanceChange={setShowWeeklyPerformance}
            />
          ) : null}

          {activeTab === 'performance' ? (
            <PerformanceTabToolbar
              locale={locale}
              performance={performance}
              activeMetric={activePerformanceMetric}
              onMetricChange={setSelectedPerformanceMetric}
            />
          ) : null}

          {activeTab === 'cache' ? (
            <CacheTabToolbar
              isSevenDayWeekly={isSevenDayWeekly}
              cacheScale={cacheScale}
              onCacheScaleChange={setCacheScale}
              cacheSubView={cacheSubView}
              onCacheSubViewChange={onCacheSubViewChange}
            />
          ) : null}

          {activeTab === 'migration' ? (
            <MigrationTabToolbar
              isSevenDayWeekly={isSevenDayWeekly}
              migrationGroup={migrationGroup}
              onMigrationGroupChange={setMigrationGroup}
              migrationMode={migrationMode}
              onMigrationModeChange={setMigrationMode}
            />
          ) : null}

          <div
            className={`dashboard-wb-tabs shrink-0 transition-opacity ${isGrainDisabled ? 'opacity-45' : ''}`}
            role="group"
            aria-label={t('overview.trend.granularity')}
          >
            {grainOptions.map((g) => (
              <button
                key={g}
                type="button"
                disabled={isGrainDisabled}
                aria-pressed={effectiveGrain === g}
                data-active={effectiveGrain === g}
                onClick={() => setGrainState({ range: rangePreset, grain: g })}
                className="dashboard-wb-tab disabled:cursor-default"
              >
                {g === 'day'
                  ? t('workbench.grainDay')
                  : g === 'week'
                    ? t('workbench.grainWeek')
                    : t('workbench.grainMonth')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {activeTab === 'volume' ? (
        <VolumeTab
          ctx={tabCtx}
          volumeMode={volumeMode}
          showMovingAvg={showMovingAvg}
          onToggleMovingAvg={() => setShowMovingAvg((prev) => !prev)}
          performance={performance}
          showPerformanceTab={showPerformanceTab}
          showWeeklyPerformance={showWeeklyPerformance}
          onShowWeeklyPerformanceChange={setShowWeeklyPerformance}
          performanceWeeks={performanceWeeks}
          selectedPerformanceWeek={selectedPerformanceWeek}
          onSelectPerformanceWeek={setPerformanceWeek}
          weeklyPerformanceModels={weeklyPerformanceModels}
        />
      ) : null}

      {activeTab === 'performance' ? (
        <PerformanceTab
          ctx={tabCtx}
          performance={performance}
          activeMetric={activePerformanceMetric}
          onMetricChange={setSelectedPerformanceMetric}
          selectedPerformanceModels={selectedPerformanceModels}
          onSelectedPerformanceModelsChange={setSelectedPerformanceModels}
        />
      ) : null}

      {activeTab === 'cache' ? (
        <CacheTab
          ctx={tabCtx}
          cacheScale={cacheScale}
          cacheSubView={cacheSubView}
          selectedCacheModels={selectedCacheModels}
          onSelectedCacheModelsChange={onSelectedCacheModelsChange}
          showCacheGlobalAvg={showCacheGlobalAvg}
          onToggleCacheGlobalAvg={() => setShowCacheGlobalAvg((prev) => !prev)}
        />
      ) : null}

      {activeTab === 'migration' ? (
        <MigrationTab
          ctx={tabCtx}
          preferences={preferences}
          migrationGroup={migrationGroup}
          migrationMode={migrationMode}
        />
      ) : null}

      {activeTab === 'cost' ? (
        <CostTab
          ctx={tabCtx}
          billingPreview={billingPreview}
          showCostTrend={showCostTrend}
          onToggleCostTrend={() => setShowCostTrend((prev) => !prev)}
        />
      ) : null}

      {activeTab === 'calendar' ? (
        <CalendarTab ctx={tabCtx} selectedDate={selectedDay?.date ?? null} />
      ) : null}
    </section>
  );
}
