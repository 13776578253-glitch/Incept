'use client';

import { useTranslations } from 'next-intl';
import type { ModelUsageSummary } from '../../../domain';
import type { MetricSummary, ModelPerformance, PerformanceView } from '../../../performance/types';
import { formatUsd } from '../../formatters';
import { IconLineChart } from './workbench-icons';

export function formatPerformanceMetricSummary(
  metric: MetricSummary | null | undefined,
  kind: 'tps' | 'ttft',
  percentile: 'p50' | 'p90' = 'p50',
): string {
  const value = metric?.[percentile];
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (kind === 'tps') return `${value.toFixed(1)} tok/s`;
  return value < 1000
    ? `${value.toFixed(0)} ms`
    : `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)} s`;
}

export function formatPerformanceSourceName(source: string | undefined): string {
  switch (source) {
    case 'antigravity':
      return 'Antigravity';
    case 'kimiCode':
      return 'Kimi Code';
    case 'deepseekHarness':
      return 'DeepSeek Harness';
    case 'zcode':
      return 'ZCode';
    default:
      return source ?? '—';
  }
}

type ModelDetailRowProps = {
  model: ModelUsageSummary;
  isSingleDay: boolean;
  performanceExpanded: boolean;
  performance?: PerformanceView;
  modelPerformance?: ModelPerformance;
  onInspectModelCache?: (modelName: string) => void;
};

export function ModelDetailRow({
  model,
  isSingleDay,
  performanceExpanded,
  performance,
  modelPerformance,
  onInspectModelCache,
}: ModelDetailRowProps) {
  const t = useTranslations('dashboard');
  const isSlot = model.slotStatus === 'configured' || model.totalTokens === 0;
  const price = model.unitPricing;
  const label = t(
    price?.basis === 'published-base'
      ? 'workbench.pricingPublishedBaseLabel'
      : price?.basis === 'published'
        ? 'workbench.pricingPublishedLabel'
        : 'workbench.pricingSingleLineLabel',
  );
  const usd = (value?: number) =>
    value === undefined
      ? '—'
      : price?.basis
        ? '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 12 })
        : formatUsd(value);
  const pricingText = price
    ? [
        `${t('workbench.colInput')} ${usd(price.inputPerMillion)}`,
        `${t('workbench.colOutput')} ${usd(price.outputPerMillion)}`,
        `${t('workbench.colCacheRead')} ${usd(price.cacheReadPerMillion)}`,
        `${t('workbench.colCacheWrite')} ${
          price.cacheWriteTtlPerMillion
            ? t('workbench.pricingCacheWriteTtl', {
                five: usd(price.cacheWriteTtlPerMillion['5m']),
                hour: usd(price.cacheWriteTtlPerMillion['1h']),
              })
            : usd(price.cacheWritePerMillion)
        }`,
      ].join(' · ')
    : t('workbench.pricingUnavailable');

  const formatDefinition = (definition: string) => {
    switch (definition) {
      case 'antigravity_source_first_output':
        return t('workbench.performanceDefAntigravity');
      case 'kimi_client_send_first_part':
        return t('workbench.performanceDefKimiTtft');
      case 'kimi_send_to_decode_end_effective':
        return t('workbench.performanceDefKimiTps');
      case 'deepseek_step_first_content':
        return t('workbench.performanceDefDeepseek');
      case 'zcode_native_first_token':
        return t('workbench.performanceDefZcodeTtft');
      case 'zcode_attempt_effective':
        return t('workbench.performanceDefZcodeTps');
      default:
        return definition;
    }
  };

  const renderPerformanceDetails = () => {
    if (!modelPerformance || modelPerformance.groups.length === 0) {
      const status =
        performance?.status === 'loading'
          ? 'performanceLoading'
          : performance?.status === 'error'
            ? 'performanceError'
            : 'performanceUnavailable';
      return <span className="text-[var(--color-text-soft)]">{t(`workbench.${status}`)}</span>;
    }

    return (
      <div className="flex flex-wrap gap-x-6 gap-y-2 py-1">
        {modelPerformance.groups.map((group, index) => (
          <div
            key={`${group.source}-${group.provider ?? ''}-${group.tier ?? ''}-${group.effort ?? ''}-${index}`}
            className="min-w-[220px] space-y-1"
          >
            <div className="text-[var(--color-text-muted)]">
              {[group.source, group.provider, group.tier, group.effort, group.purpose]
                .filter(Boolean)
                .join(' · ')}
            </div>
            {(['tps', 'ttft'] as const).map((kind) => {
              const metric = group[kind];
              if (!metric) return null;
              return (
                <div
                  key={kind}
                  className="font-mono tabular-nums text-[var(--color-text-muted)]"
                >
                  {kind === 'tps' ? t('workbench.performanceTps') : t('workbench.performanceTtft')}
                  {' · '}
                  {formatPerformanceMetricSummary(metric, kind)}
                  {' · '}
                  {t('workbench.performanceP90', {
                    value: formatPerformanceMetricSummary(metric, kind, 'p90'),
                  })}
                  {' · '}
                  {t('workbench.performanceObserved', {
                    eligible: metric.n,
                    observed: metric.observed,
                  })}
                  {' · '}
                  {formatDefinition(metric.definition)}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  return (
    <tr data-expanded-detail="true" className="h-[40px]">
      <td colSpan={9} className="space-y-1.5 px-4 py-1.5 text-[0.71rem]">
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

        {performanceExpanded && modelPerformance && modelPerformance.groups.length > 0 ? (
          <div className="border-t border-[var(--color-border-faint)] pt-1.5">
            {renderPerformanceDetails()}
          </div>
        ) : null}
      </td>
    </tr>
  );
}
