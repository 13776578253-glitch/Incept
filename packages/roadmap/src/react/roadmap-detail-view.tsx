'use client';

import type { ReactNode } from 'react';
import type {
  RoadmapEntry,
  RoadmapEntryPriority,
  RoadmapEntryType,
  RoadmapLocale,
  RoadmapStatus,
} from '../domain';
import type { RoadmapChrome } from './copy';
import {
  IconChevronDown,
  IconLink,
  IconSparkle,
  statusColors,
  statusIcons,
  typeIcons,
} from './icons';

export const statusPillStyles: Record<RoadmapStatus, { bg: string; fg: string; border: string }> = {
  completed: {
    bg: 'color-mix(in oklab, var(--roadmap-status-completed, #2f8566) 11%, transparent)',
    fg: 'var(--roadmap-status-completed, #2f8566)',
    border: 'color-mix(in oklab, var(--roadmap-status-completed, #2f8566) 24%, transparent)',
  },
  active: {
    bg: 'color-mix(in oklab, var(--roadmap-status-active, #3b6ea5) 11%, transparent)',
    fg: 'var(--roadmap-status-active, #3b6ea5)',
    border: 'color-mix(in oklab, var(--roadmap-status-active, #3b6ea5) 24%, transparent)',
  },
  unstarted: {
    bg: 'color-mix(in oklab, var(--roadmap-status-unstarted, #7c67b8) 11%, transparent)',
    fg: 'var(--roadmap-status-unstarted, #7c67b8)',
    border: 'color-mix(in oklab, var(--roadmap-status-unstarted, #7c67b8) 24%, transparent)',
  },
  reviewing: {
    bg: 'var(--roadmap-chip-bg, rgba(71, 85, 105, 0.1))',
    fg: 'var(--roadmap-status-reviewing, #5b6472)',
    border: 'var(--roadmap-chip-border, rgba(71, 85, 105, 0.18))',
  },
  canceled: {
    bg: 'color-mix(in oklab, var(--roadmap-status-canceled, #b84a5a) 11%, transparent)',
    fg: 'var(--roadmap-status-canceled, #b84a5a)',
    border: 'color-mix(in oklab, var(--roadmap-status-canceled, #b84a5a) 24%, transparent)',
  },
};

export const typeSelectorStyles: Record<
  RoadmapEntryType,
  { icon: string; fg: string; bg: string; border: string }
> = {
  feature: {
    icon: 'var(--roadmap-type-feature-icon, #f59e0b)',
    fg: 'var(--roadmap-type-feature-fg, var(--color-text))',
    bg: 'var(--roadmap-type-feature-bg, rgba(245, 158, 11, 0.08))',
    border: 'var(--roadmap-type-feature-border, rgba(245, 158, 11, 0.22))',
  },
  improvement: {
    icon: 'var(--roadmap-type-improvement-icon, #0ea5e9)',
    fg: 'var(--roadmap-type-improvement-fg, var(--color-text))',
    bg: 'var(--roadmap-type-improvement-bg, rgba(14, 165, 233, 0.08))',
    border: 'var(--roadmap-type-improvement-border, rgba(14, 165, 233, 0.2))',
  },
  maintenance: {
    icon: 'var(--roadmap-type-maintenance-icon, #6366f1)',
    fg: 'var(--roadmap-type-maintenance-fg, var(--color-text))',
    bg: 'var(--roadmap-type-maintenance-bg, rgba(99, 102, 241, 0.07))',
    border: 'var(--roadmap-type-maintenance-border, rgba(99, 102, 241, 0.18))',
  },
};

export const prioritySelectorStyles: Record<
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
    fg: 'var(--roadmap-priority-middle-fg, #4338ca)',
    bg: 'var(--roadmap-priority-middle-bg, rgba(99, 102, 241, 0.08))',
    border: 'var(--roadmap-priority-middle-border, rgba(99, 102, 241, 0.2))',
  },
  low: {
    dot: 'var(--roadmap-priority-low-dot, #3b82f6)',
    fg: 'var(--roadmap-priority-low-fg, #1d4ed8)',
    bg: 'var(--roadmap-priority-low-bg, rgba(59, 130, 246, 0.08))',
    border: 'var(--roadmap-priority-low-border, rgba(59, 130, 246, 0.18))',
  },
  none: {
    dot: 'var(--color-text-soft)',
    fg: 'var(--color-text-muted)',
    bg: 'var(--roadmap-chip-bg)',
    border: 'var(--roadmap-chip-border, rgba(15, 23, 42, 0.08))',
  },
};

