import type { OpsAlertItem } from './types';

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
  if (minutes < 1) {
    return locale === 'zh' ? '刚刚' : 'just now';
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

export function formatShortTime(iso: string | null | undefined, locale: 'zh' | 'en'): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '—';
  return new Date(parsed).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', {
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

const ALERT_TITLES: Record<string, { zh: string; en: string }> = {
  DATABASE_UNAVAILABLE: { zh: '数据库连接异常', en: 'Database unavailable' },
  DISK_SPACE_CRITICAL: { zh: '磁盘空间严重不足', en: 'Disk space critical' },
  DISK_SPACE_LOW: { zh: '磁盘余量偏低', en: 'Low disk space' },
  MEMORY_PRESSURE: { zh: '内存占用偏高', en: 'High memory usage' },
  HOST_TELEMETRY_STALE: { zh: '宿主机快照已过期', en: 'Host snapshot stale' },
  CONTAINER_NOT_RUNNING: { zh: '容器未运行', en: 'Container stopped' },
  CONTAINER_UNHEALTHY: { zh: '容器健康检查异常', en: 'Container unhealthy' },
  CONTAINER_OOM_KILLED: { zh: '容器发生内存溢出', en: 'Container OOM killed' },
  SERVICE_NOT_RUNNING: { zh: '宿主机服务未运行', en: 'Host service stopped' },
  LOCAL_BACKUP_OVERDUE: { zh: '本机备份超期', en: 'Local backup overdue' },
  OFFSITE_BACKUP_OVERDUE: { zh: '离机备份超期', en: 'Offsite backup overdue' },
  SYNC_PROXY_504: { zh: '同步反代出现 504', en: 'Sync proxy 504' },
  SNAPSHOT_LAG: { zh: '快照水位滞后', en: 'Snapshot lagging' },
  COLLECTION_ISOLATION_ACTIVE: { zh: '存在提交前隔离阻断', en: 'Pre-commit isolation active' },
};

export function formatAlertMessage(alert: OpsAlertItem, locale: 'zh' | 'en'): { title: string; detail: string } {
  const title = ALERT_TITLES[alert.code]?.[locale] ?? alert.code;
  if (locale !== 'zh') {
    return { title, detail: alert.detail };
  }
  const detail = alert.detail
    .replace(/^Last host sample (\d+)m ago$/, '最后采样 $1 分钟前')
    .replace(/^Free disk ([\d.]+%)$/, '剩余 $1')
    .replace(/^Memory usage ([\d.]+%)$/, '当前占用 $1')
    .replace(/^PostgreSQL readiness check failed$/, 'PostgreSQL 探活失败')
    .replace(/^(\d+) gateway timeout\(s\)$/, '近窗口 $1 次超时')
    .replace(/^Lagging (\d+) revision\(s\), (\d+)s$/, '落后 $1 个版本 · $2 秒')
    .replace(/^(\d+) session\(s\), (\d+) tokens blocked$/, '$1 条会话 · 阻断 $2 Tokens')
    .replace(/^(\d+)m ago$/, '$1 分钟前')
    .replace(/^Manifest missing$/, '未检出备份清单')
    .replace(/^Receipt missing$/, '未检出离机回执');
  return { title, detail };
}
