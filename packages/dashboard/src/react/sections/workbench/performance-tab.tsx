'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PerformanceView } from '../../../performance/types';
import { resolveModelFamily } from '../../analytics/derive-analytics';
import {
  derivePerformanceHoverReadout,
  groupItemsByModelFamily,
  resolveEffectiveSelectedSet,
  type WorkbenchTabContext,
} from './hover-inspector';
import {
  formatPerformanceMetric,
  getPerformanceHistoryModels,
  getPerformanceMetricValue,
  PerformanceHistory,
  performanceMetricLabel,
  type PerformanceHistoryMetric,
} from './performance-charts';
import { ModelFilterPicker, WorkbenchReadoutBar } from './workbench-primitives';

type PerformanceTabToolbarProps = {
  locale: 'zh' | 'en';
  performance?: PerformanceView;
  activeMetric: PerformanceHistoryMetric;
  onMetricChange: (metric: PerformanceHistoryMetric) => void;
};

export function PerformanceTabToolbar({
  locale,
  performance,
  activeMetric,
  onMetricChange,
}: PerformanceTabToolbarProps) {
  if (!performance) return null;

  return (
    <div
      className="dashboard-wb-tabs"
      role="group"
      aria-label={locale === 'zh' ? '性能指标' : 'Performance metric'}
    >
      {(['tps', 'ttft'] as const).map((metricId) => (
        <button
          key={metricId}
          type="button"
          aria-pressed={activeMetric === metricId}
          data-active={activeMetric === metricId}
          onClick={() => onMetricChange(metricId)}
          className="dashboard-wb-tab"
        >
          {performanceMetricLabel(metricId, locale)}
        </button>
      ))}
    </div>
  );
}

type PerformanceTabProps = {
  ctx: WorkbenchTabContext;
  performance?: PerformanceView;
  activeMetric: PerformanceHistoryMetric;
  onMetricChange: (metric: PerformanceHistoryMetric) => void;
  selectedPerformanceModels: ReadonlySet<string> | null;
  onSelectedPerformanceModelsChange: (next: ReadonlySet<string> | null) => void;
};

export function PerformanceTab({
  ctx,
  performance,
  activeMetric,
  onMetricChange,
  selectedPerformanceModels,
  onSelectedPerformanceModelsChange,
}: PerformanceTabProps) {
  const { locale, data, effectiveGrain, defaultSpan, getStableColor } = ctx;
  const t = useTranslations('dashboard');
  const [hoveredPerformanceIdx, setHoveredPerformanceIdx] = useState<number | null>(null);

  const performanceData = performance?.status === 'ready' ? performance.data : null;
  const performanceHistoryBuckets = performanceData?.buckets[effectiveGrain] ?? [];
  const performanceHistoryModels = getPerformanceHistoryModels(
    performance,
    effectiveGrain,
    activeMetric,
  );
  const allModelIds = performanceHistoryModels.map((model) => model.modelId);
  const defaultTopPerformanceModels = allModelIds.slice(0, 5);
  const effectiveSelectedPerformanceModels = resolveEffectiveSelectedSet(
    selectedPerformanceModels,
    allModelIds,
    defaultTopPerformanceModels,
  );
  const selectedPerformanceModelList = performanceHistoryModels.filter((model) =>
    effectiveSelectedPerformanceModels.has(model.modelId),
  );

  const performanceModelGroups = groupItemsByModelFamily(
    performanceHistoryModels.map((model) => {
      const summary = data.models.find(
        (m) =>
          m.canonicalModelId === model.modelId ||
          m.modelName === model.modelId ||
          m.modelName === model.modelName,
      );
      return {
        id: model.modelId,
        label: model.modelName,
        provider: summary?.provider,
        metricText: formatPerformanceMetric(
          getPerformanceMetricValue(model, activeMetric),
          activeMetric,
        ),
        color: getStableColor(model.modelId),
      };
    }),
    (item) => resolveModelFamily(item.label, item.provider),
    t('workbench.familyOther'),
  );

  const togglePerformanceModelItem = (modelId: string) => {
    const next = new Set(effectiveSelectedPerformanceModels);
    if (next.has(modelId)) {
      next.delete(modelId);
    } else {
      next.add(modelId);
    }
    onSelectedPerformanceModelsChange(next);
  };

  const readout = derivePerformanceHoverReadout({
    hoveredIdx: hoveredPerformanceIdx,
    buckets: performanceHistoryBuckets,
    selectedModels: selectedPerformanceModelList,
    metric: activeMetric,
    defaultSpan,
  });

  return (
    <>
      <WorkbenchReadoutBar
        readout={readout}
        left={
          <div className="flex shrink-0 items-center gap-2.5">
            {performanceHistoryModels.length > 0 ? (
              <ModelFilterPicker
                selectedColors={selectedPerformanceModelList.map((model) => ({
                  id: model.modelId,
                  color: getStableColor(model.modelId),
                }))}
                selectedCount={selectedPerformanceModelList.length}
                totalCount={performanceHistoryModels.length}
                groups={performanceModelGroups}
                selectedIds={effectiveSelectedPerformanceModels}
                onReset={() => onSelectedPerformanceModelsChange(null)}
                onSelectAll={() => onSelectedPerformanceModelsChange(new Set(allModelIds))}
                onClear={() => onSelectedPerformanceModelsChange(new Set())}
                onToggle={togglePerformanceModelItem}
              />
            ) : null}
            <span className="font-mono text-[0.68rem] text-[var(--color-text-soft)]">
              P50 · {activeMetric === 'tps' ? 'tok/s' : 'ms / s'}
            </span>
          </div>
        }
      />

      <div className="mt-2.5 flex flex-1 min-h-0 flex-col">
        <PerformanceHistory
          view={performance}
          grain={effectiveGrain}
          locale={locale}
          getColor={getStableColor}
          metric={activeMetric}
          onMetricChange={onMetricChange}
          selectedModelIds={effectiveSelectedPerformanceModels}
          onSelectedModelIdsChange={onSelectedPerformanceModelsChange}
          onHoverIndexChange={setHoveredPerformanceIdx}
          hideMetricControls
          hideChrome
        />
      </div>
    </>
  );
}
