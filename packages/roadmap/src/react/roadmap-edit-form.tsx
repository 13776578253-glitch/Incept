'use client';

import type { LocalizedText, RoadmapLocale } from '../domain';

// 双语标题拆分：以首个 ' / ' 分隔中英文；未包含分隔符时双语同文以满足完整性约束。
export function splitBilingualTitle(value: string): LocalizedText {
  const index = value.indexOf(' / ');

  if (index === -1) {
    return { en: value.trim(), zh: value.trim() };
  }

  return { en: value.slice(0, index).trim(), zh: value.slice(index + 3).trim() };
}

// 本地化文本填充：输入单侧语言时，对侧自动同文兜底以确保成对写入。
export function withLocaleFallback(
  current: LocalizedText | undefined,
  value: string,
  locale: RoadmapLocale,
): LocalizedText {
  const other: RoadmapLocale = locale === 'en' ? 'zh' : 'en';
  const next: LocalizedText = { en: current?.en ?? '', zh: current?.zh ?? '', [locale]: value };

  if (next[other].trim() === '') {
    next[other] = value;
  }

  return next;
}

type RoadmapEditFormProps = {
  editedTitle: string;
  editedSummary: string;
  editedDetail: string;
  isCreate: boolean;
  isDirty: boolean;
  saveError: string | null;
  savedToast: boolean;
  onTitleChange: (value: string) => void;
  onSummaryChange: (value: string) => void;
  onDetailChange: (value: string) => void;
  onReset: () => void;
  onPreviewDetails: () => void;
  onSave: () => void;
};

export function RoadmapEditForm({
  editedTitle,
  editedSummary,
  editedDetail,
  isCreate,
  isDirty,
  saveError,
  savedToast,
  onTitleChange,
  onSummaryChange,
  onDetailChange,
  onReset,
  onPreviewDetails,
  onSave,
}: RoadmapEditFormProps) {
  return (
    <div className="overflow-hidden rounded-[10px] border border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))] shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <div className="flex items-center justify-between border-b border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/80 px-3.5 py-2">
        <div className="inline-flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-[var(--color-accent)]" />
          <span className="text-[0.74rem] font-semibold tracking-wide text-[var(--color-text)]">
            Proposal Editor
          </span>
          <span className="rounded-[5px] border border-[var(--roadmap-border,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))] px-1.5 py-0.5 text-[0.68rem] text-[var(--color-text-soft)]">
            Live sync
          </span>
        </div>
        {isDirty && (
          <button
            type="button"
            onClick={onReset}
            className="text-[0.72rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
          >
            Reset
          </button>
        )}
      </div>

      <div className="divide-y divide-[var(--roadmap-divider,var(--color-border))]">
        <label className="flex flex-col gap-1.5 p-3.5 transition-colors focus-within:bg-[var(--roadmap-lane-bg)]/30">
          <span className="text-[0.74rem] font-semibold text-[var(--color-text)]">Title</span>
          <input
            type="text"
            aria-label="Title"
            value={editedTitle}
            onChange={(event) => onTitleChange(event.target.value)}
            className="w-full rounded-[7px] border border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/45 px-3 py-1.5 text-[0.82rem] font-medium text-[var(--color-text)] outline-none transition-all focus:border-[var(--color-border-focus,var(--color-accent))] focus:bg-[var(--roadmap-card-bg,var(--color-bg))] focus:ring-2 focus:ring-[var(--color-ring-focus)]"
          />
        </label>

        <label className="flex flex-col gap-1.5 p-3.5 transition-colors focus-within:bg-[var(--roadmap-lane-bg)]/30">
          <div className="flex items-center justify-between">
            <span className="text-[0.74rem] font-semibold text-[var(--color-text)]">Summary</span>
            <span className="font-mono text-[0.68rem] text-[var(--color-text-soft)]">
              {editedSummary.length} chars
            </span>
          </div>
          <textarea
            rows={2}
            aria-label="Summary"
            value={editedSummary}
            onChange={(event) => onSummaryChange(event.target.value)}
            className="w-full resize-none rounded-[7px] border border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/45 px-3 py-1.5 text-[0.81rem] leading-relaxed text-[var(--color-text)] outline-none transition-all focus:border-[var(--color-border-focus,var(--color-accent))] focus:bg-[var(--roadmap-card-bg,var(--color-bg))] focus:ring-2 focus:ring-[var(--color-ring-focus)]"
          />
        </label>

        <label className="flex flex-col gap-1.5 p-3.5 transition-colors focus-within:bg-[var(--roadmap-lane-bg)]/30">
          <span className="text-[0.74rem] font-semibold text-[var(--color-text)]">Detail</span>
          <textarea
            rows={3}
            aria-label="Detail"
            value={editedDetail}
            onChange={(event) => onDetailChange(event.target.value)}
            placeholder="输入具体内容与方案说明..."
            className="w-full resize-none rounded-[7px] border border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/45 px-3 py-2 text-[0.81rem] leading-relaxed text-[var(--color-text)] outline-none transition-all focus:border-[var(--color-border-focus,var(--color-accent))] focus:bg-[var(--roadmap-card-bg,var(--color-bg))] focus:ring-2 focus:ring-[var(--color-ring-focus)]"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-lane-bg)]/50 px-3.5 py-2">
        <span className="text-[0.72rem] text-[var(--color-text-soft)]">
          {saveError ? (
            <span className="text-[var(--roadmap-danger-fg,#b91c1c)]">{saveError}</span>
          ) : savedToast ? (
            '✓ Draft updated in current view'
          ) : (
            'Changes reflect immediately in header'
          )}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPreviewDetails}
            className="rounded-[6px] border border-[var(--roadmap-divider,var(--color-border))] bg-[var(--roadmap-card-bg,var(--color-bg))] px-2.5 py-1 text-[0.73rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
          >
            Preview Details
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={isCreate && editedTitle.trim() === ''}
            className="rounded-[6px] bg-[var(--color-accent)] px-3 py-1 text-[0.73rem] font-medium text-[var(--color-accent-fg,#ffffff)] shadow-2xs transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
