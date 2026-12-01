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

/**
 * Maps a cache hit rate ratio (0..1) onto a logarithmic miss-reduction bar percentage (0..100).
 * Every 10x reduction in cache misses occupies half the bar: 90% -> 50%, 95% -> 65%, 97% -> 76%, 99% -> 100%.
 */
export function cacheHitLogBarPercent(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= 0.99) return 100;
  const clamped = Math.max(0, Math.min(0.99, ratio));
  return Math.max(0, Math.min(100, (-Math.log10(1 - clamped) / 2) * 100));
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
