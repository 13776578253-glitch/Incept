'use client';

export type BadgeTone = 'emerald' | 'amber' | 'rose' | 'sky' | 'muted';

const TONE_STYLES: Record<BadgeTone, string> = {
  emerald:
    'border-[var(--badge-emerald-border)] bg-[var(--badge-emerald-bg)] text-[var(--badge-emerald-fg)]',
  amber:
    'border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] text-[var(--badge-amber-fg)]',
  rose:
    'border-[var(--badge-rose-border)] bg-[var(--badge-rose-bg)] text-[var(--badge-rose-fg)]',
  sky:
    'border-[var(--badge-sky-border)] bg-[var(--badge-sky-bg)] text-[var(--badge-sky-fg)]',
  muted:
    'border-[var(--color-border-subtle)] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]',
};

const DOT_STYLES: Record<BadgeTone, string> = {
  emerald: 'bg-[var(--badge-emerald-dot)]',
  amber: 'bg-[var(--badge-amber-dot)]',
  rose: 'bg-[var(--badge-rose-dot)]',
  sky: 'bg-[var(--badge-sky-dot)]',
  muted: 'bg-[var(--color-text-subtle)]',
};

export function StatusBadge({
  tone,
  label,
  dot = true,
}: {
  tone: BadgeTone;
  label: string;
  dot?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap ${TONE_STYLES[tone]}`}
    >
      {dot && <span aria-hidden="true" className={`size-1.5 rounded-full ${DOT_STYLES[tone]}`} />}
      <span>{label}</span>
    </span>
  );
}

export function statusTone(status: string): BadgeTone {
  switch (status) {
    case 'ok':
    case 'healthy':
    case 'ready':
    case 'running':
    case 'caught_up':
    case 'completed':
    case 'completed_no_change':
      return 'emerald';
    case 'warning':
    case 'degraded':
    case 'overdue':
    case 'stale':
    case 'lagging':
    case 'starting':
    case 'partial':
    case 'review_required':
    case 'dispatched':
    case 'queued':
      return 'amber';
    case 'critical':
    case 'alert':
    case 'missing':
    case 'unhealthy':
    case 'exited':
    case 'restarting':
    case 'dead':
    case 'unavailable':
    case 'failed':
    case 'expired':
    case 'offline':
      return 'rose';
    default:
      return 'muted';
  }
}

export function statusLabel(status: string, locale: 'zh' | 'en'): string {
  const labels: Record<string, { zh: string; en: string }> = {
    ok: { zh: '正常', en: 'OK' },
    healthy: { zh: '运行正常', en: 'Healthy' },
    degraded: { zh: '需要关注', en: 'Degraded' },
    critical: { zh: '存在告警', en: 'Critical' },
    ready: { zh: '就绪', en: 'Ready' },
    unavailable: { zh: '不可用', en: 'Unavailable' },
    warning: { zh: '预警', en: 'Warning' },
    alert: { zh: '告警', en: 'Alert' },
    overdue: { zh: '超期', en: 'Overdue' },
    stale: { zh: '已过期', en: 'Stale' },
    missing: { zh: '缺失', en: 'Missing' },
    unconfigured: { zh: '未配置', en: 'Unconfigured' },
    running: { zh: '运行中', en: 'Running' },
    exited: { zh: '已退出', en: 'Exited' },
    restarting: { zh: '重启中', en: 'Restarting' },
    unhealthy: { zh: '不健康', en: 'Unhealthy' },
    starting: { zh: '启动中', en: 'Starting' },
    none: { zh: '无健康检查', en: 'No check' },
    unknown: { zh: '未知', en: 'Unknown' },
    caught_up: { zh: '已追齐', en: 'Caught up' },
    lagging: { zh: '追赶中', en: 'Lagging' },
    completed: { zh: '已完成', en: 'Completed' },
    completed_no_change: { zh: '无变更', en: 'No change' },
    partial: { zh: '部分完成', en: 'Partial' },
    review_required: { zh: '待审阅', en: 'Review' },
    failed: { zh: '失败', en: 'Failed' },
    expired: { zh: '已超时', en: 'Expired' },
    offline: { zh: '设备离线', en: 'Offline' },
    cancelled: { zh: '已取消', en: 'Cancelled' },
    dispatched: { zh: '已派发', en: 'Dispatched' },
    queued: { zh: '排队中', en: 'Queued' },
  };
  return labels[status]?.[locale] ?? status;
}

export function MeterBar({ percent, tone }: { percent: number; tone: 'emerald' | 'amber' | 'rose' }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const barColor =
    tone === 'rose'
      ? 'bg-[var(--badge-rose-dot)]'
      : tone === 'amber'
        ? 'bg-[var(--badge-amber-dot)]'
        : 'bg-[var(--badge-emerald-dot)]';

  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-recessed-bg)]">
      <div
        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
