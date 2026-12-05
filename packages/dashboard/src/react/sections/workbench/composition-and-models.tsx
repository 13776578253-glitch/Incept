'use client';

import { useCallback, useMemo, useState } from 'react';
import {
  resolveModelIdentity,
  resolvePersistedModelProvider,
  type DailyUsagePoint,
  type ModelUsageSummary,
  type TokenDashboardData,
} from '../../../domain';
import type { ModelPerformance, PerformanceView } from '../../../performance/types';
import {
  buildStableModelColorMap,
  resolveBreakdownTokens,
  type DashboardColorOverrides,
} from '../../analytics/derive-analytics';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import { CompositionCard, ModelsCuratedFilterToggle } from './composition-card';
import { ModelRankingTable, type ModelSortKey } from './model-ranking-table';

export { ModelsCuratedFilterToggle };
export type { ModelSortKey };

const LOW_VOLUME_THRESHOLD = 1_000_000;
const MODELS_PAGE_SIZE = 8;

type CompositionAndModelsProps = {
  data: TokenDashboardData;
  billingPreview?: BillingPreview;
  colorOverrides?: DashboardColorOverrides;
  viewMode: 'range' | 'day';
  selectedDay: DailyUsagePoint | null;
  onInspectModelCache?: (modelName: string) => void;
  performance?: PerformanceView;
};

