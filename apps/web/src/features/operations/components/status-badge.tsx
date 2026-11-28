'use client';

type BadgeTone = 'emerald' | 'amber' | 'rose' | 'sky' | 'indigo' | 'muted';

const TONE_STYLES: Record<BadgeTone, string> = {
  emerald:
    'border-[var(--badge-emerald-border)] bg-[var(--badge-emerald-bg)] text-[var(--badge-emerald-fg)]',
  amber:
    'border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] text-[var(--badge-amber-fg)]',
  rose:
    'border-[var(--badge-rose-border)] bg-[var(--badge-rose-bg)] text-[var(--badge-rose-fg)]',
  sky:
    'border-[var(--badge-sky-border)] bg-[var(--badge-sky-bg)] text-[var(--badge-sky-fg)]',
  indigo:
    'border-[var(--badge-indigo-border)] bg-[var(--badge-indigo-bg)] text-[var(--badge-indigo-fg)]',
  muted:
    'border-[var(--color-border-subtle)] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]',
};

const DOT_STYLES: Record<BadgeTone, string> = {
  emerald: 'bg-[var(--badge-emerald-dot)]',
  amber: 'bg-[var(--badge-amber-dot)]',
  rose: 'bg-[var(--badge-rose-dot)]',
  sky: 'bg-[var(--badge-sky-dot)]',
  indigo: 'bg-[var(--badge-indigo-dot)]',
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
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap ${TONE_STYLES[tone]}`}
    >
      {dot && <span aria-hidden="true" className={`size-1.5 rounded-full ${DOT_STYLES[tone]}`} />}
      <span>{label}</span>
    </span>
  );
}

export function probeTone(status: string): BadgeTone {
  switch (status) {
    case 'ok':
    case 'healthy':
    case 'ready':
    case 'completed':
    case 'completed_no_change':
      return 'emerald';
    case 'warning':
    case 'degraded':
    case 'overdue':
    case 'stale':
    case 'partial':
    case 'review_required':
    case 'running':
    case 'dispatched':
    case 'queued':
      return 'amber';
    case 'critical':
    case 'alert':
    case 'missing':
    case 'unavailable':
    case 'failed':
    case 'expired':
    case 'offline':
      return 'rose';
    default:
      return 'muted';
  }
}

export function probeLabel(status: string, locale: 'zh' | 'en'): string {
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
    stale: { zh: '陈旧', en: 'Stale' },
    missing: { zh: '缺失', en: 'Missing' },
    unconfigured: { zh: '未配置', en: 'Unconfigured' },
    completed: { zh: '已完成', en: 'Completed' },
    completed_no_change: { zh: '无变更', en: 'No change' },
    partial: { zh: '部分完成', en: 'Partial' },
    review_required: { zh: '待审阅', en: 'Review' },
    failed: { zh: '失败', en: 'Failed' },
    expired: { zh: '已超时', en: 'Expired' },
    offline: { zh: '设备离线', en: 'Offline' },
    cancelled: { zh: '已取消', en: 'Cancelled' },
    running: { zh: '运行中', en: 'Running' },
    dispatched: { zh: '已派发', en: 'Dispatched' },
    queued: { zh: '排队中', en: 'Queued' },
  };
  return labels[status]?.[locale] ?? status;
}
