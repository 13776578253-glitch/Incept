import { dashboardDate } from '../domain';

export function formatCompactTokens(value: number): string {
  if(value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)}B`;
  }
  if(value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if(value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return value.toLocaleString('en-US');
}

export function formatFullNumber(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatUsd(value: number, digits = 2): string {
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return `$${formatted}`;
}

export function formatReferenceUsd(estimatedCostUsd: string, estimatedTokens: number, withCurrency = false): string {
  if (estimatedTokens <= 0) return '—';
  const value = Number(estimatedCostUsd);
  if (!Number.isFinite(value)) return '—';
  const suffix = withCurrency ? ' USD' : '';
  if (value > 0 && value < 0.01) return `<$0.01${suffix}`;
  return `${formatUsd(value)}${suffix}`;
}

export function referenceCoverageRatio(estimatedTokens: number, unpricedTokens: number): number | null {
  const eligible = estimatedTokens + unpricedTokens;
  return eligible > 0 ? estimatedTokens / eligible : null;
}

export function formatPercent(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

const CACHE_HIT_LOG_DENOMINATOR = 1.6;
const CACHE_HIT_LOG_FULL_RATIO = 1 - 10 ** -CACHE_HIT_LOG_DENOMINATOR;

/**
 * Maps a cache hit rate ratio (0..1) onto a continuous logarithmic miss-reduction bar percentage (0..100).
 * Uses a gentler denominator of 1.6 (full at ~97.5%): 50% -> 18.8%, 75% -> 37.6%, 85% -> 51.5%, 90% -> 62.5%, 95% -> 81.3%, 97.5%+ -> 100%.
 */
export function cacheHitLogBarPercent(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= CACHE_HIT_LOG_FULL_RATIO) return 100;
  const clamped = Math.max(0, Math.min(CACHE_HIT_LOG_FULL_RATIO, ratio));
  return Math.max(0, Math.min(100, (-Math.log10(1 - clamped) / CACHE_HIT_LOG_DENOMINATOR) * 100));
}

export function formatShortDate(isoOrDate: string): string {
  if(!isoOrDate) return '—';
  if(isoOrDate.length === 10) return isoOrDate.slice(5);
  const timestamp = Date.parse(isoOrDate);
  return Number.isFinite(timestamp) ? dashboardDate(timestamp) : '—';
}

export function formatDateTimeShort(iso: string): string {
  if(!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

export function formatDuration(minutes: number): string {
  if(minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function formatKnownCost(cost: number, missingPricing?: boolean): string {
  return missingPricing ? (cost > 0 ? formatUsd(cost) + ' + ?' : '—') : formatUsd(cost);
}
