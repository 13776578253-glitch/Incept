'use client';

import { useEffect, useRef, useState } from 'react';

import type { RoadmapLocale, RoadmapProject } from '../domain';

import type { RoadmapChrome } from './copy';
import { IconChevronDown, IconProjectTag } from './icons';

type RoadmapToolbarProps = {
  projects: readonly RoadmapProject[];
  currentProjectKey: string;
  locale: RoadmapLocale;
  chrome: RoadmapChrome;
  canEdit: boolean;
  hrefs: Record<string, string>;
  showProjectSelector?: boolean;
  // 空列新建入口：由宿主在“首个阶段列为空”时注入。
  onCreateEntry?: () => void;
  createEntryLabel?: string;
};

// 顶栏操作区：创建条目与切换项目。
export function RoadmapToolbar({
  projects,
  currentProjectKey,
  locale,
  chrome,
  canEdit,
  hrefs,
  showProjectSelector = true,
  onCreateEntry,
  createEntryLabel,
}: RoadmapToolbarProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const activeProjectName =
    projects.find((item) => item.key === currentProjectKey)?.name[locale] ??
    chrome.projectSelectLabel ??
    '';

  return (
    <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
      {canEdit && onCreateEntry && (
        <button
          type="button"
          onClick={onCreateEntry}
          aria-label={createEntryLabel ?? 'New entry'}
          title={createEntryLabel ?? 'New entry'}
          className="inline-flex size-[28px] shrink-0 items-center justify-center rounded-full border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))] text-[var(--color-text-muted)] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-colors hover:border-[var(--color-accent-border,var(--roadmap-border-hover))] hover:bg-[var(--roadmap-card-hover-bg,var(--roadmap-lane-bg))] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] sm:size-[30px]"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M7 2.75v8.5M2.75 7h8.5" />
          </svg>
        </button>
      )}

      {showProjectSelector && <div ref={containerRef} className="relative">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-card-bg,var(--roadmap-lane-bg))] px-2.5 py-1 text-[0.76rem] font-medium text-[var(--color-text)] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-colors hover:border-[var(--roadmap-border-hover,var(--color-text-soft))] hover:bg-[var(--roadmap-card-hover-bg,var(--roadmap-lane-bg))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] sm:px-3.5 sm:py-1.5 sm:text-[0.8rem]"
        >
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 text-[var(--color-accent)]"
          >
            <IconProjectTag />
          </span>
          <span>{activeProjectName}</span>
          <span
            aria-hidden="true"
            className={`inline-flex shrink-0 text-[var(--color-text-soft)] transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          >
            <IconChevronDown />
          </span>
        </button>

        {open && (
          <ul
            role="listbox"
            aria-label={chrome.projectSelectLabel}
            className="absolute right-0 z-20 mt-1.5 min-w-[168px] rounded-[10px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-popover-bg,var(--color-bg))] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
          >
            {projects.map((project) => {
              const selected = currentProjectKey === project.key;

              return (
                <li key={project.key} role="option" aria-selected={selected} className="list-none">
                  <a
                    href={hrefs[project.key]}
                    onClick={() => setOpen(false)}
                    className={`flex w-full items-center justify-between rounded-[6px] px-3 py-1.5 text-left text-[0.8rem] transition-colors ${
                      selected
                        ? 'bg-[var(--roadmap-chip-bg)] font-medium text-[var(--color-text)]'
                        : 'text-[var(--color-text-muted)] hover:bg-[var(--roadmap-chip-bg)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <span>{project.name[locale]}</span>
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full bg-[var(--color-accent)]"
                      />
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>}
    </div>
  );
}