export const statusDefaultNames: Record<RoadmapStatus, string> = {
  reviewing: 'Backlog',
  unstarted: 'Next up',
  active: 'In Progress',
  completed: 'Completed',
  canceled: 'Canceled',
};

const boardTypeOptions: readonly RoadmapEntryType[] = ['feature', 'improvement', 'maintenance'];
const priorityTagOptions: readonly RoadmapEntryPriority[] = ['high', 'middle', 'low', 'none'];

function relativeTime(iso: string | undefined, locale: RoadmapLocale): string | null {
  if (!iso) return null;

  const target = new Date(iso).getTime();

  if (Number.isNaN(target)) return null;

  const minutes = Math.round((Date.now() - target) / 60000);
  const rtf = new Intl.RelativeTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', { numeric: 'auto' });

  if (Math.abs(minutes) < 60) return rtf.format(-minutes, 'minute');

  const hours = Math.round(minutes / 60);

  if (Math.abs(hours) < 24) return rtf.format(-hours, 'hour');

  return rtf.format(-Math.round(hours / 24), 'day');
}

export function formatCalendarDate(iso: string | undefined, locale: RoadmapLocale): string | null {
  if (!iso) return null;

  const parsed = new Date(iso);

  if (Number.isNaN(parsed.getTime())) return null;

  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  const rel = relativeTime(iso, locale);

  return rel ? `${year}-${month}-${day} (${rel})` : `${year}-${month}-${day}`;
}

export type RoadmapModalTab = 'details' | 'activity' | 'editor';
export type RoadmapOpenSelector = 'status' | 'board' | 'tags' | null;

type RoadmapDetailViewProps = {
  editedTitle: string;
  editedSummary: string;
  editedDetail: string;
  similarEntry: RoadmapEntry | null;
  similarBilingualTitle: string;
  activeTab: RoadmapModalTab;
  onTabChange: (tab: RoadmapModalTab) => void;
  canEdit: boolean;
  locale: RoadmapLocale;
  chrome: RoadmapChrome;
  statusLabel: string;
  selectedPriority: RoadmapEntryPriority;
  createdDateText: string | null;
  updatedDateText: string | null;
  onSelectEntry: (entry: RoadmapEntry) => void;
  editorSlot?: ReactNode;
};

