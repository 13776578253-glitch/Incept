'use client';

export type BadgeTone = 'accent' | 'ok' | 'warn' | 'danger' | 'muted';

const TONE_STYLES: Record<BadgeTone, string> = {
  accent:
    'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-text)]',
  ok:
    'border-[var(--callout-tip-border)] bg-[var(--callout-tip-bg)] text-[var(--callout-tip-accent)]',
  warn:
    'border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] text-[var(--callout-attention-accent)]',
  danger:
    'border-[var(--callout-warning-border)] bg-[var(--callout-warning-bg)] text-[var(--callout-warning-accent)]',
  muted:
    'border-[var(--color-border-faint)] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)]',
};

const DOT_STYLES: Record<BadgeTone, string> = {
  accent: 'bg-[var(--color-accent)]',
  ok: 'bg-[var(--callout-tip-accent)]',
  warn: 'bg-[var(--callout-attention-accent)]',
  danger: 'bg-[var(--callout-warning-accent)]',
  muted: 'bg-[var(--color-text-soft)]',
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
      return 'ok';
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
      return 'warn';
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
      return 'danger';
    default:
      return 'muted';
  }
}

export function statusTextClass(status: string): string {
  const tone = statusTone(status);
  if (tone === 'danger') return 'text-[var(--callout-warning-accent)]';
  if (tone === 'warn') return 'text-[var(--callout-attention-accent)]';
  return 'text-[var(--color-text-muted)]';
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

/**
 * Tactile hatched capacity bar that adapts to all 6 Incept theme presets,
 * all 7 accent colors (--color-accent-fill), and light/dark polarities.
 */
export function HatchedMeterBar({
  percent,
  severity = 'normal',
  label,
  size = 'md',
}: {
  percent: number;
  severity?: 'normal' | 'warn' | 'danger';
  label?: string;
  size?: 'sm' | 'md';
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const fillBg =
    severity === 'danger'
      ? 'color-mix(in oklab, var(--callout-warning-accent) 32%, var(--color-surface-card))'
      : severity === 'warn'
        ? 'color-mix(in oklab, var(--callout-attention-accent) 30%, var(--color-surface-card))'
        : 'var(--color-accent-fill)';
  const fillBorder =
    severity === 'danger'
      ? 'var(--callout-warning-border)'
      : severity === 'warn'
        ? 'var(--callout-attention-border)'
        : 'var(--color-accent-fill-border)';

  const heightClass = size === 'sm' ? 'h-5 rounded-[6px]' : 'h-6.5 rounded-[8px]';

  return (
    <div
      className={`relative w-full overflow-hidden border border-[var(--color-border-faint)] ${heightClass}`}
      style={{ background: 'var(--surface-hatched-bg)' }}
    >
      {clamped > 0 && (
        <div
          className="h-full rounded-[inherit] transition-all duration-300"
          style={{
            width: `${clamped}%`,
            background: fillBg,
            boxShadow: `inset 0 0 0 1px ${fillBorder}`,
          }}
        />
      )}
      {label && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center px-2 text-[11px] font-medium tabular-nums text-[var(--color-text)]">
          {label}
        </span>
      )}
    </div>
  );
}

/**
 * Multi-segment hatched bar (inspired by T3 Code usage segments) where each
 * segment represents a service/container or resource slot and adapts to the active accent.
 */
export function HatchedSegmentStrip({
  segments,
}: {
  segments: Array<{
    key: string;
    label: string;
    percent: number | null;
    severity?: 'normal' | 'warn' | 'danger';
    title?: string;
  }>;
}) {
  return (
    <div
      className="grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${Math.max(1, segments.length)}, minmax(0, 1fr))` }}
    >
      {segments.map((segment) => (
        <div key={segment.key} title={segment.title}>
          <HatchedMeterBar
            percent={segment.percent ?? 0}
            severity={segment.severity ?? 'normal'}
            label={segment.label}
            size="md"
          />
        </div>
      ))}
    </div>
  );
}