export function CompositionAndModels({
  data,
  billingPreview,
  colorOverrides,
  viewMode,
  selectedDay,
  onInspectModelCache,
  performance,
}: CompositionAndModelsProps) {
  const [sortSelection, setSortBy] = useState<ModelSortKey>('tokens');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const canShowPerformance = performance !== undefined;
  const performanceExpanded = canShowPerformance && performanceOpen;
  const sortBy =
    sortSelection === 'performance' && !performanceExpanded ? 'tokens' : sortSelection;
  const [hideLowVolume, setHideLowVolume] = useState(true);
  const [page, setPage] = useState(1);
  const [expandedModel, setExpandedModel] = useState<string | null>(null);

  const toggleHideLowVolume = () => {
    setHideLowVolume((prev) => !prev);
    setPage(1);
    setExpandedModel(null);
  };

  const isSingleDay = viewMode === 'day' && selectedDay !== null;

  const modelColorMap = useMemo(
    () => buildStableModelColorMap(data.models, data.daily, colorOverrides),
    [data.models, data.daily, colorOverrides],
  );

  // Merge day-level model breakdowns when in 1D mode while retaining catalog metadata from data.models
  const tableModels: ModelUsageSummary[] = useMemo(() => {
    const normalizedModels = data.models.map((model) => {
      const identity = resolveModelIdentity(model.modelName);
      const canonicalChanged = identity.canonicalModelId !== model.modelName;
      return {
        ...model,
        ...(canonicalChanged
          ? {
              displayName: identity.displayName,
              canonicalModelId: identity.canonicalModelId,
            }
          : {}),
        provider: resolvePersistedModelProvider(model.modelName, model.provider),
      };
    });
    if (!isSingleDay) return normalizedModels;
    const byModel = new Map<string, ModelUsageSummary>();
    for (const base of normalizedModels) {
      byModel.set(base.modelName, base);
    }
    const dayRows = new Map<string, ModelUsageSummary>();
    const dayTotal = Math.max(1, resolveBreakdownTokens(selectedDay));
    for (const row of selectedDay.modelBreakdowns) {
      const prev = dayRows.get(row.modelName);
      const base = byModel.get(row.modelName);
      const rowTotal = resolveBreakdownTokens(row);
      const inputTokens = (prev?.inputTokens ?? 0) + (row.inputTokens || 0);
      const outputTokens = (prev?.outputTokens ?? 0) + (row.outputTokens || 0);
      const cacheReadTokens = (prev?.cacheReadTokens ?? 0) + (row.cacheReadTokens || 0);
      const cacheCreationTokens =
        (prev?.cacheCreationTokens ?? 0) + (row.cacheCreationTokens || 0);
      const reasoningTokens = (prev?.reasoningTokens ?? 0) + (row.reasoningTokens || 0);
      const unstructuredTokens = (prev?.unstructuredTokens ?? 0) + (row.unstructuredTokens ?? 0);
      const unstructuredRuns = (prev?.unstructuredRuns ?? 0) + (row.unstructuredRuns ?? 0);
      const totalTokens = (prev?.totalTokens ?? 0) + rowTotal;
      const prompt = inputTokens + cacheReadTokens + cacheCreationTokens;
      dayRows.set(row.modelName, {
        modelName: row.modelName,
        displayName: base?.displayName || row.modelName,
        canonicalModelId: base?.canonicalModelId,
        provider: base?.provider ?? 'other',
        source: base?.source ?? '—',
        sourcesUsed: base?.sourcesUsed,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
        reasoningTokens,
        ...(unstructuredTokens > 0 ? { unstructuredTokens } : {}),
        ...(unstructuredRuns > 0 ? { unstructuredRuns } : {}),
        totalTokens,
        cost: (prev?.cost ?? 0) + (row.cost || 0),
        missingPricing: Boolean(prev?.missingPricing || row.missingPricing),
        shareOfTokens: totalTokens / dayTotal,
        shareOfCost: 0,
        cacheHitRate: prompt > 0 ? cacheReadTokens / prompt : 0,
        slotStatus: 'measured',
        sessionCount: 1,
        activeDays: 1,
        unitPricing: base?.unitPricing,
      });
    }
    return Array.from(dayRows.values());
  }, [data.models, isSingleDay, selectedDay]);

  const performanceByModel = useMemo(() => {
    const result = new Map<string, ModelPerformance>();
    if (performance?.status === 'ready') {
      for (const model of performance.data.models) result.set(model.modelId, model);
    }
    return result;
  }, [performance]);

  const getPerformance = useCallback(
    (model: ModelUsageSummary) =>
      performanceByModel.get(
        model.canonicalModelId ?? resolveModelIdentity(model.modelName).canonicalModelId,
      ),
    [performanceByModel],
  );

  const filteredModels = useMemo(() => {
    const base =
      hideLowVolume && !performanceExpanded
        ? tableModels.filter(
            (m) => m.slotStatus !== 'configured' && m.totalTokens >= LOW_VOLUME_THRESHOLD,
          )
        : tableModels;

    const dir = sortDir === 'asc' ? -1 : 1;
    const compareNumber = (aVal: number, bVal: number) => (bVal - aVal) * dir;

    return [...base].sort((a, b) => {
      if (a.slotStatus === 'configured' && b.slotStatus !== 'configured') return 1;
      if (a.slotStatus !== 'configured' && b.slotStatus === 'configured') return -1;
      switch (sortBy) {
        case 'input':
          return (
            compareNumber(a.inputTokens || 0, b.inputTokens || 0) || b.totalTokens - a.totalTokens
          );
        case 'output':
          return (
            compareNumber(a.outputTokens || 0, b.outputTokens || 0) ||
            b.totalTokens - a.totalTokens
          );
        case 'cacheRead':
          return (
            compareNumber(a.cacheReadTokens || 0, b.cacheReadTokens || 0) ||
            b.totalTokens - a.totalTokens
          );
        case 'cacheWrite':
          return (
            compareNumber(a.cacheCreationTokens || 0, b.cacheCreationTokens || 0) ||
            b.totalTokens - a.totalTokens
          );
        case 'reasoning':
          return (
            compareNumber(a.reasoningTokens || 0, b.reasoningTokens || 0) ||
            b.totalTokens - a.totalTokens
          );
        case 'cacheHit':
          return (
            compareNumber(a.cacheHitRate || 0, b.cacheHitRate || 0) ||
            b.totalTokens - a.totalTokens
          );
        case 'cost':
          return compareNumber(a.cost || 0, b.cost || 0) || b.totalTokens - a.totalTokens;
        case 'performance': {
          const left = getPerformance(a);
          const right = getPerformance(b);
          const leftTps = left?.tps?.p50 ?? null;
          const rightTps = right?.tps?.p50 ?? null;
          if (leftTps !== null || rightTps !== null) {
            if (leftTps === null) return 1;
            if (rightTps === null) return -1;
            if (leftTps !== rightTps) return compareNumber(leftTps, rightTps);
          }
          const leftTtft = left?.ttft?.p50 ?? null;
          const rightTtft = right?.ttft?.p50 ?? null;
          if (leftTtft !== null || rightTtft !== null) {
            if (leftTtft === null) return 1;
            if (rightTtft === null) return -1;
            if (leftTtft !== rightTtft) return (leftTtft - rightTtft) * dir;
          }
          return b.totalTokens - a.totalTokens;
        }
        default:
          return compareNumber(a.totalTokens || 0, b.totalTokens || 0);
      }
    });
  }, [tableModels, hideLowVolume, performanceExpanded, sortBy, sortDir, getPerformance]);

  const totalPages = Math.max(1, Math.ceil(filteredModels.length / MODELS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * MODELS_PAGE_SIZE;
  const visibleModels = filteredModels.slice(pageStart, pageStart + MODELS_PAGE_SIZE);
  const maxModelTokens = Math.max(1, ...filteredModels.map((m) => m.totalTokens || 0));

  const switchPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    setPage(clamped);
    setExpandedModel(null);
  };

  const handleColumnSort = (key: ModelSortKey) => {
    if (sortBy === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir('desc');
    }
    setPage(1);
    setExpandedModel(null);
  };

  const togglePerformanceOpen = () => {
    setPerformanceOpen((prev) => {
      const next = !prev;
      if (!next && sortSelection === 'performance') {
        setSortBy('tokens');
        setSortDir('desc');
      }
      return next;
    });
    setPage(1);
    setExpandedModel(null);
  };

  const handleToggleExpandModel = (modelName: string) => {
    setExpandedModel((prev) => (prev === modelName ? null : modelName));
  };

  return (
    <CompositionCard
      hideLowVolume={hideLowVolume}
      onToggleHideLowVolume={toggleHideLowVolume}
      canShowPerformance={canShowPerformance}
      performanceExpanded={performanceExpanded}
      onTogglePerformance={togglePerformanceOpen}
    >
      <ModelRankingTable
        visibleModels={visibleModels}
        totalFilteredCount={filteredModels.length}
        totalTableCount={tableModels.length}
        maxModelTokens={maxModelTokens}
        modelColorMap={modelColorMap}
        billingPreview={billingPreview}
        isSingleDay={isSingleDay}
        hideLowVolume={hideLowVolume}
        onShowAllModels={toggleHideLowVolume}
        sortBy={sortBy}
        sortDir={sortDir}
        onColumnSort={handleColumnSort}
        expandedModel={expandedModel}
        onToggleExpandModel={handleToggleExpandModel}
        canShowPerformance={canShowPerformance}
        performanceExpanded={performanceExpanded}
        performance={performance}
        getPerformance={getPerformance}
        safePage={safePage}
        totalPages={totalPages}
        onSwitchPage={switchPage}
        onInspectModelCache={onInspectModelCache}
      />
    </CompositionCard>
  );
}
