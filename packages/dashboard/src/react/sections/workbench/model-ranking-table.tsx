'use client';

import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import { isExcludedBillingModelName, type ModelUsageSummary } from '../../../domain';
import type { ModelPerformance, PerformanceView } from '../../../performance/types';
import { useScrollReveal } from '../../charts/use-scroll-reveal';
import { ProviderBadge } from '../../components/provider-badge';
import {
  formatCompactTokens,
  formatKnownCost,
  formatPercent,
} from '../../formatters';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import {
  formatPerformanceMetricSummary,
  formatPerformanceSourceName,
  ModelDetailRow,
} from './model-detail-row';
import {
  IconArrowDown,
  IconChevronLeft,
  IconChevronRight,
} from './workbench-icons';

const MODELS_VISIBLE_SLOTS = 8;

export type LocalSqueezePlan = {
  hiddenIndices: ReadonlySet<number>;
  hideAbove: number;
  hideBelow: number;
};

export function computeLocalSqueeze(
  rowCount: number,
  expandedIndex: number,
  detailSlots: 0 | 1 | 2,
  pageSize = MODELS_VISIBLE_SLOTS,
): LocalSqueezePlan {
  if (expandedIndex < 0 || expandedIndex >= rowCount || detailSlots === 0) {
    return { hiddenIndices: new Set<number>(), hideAbove: 0, hideBelow: 0 };
  }
  const overflow = Math.max(0, rowCount + detailSlots - pageSize);
  if (overflow === 0) {
    return { hiddenIndices: new Set<number>(), hideAbove: 0, hideBelow: 0 };
  }
  const belowCount = rowCount - 1 - expandedIndex;
  const hideBelow = Math.min(belowCount, overflow);
  const hideAbove = overflow - hideBelow;
  const hiddenIndices = new Set<number>();
  for (let i = expandedIndex + 1; i <= expandedIndex + hideBelow; i += 1) {
    hiddenIndices.add(i);
  }
  for (let i = expandedIndex - hideAbove; i < expandedIndex; i += 1) {
    hiddenIndices.add(i);
  }
  return {
    hiddenIndices,
    hideAbove,
    hideBelow,
  };
}

export type ModelSortKey =
  | 'tokens'
  | 'performance'
  | 'input'
  | 'output'
  | 'cacheRead'
  | 'cacheWrite'
  | 'reasoning'
  | 'cacheHit'
  | 'cost';

function formatCompactCell(value: number | undefined, hasUnstructured = false): string {
  if (value && value > 0) {
    return hasUnstructured ? `~${formatCompactTokens(value)}` : formatCompactTokens(value);
  }
  return hasUnstructured ? '?' : '—';
}

function renderCombinedPerformanceCell(perf: ModelPerformance | undefined) {
  const tpsText = formatPerformanceMetricSummary(perf?.tps, 'tps');
  const ttftText = formatPerformanceMetricSummary(perf?.ttft, 'ttft');
  const hasTps = tpsText !== '—';
  const hasTtft = ttftText !== '—';
  if (!hasTps && !hasTtft) {
    return <span className="font-mono text-[var(--color-text-soft)]">—</span>;
  }
  const tooltipParts = [
    perf?.tps
      ? `TPS P50 ${tpsText} (${formatPerformanceSourceName(perf.tps.source)} · n=${perf.tps.n})`
      : null,
    perf?.ttft
      ? `TTFT P50 ${ttftText} (${formatPerformanceSourceName(perf.ttft.source)} · n=${perf.ttft.n})`
      : null,
  ].filter(Boolean);
  return (
    <span
      className="inline-flex items-baseline gap-1 whitespace-nowrap font-mono tabular-nums"
      title={tooltipParts.join(' | ')}
    >
      <span className={hasTps ? 'text-[var(--color-text)]' : 'text-[var(--color-text-soft)]'}>
        {tpsText}
      </span>
      <span className="text-[var(--color-text-soft)]">·</span>
      <span
        className={hasTtft ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-soft)]'}
      >
        {ttftText}
      </span>
    </span>
  );
}

