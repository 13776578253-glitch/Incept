import type { RoadmapEntryPriority, RoadmapEntryType } from '../domain';

import { typeIcons } from './icons';

const neutralChip = {
  fg: 'var(--roadmap-entry-meta-fg, var(--color-text-muted))',
  bg: 'var(--roadmap-entry-chip-bg, var(--roadmap-chip-bg))',
  border: 'var(--roadmap-entry-chip-border, transparent)',
};

const priorityStyles: Record<
  RoadmapEntryPriority,
  { dot: string; fg: string; bg: string; border: string }
> = {
  high: {
    dot: 'var(--roadmap-priority-high-dot, #ef4444)',
    fg: 'var(--roadmap-priority-high-fg, #b91c1c)',
    bg: 'var(--roadmap-priority-high-bg, rgba(239, 68, 68, 0.08))',
    border: 'var(--roadmap-priority-high-border, rgba(239, 68, 68, 0.2))',
  },
  middle: {
    dot: 'var(--roadmap-priority-middle-dot, #6366f1)',
    ...neutralChip,
  },
  low: {
    dot: 'var(--roadmap-priority-low-dot, #3b82f6)',
    ...neutralChip,
  },
  none: {
    dot: 'var(--color-text-soft)',
    ...neutralChip,
  },
};

const typeStyles: Record<
  RoadmapEntryType,
  { icon: string; fg: string; bg: string; border: string }
> = {
  feature: {
    icon: 'var(--roadmap-type-feature-icon, #f59e0b)',
    ...neutralChip,
  },
  improvement: {
    icon: 'var(--roadmap-type-improvement-icon, #0ea5e9)',
    ...neutralChip,
  },
  maintenance: {
    icon: 'var(--roadmap-type-maintenance-icon, #6366f1)',
    ...neutralChip,
  },
};

type RoadmapChipProps =
  | { kind: 'type'; entryType?: RoadmapEntryType; label: string }
  | { kind: 'priority'; priority: RoadmapEntryPriority; label: string };

// pill 恒带文字标签：永不只用颜色编码（界面样式规格）。
export function RoadmapChip(props: RoadmapChipProps) {
  if (props.kind === 'type') {
    const entryType = props.entryType ?? 'feature';
    const style = typeStyles[entryType];
    const TypeIcon = typeIcons[entryType];

    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm,6px)] border px-2 py-0.5 text-[length:var(--text-xs)] font-medium leading-4 whitespace-nowrap"
        style={{
          color: style.fg,
          background: style.bg,
          borderColor: style.border,
        }}
      >
        <span aria-hidden="true" className="inline-flex shrink-0" style={{ color: style.icon }}>
          <TypeIcon />
        </span>
        {props.label}
      </span>
    );
  }

  const style = priorityStyles[props.priority];

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm,6px)] border px-2 py-0.5 text-[length:var(--text-xs)] font-medium leading-4 whitespace-nowrap"
      style={{
        color: style.fg,
        background: style.bg,
        borderColor: style.border,
      }}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: style.dot }}
      />
      {props.label}
    </span>
  );
}

