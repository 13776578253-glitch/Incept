import type { RoadmapEntry, RoadmapLocale } from '../domain';

import type { RoadmapChrome } from './copy';
import { IconLink } from './icons';
import { RoadmapChip } from './roadmap-chip';

type RoadmapCardProps = {
  entry: RoadmapEntry;
  locale: RoadmapLocale;
  chrome: RoadmapChrome;
  onSelect?: (entry: RoadmapEntry) => void;
};

// 看板卡片：展示主语言标题、次语言副标题及标签元数据；不展示任何交互计数。
export function RoadmapCard({ entry, locale, chrome, onSelect }: RoadmapCardProps) {
  const secondary = locale === 'en' ? 'zh' : 'en';
  const links = entry.links ?? [];

  return (
    <article
      onClick={() => onSelect?.(entry)}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && onSelect) {
          event.preventDefault();
          onSelect(entry);
        }
      }}
      tabIndex={onSelect ? 0 : undefined}
      className={`flex flex-col gap-2 rounded-[var(--radius-md,10px)] border border-[var(--color-border)] bg-[var(--roadmap-entry-card-bg,var(--roadmap-card-bg,var(--color-bg)))] px-3.5 py-3 outline-none shadow-[var(--shadow-card-sm)] transition-all duration-[var(--duration-fast)] hover:-translate-y-0.5 hover:border-[var(--roadmap-card-hover-border,var(--color-accent-border,var(--color-border-hover)))] hover:bg-[var(--roadmap-entry-card-hover-bg,var(--roadmap-card-hover-bg,var(--roadmap-card-bg)))] hover:shadow-[var(--shadow-card-hover)] focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] md:gap-2.5 md:px-4 md:py-3.5 ${
        onSelect ? 'cursor-pointer' : ''
      }`}
    >
      <div className="space-y-0.5">
        <h3
          className="line-clamp-2 text-[length:var(--text-base)] font-semibold leading-[1.45] text-[var(--color-text)]"
          title={entry.title[locale]}
        >
          {entry.title[locale]}
        </h3>
        <p
          className="truncate text-[length:var(--text-xs)] leading-[1.4] text-[var(--roadmap-entry-secondary-fg,var(--color-text-muted))]"
          title={entry.title[secondary]}
        >
          {entry.title[secondary]}
        </p>
      </div>
      <p className="line-clamp-2 text-[length:var(--text-sm)] leading-[1.55] text-[var(--roadmap-entry-summary-fg,var(--color-text-muted))]">
        {entry.summary[locale]}
      </p>
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <RoadmapChip kind="type" entryType={entry.type} label={chrome.typeLabels[entry.type]} />
        <RoadmapChip
          kind="priority"
          priority={entry.priority}
          label={chrome.priorityLabels[entry.priority]}
        />
        {links.map((link) => (
          <a
            key={link.href}
            href={link.href}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-[var(--radius-sm,6px)] border border-[var(--roadmap-entry-chip-border,transparent)] bg-[var(--roadmap-entry-chip-bg,var(--roadmap-chip-bg))] px-2 py-0.5 text-[length:var(--text-2xs)] font-medium leading-4 text-[var(--roadmap-entry-meta-fg,var(--color-text-muted))] transition-colors hover:border-[var(--roadmap-border-hover,var(--color-text-soft))] hover:text-[var(--color-text)]"
          >
            <IconLink />
            {link.label[locale]}
          </a>
        ))}
      </div>
    </article>
  );
}

