'use client';

import { useTranslations } from 'next-intl';
import type { DailyUsagePoint, TokenDashboardData } from '../../../domain';
import {
  buildModelLifecycles,
  findPeakTokenDay,
  resolveBreakdownTokens,
} from '../../analytics/derive-analytics';
import {
  cacheHitLogBarPercent,
  formatCompactTokens,
  formatKnownCost,
  formatPercent,
  formatReferenceUsd,
  referenceCoverageRatio,
} from '../../formatters';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import { IconActivity, IconCpu, IconLayers, IconWallet } from './workbench-icons';

type KpiStripProps = {
  data: TokenDashboardData;
  billingPreview?: BillingPreview;
  viewMode: 'range' | 'day';
  selectedDay: DailyUsagePoint | null;
};

const stripClass = 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4';
const cardClass =
  'flex min-w-0 flex-col justify-between gap-2.5 rounded-[13px] border border-[var(--color-border-card,var(--color-border))] bg-[var(--color-surface-card)] px-3.5 py-3 shadow-[var(--shadow-card-sm)]';

export function KpiStripPlaceholder() {
  return (
    <div aria-hidden="true" className={stripClass}>
      {[0, 1, 2, 3].map((index) => (
        <div
          key={index}
          className={`${cardClass} min-h-[96px] motion-safe:animate-pulse`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="h-2.5 w-16 rounded-full bg-[var(--color-row-bg)]" />
            <div className="h-2.5 w-10 rounded-full bg-[var(--color-row-bg)]" />
          </div>
          <div className="h-6 w-24 rounded bg-[var(--color-row-bg)]" />
          <div className="flex items-center justify-between gap-2">
            <div className="h-2.5 w-20 rounded-full bg-[var(--color-row-bg)]" />
            <div className="h-2.5 w-20 rounded-full bg-[var(--color-row-bg)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function KpiStrip({
  data,
  billingPreview,
  viewMode,
  selectedDay,
}: KpiStripProps) {
  const t = useTranslations('dashboard');
  const activeModels = buildModelLifecycles(data.daily, data.models);
  const measuredModels = data.models.filter(
    (m) => m.slotStatus !== 'configured' && m.totalTokens > 0,
  );
  const topModel = [...measuredModels].sort((a, b) => b.totalTokens - a.totalTokens)[0];
  const peakDay = findPeakTokenDay(data.daily);

  const windowDays = Math.max(1, data.dateRange.calendarDays ?? (data.dateRange.activeDays || 1));
  const windowDailyAvg = data.totals.totalTokens / windowDays;

  const isSingleDay = viewMode === 'day' && selectedDay !== null;

  const displayTokens = isSingleDay
    ? resolveBreakdownTokens(selectedDay)
    : data.totals.totalTokens;

  const dayPrompt = isSingleDay
    ? (selectedDay.inputTokens || 0) +
      (selectedDay.cacheReadTokens || 0) +
      (selectedDay.cacheCreationTokens || 0)
    : (data.totals.inputTokens || 0) +
      (data.totals.cacheReadTokens || 0) +
      (data.totals.cacheCreationTokens || 0);

  const displayCacheHit = isSingleDay
    ? dayPrompt > 0
      ? selectedDay.cacheReadTokens / dayPrompt
      : 0
    : data.totals.cacheHitRate;

  const displayOutputTokens = isSingleDay
    ? (selectedDay.outputTokens || 0) + (selectedDay.reasoningTokens || 0)
    : (data.totals.outputTokens || 0) + (data.totals.reasoningTokens || 0);

  const displayDayTopModel = isSingleDay
    ? [...selectedDay.modelBreakdowns].sort(
        (a, b) => resolveBreakdownTokens(b) - resolveBreakdownTokens(a),
      )[0]
    : null;

  const dayBillingPoint =
    isSingleDay && billingPreview?.status === 'ready'
      ? billingPreview.data.breakdown?.days.find((d) => d.day === selectedDay.date)
      : undefined;

  const unstructuredTokens = Math.max(
    0,
    isSingleDay ? (selectedDay.unstructuredTokens ?? 0) : (data.totals.unstructuredTokens ?? 0),
  );
  const unstructuredRuns = Math.max(
    0,
    isSingleDay ? (selectedDay.unstructuredRuns ?? 0) : (data.totals.unstructuredRuns ?? 0),
  );
  const hasUnstructured = unstructuredTokens > 0;
  const unstructuredTooltip = hasUnstructured
    ? t('workbench.unstructuredTooltip', {
        tokens: formatCompactTokens(unstructuredTokens),
        runs: unstructuredRuns,
      })
    : undefined;
  const withCostUncertain = (text: string) =>
    hasUnstructured ? (text === '—' ? '?' : `~${text}`) : text;

  const cacheHitDisplay =
    dayPrompt > 0
      ? `${hasUnstructured ? '~' : ''}${formatPercent(displayCacheHit)}`
      : hasUnstructured
        ? '?'
        : '—';
  const cacheHitPct = dayPrompt > 0 ? cacheHitLogBarPercent(displayCacheHit) : 0;

  const renderCostColumn = () => {
    if (isSingleDay && billingPreview) {
      if (billingPreview.status === 'loading' || billingPreview.status === 'unavailable') {
        return (
          <article className={cardClass}>
            <div className="flex items-center justify-between gap-2 text-[0.7rem]">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
                <IconWallet className="size-3.5 shrink-0" />
                <span className="truncate">{t('workbench.referenceCost')}</span>
              </span>
              <span className="shrink-0 font-mono text-[0.68rem] tabular-nums text-[var(--color-text-soft)]">
                {selectedDay.date}
              </span>
            </div>
            <p className="text-[0.8rem] leading-6 text-[var(--color-text-soft)]">
              {t(
                billingPreview.status === 'loading'
                  ? 'costs.reference.loading'
                  : 'costs.reference.unavailable',
              )}
            </p>
            <div className="flex items-center justify-between gap-2 text-[0.69rem] text-[var(--color-text-soft)]">
              <span>{t('workbench.singleDayTitle')}</span>
              <span className="font-mono tabular-nums">—</span>
            </div>
          </article>
        );
      }
      const valueText = dayBillingPoint
        ? formatReferenceUsd(
            dayBillingPoint.estimatedCostUsd,
            dayBillingPoint.estimatedTokens,
            false,
          )
        : '—';
      const cov = dayBillingPoint
        ? referenceCoverageRatio(
            dayBillingPoint.estimatedTokens,
            dayBillingPoint.unpricedTokens,
          )
        : null;
      return (
        <article className={cardClass}>
          <div className="flex items-center justify-between gap-2 text-[0.7rem]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
              <IconWallet className="size-3.5 shrink-0" />
              <span className="truncate">{t('workbench.referenceCost')}</span>
            </span>
            <span className="shrink-0 text-[0.68rem] text-[var(--color-text-soft)]">
              {t('costs.reference.reviewedBadge')}
            </span>
          </div>
          <p
            title={unstructuredTooltip}
            className="font-mono text-[1.28rem] font-semibold leading-6 tracking-tight tabular-nums text-[var(--color-text)]"
          >
            {withCostUncertain(valueText)}
          </p>
          <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
            <span className="truncate">
              {cov !== null
                ? t('costs.reference.coverage', { coverage: formatPercent(cov, 0) })
                : selectedDay.date}
            </span>
            <span className="shrink-0 font-mono">{selectedDay.date.slice(5)}</span>
          </div>
        </article>
      );
    }

    if (billingPreview) {
      if (billingPreview.status === 'loading' || billingPreview.status !== 'ready') {
        return (
          <article className={cardClass}>
            <div className="flex items-center justify-between gap-2 text-[0.7rem]">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
                <IconWallet className="size-3.5 shrink-0" />
                <span className="truncate">{t('workbench.referenceCost')}</span>
              </span>
            </div>
            <p className="text-[0.8rem] leading-6 text-[var(--color-text-soft)]">
              {t(
                billingPreview.status === 'loading'
                  ? 'costs.reference.loading'
                  : 'costs.reference.unavailable',
              )}
            </p>
            <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
              <span>{t('workbench.activeDaysSessions', { days: data.dateRange.activeDays, sessions: data.totals.sessionCount })}</span>
            </div>
          </article>
        );
      }
      const billing = billingPreview.data;
      const cov = referenceCoverageRatio(billing.estimatedTokens, billing.unpricedTokens);
      const isCatchingUp =
        billing.liveRevision !== undefined && billing.liveRevision !== billing.revision;

      return (
        <article className={cardClass}>
          <div className="flex items-center justify-between gap-2 text-[0.7rem]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
              <IconWallet className="size-3.5 shrink-0" />
              <span className="truncate">{t('workbench.referenceCost')}</span>
            </span>
            <span className="shrink-0 text-[0.68rem] text-[var(--color-text-soft)]">
              {t('costs.reference.reviewedBadge')}
            </span>
          </div>
          <p
            title={unstructuredTooltip}
            className="font-mono text-[1.28rem] font-semibold leading-6 tracking-tight tabular-nums text-[var(--color-text)]"
          >
            {withCostUncertain(formatReferenceUsd(billing.estimatedCostUsd, billing.estimatedTokens, false))}
          </p>
          <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
            <span className="truncate">
              {cov !== null
                ? t('costs.reference.coverage', { coverage: formatPercent(cov, 0) })
                : t('costs.reference.notApplicable')}
            </span>
            <span className="shrink-0 truncate font-mono">
              {isCatchingUp
                ? t('costs.reference.catchingUp', {
                    revision: billing.revision,
                    liveRevision: billing.liveRevision ?? billing.revision,
                  })
                : t('workbench.activeDaysSessions', {
                    days: data.dateRange.activeDays,
                    sessions: data.totals.sessionCount,
                  })}
            </span>
          </div>
        </article>
      );
    }

    const usageCost = isSingleDay ? selectedDay.cost : data.totals.cost;
    const hasCost = usageCost > 0;
    if (hasCost) {
      const dayActiveModels = isSingleDay
        ? selectedDay.modelBreakdowns.filter((b) => resolveBreakdownTokens(b) > 0).length
        : 0;
      return (
        <article className={cardClass}>
          <div className="flex items-center justify-between gap-2 text-[0.7rem]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
              <IconWallet className="size-3.5 shrink-0" />
              <span className="truncate">{t('workbench.referenceCost')}</span>
            </span>
            <span className="shrink-0 font-mono text-[0.68rem] tabular-nums text-[var(--color-text-soft)]">
              {isSingleDay ? selectedDay.date.slice(5) : `${data.dateRange.activeDays}d`}
            </span>
          </div>
          <p
            title={unstructuredTooltip}
            className="font-mono text-[1.28rem] font-semibold leading-6 tracking-tight tabular-nums text-[var(--color-text)]"
          >
            {withCostUncertain(
              formatKnownCost(usageCost, isSingleDay ? selectedDay.missingPricing : data.totals.missingPricing),
            )}
          </p>
          <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
            {isSingleDay ? (
              <>
                <span className="truncate">{formatCompactTokens(displayTokens)}</span>
                <span className="shrink-0">{t('workbench.activeModelsCount', { count: dayActiveModels })}</span>
              </>
            ) : (
              <>
                <span className="truncate">
                  {t('workbench.activeDaysSessions', {
                    days: data.dateRange.activeDays,
                    sessions: data.totals.sessionCount,
                  })}
                </span>
                <span className="shrink-0 font-mono">
                  {data.dateRange.activeDays > 0
                    ? `${formatKnownCost(usageCost / data.dateRange.activeDays, false)}/d`
                    : '—'}
                </span>
              </>
            )}
          </div>
        </article>
      );
    }

    return (
      <article className={cardClass}>
        <div className="flex items-center justify-between gap-2 text-[0.7rem]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
            <IconWallet className="size-3.5 shrink-0" />
            <span className="truncate">{t('workbench.activeOverview')}</span>
          </span>
        </div>
        <p className="font-mono text-[1.28rem] font-semibold leading-6 tracking-tight tabular-nums text-[var(--color-text)]">
          {data.dateRange.activeDays}d
        </p>
        <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
          <span className="truncate">
            {t('workbench.activeDaysSessions', {
              days: data.dateRange.activeDays,
              sessions: data.totals.sessionCount,
            })}
          </span>
        </div>
      </article>
    );
  };

  const leadModelName = isSingleDay
    ? displayDayTopModel?.modelName ?? t('workbench.noActiveModel')
    : topModel?.displayName || topModel?.modelName || t('workbench.noActiveModel');
  const leadModelTokens = isSingleDay
    ? displayDayTopModel
      ? formatCompactTokens(resolveBreakdownTokens(displayDayTopModel))
      : '—'
    : topModel
      ? formatCompactTokens(topModel.totalTokens)
      : '—';
  const leadModelShare = isSingleDay
    ? displayDayTopModel && displayTokens > 0
      ? t('workbench.topShare', {
          share: formatPercent(resolveBreakdownTokens(displayDayTopModel) / displayTokens),
        })
      : t('workbench.noData')
    : topModel
      ? t('workbench.topShare', { share: formatPercent(topModel.shareOfTokens) })
      : t('workbench.noData');

  return (
    <section aria-label={t('overview.title')} className={stripClass}>
      {/* Card 1: Throughput */}
      <article className={cardClass}>
        <div className="flex items-center justify-between gap-2 text-[0.7rem]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
            <IconActivity className="size-3.5 shrink-0" />
            <span className="truncate">{t('workbench.totalThroughput')}</span>
          </span>
          <span className="shrink-0 font-mono text-[0.68rem] tabular-nums text-[var(--color-text-soft)]">
            {isSingleDay ? selectedDay.date : `${data.dateRange.activeDays}d`}
          </span>
        </div>
        <p
          title={unstructuredTooltip}
          className="font-mono text-[1.28rem] font-semibold leading-6 tracking-tight tabular-nums text-[var(--color-text)]"
        >
          {formatCompactTokens(displayTokens)}
        </p>
        <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
          {isSingleDay ? (
            <>
              <span className="truncate">{t('workbench.dayVsAvg')}</span>
              <span className="shrink-0 font-mono">
                {windowDailyAvg > 0 ? `${((displayTokens / windowDailyAvg) * 100).toFixed(0)}%` : '—'}
              </span>
            </>
          ) : (
            <>
              <span className="truncate">
                {t('workbench.dailyAvg', { value: formatCompactTokens(windowDailyAvg) })}
              </span>
              {peakDay ? (
                <span className="shrink-0 font-mono">
                  {t('workbench.peakDay', {
                    date: peakDay.date.slice(5),
                    value: formatCompactTokens(resolveBreakdownTokens(peakDay)),
                  })}
                </span>
              ) : null}
            </>
          )}
        </div>
      </article>

      {/* Card 2: Weighted Cache Efficiency (Operations-style hatched meter bar) */}
      <article className={cardClass}>
        <div className="flex items-center justify-between gap-2 text-[0.7rem]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
            <IconLayers className="size-3.5 shrink-0" />
            <span className="truncate">{t('workbench.weightedCacheHit')}</span>
          </span>
          <span
            title={unstructuredTooltip}
            className="shrink-0 font-mono text-[0.78rem] font-semibold tabular-nums text-[var(--color-text)]"
          >
            {cacheHitDisplay}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t('workbench.weightedCacheHit')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(cacheHitPct)}
          aria-valuetext={cacheHitDisplay}
          title={
            unstructuredTooltip
              ? `${unstructuredTooltip} · Log scale (90%=63%, 97.5%=100%)`
              : 'Log scale · 90% = 63% · 97.5% = 100%'
          }
          className="grid w-full grid-cols-4 gap-1"
        >
          {[0, 1, 2, 3].map((index) => {
            const segFill = Math.max(0, Math.min(100, ((cacheHitPct - index * 25) / 25) * 100));
            const isFull = segFill >= 99.5;
            const isPartial = segFill > 0 && !isFull;
            const accentEdge =
              'var(--color-accent-fill-border, color-mix(in oklab, var(--color-accent) 36%, transparent))';

            return (
              <div
                key={index}
                data-cache-segment={index}
                data-state={isFull ? 'full' : isPartial ? 'partial' : 'empty'}
                className="dashboard-perf-track relative h-[18px] overflow-hidden rounded-[4px] border"
                style={{
                  borderColor: isFull ? accentEdge : 'var(--color-border-faint)',
                }}
              >
                {segFill > 0 ? (
                  <div
                    className={`h-full transition-[width] duration-500 ease-out motion-reduce:transition-none ${
                      isPartial ? 'rounded-none' : ''
                    }`}
                    style={{
                      width: `${isFull ? 100 : segFill}%`,
                      background:
                        'var(--color-accent-fill, color-mix(in oklab, var(--color-accent) 18%, var(--color-surface-card)))',
                      ...(isPartial ? { borderRight: `1px solid ${accentEdge}` } : {}),
                    }}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <div
          title={unstructuredTooltip}
          className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]"
        >
          <span className="truncate">
            {t('workbench.cacheReadSub', {
              value: `${hasUnstructured ? '~' : ''}${formatCompactTokens(
                isSingleDay ? selectedDay.cacheReadTokens || 0 : data.totals.cacheReadTokens || 0,
              )}`,
            })}
          </span>
          <span className="shrink-0 font-mono">
            {t('workbench.outputSub', {
              value: `${hasUnstructured ? '~' : ''}${formatCompactTokens(displayOutputTokens)}`,
            })}
          </span>
        </div>
      </article>

      {/* Card 3: Lead Model */}
      <article className={cardClass}>
        <div className="flex items-center justify-between gap-2 text-[0.7rem]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-muted)]">
            <IconCpu className="size-3.5 shrink-0" />
            <span className="truncate">{t('workbench.topModel')}</span>
          </span>
          <span className="shrink-0 font-mono text-[0.68rem] tabular-nums text-[var(--color-text-soft)]">
            {t('workbench.activeModelsCount', {
              count: isSingleDay
                ? selectedDay.modelBreakdowns.filter((m) => resolveBreakdownTokens(m) > 0).length
                : activeModels.length,
            })}
          </span>
        </div>
        <p
          className="truncate text-[1.12rem] font-semibold leading-6 tracking-tight text-[var(--color-text)]"
          title={leadModelName}
        >
          {leadModelName}
        </p>
        <div className="flex items-center justify-between gap-2 text-[0.69rem] tabular-nums text-[var(--color-text-soft)]">
          <span className="truncate font-mono">{leadModelTokens}</span>
          <span className="shrink-0">{leadModelShare}</span>
        </div>
      </article>

      {/* Card 4: Reference Cost */}
      {renderCostColumn()}
    </section>
  );
}