type ModelRankingTableProps = {
  visibleModels: ReadonlyArray<ModelUsageSummary>;
  totalFilteredCount: number;
  totalTableCount: number;
  maxModelTokens: number;
  modelColorMap: ReadonlyMap<string, string>;
  billingPreview?: BillingPreview;
  isSingleDay: boolean;
  hideLowVolume: boolean;
  onShowAllModels: () => void;
  sortBy: ModelSortKey;
  sortDir: 'desc' | 'asc';
  onColumnSort: (key: ModelSortKey) => void;
  expandedModel: string | null;
  onToggleExpandModel: (modelName: string) => void;
  canShowPerformance: boolean;
  performanceExpanded: boolean;
  performance?: PerformanceView;
  getPerformance: (model: ModelUsageSummary) => ModelPerformance | undefined;
  safePage: number;
  totalPages: number;
  onSwitchPage: (nextPage: number) => void;
  onInspectModelCache?: (modelName: string) => void;
};

export function ModelRankingTable({
  visibleModels,
  totalFilteredCount,
  totalTableCount,
  maxModelTokens,
  modelColorMap,
  billingPreview,
  isSingleDay,
  hideLowVolume,
  onShowAllModels,
  sortBy,
  sortDir,
  onColumnSort,
  expandedModel,
  onToggleExpandModel,
  canShowPerformance,
  performanceExpanded,
  performance,
  getPerformance,
  safePage,
  totalPages,
  onSwitchPage,
  onInspectModelCache,
}: ModelRankingTableProps) {
  const t = useTranslations('dashboard');
  const handleScrollReveal = useScrollReveal();
  const expandedIndex = expandedModel
    ? visibleModels.findIndex((model) => model.modelName === expandedModel)
    : -1;
  const detailSlots: 0 | 1 | 2 = expandedIndex >= 0 ? (performanceExpanded ? 2 : 1) : 0;
  const squeezePlan = computeLocalSqueeze(
    visibleModels.length,
    expandedIndex,
    detailSlots,
    MODELS_VISIBLE_SLOTS,
  );
  const displayedModels = visibleModels.filter(
    (_, index) => !squeezePlan.hiddenIndices.has(index),
  );

  const renderSortHeader = (
    key: ModelSortKey,
    label: string,
    align: 'left' | 'right' = 'right',
    title?: string,
  ) => {
    const active = sortBy === key;
    const arrow = (
      <IconArrowDown
        className={`size-3 shrink-0 transition-[opacity,transform] duration-200 ${
          active
            ? sortDir === 'asc'
              ? 'rotate-180 opacity-90'
              : 'opacity-90'
            : 'opacity-0 group-hover/th:opacity-45'
        }`}
      />
    );
    return (
      <button
        type="button"
        title={title}
        aria-pressed={active}
        onClick={() => onColumnSort(key)}
        className={`group/th inline-flex cursor-pointer items-center gap-1 whitespace-nowrap font-medium transition-colors ${
          align === 'right' ? 'w-full justify-end' : 'justify-start'
        } ${
          active
            ? 'text-[var(--color-text)]'
            : 'text-[var(--color-text-soft)] hover:text-[var(--color-text)]'
        }`}
      >
        {align === 'right' ? (
          <>
            {arrow}
            <span>{label}</span>
          </>
        ) : (
          <>
            <span>{label}</span>
            {arrow}
          </>
        )}
      </button>
    );
  };

  const renderModelRow = (model: ModelUsageSummary, isExpanded: boolean) => {
    const isSlot = model.slotStatus === 'configured' || model.totalTokens === 0;
    const isExcluded = isExcludedBillingModelName(model.modelName);
    const costAvailable = !billingPreview || billingPreview.status === 'ready';
    const hasUnstructured = !isSlot && (model.unstructuredTokens ?? 0) > 0;
    const unstructuredTooltip = hasUnstructured
      ? t('workbench.unstructuredTooltip', {
          tokens: formatCompactTokens(model.unstructuredTokens ?? 0),
          runs: model.unstructuredRuns ?? 0,
        })
      : undefined;
    const structuredPrompt =
      (model.inputTokens || 0) + (model.cacheReadTokens || 0) + (model.cacheCreationTokens || 0);
    const knownCostText =
      !costAvailable || isSlot || isExcluded
        ? '—'
        : formatKnownCost(model.cost, model.missingPricing);
    const displayCostText =
      hasUnstructured && costAvailable && !isExcluded
        ? knownCostText === '—'
          ? '?'
          : `~${knownCostText}`
        : knownCostText;
    const modelColor = modelColorMap.get(model.modelName) ?? 'var(--chart-other-1, #e05275)';
    const modelPerformance = getPerformance(model);

    return (
      <tr
        data-selected={isExpanded}
        data-expanded-parent={isExpanded ? 'true' : undefined}
        className="h-[40px]"
      >
        <td className="py-1.5 pr-2">
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-label={
              isExpanded
                ? t('workbench.collapseRow', { model: model.modelName })
                : t('workbench.expandRow', { model: model.modelName })
            }
            onClick={() => onToggleExpandModel(model.modelName)}
            className="flex w-full cursor-pointer items-center gap-2 text-left"
          >
            <IconChevronRight
              className={`size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                isExpanded
                  ? 'rotate-90 text-[var(--color-text-muted)]'
                  : 'text-[var(--color-text-soft)]'
              }`}
            />
            <span
              data-testid="provider-badge-slot"
              className="inline-flex w-[86px] shrink-0 items-center"
            >
              <ProviderBadge provider={model.provider} />
            </span>
            <span
              title={model.displayName || model.modelName}
              className="min-w-0 flex-1 truncate font-medium text-[var(--color-text)]"
            >
              {model.displayName || model.modelName}
            </span>
            {isSlot ? (
              <span className="shrink-0 rounded-full border border-[var(--color-border-subtle)] px-1.5 py-0.5 text-[0.62rem] text-[var(--color-text-soft)]">
                {t('workbench.configuredSlotBadge')}
              </span>
            ) : model.missingPricing && !isExcluded ? (
              <span className="shrink-0 rounded-full bg-[var(--badge-amber-bg)] px-1.5 py-0.5 text-[0.62rem] text-[var(--badge-amber-fg)]">
                {t('workbench.unpricedBadge')}
              </span>
            ) : null}
          </button>
        </td>

        <td className="py-1.5 px-1.5 tabular-nums">
          <div className="flex items-center">
            <div className="min-w-0 flex-1">
              {isSlot ? (
                <span className="font-mono text-[var(--color-text-soft)]">—</span>
              ) : (
                <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                  <div
                    className={`h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-recessed-bg,var(--color-row-bg))] transition-[width] duration-300 ease-out ${
                      performanceExpanded
                        ? 'min-w-[44px] max-w-20 xl:max-w-24'
                        : 'min-w-[52px] max-w-28 lg:max-w-36 xl:max-w-40'
                    }`}
                  >
                    <div
                      className="h-full rounded-full transition-[width] duration-300 ease-out"
                      style={{
                        width: `${Math.max(4, (model.totalTokens / maxModelTokens) * 100)}%`,
                        backgroundColor: modelColor,
                      }}
                    />
                  </div>
                  <span className="shrink-0 font-mono text-[0.73rem] font-medium text-[var(--color-text)]">
                    {formatCompactTokens(model.totalTokens)}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-mono text-[0.67rem] text-[var(--color-text-muted)]">
                    {formatPercent(model.shareOfTokens)}
                  </span>
                </div>
              )}
            </div>
            {canShowPerformance ? (
              <div
                aria-hidden={!performanceExpanded}
                className={`grid shrink-0 transition-[grid-template-columns,opacity,transform,margin] duration-300 ease-out ${
                  performanceExpanded
                    ? 'ml-3 grid-cols-[1fr] translate-x-0 opacity-100'
                    : 'pointer-events-none ml-0 grid-cols-[0fr] translate-x-2 opacity-0'
                }`}
              >
                <div className="min-w-0 overflow-hidden">
                  <div className="w-[134px] whitespace-nowrap text-left">
                    {renderCombinedPerformanceCell(modelPerformance)}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </td>
        <td
          title={unstructuredTooltip}
          className="py-1.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text-muted)]"
        >
          {isSlot ? '—' : formatCompactCell(model.inputTokens, hasUnstructured)}
        </td>
        <td
          title={unstructuredTooltip}
          className="py-1.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text-muted)]"
        >
          {isSlot ? '—' : formatCompactCell(model.outputTokens, hasUnstructured)}
        </td>
        <td
          title={unstructuredTooltip}
          className="py-1.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text)]"
        >
          {isSlot ? '—' : formatCompactCell(model.cacheReadTokens, hasUnstructured)}
        </td>
        <td className="py-1.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text-muted)]">
          {isSlot ? '—' : formatCompactCell(model.cacheCreationTokens)}
        </td>
        <td className="py-1.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text-muted)]">
          {isSlot ? '—' : formatCompactCell(model.reasoningTokens)}
        </td>
        <td
          title={unstructuredTooltip}
          className="py-1.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text)]"
        >
          {isSlot
            ? '—'
            : hasUnstructured
              ? structuredPrompt > 0
                ? `~${formatPercent(model.cacheHitRate)}`
                : '?'
              : formatPercent(model.cacheHitRate)}
        </td>
        <td
          title={hasUnstructured && costAvailable && !isExcluded ? unstructuredTooltip : undefined}
          className="py-1.5 pl-1.5 text-right font-mono tabular-nums whitespace-nowrap text-[var(--color-text)]"
        >
          {displayCostText}
        </td>
      </tr>
    );
  };

  return (
    <div
      className="dashboard-models-page-frame"
      data-hide-above={squeezePlan.hideAbove}
      data-hide-below={squeezePlan.hideBelow}
    >
      <div
        tabIndex={0}
        onScroll={handleScrollReveal}
        className="dashboard-subtle-scrollbar h-[364px] shrink-0 overflow-x-auto overflow-y-hidden focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-ring-focus,var(--color-accent))]"
      >
        {visibleModels.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 text-[0.78rem] text-[var(--color-text-soft)]">
            <span>
              {hideLowVolume && !performanceExpanded && totalTableCount > 0
                ? t('workbench.curatedFilterEmpty')
                : t('workbench.noData')}
            </span>
            {hideLowVolume && !performanceExpanded && totalTableCount > 0 ? (
              <button
                type="button"
                onClick={onShowAllModels}
                className="dashboard-expand-button cursor-pointer"
              >
                {t('workbench.curatedFilterShowAll', { count: totalTableCount })}
              </button>
            ) : null}
          </div>
        ) : (
          <table
            className={`dashboard-data-table w-full table-fixed text-left text-[0.75rem] ${
              performanceExpanded ? 'min-w-[1260px]' : 'min-w-[1060px]'
            }`}
          >
            <colgroup>
              {performanceExpanded ? (
                <>
                  <col className="w-[22%]" />
                  <col className="w-[26%]" />
                  <col className="w-[7%]" />
                  <col className="w-[7%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[7%]" />
                  <col className="w-[8%]" />
                  <col className="w-[8%]" />
                </>
              ) : (
                <>
                  <col className="w-[26%]" />
                  <col className="w-[20.5%]" />
                  <col className="w-[7%]" />
                  <col className="w-[7%]" />
                  <col className="w-[8%]" />
                  <col className="w-[8%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[8%]" />
                  <col className="w-[8%]" />
                </>
              )}
            </colgroup>
            <thead>
              <tr className="h-[32px] border-b border-[var(--color-border-faint)] text-[0.73rem] font-medium text-[var(--color-text-soft)]">
                <th className="py-1.5 pr-2 font-medium">{t('workbench.colModel')}</th>
                <th className="py-1.5 px-1.5 font-medium">
                  <div className="flex items-center">
                    <div className="min-w-0 flex-1">
                      {renderSortHeader('tokens', t('workbench.colThroughput'), 'left')}
                    </div>
                    {canShowPerformance ? (
                      <div
                        aria-hidden={!performanceExpanded}
                        className={`grid shrink-0 transition-[grid-template-columns,opacity,transform,margin] duration-300 ease-out ${
                          performanceExpanded
                            ? 'ml-3 grid-cols-[1fr] translate-x-0 opacity-100'
                            : 'pointer-events-none ml-0 grid-cols-[0fr] translate-x-2 opacity-0'
                        }`}
                      >
                        <div className="min-w-0 overflow-hidden">
                          <div className="w-[134px] whitespace-nowrap text-left">
                            {renderSortHeader('performance', 'TPS / TTFT', 'left', 'TPS P50 · TTFT P50')}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </th>
                <th className="py-1.5 px-1.5 text-right font-medium">
                  {renderSortHeader('input', t('workbench.colInput'))}
                </th>
                <th className="py-1.5 px-1.5 text-right font-medium">
                  {renderSortHeader('output', t('workbench.colOutput'))}
                </th>
                <th className="py-1.5 px-1.5 text-right font-medium">
                  {renderSortHeader('cacheRead', t('workbench.colCacheRead'))}
                </th>
                <th className="py-1.5 px-1.5 text-right font-medium">
                  {renderSortHeader('cacheWrite', t('workbench.colCacheWrite'))}
                </th>
                <th className="py-1.5 px-1.5 text-right font-medium">
                  {renderSortHeader('reasoning', t('workbench.colReasoning'))}
                </th>
                <th className="py-1.5 px-1.5 text-right font-medium">
                  {renderSortHeader('cacheHit', t('workbench.colCacheHit'))}
                </th>
                <th className="py-1.5 pl-1.5 text-right font-medium">
                  {renderSortHeader('cost', t('workbench.colCost'))}
                </th>
              </tr>
            </thead>
            <tbody>
              {displayedModels.map((model) => {
                const isExpanded = expandedModel === model.modelName;
                const modelPerf = performanceExpanded ? getPerformance(model) : undefined;
                return (
                  <Fragment key={model.modelName}>
                    {renderModelRow(model, isExpanded)}
                    {isExpanded ? (
                      <ModelDetailRow
                        model={model}
                        isSingleDay={isSingleDay}
                        performanceExpanded={performanceExpanded}
                        performance={performance}
                        modelPerformance={modelPerf}
                        onInspectModelCache={onInspectModelCache}
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="mt-2 flex h-[38px] shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border-faint)] pt-2 text-[0.72rem]">
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0 font-mono tabular-nums text-[var(--color-text-soft)]">
            {t('workbench.paginationSummary', { count: totalFilteredCount })}
          </span>
          {performanceExpanded && performance?.status !== 'ready' ? (
            <span role="status" className="truncate text-[0.7rem] text-[var(--color-text-soft)]">
              {t(
                performance?.status === 'loading'
                  ? 'workbench.performanceLoading'
                  : performance?.status === 'error'
                    ? 'workbench.performanceError'
                    : 'workbench.performanceUnavailable',
              )}
            </span>
          ) : null}
        </div>

        {totalPages > 1 ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={t('workbench.paginationPrev')}
              disabled={safePage <= 1}
              onClick={() => onSwitchPage(safePage - 1)}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[7px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[0.7rem] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)] disabled:cursor-default disabled:opacity-40"
            >
              <IconChevronLeft className="size-3.5" />
              <span>{t('workbench.paginationPrev')}</span>
            </button>
            <span className="min-w-[44px] text-center font-mono text-[0.7rem] tabular-nums text-[var(--color-text)]">
              {t('workbench.paginationPage', { page: safePage, total: totalPages })}
            </span>
            <button
              type="button"
              aria-label={t('workbench.paginationNext')}
              disabled={safePage >= totalPages}
              onClick={() => onSwitchPage(safePage + 1)}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[7px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[0.7rem] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)] disabled:cursor-default disabled:opacity-40"
            >
              <span>{t('workbench.paginationNext')}</span>
              <IconChevronRight className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
