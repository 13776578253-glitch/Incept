'use client';

import { useTranslations } from 'next-intl';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveModelIdentity, resolvePersistedModelProvider, type DailyUsagePoint, type ModelUsageSummary, type TokenDashboardData } from '../../../domain';
import type { MetricSummary, ModelPerformance, PerformanceView } from '../../../performance/types';
import {
  buildStableModelColorMap,
  resolveBreakdownTokens,
  type DashboardColorOverrides,
} from '../../analytics/derive-analytics';
import { useScrollReveal } from '../../charts/use-scroll-reveal';
import { ProviderBadge } from '../../components/provider-badge';
import {
  formatCompactTokens,
  formatKnownCost,
  formatPercent,
  formatUsd,
} from '../../formatters';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import { isExcludedBillingModelName } from '../../reconcile-billing-models';
import {
  IconArrowDown,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconLineChart,
} from './workbench-icons';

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

const LOW_VOLUME_THRESHOLD = 1_000_000;
const MODELS_PAGE_SIZE = 8;

export function ModelsCuratedFilterToggle({
  hideLowVolume,
  onToggle,
}: {
  hideLowVolume: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('dashboard');

  return (
    <button
      type="button"
      aria-pressed={hideLowVolume}
      onClick={onToggle}
      className="group relative inline-flex h-[28px] shrink-0 -rotate-[1.8deg] cursor-pointer items-center gap-1.5 rounded-[9px] bg-[var(--color-surface-card,var(--color-bg))] px-2.5 text-[0.71rem] font-medium text-[var(--color-text)] transition-transform duration-150 hover:rotate-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)]"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 120 38"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        fill="none"
      >
        <path
          d="M7 3.5 C34 1.8, 84 2.2, 113 4.2 C117.5 4.8, 118.2 12, 117.8 19.5 C117.4 28.5, 116.5 34.4, 110.5 34.8 C78 36.2, 32 35.6, 8.5 34.5 C3 34.1, 2.2 27, 2.6 18.5 C2.9 10, 3.2 4.1, 7 3.5 Z"
          stroke={
            hideLowVolume
              ? 'var(--color-accent)'
              : 'var(--color-border-strong, var(--color-border))'
          }
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={hideLowVolume ? undefined : '4 2.5'}
        />
      </svg>

      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="size-3 shrink-0"
        fill="none"
        stroke={hideLowVolume ? 'var(--color-accent)' : 'var(--color-nav-muted)'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {hideLowVolume ? (
          <path d="M8 1.8 L9.4 6.1 L13.8 7.5 L9.4 9 L8 13.6 L6.5 9 L2.2 7.5 L6.5 6.1 Z" />
        ) : (
          <path d="M3 5.2 Q8 4.4 13 5.4 M2.8 8.3 Q8 7.6 13.2 8.4 M3.4 11.4 Q8 10.8 12.6 11.5" />
        )}
      </svg>

      <span className="relative whitespace-nowrap leading-none">
        {hideLowVolume ? t('workbench.curatedFilterOn') : t('workbench.curatedFilterOff')}
      </span>
    </button>
  );
}

type CompositionAndModelsProps = {
  data: TokenDashboardData;
  billingPreview?: BillingPreview;
  colorOverrides?: DashboardColorOverrides;
  viewMode: 'range' | 'day';
  selectedDay: DailyUsagePoint | null;
  onInspectModelCache?: (modelName: string) => void;
  performance?: PerformanceView;
};

function formatCompactCell(value: number | undefined, hasUnstructured = false): string {
  if (value && value > 0) {
    return hasUnstructured ? `~${formatCompactTokens(value)}` : formatCompactTokens(value);
  }
  return hasUnstructured ? '?' : '—';
}

export function CompositionAndModels({
  data,
  billingPreview,
  colorOverrides,
  viewMode,
  selectedDay,
  onInspectModelCache,
  performance,
}: CompositionAndModelsProps) {
  const t = useTranslations('dashboard');
  const [sortSelection, setSortBy] = useState<ModelSortKey>('tokens');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const canShowPerformance = performance !== undefined;
  const performanceExpanded = canShowPerformance && performanceOpen;
  const sortBy = sortSelection === 'performance' && !performanceExpanded ? 'tokens' : sortSelection;
  const [hideLowVolume, setHideLowVolume] = useState(true);
  const [page, setPage] = useState(1);
  const [expandedModel, setExpandedModel] = useState<string | null>(null);
  const [showOuterHint, setShowOuterHint] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const handleScrollReveal = useScrollReveal();

  useEffect(() => {
    const updateSpace = () => {
      const rect = sectionRef.current?.getBoundingClientRect();
      setShowOuterHint(Boolean(rect && rect.left >= 136));
    };
    updateSpace();
    window.addEventListener('resize', updateSpace);
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSpace) : null;
    if (observer && sectionRef.current) {
      observer.observe(sectionRef.current);
      observer.observe(document.documentElement);
    }
    return () => {
      window.removeEventListener('resize', updateSpace);
      observer?.disconnect();
    };
  }, []);

  const setSort = (key: ModelSortKey) => {
    setSortBy(key);
    setPage(1);
    setExpandedModel(null);
  };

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
    const normalizedModels = data.models.map(model => {
      const identity = resolveModelIdentity(model.modelName);
      const canonicalChanged = identity.canonicalModelId !== model.modelName;
      return {
        ...model,
        ...(canonicalChanged ? {
          displayName: identity.displayName,
          canonicalModelId: identity.canonicalModelId,
        } : {}),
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

  const getPerformance = useCallback((model: ModelUsageSummary) =>
    performanceByModel.get(model.canonicalModelId ?? resolveModelIdentity(model.modelName).canonicalModelId),
  [performanceByModel]);

  const filteredModels = useMemo(() => {
    const base = hideLowVolume && !performanceExpanded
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
          return compareNumber(a.inputTokens || 0, b.inputTokens || 0) || b.totalTokens - a.totalTokens;
        case 'output':
          return compareNumber(a.outputTokens || 0, b.outputTokens || 0) || b.totalTokens - a.totalTokens;
        case 'cacheRead':
          return compareNumber(a.cacheReadTokens || 0, b.cacheReadTokens || 0) || b.totalTokens - a.totalTokens;
        case 'cacheWrite':
          return compareNumber(a.cacheCreationTokens || 0, b.cacheCreationTokens || 0) || b.totalTokens - a.totalTokens;
        case 'reasoning':
          return compareNumber(a.reasoningTokens || 0, b.reasoningTokens || 0) || b.totalTokens - a.totalTokens;
        case 'cacheHit':
          return compareNumber(a.cacheHitRate || 0, b.cacheHitRate || 0) || b.totalTokens - a.totalTokens;
        case 'cost':
          return compareNumber(a.cost || 0, b.cost || 0) || b.totalTokens - a.totalTokens;
        case 'performance': {
          const left = getPerformance(a), right = getPerformance(b);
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

  const formatMetric = (metric: MetricSummary | null | undefined, kind: 'tps' | 'ttft', percentile: 'p50' | 'p90' = 'p50') => {
    const value = metric?.[percentile];
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    if (kind === 'tps') return `${value.toFixed(1)} tok/s`;
    return value < 1000
      ? `${value.toFixed(0)} ms`
      : `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)} s`;
  };

  const formatDefinition = (definition: string) => {
    switch (definition) {
      case 'antigravity_source_first_output': return t('workbench.performanceDefAntigravity');
      case 'kimi_client_send_first_part': return t('workbench.performanceDefKimiTtft');
      case 'kimi_send_to_decode_end_effective': return t('workbench.performanceDefKimiTps');
      case 'deepseek_step_first_content': return t('workbench.performanceDefDeepseek');
      case 'zcode_native_first_token': return t('workbench.performanceDefZcodeTtft');
      case 'zcode_attempt_effective': return t('workbench.performanceDefZcodeTps');
      default: return definition;
    }
  };

  const formatPerformanceSource = (source: string | undefined) => {
    switch (source) {
      case 'antigravity': return 'Antigravity';
      case 'kimiCode': return 'Kimi Code';
      case 'deepseekHarness': return 'DeepSeek Harness';
      case 'zcode': return 'ZCode';
      default: return source ?? '—';
    }
  };

  const renderCombinedPerformanceCell = (perf: ModelPerformance | undefined) => {
    const tpsText = formatMetric(perf?.tps, 'tps');
    const ttftText = formatMetric(perf?.ttft, 'ttft');
    const hasTps = tpsText !== '—';
    const hasTtft = ttftText !== '—';
    if (!hasTps && !hasTtft) {
      return <span className="font-mono text-[var(--color-text-soft)]">—</span>;
    }
    const tooltipParts = [
      perf?.tps ? `TPS P50 ${tpsText} (${formatPerformanceSource(perf.tps.source)} · n=${perf.tps.n})` : null,
      perf?.ttft ? `TTFT P50 ${ttftText} (${formatPerformanceSource(perf.ttft.source)} · n=${perf.ttft.n})` : null,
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
        <span className={hasTtft ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-soft)]'}>
          {ttftText}
        </span>
      </span>
    );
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

  const renderSortHeader = (key: ModelSortKey, label: string, align: 'left' | 'right' = 'right', title?: string) => {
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
        onClick={() => handleColumnSort(key)}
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

  const renderPerformanceDetails = (model: ModelUsageSummary) => {
    const result = getPerformance(model);
    if (!result || result.groups.length === 0) {
      const status = performance?.status === 'loading' ? 'performanceLoading'
        : performance?.status === 'error' ? 'performanceError' : 'performanceUnavailable';
      return <span className="text-[var(--color-text-soft)]">{t(`workbench.${status}`)}</span>;
    }
    return (
      <div className="flex flex-wrap gap-x-6 gap-y-2 py-1">
        {result.groups.map((group, index) => (
          <div key={`${group.source}-${group.provider ?? ''}-${group.tier ?? ''}-${group.effort ?? ''}-${index}`} className="min-w-[220px] space-y-1">
            <div className="text-[var(--color-text-muted)]">
              {[group.source, group.provider, group.tier, group.effort, group.purpose].filter(Boolean).join(' · ')}
            </div>
            {(['tps', 'ttft'] as const).map((kind) => {
              const metric = group[kind];
              if (!metric) return null;
              return (
                <div key={kind} className="font-mono tabular-nums text-[var(--color-text-muted)]">
                  {kind === 'tps' ? t('workbench.performanceTps') : t('workbench.performanceTtft')}
                  {' · '}{formatMetric(metric, kind)}
                  {' · '}{t('workbench.performanceP90', { value: formatMetric(metric, kind, 'p90') })}
                  {' · '}{t('workbench.performanceObserved', { eligible: metric.n, observed: metric.observed })}
                  {' · '}{formatDefinition(metric.definition)}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  const renderPricingContent = (model: ModelUsageSummary) => {
    const isSlot = model.slotStatus === 'configured' || model.totalTokens === 0;
    const price = model.unitPricing;
    const label = t(price?.basis === 'published-base' ? 'workbench.pricingPublishedBaseLabel'
      : price?.basis === 'published' ? 'workbench.pricingPublishedLabel' : 'workbench.pricingSingleLineLabel');
    const usd = (value?: number) => value === undefined ? '—' : price?.basis
      ? '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 12 })
      : formatUsd(value);
    const pricingText = price
      ? [
          `${t('workbench.colInput')} ${usd(price.inputPerMillion)}`,
          `${t('workbench.colOutput')} ${usd(price.outputPerMillion)}`,
          `${t('workbench.colCacheRead')} ${usd(price.cacheReadPerMillion)}`,
          `${t('workbench.colCacheWrite')} ${price.cacheWriteTtlPerMillion
            ? t('workbench.pricingCacheWriteTtl', { five: usd(price.cacheWriteTtlPerMillion['5m']), hour: usd(price.cacheWriteTtlPerMillion['1h']) })
            : usd(price.cacheWritePerMillion)}`,
        ].join(' · ')
      : t('workbench.pricingUnavailable');

    return (
      <div className="flex h-[28px] flex-nowrap items-center justify-between gap-3 overflow-hidden">
        <span
          title={`${label}：${pricingText}`}
          className="min-w-0 truncate font-mono tabular-nums text-[var(--color-text-muted)]"
        >
          {label}：
          {price ? (
            <span className="text-[var(--color-text)]">{pricingText}</span>
          ) : (
            <span>{pricingText}</span>
          )}
        </span>

        {!isSingleDay && !isSlot && onInspectModelCache ? (
          <button
            type="button"
            onClick={() => onInspectModelCache(model.modelName)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-[var(--color-border)] bg-[var(--color-surface-card)] px-2.5 py-0.5 text-[0.7rem] font-medium text-[var(--color-text)] transition-colors hover:border-[var(--color-accent)]"
          >
            <IconLineChart className="size-3.5 text-[var(--color-accent)]" />
            <span>{t('workbench.focusCacheTrend')}</span>
          </button>
        ) : null}
      </div>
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
    const knownCostText = !costAvailable || isSlot || isExcluded
      ? '—'
      : formatKnownCost(model.cost, model.missingPricing);
    const displayCostText =
      hasUnstructured && costAvailable && !isExcluded
        ? knownCostText === '—'
          ? '?'
          : `~${knownCostText}`
        : knownCostText;
    const modelColor =
      modelColorMap.get(model.modelName) ?? 'var(--chart-other-1, #e05275)';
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
            onClick={() =>
              setExpandedModel((prev) =>
                prev === model.modelName ? null : model.modelName,
              )
            }
            className="flex w-full cursor-pointer items-center gap-2 text-left"
          >
            {isExpanded ? (
              <IconChevronDown className="size-3.5 shrink-0 text-[var(--color-text-muted)]" />
            ) : (
              <IconChevronRight className="size-3.5 shrink-0 text-[var(--color-text-soft)]" />
            )}
            <ProviderBadge provider={model.provider} />
            <span className="min-w-0 flex-1 truncate font-medium text-[var(--color-text)]">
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
                <div className="flex items-center gap-2.5 overflow-hidden">
                  <div
                    className={`h-2 shrink-0 overflow-hidden rounded-full bg-[var(--surface-recessed-bg,var(--color-row-bg))] transition-[width] duration-300 ease-out ${
                      performanceExpanded ? 'w-20 lg:w-24 xl:w-28' : 'w-44 lg:w-52 xl:w-60'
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
                  <span className="truncate font-mono text-[0.67rem] text-[var(--color-text-muted)]">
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

  const bodyContent = (
    <div className="dashboard-models-page-frame">
      {performanceExpanded && performance?.status !== 'ready' ? (
        <div role="status" className="px-2 py-1 text-[0.71rem] text-[var(--color-text-soft)]">
          {t(performance?.status === 'loading' ? 'workbench.performanceLoading'
            : performance?.status === 'error' ? 'workbench.performanceError'
              : 'workbench.performanceUnavailable')}
        </div>
      ) : null}
      <div
        onScroll={handleScrollReveal}
        className="dashboard-subtle-scrollbar min-h-0 flex-1 overflow-x-auto overflow-y-visible"
      >
        {visibleModels.length === 0 ? (
          <div className="flex h-[260px] flex-col items-center justify-center gap-2.5 text-[0.78rem] text-[var(--color-text-soft)]">
            <span>
              {hideLowVolume && !performanceExpanded && tableModels.length > 0
                ? t('workbench.curatedFilterEmpty')
                : t('workbench.noData')}
            </span>
            {hideLowVolume && !performanceExpanded && tableModels.length > 0 ? (
              <button
                type="button"
                onClick={toggleHideLowVolume}
                className="dashboard-expand-button cursor-pointer"
              >
                {t('workbench.curatedFilterShowAll', { count: tableModels.length })}
              </button>
            ) : null}
          </div>
        ) : (
          <table className="dashboard-data-table w-full min-w-[860px] table-fixed text-left text-[0.75rem]">
            <colgroup>
              <col className="w-[23%]" />
              <col className="w-[29.5%]" />
              <col className="w-[6.5%]" />
              <col className="w-[6%]" />
              <col className="w-[7%]" />
              <col className="w-[5.5%]" />
              <col className="w-[6%]" />
              <col className="w-[7.5%]" />
              <col className="w-[9%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-[var(--color-border-faint)] text-[0.73rem] font-medium text-[var(--color-text-soft)]">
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
                <th className="py-1.5 px-1.5 text-right font-medium">{renderSortHeader('input', t('workbench.colInput'))}</th>
                <th className="py-1.5 px-1.5 text-right font-medium">{renderSortHeader('output', t('workbench.colOutput'))}</th>
                <th className="py-1.5 px-1.5 text-right font-medium">{renderSortHeader('cacheRead', t('workbench.colCacheRead'))}</th>
                <th className="py-1.5 px-1.5 text-right font-medium">{renderSortHeader('cacheWrite', t('workbench.colCacheWrite'))}</th>
                <th className="py-1.5 px-1.5 text-right font-medium">{renderSortHeader('reasoning', t('workbench.colReasoning'))}</th>
                <th className="py-1.5 px-1.5 text-right font-medium">{renderSortHeader('cacheHit', t('workbench.colCacheHit'))}</th>
                <th className="py-1.5 pl-1.5 text-right font-medium">{renderSortHeader('cost', t('workbench.colCost'))}</th>
              </tr>
            </thead>
            <tbody>
              {visibleModels.map((model) => {
                const isExpanded = expandedModel === model.modelName;
                const modelPerf = performanceExpanded ? getPerformance(model) : undefined;
                return (
                  <Fragment key={model.modelName}>
                    {renderModelRow(model, isExpanded)}
                    {isExpanded ? (
                      <tr
                        key={`pricing-${model.modelName}`}
                        data-expanded-detail="true"
                        className="h-[40px]"
                      >
                        <td colSpan={9} className="space-y-1.5 px-4 py-1.5 text-[0.71rem]">
                          {renderPricingContent(model)}
                          {performanceExpanded && modelPerf && modelPerf.groups.length > 0 ? (
                            <div className="border-t border-[var(--color-border-faint)] pt-1.5">
                              {renderPerformanceDetails(model)}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="mt-2 flex shrink-0 items-center justify-between border-t border-[var(--color-border-faint)] pt-2 text-[0.72rem]">
        <span className="font-mono tabular-nums text-[var(--color-text-soft)]">
          {t('workbench.paginationSummary', { count: filteredModels.length })}
        </span>

        {totalPages > 1 ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={t('workbench.paginationPrev')}
              disabled={safePage <= 1}
              onClick={() => switchPage(safePage - 1)}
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
              onClick={() => switchPage(safePage + 1)}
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

  return (
    <section ref={sectionRef} className="dashboard-wb-stage dashboard-models-card relative p-4 sm:p-5">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-faint)] pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[0.95rem] font-semibold text-[var(--color-text)]">
            {t('workbench.modelsTitle')}
          </h2>
          {!performanceExpanded ? <div className="relative inline-flex">
            <ModelsCuratedFilterToggle
              hideLowVolume={hideLowVolume}
              onToggle={toggleHideLowVolume}
            />
            {showOuterHint ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute right-[48%] bottom-[calc(100%+5px)] z-20 flex items-start gap-1 select-none"
              >
                <span
                  className="mt-[9px] w-[84px] shrink-0 -rotate-[2deg] text-center text-[13px] leading-[1.35] font-medium italic text-balance text-[var(--color-text)] opacity-85"
                  style={{ fontFamily: "'Segoe Script', 'KaiTi', 'STKaiti', Georgia, serif" }}
                >
                  {hideLowVolume
                    ? t('workbench.curatedFilterHintOn')
                    : t('workbench.curatedFilterHintOff')}
                </span>
                <svg
                  viewBox="0 0 132 64"
                  className="h-[64px] w-[132px] shrink-0 overflow-visible text-[var(--color-text)] opacity-75"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M 126 61 C 114 14, 52 4, 6 26" />
                  <path d="M 10.2 15.8 L 5.6 26.2 L 16.5 27.8" />
                </svg>
              </div>
            ) : null}
          </div> : null}
        </div>

        {canShowPerformance ? (
          <div className="dashboard-wb-tabs">
            <button
              type="button"
              aria-pressed={performanceExpanded}
              onClick={togglePerformanceOpen}
              className="dashboard-wb-tab"
              data-active={performanceExpanded}
            >
              <IconLineChart className="size-3.5" />
              {t('workbench.sortPerformance')}
            </button>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 flex min-h-0 flex-1 flex-col">{bodyContent}</div>
    </section>
  );
}
