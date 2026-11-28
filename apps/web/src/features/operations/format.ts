import type { QuotaResetCycle, QuotaResetKind } from './types';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIndex]}`;
}

export function formatDurationSeconds(seconds: number | null | undefined, locale: 'zh' | 'en'): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) {
    return locale === 'zh' ? `${days}天 ${hours}小时` : `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return locale === 'zh' ? `${hours}小时 ${minutes}分` : `${hours}h ${minutes}m`;
  }
  return locale === 'zh' ? `${minutes}分钟` : `${minutes}m`;
}

export function formatAgeMinutes(minutes: number | null | undefined, locale: 'zh' | 'en'): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  if (minutes < 60) {
    return locale === 'zh' ? `${minutes} 分钟前` : `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours < 48) {
    return locale === 'zh' ? `${hours} 小时 ${rem} 分前` : `${hours}h ${rem}m ago`;
  }
  const days = Math.floor(hours / 24);
  return locale === 'zh' ? `${days} 天前` : `${days}d ago`;
}

export function formatCountdown(
  targetIso: string | null | undefined,
  nowMs: number,
  locale: 'zh' | 'en',
): { label: string; isDue: boolean } {
  if (!targetIso) {
    return { label: locale === 'zh' ? '手动周期' : 'Manual cycle', isDue: false };
  }
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) {
    return { label: '—', isDue: false };
  }
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    const pastMin = Math.floor(Math.abs(diffMs) / 60_000);
    if (pastMin < 60) {
      return {
        label: locale === 'zh' ? `已到重置点 (${pastMin}分前)` : `Due (${pastMin}m ago)`,
        isDue: true,
      };
    }
    const pastHours = Math.floor(pastMin / 60);
    return {
      label: locale === 'zh' ? `已过重置点 (${pastHours}小时前)` : `Past due (${pastHours}h ago)`,
      isDue: true,
    };
  }
  const totalMin = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) {
    return {
      label: locale === 'zh' ? `${days}天 ${hours}小时后重置` : `Resets in ${days}d ${hours}h`,
      isDue: false,
    };
  }
  if (hours > 0) {
    return {
      label: locale === 'zh' ? `${hours}小时 ${mins}分后重置` : `Resets in ${hours}h ${mins}m`,
      isDue: false,
    };
  }
  return {
    label: locale === 'zh' ? `${mins} 分钟后重置` : `Resets in ${mins}m`,
    isDue: false,
  };
}

export function formatDateTime(iso: string | null | undefined, locale: 'zh' | 'en'): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '—';
  return new Date(parsed).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toLocaleString('en-US');
}

export function formatUsd(raw: string | null | undefined): string {
  if (!raw) return '—';
  const num = Number(raw);
  if (!Number.isFinite(num)) return `$${raw}`;
  return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function toDateTimeLocalInput(iso: string): string {
  const date = new Date(Date.parse(iso));
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getCycleLabel(cycle: QuotaResetCycle, locale: 'zh' | 'en'): string {
  const map: Record<QuotaResetCycle, { zh: string; en: string }> = {
    rolling_5h: { zh: '5h 滚动', en: '5h rolling' },
    daily: { zh: '每日', en: 'Daily' },
    weekly: { zh: '每周', en: 'Weekly' },
    monthly: { zh: '每月', en: 'Monthly' },
    manual: { zh: '手动', en: 'Manual' },
  };
  return map[cycle][locale];
}

export function getKindLabel(kind: QuotaResetKind, locale: 'zh' | 'en'): string {
  const map: Record<QuotaResetKind, { zh: string; en: string }> = {
    reset: { zh: '额度重置', en: 'Reset' },
    exhausted: { zh: '触顶耗尽', en: 'Exhausted' },
    topup: { zh: '补充额度', en: 'Top-up' },
    window_start: { zh: '窗口开启', en: 'Window start' },
  };
  return map[kind][locale];
}
