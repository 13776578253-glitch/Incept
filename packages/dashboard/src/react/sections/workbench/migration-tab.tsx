'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  buildModelFamilyMigrationSeries,
  buildStageHeroMigrationSeries,
  OTHERS_SERIES_ID,
} from '../../analytics/derive-analytics';
import { DonutChart } from '../../charts/donut-chart';
import { StackedAreaChart } from '../../charts/stacked-area-chart';
import type { DashboardPreferences } from '../../dashboard-preferences';
import { formatCompactTokens } from '../../formatters';
import { CHART_MUTED_COLOR } from '../../model-colors';
import {
  computeScrollMinColWidth,
  deriveMigrationHoverReadout,
  type MigrationGroup,
  type MigrationMode,
  type WorkbenchTabContext,
} from './hover-inspector';
import { AnimatedUsageBarList, WorkbenchReadoutBar } from './workbench-primitives';

type MigrationTabToolbarProps = {
  isSevenDayWeekly: boolean;
  migrationGroup: MigrationGroup;
  onMigrationGroupChange: (group: MigrationGroup) => void;
  migrationMode: MigrationMode;
  onMigrationModeChange: (mode: MigrationMode) => void;
};

export function MigrationTabToolbar({
  isSevenDayWeekly,
  migrationGroup,
  onMigrationGroupChange,
  migrationMode,
  onMigrationModeChange,
}: MigrationTabToolbarProps) {
  const t = useTranslations('dashboard');

  return (
    <>
      <div
        className="dashboard-wb-tabs"
        role="group"
        aria-label={t('workbench.migrationByFamily')}
      >
        <button
          type="button"
          aria-pressed={migrationGroup === 'family'}
          data-active={migrationGroup === 'family'}
          onClick={() => onMigrationGroupChange('family')}
          className="dashboard-wb-tab"
        >
          {t('workbench.migrationByFamily')}
        </button>
        <button
          type="button"
          aria-pressed={migrationGroup === 'model'}
          data-active={migrationGroup === 'model'}
          onClick={() => onMigrationGroupChange('model')}
          className="dashboard-wb-tab"
        >
          {t('workbench.migrationByModel')}
        </button>
      </div>

      {!isSevenDayWeekly ? (
        <div className="dashboard-wb-tabs" role="group" aria-label={t('workbench.tabMigration')}>
          <button
            type="button"
            aria-pressed={migrationMode === 'absolute'}
            data-active={migrationMode === 'absolute'}
            onClick={() => onMigrationModeChange('absolute')}
            className="dashboard-wb-tab"
          >
            {t('workbench.migrationAbsolute')}
          </button>
          <button
            type="button"
            aria-pressed={migrationMode === 'share'}
            data-active={migrationMode === 'share'}
            onClick={() => onMigrationModeChange('share')}
            className="dashboard-wb-tab"
          >
            {t('workbench.migrationShare')}
          </button>
        </div>
      ) : null}
    </>
  );
}

type MigrationTabProps = {
  ctx: WorkbenchTabContext;
  preferences?: DashboardPreferences;
  migrationGroup: MigrationGroup;
  migrationMode: MigrationMode;
};

export function MigrationTab({
  ctx,
  preferences,
  migrationGroup,
  migrationMode,
}: MigrationTabProps) {
  const {
    data,
    buckets,
    effectiveGrain,
    isSevenDayWeekly,
    weeklySpanLabel,
    weeklyDonutLabel,
    defaultSpan,
    modelColorMap,
  } = ctx;
  const t = useTranslations('dashboard');
  const [hoveredMigrationIdx, setHoveredMigrationIdx] = useState<number | null>(null);

  const scrollMinColWidth = computeScrollMinColWidth(effectiveGrain, buckets.length);

  const migrationData =
    migrationGroup === 'family'
      ? buildModelFamilyMigrationSeries(buckets, data.models, 5, preferences?.familyColors)
      : buildStageHeroMigrationSeries(buckets, data.models, modelColorMap, {
          pinnedModels: preferences?.pinnedModels,
          maxSeries: 8,
        });

  const migrationTotals = migrationData.buckets.reduce((sum, b) => sum + b.totalTokens, 0);
  const migrationSeriesList = migrationData.seriesIds.map((id) => {
    const seriesTotal = migrationData.buckets.reduce(
      (sum, b) => sum + (b.tokensBySeries[id] ?? 0),
      0,
    );
    return {
      id,
      label:
        id === OTHERS_SERIES_ID
          ? migrationGroup === 'family'
            ? t('workbench.familyOther')
            : t('workbench.others')
          : id,
      color: migrationData.colors[id] ?? CHART_MUTED_COLOR,
      summaryShare: migrationTotals > 0 ? seriesTotal / migrationTotals : 0,
      summaryTokens: seriesTotal,
    };
  });

  const readout = deriveMigrationHoverReadout({
    hoveredIdx: hoveredMigrationIdx,
    buckets: migrationData.buckets,
    defaultSpan,
  });

  const renderSevenDayWeekly = () => {
    const weeklyMigrationSlices = migrationSeriesList.map((series) => ({
      id: series.id,
      label: series.label,
      value: series.summaryTokens,
      share: series.summaryShare,
      color: series.color,
    }));

    return (
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-5 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-7">
          <div className="flex h-6 shrink-0 items-center justify-between text-[0.78rem]">
            <span className="font-medium text-[var(--color-text)]">
              {migrationGroup === 'family'
                ? t('workbench.weeklyFamilyTitle')
                : t('workbench.weeklyHeroTitle')}
            </span>
            <span className="font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]">
              {formatCompactTokens(migrationTotals)} · {weeklySpanLabel}
            </span>
          </div>
          {weeklyMigrationSlices.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-[var(--color-border-subtle)] py-6 text-center text-[0.76rem] text-[var(--color-text-soft)]">
              {t('workbench.noData')}
            </p>
          ) : (
            <AnimatedUsageBarList
              key={`weekly-migration-bars-${migrationGroup}`}
              className="min-h-0 flex-1 space-y-3 overflow-hidden"
              rows={weeklyMigrationSlices.slice(0, 7).map((row) => {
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
              migrationGroup === 'family'
                ? t('workbench.weeklyFamilyTitle')
                : t('workbench.weeklyHeroTitle')
            }
            slices={weeklyMigrationSlices}
            centerLabel={weeklyDonutLabel}
            centerValue={formatCompactTokens(migrationTotals)}
            emptyLabel={t('workbench.noData')}
            centerTransitionKey={`weekly-migration-${migrationGroup}`}
            modeTransitionKey={`weekly-migration-${migrationGroup}`}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      {!isSevenDayWeekly ? <WorkbenchReadoutBar readout={readout} /> : null}

      <div className={`${isSevenDayWeekly ? 'mt-3.5' : 'mt-2.5'} flex flex-1 min-h-0 flex-col`}>
        {isSevenDayWeekly ? (
          renderSevenDayWeekly()
        ) : (
          <StackedAreaChart
            ariaLabel={t('workbench.tabMigration')}
            buckets={migrationData.buckets}
            series={migrationSeriesList}
            mode={migrationMode}
            hideReadoutBar
            minColumnWidth={scrollMinColWidth}
            onHoverIndexChange={setHoveredMigrationIdx}
            formatTokens={(n) => formatCompactTokens(n)}
            emptyLabel={t('workbench.noData')}
          />
        )}
      </div>
    </>
  );
}
