'use client';

import { useState } from 'react';

import type { RoadmapEntry, RoadmapLocale, RoadmapStatus } from '../domain';

import type { RoadmapChrome } from './copy';
import { statusColors, statusIcons } from './icons';
import { RoadmapCard } from './roadmap-card';

// 参考实测每列 limit 10 + Load more；列内按人定 order（调用方已排序）。
const LANE_PAGE = 10;

type RoadmapLaneProps = {
  status: RoadmapStatus;
  label: string;
  entries: RoadmapEntry[];
  locale: RoadmapLocale;
  chrome: RoadmapChrome;
  mobileVisible: boolean;
  onSelectEntry?: (entry: RoadmapEntry) => void;
};

export function RoadmapLane({
  status,
  label,
  entries,
  locale,
  chrome,
  mobileVisible,
  onSelectEntry,
}: RoadmapLaneProps) {
  const [visible, setVisible] = useState(LANE_PAGE);
  const shown = entries.slice(0, visible);
  const StatusIcon = statusIcons[status];
  const iconColor = statusColors[status];

  return (
    <section
      aria-label={label}
      className={`${mobileVisible ? 'flex' : 'hidden'} min-w-0 flex-col gap-2.5 border-0 bg-transparent p-0 md:flex md:gap-3 md:rounded-[var(--radius-card,14px)] md:border md:border-[var(--roadmap-lane-border,transparent)] md:bg-[var(--roadmap-lane-bg)] md:p-3 min-[1180px]:max-h-full min-[1180px]:min-h-0 min-[1180px]:self-stretch min-[1180px]:snap-start min-[1180px]:overflow-hidden`}
    >
      <header className="hidden shrink-0 items-center gap-2 border-b border-[var(--roadmap-divider,var(--color-border-divider))] px-1 pb-2.5 pt-0.5 md:flex">
        <span aria-hidden="true" className="inline-flex shrink-0" style={{ color: iconColor }}>
          <StatusIcon />
        </span>
        <h2 className="text-[length:var(--text-lg)] font-semibold tracking-[-0.01em] text-[var(--color-text)]">
          {label}
        </h2>
        <span className="text-[length:var(--text-xs)] font-medium text-[var(--roadmap-entry-meta-fg,var(--color-text-soft))] tabular-nums">
          {entries.length}
        </span>
      </header>
      {entries.length === 0 ? (
        <p className="rounded-[var(--radius-md,10px)] border border-dashed border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))]/40 px-3.5 py-4 text-[length:var(--text-sm)] leading-6 text-[var(--roadmap-entry-secondary-fg,var(--color-text-soft))]">
          {chrome.emptyLane[status]}
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5 pt-0.5 pb-1 min-[1180px]:min-h-0 min-[1180px]:flex-1 min-[1180px]:overflow-y-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {shown.map((entry) => (
            <li key={entry.key} className="list-none">
              <RoadmapCard
                entry={entry}
                locale={locale}
                chrome={chrome}
                onSelect={onSelectEntry}
              />
            </li>
          ))}
        </ul>
      )}
      {visible < entries.length && (
        <button
          type="button"
          onClick={() => setVisible((current) => current + LANE_PAGE)}
          className="shrink-0 rounded-[var(--radius-md,10px)] border border-[var(--color-border)] bg-[var(--roadmap-card-bg,var(--color-bg))] px-3.5 py-1.5 text-[length:var(--text-sm)] font-medium text-[var(--roadmap-entry-meta-fg,var(--color-text-muted))] transition-colors hover:bg-[var(--roadmap-card-hover-bg,var(--roadmap-lane-bg))] hover:text-[var(--color-text)]"
        >
          {chrome.loadMore}
        </button>
      )}
    </section>
  );
}