export function RoadmapDetailView({
  editedTitle,
  editedSummary,
  editedDetail,
  similarEntry,
  similarBilingualTitle,
  activeTab,
  onTabChange,
  canEdit,
  locale,
  chrome,
  statusLabel,
  selectedPriority,
  createdDateText,
  updatedDateText,
  onSelectEntry,
  editorSlot,
}: RoadmapDetailViewProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-6 md:rounded-l-[15px] md:p-7">
      <div className="space-y-2">
        <h2 className="text-[1.08rem] font-semibold leading-snug tracking-[-0.01em] text-[var(--color-text)] sm:text-[1.22rem]">
          {editedTitle}
        </h2>
        <p className="text-[0.84rem] leading-6 text-[var(--color-text-muted)]">{editedSummary}</p>
      </div>

      {similarEntry && (
        <div className="overflow-hidden rounded-[10px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))]">
          <button
            type="button"
            onClick={() => onSelectEntry(similarEntry)}
            className="flex w-full items-center justify-between border-b border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-lane-bg)] px-3.5 py-2 text-left text-[0.78rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
          >
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="text-[var(--color-text-muted)]">
                <IconSparkle />
              </span>
              View all similar requests
            </span>
            <span aria-hidden="true" className="text-[0.85rem] text-[var(--color-text-soft)]">
              →
            </span>
          </button>
          <button
            type="button"
            onClick={() => onSelectEntry(similarEntry)}
            className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[0.82rem] text-[var(--color-text)] transition-colors hover:bg-[var(--roadmap-lane-bg)]"
          >
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-[var(--color-accent)]"
            />
            <span className="truncate">{similarBilingualTitle}</span>
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-5 border-b border-[var(--roadmap-divider,var(--color-border))]">
          <button
            type="button"
            onClick={() => onTabChange('details')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[0.82rem] font-medium transition-colors ${
              activeTab === 'details'
                ? 'border-[var(--color-accent)] text-[var(--color-text)]'
                : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            Details
          </button>
          <button
            type="button"
            onClick={() => onTabChange('activity')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[0.82rem] font-medium transition-colors ${
              activeTab === 'activity'
                ? 'border-[var(--color-accent)] text-[var(--color-text)]'
                : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            Activity feed
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => onTabChange('editor')}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[0.82rem] font-medium transition-colors ${
                activeTab === 'editor'
                  ? 'border-[var(--color-accent)] text-[var(--color-text)]'
                  : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              Editor
            </button>
          )}
        </div>

        {activeTab === 'activity' && (
          <div className="relative flex flex-col gap-0">
            {createdDateText && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-lane-bg)] px-3.5 py-2.5 text-[0.8rem]">
                  <span className="inline-flex items-center gap-2">
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <circle
                        cx="8"
                        cy="8"
                        r="6.5"
                        fill="var(--roadmap-status-completed, #2f8566)"
                      />
                      <path
                        d="m5.3 8.1 1.85 1.85L10.8 6.2"
                        stroke="#ffffff"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="font-medium text-[var(--color-text)]">cpp</span>
                    <span className="text-[var(--color-text-muted)]">
                      {locale === 'zh' ? '创建了此提议' : 'created this proposal'}
                    </span>
                  </span>
                  <span className="text-[0.75rem] text-[var(--color-text-soft)]">
                    {createdDateText}
                  </span>
                </div>

                <div className="ml-5 h-3.5 w-px bg-[var(--roadmap-divider,var(--color-border))]" />
              </>
            )}

            {updatedDateText && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-lane-bg)] px-3.5 py-2.5 text-[0.8rem]">
                <span className="inline-flex items-center gap-2">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" stroke="var(--color-accent)" strokeWidth="1.6" />
                    <path d="M8 2a6 6 0 0 0 0 12V2Z" fill="var(--color-accent)" />
                  </svg>
                  <span className="font-medium text-[var(--color-text)]">cpp</span>
                  <span className="text-[var(--color-text-muted)]">
                    {locale === 'zh'
                      ? `更新了提议（当前阶段：${statusLabel} · 优先级：${chrome.priorityLabels[selectedPriority]}）`
                      : `updated proposal (currently ${statusLabel} · ${chrome.priorityLabels[selectedPriority]})`}
                  </span>
                </span>
                <span className="text-[0.75rem] text-[var(--color-text-soft)]">
                  {updatedDateText}
                </span>
              </div>
            )}
          </div>
        )}

        {activeTab === 'details' && (
          <div className="flex min-h-[104px] items-center justify-center rounded-[10px] border border-dashed border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/50 px-4 py-6 text-[0.78rem] text-[var(--color-text-soft)]">
            {editedDetail.trim() ? (
              <p className="w-full whitespace-pre-wrap text-left text-[0.82rem] leading-relaxed text-[var(--color-text)]">
                {editedDetail}
              </p>
            ) : (
              chrome.pendingDetail
            )}
          </div>
        )}

        {activeTab === 'editor' && editorSlot}
      </div>
    </div>
  );
}

type RoadmapDetailSidebarProps = {
  entry: RoadmapEntry;
  locale: RoadmapLocale;
  chrome: RoadmapChrome;
  canEdit: boolean;
  isCreate: boolean;
  isFirstColumn: boolean;
  effectiveStatusOptions: readonly RoadmapStatus[];
  labelForStatus: (status: RoadmapStatus) => string;
  selectedStatus: RoadmapStatus;
  selectedType: RoadmapEntryType;
  selectedPriority: RoadmapEntryPriority;
  openSelector: RoadmapOpenSelector;
  onToggleSelector: (selector: Exclude<RoadmapOpenSelector, null>) => void;
  onStatusPick: (status: RoadmapStatus) => void;
  onTypePick: (type: RoadmapEntryType) => void;
  onPriorityPick: (priority: RoadmapEntryPriority) => void;
  createdDateText: string | null;
  advanceStatus?: RoadmapStatus;
  undoStatus?: RoadmapStatus;
  onAdvance: () => void;
  onUndo: () => void;
  onDelete: () => void;
};

