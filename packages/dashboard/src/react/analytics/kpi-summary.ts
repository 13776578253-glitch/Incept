import type { DailyUsagePoint, TokenBreakdown } from '../../domain';
import { CHART_MUTED_COLOR, TOKEN_TYPE_COLORS } from '../model-colors';
import { resolveBreakdownTokens } from './time-buckets';

export type TokenComponentId =
  | 'input'
  | 'cacheRead'
  | 'cacheWrite'
  | 'output'
  | 'reasoning'
  | 'unstructured';

export type TokenComponentSlice = {
  id: TokenComponentId;
  tokens: number;
  share: number;
  color: string;
};

export type CalendarQuantileThresholds = {
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  hasData: boolean;
};

/**
 * Splits tokens into 5 strictly separate accounting buckets without merging cache writes into reasoning.
 */
export function deriveTokenComposition(totals: TokenBreakdown): TokenComponentSlice[] {
  const unstructured = Math.max(0, totals.unstructuredTokens ?? 0);
  const raw: Array<{ id: TokenComponentId; tokens: number; color: string }> = [
    {
      id: 'cacheRead',
      tokens: Math.max(0, totals.cacheReadTokens || 0),
      color: TOKEN_TYPE_COLORS.cacheRead,
    },
    { id: 'input', tokens: Math.max(0, totals.inputTokens || 0), color: TOKEN_TYPE_COLORS.input },
    {
      id: 'cacheWrite',
      tokens: Math.max(0, totals.cacheCreationTokens || 0),
      color: TOKEN_TYPE_COLORS.cacheWrite,
    },
    { id: 'output', tokens: Math.max(0, totals.outputTokens || 0), color: TOKEN_TYPE_COLORS.output },
    {
      id: 'reasoning',
      tokens: Math.max(0, totals.reasoningTokens || 0),
      color: TOKEN_TYPE_COLORS.reasoning,
    },
  ];
  if (unstructured > 0) {
    raw.push({ id: 'unstructured', tokens: unstructured, color: CHART_MUTED_COLOR });
  }

  const denominator = raw.reduce((sum, item) => sum + item.tokens, 0);
  return raw.map((item) => ({
    ...item,
    share: denominator > 0 ? item.tokens / denominator : 0,
  }));
}

/**
 * Splits non-cache-read net tokens (input, cacheWrite, output, reasoning) normalized over their own sum
 * so cache-dominated accounts can still inspect real net token composition clearly.
 */
export function deriveNetTokenComposition(totals: TokenBreakdown): TokenComponentSlice[] {
  const raw: ReadonlyArray<{ id: TokenComponentId; tokens: number; color: string }> = [
    { id: 'input', tokens: Math.max(0, totals.inputTokens || 0), color: TOKEN_TYPE_COLORS.input },
    {
      id: 'cacheWrite',
      tokens: Math.max(0, totals.cacheCreationTokens || 0),
      color: TOKEN_TYPE_COLORS.cacheWrite,
    },
    { id: 'output', tokens: Math.max(0, totals.outputTokens || 0), color: TOKEN_TYPE_COLORS.output },
    {
      id: 'reasoning',
      tokens: Math.max(0, totals.reasoningTokens || 0),
      color: TOKEN_TYPE_COLORS.reasoning,
    },
  ];

  const denominator = raw.reduce((sum, item) => sum + item.tokens, 0);
  return raw.map((item) => ({
    ...item,
    share: denominator > 0 ? item.tokens / denominator : 0,
  }));
}

function interpolateQuantile(sortedAsc: ReadonlyArray<number>, q: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const pos = (sortedAsc.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  const frac = pos - lo;
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

/**
 * Computes active-day quantile thresholds (P25 / P50 / P75 / P90) so a single extreme outlier day
 * does not flatten normal busy days down to the faintest calendar shade.
 */
export function computeCalendarQuantileThresholds(
  points: ReadonlyArray<Pick<DailyUsagePoint, 'totalTokens'>>,
): CalendarQuantileThresholds {
  const positives = points
    .map((p) => p.totalTokens || 0)
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  if (positives.length === 0) {
    return { p25: 0, p50: 0, p75: 0, p90: 0, hasData: false };
  }

  return {
    p25: interpolateQuantile(positives, 0.25),
    p50: interpolateQuantile(positives, 0.5),
    p75: interpolateQuantile(positives, 0.75),
    p90: interpolateQuantile(positives, 0.9),
    hasData: true,
  };
}

export function getCalendarIntensityLevel(
  tokens: number,
  thresholds: CalendarQuantileThresholds,
): { level: 0 | 1 | 2 | 3 | 4; isPeak: boolean } {
  if (!thresholds.hasData || !Number.isFinite(tokens) || tokens <= 0) {
    return { level: 0, isPeak: false };
  }
  const isPeak = tokens >= thresholds.p90;
  if (tokens <= thresholds.p25) return { level: 1, isPeak };
  if (tokens <= thresholds.p50) return { level: 2, isPeak };
  if (tokens <= thresholds.p75) return { level: 3, isPeak };
  return { level: 4, isPeak };
}

/**
 * Finds the historical natural day with highest positive token throughput (ranking by tokens, not cost).
 */
export function findPeakTokenDay(daily: ReadonlyArray<DailyUsagePoint>): DailyUsagePoint | null {
  let peak: DailyUsagePoint | null = null;
  for (const day of daily) {
    if (resolveBreakdownTokens(day) <= 0) continue;
    if (!peak || resolveBreakdownTokens(day) > resolveBreakdownTokens(peak)) {
      peak = day;
    }
  }
  return peak;
}