export function RoadmapDetailSidebar({
  entry,
  locale,
  chrome,
  canEdit,
  isCreate,
  isFirstColumn,
  effectiveStatusOptions,
  labelForStatus,
  selectedStatus,
  selectedType,
  selectedPriority,
  openSelector,
  onToggleSelector,
  onStatusPick,
  onTypePick,
  onPriorityPick,
  createdDateText,
  advanceStatus,
  undoStatus,
  onAdvance,
  onUndo,
  onDelete,
}: RoadmapDetailSidebarProps) {
  const statusLabel = labelForStatus(selectedStatus);
  const statusStyle = statusPillStyles[selectedStatus];
  const CurrentStatusIcon = statusIcons[selectedStatus];
  const currentTypeStyle = typeSelectorStyles[selectedType];
  const CurrentTypeIcon = typeIcons[selectedType];
  const currentPriorityStyle = prioritySelectorStyles[selectedPriority];

  return (
    <aside className="flex w-full shrink-0 flex-col justify-between border-t border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/55 md:w-[288px] md:rounded-r-[15px] md:border-t-0 md:border-l">
      <div className="space-y-3.5 p-4 text-[0.8rem] sm:p-6">
        <div className="grid grid-cols-[84px_1fr] items-center">
          <span className="text-[var(--color-text-muted)]">Status</span>
          <div className="relative">
            <button
              type="button"
              aria-label="Select Status"
              aria-haspopup="listbox"
              aria-expanded={openSelector === 'status'}
              disabled={!canEdit}
              onClick={(event) => {
                event.stopPropagation();
                if (!canEdit) return;
                onToggleSelector('status');
              }}
              style={{
                backgroundColor: statusStyle.bg,
                color: statusStyle.fg,
                borderColor: statusStyle.border,
              }}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.74rem] font-medium leading-5 whitespace-nowrap transition-opacity hover:opacity-85 focus:outline-none disabled:cursor-default"
            >
              <span aria-hidden="true" className="inline-flex shrink-0">
                <CurrentStatusIcon />
              </span>
              <span>{statusLabel}</span>
              {canEdit && (
                <span
                  aria-hidden="true"
                  className={`ml-0.5 inline-flex text-[var(--color-text-soft)] transition-transform ${
                    openSelector === 'status' ? 'rotate-180' : ''
                  }`}
                >
                  <IconChevronDown />
                </span>
              )}
            </button>

            {canEdit && openSelector === 'status' && (
              <ul
                role="listbox"
                aria-label="Status options"
                onClick={(event) => event.stopPropagation()}
                className="absolute left-0 z-30 mt-1.5 w-[176px] rounded-[9px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-popover-bg,var(--color-bg))] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
              >
                {effectiveStatusOptions.map((statusOption) => {
                  const active = selectedStatus === statusOption;
                  const OptionStatusIcon = statusIcons[statusOption];
                  return (
                    <li key={statusOption} role="option" aria-selected={active}>
                      <button
                        type="button"
                        onClick={() => onStatusPick(statusOption)}
                        className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[0.75rem] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--roadmap-chip-bg)] text-[var(--color-text)]'
                            : 'text-[var(--color-text-muted)] hover:bg-[var(--roadmap-chip-bg)]/70 hover:text-[var(--color-text)]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <span
                            aria-hidden="true"
                            className="inline-flex shrink-0"
                            style={{ color: statusColors[statusOption] }}
                          >
                            <OptionStatusIcon />
                          </span>
                          <span className="truncate">{labelForStatus(statusOption)}</span>
                        </span>
                        {active && (
                          <span
                            aria-hidden="true"
                            className="ml-1.5 shrink-0 text-[0.72rem] font-semibold text-[var(--color-accent)]"
                          >
                            ✓
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[84px_1fr] items-center">
          <span className="text-[var(--color-text-muted)]">Board</span>
          <div className="relative">
            <button
              type="button"
              aria-label="Select Board"
              aria-haspopup="listbox"
              aria-expanded={openSelector === 'board'}
              disabled={!canEdit}
              onClick={(event) => {
                event.stopPropagation();
                if (!canEdit) return;
                onToggleSelector('board');
              }}
              style={{
                color: currentTypeStyle.fg,
                background: currentTypeStyle.bg,
                borderColor: currentTypeStyle.border,
              }}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.74rem] font-medium leading-5 whitespace-nowrap transition-opacity hover:opacity-85 focus:outline-none"
            >
              <span
                aria-hidden="true"
                className="inline-flex shrink-0"
                style={{ color: currentTypeStyle.icon }}
              >
                <CurrentTypeIcon />
              </span>
              <span>{chrome.typeLabels[selectedType]}</span>
              {canEdit && (
                <span
                  aria-hidden="true"
                  className={`ml-0.5 inline-flex text-[var(--color-text-soft)] transition-transform ${
                    openSelector === 'board' ? 'rotate-180' : ''
                  }`}
                >
                  <IconChevronDown />
                </span>
              )}
            </button>

            {canEdit && openSelector === 'board' && (
              <ul
                role="listbox"
                aria-label="Board options"
                onClick={(event) => event.stopPropagation()}
                className="absolute left-0 z-30 mt-1.5 w-[164px] rounded-[9px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-popover-bg,var(--color-bg))] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
              >
                {boardTypeOptions.map((typeOption) => {
                  const active = selectedType === typeOption;
                  const OptionIcon = typeIcons[typeOption];
                  const optionStyle = typeSelectorStyles[typeOption];
                  return (
                    <li key={typeOption} role="option" aria-selected={active}>
                      <button
                        type="button"
                        onClick={() => onTypePick(typeOption)}
                        className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[0.75rem] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--roadmap-chip-bg)] text-[var(--color-text)]'
                            : 'text-[var(--color-text-muted)] hover:bg-[var(--roadmap-chip-bg)]/70 hover:text-[var(--color-text)]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <span
                            aria-hidden="true"
                            className="inline-flex shrink-0"
                            style={{ color: optionStyle.icon }}
                          >
                            <OptionIcon />
                          </span>
                          <span className="truncate">{chrome.typeLabels[typeOption]}</span>
                        </span>
                        {active && (
                          <span
                            aria-hidden="true"
                            className="ml-1.5 shrink-0 text-[0.72rem] font-semibold text-[var(--color-accent)]"
                          >
                            ✓
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[84px_1fr] items-center">
          <span className="text-[var(--color-text-muted)]">Tags</span>
          <div className="relative">
            <button
              type="button"
              aria-label="Select Tags"
              aria-haspopup="listbox"
              aria-expanded={openSelector === 'tags'}
              disabled={!canEdit}
              onClick={(event) => {
                event.stopPropagation();
                if (!canEdit) return;
                onToggleSelector('tags');
              }}
              style={{
                color: currentPriorityStyle.fg,
                background: currentPriorityStyle.bg,
                borderColor: currentPriorityStyle.border,
              }}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.74rem] font-medium leading-5 whitespace-nowrap transition-opacity hover:opacity-85 focus:outline-none"
            >
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full"
                style={{ background: currentPriorityStyle.dot }}
              />
              <span>{chrome.priorityLabels[selectedPriority]}</span>
              {canEdit && (
                <span
                  aria-hidden="true"
                  className={`ml-0.5 inline-flex text-[var(--color-text-soft)] transition-transform ${
                    openSelector === 'tags' ? 'rotate-180' : ''
                  }`}
                >
                  <IconChevronDown />
                </span>
              )}
            </button>

            {canEdit && openSelector === 'tags' && (
              <ul
                role="listbox"
                aria-label="Tags options"
                onClick={(event) => event.stopPropagation()}
                className="absolute left-0 z-30 mt-1.5 w-[164px] rounded-[9px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-popover-bg,var(--color-bg))] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
              >
                {priorityTagOptions.map((priorityOption) => {
                  const active = selectedPriority === priorityOption;
                  const optionStyle = prioritySelectorStyles[priorityOption];
                  return (
                    <li key={priorityOption} role="option" aria-selected={active}>
                      <button
                        type="button"
                        onClick={() => onPriorityPick(priorityOption)}
                        className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[0.75rem] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--roadmap-chip-bg)] text-[var(--color-text)]'
                            : 'text-[var(--color-text-muted)] hover:bg-[var(--roadmap-chip-bg)]/70 hover:text-[var(--color-text)]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <span
                            aria-hidden="true"
                            className="size-2 shrink-0 rounded-full"
                            style={{ background: optionStyle.dot }}
                          />
                          <span className="truncate">{chrome.priorityLabels[priorityOption]}</span>
                        </span>
                        {active && (
                          <span
                            aria-hidden="true"
                            className="ml-1.5 shrink-0 text-[0.72rem] font-semibold text-[var(--color-accent)]"
                          >
                            ✓
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[84px_1fr] items-center pt-1">
          <span className="text-[var(--color-text-muted)]">Date</span>
          <span className="text-[var(--color-text)]">{createdDateText ?? '—'}</span>
        </div>

        <div className="grid grid-cols-[84px_1fr] items-center">
          <span className="text-[var(--color-text-muted)]">Author</span>
          <div className="inline-flex items-center gap-2">
            <span className="relative inline-flex size-6 items-center justify-center rounded-full bg-gradient-to-br from-rose-400 to-amber-500 text-[0.7rem] font-semibold text-white">
              C
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 flex size-2.5 items-center justify-center rounded-full bg-[var(--color-accent)] text-[7px] text-[var(--color-accent-fg,#ffffff)] ring-1 ring-[var(--roadmap-modal-bg,var(--color-bg))]"
              >
                ✓
              </span>
            </span>
            <span className="font-medium text-[var(--color-text)]">cpp</span>
          </div>
        </div>

        {(entry.links ?? []).length > 0 && (
          <div className="grid grid-cols-[84px_1fr] items-center">
            <span className="text-[var(--color-text-muted)]">Links</span>
            <div className="flex flex-wrap gap-1.5">
              {(entry.links ?? []).map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--roadmap-chip-border,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))] px-2 py-0.5 text-[0.71rem] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                >
                  <IconLink />
                  {link.label[locale]}
                </a>
              ))}
            </div>
          </div>
        )}
      </div>

      {canEdit && !isCreate && (
        <div className="border-t border-[var(--roadmap-divider,var(--color-border))] p-4 sm:p-6">
          <h3 className="text-[0.86rem] font-semibold text-[var(--color-text)]">Stage & actions</h3>
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            {advanceStatus && (
              <button
                type="button"
                aria-label="Advance"
                title={`Advance to ${labelForStatus(advanceStatus)}`}
                onClick={onAdvance}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-accent)] px-3.5 py-1.5 text-[0.78rem] font-medium text-[var(--color-accent-fg,#ffffff)] shadow-xs transition-opacity hover:opacity-90"
              >
                Advance
              </button>
            )}

            {!isFirstColumn && undoStatus && (
              <button
                type="button"
                aria-label="Undo"
                title={`Move back to ${labelForStatus(undoStatus)}`}
                onClick={onUndo}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))] px-3.5 py-1.5 text-[0.78rem] font-medium text-[var(--color-text)] shadow-xs transition-colors hover:border-[var(--roadmap-border-hover,var(--color-text-soft))] hover:bg-[var(--roadmap-lane-bg)]"
              >
                Undo
              </button>
            )}

            <button
              type="button"
              aria-label="Delete"
              onClick={onDelete}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.78rem] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--roadmap-danger-bg,rgba(184,74,72,0.08))] hover:text-[var(--roadmap-danger-fg,#a63838)] focus-visible:bg-[var(--roadmap-danger-bg,rgba(184,74,72,0.08))] focus-visible:text-[var(--roadmap-danger-fg,#a63838)]"
            >
              <svg
                aria-hidden="true"
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              </svg>
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
