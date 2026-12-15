'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { NavigationLink as Link } from '@/components/layouts/navigation-link';
import type { DocsPendingDraftModel } from '../types';

type DocsPendingDraftsPanelProps = {
  drafts: DocsPendingDraftModel[];
  onDiscarded: (draftId: string) => void;
  onDiscardedAll?: () => void;
};

function formatDraftTimestamp(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Singapore',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function DocsPendingDraftsPanel({
  drafts,
  onDiscarded,
  onDiscardedAll,
}: DocsPendingDraftsPanelProps) {
  const locale = useLocale();
  const isZh = locale === 'zh';
  const [discardingId, setDiscardingId] = useState<string | null>(null);
  const [confirmingClearAll, setConfirmingClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (drafts.length === 0) {
    return null;
  }

  const isAnyBusy = Boolean(discardingId) || clearingAll;

  async function handleDiscard(draftId: string) {
    if (isAnyBusy) return;
    setConfirmingClearAll(false);
    setDiscardingId(draftId);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/internal/docs/drafts/${encodeURIComponent(draftId)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      onDiscarded(draftId);
    } catch {
      setErrorMessage(
        isZh ? '废弃草稿失败，请重试' : 'Failed to discard draft, please try again',
      );
    } finally {
      setDiscardingId(null);
    }
  }

  async function handleDiscardAll() {
    if (isAnyBusy) return;
    setClearingAll(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/internal/docs/drafts', {
        method: 'DELETE',
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      setConfirmingClearAll(false);
      if (onDiscardedAll) {
        onDiscardedAll();
      } else {
        for (const draft of drafts) {
          onDiscarded(draft.id);
        }
      }
    } catch {
      setErrorMessage(
        isZh ? '清空草稿失败，请重试' : 'Failed to discard all drafts, please try again',
      );
    } finally {
      setClearingAll(false);
    }
  }

  return (
    <section
      id="docs-pending-drafts"
      className="space-y-3 border-t border-[var(--color-border-faint)] pt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
            {isZh ? '待确认草稿' : 'Pending drafts'}
          </h3>
          <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
            {isZh
              ? '尚未确认发布的导入草稿，超过 7 天自动清理'
              : 'Unconfirmed import drafts auto-expire after 7 days'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[length:var(--text-2xs)] text-[var(--color-text-soft)] tabular-nums">
            {isZh ? `${drafts.length} 份待处理` : `${drafts.length} pending`}
          </span>
          {drafts.length > 1 ? (
            confirmingClearAll ? (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={isAnyBusy}
                  onClick={() => void handleDiscardAll()}
                  className="cursor-pointer rounded-[6px] border border-[var(--color-border)] bg-[var(--color-row-bg)] px-2 py-0.5 text-[length:var(--text-2xs)] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {clearingAll
                    ? isZh
                      ? '清空中'
                      : 'Clearing'
                    : isZh
                      ? '确认清空'
                      : 'Confirm clear'}
                </button>
                <button
                  type="button"
                  disabled={isAnyBusy}
                  onClick={() => setConfirmingClearAll(false)}
                  className="cursor-pointer rounded-[6px] px-1.5 py-0.5 text-[length:var(--text-2xs)] text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => setConfirmingClearAll(true)}
                className="cursor-pointer rounded-[6px] px-2 py-0.5 text-[length:var(--text-2xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isZh ? '全部废弃' : 'Discard all'}
              </button>
            )
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <p
          role="alert"
          className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-row-bg)] px-3 py-2 text-[length:var(--text-xs)] text-[var(--color-text)]"
        >
          {errorMessage}
        </p>
      ) : null}

      <ul className="divide-y divide-[var(--color-border-faint)] border-y border-[var(--color-border-faint)]">
        {drafts.map((draft) => {
          const isBusy = discardingId === draft.id;
          const kindLabel =
            draft.draftType === 'collectionDirectory'
              ? isZh
                ? `合集 · ${draft.articleCount} 篇`
                : `Series · ${draft.articleCount} articles`
              : draft.kind === 'note'
                ? isZh
                  ? '笔记'
                  : 'Note'
                : isZh
                  ? '单篇'
                  : 'Single';

          return (
            <li
              key={draft.id}
              className="flex flex-wrap items-center justify-between gap-3 py-2.5 transition-colors hover:bg-[color:var(--color-surface-hover)] px-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <p
                  title={draft.title}
                  className="truncate text-[length:var(--text-sm)] font-medium text-[var(--color-text)]"
                >
                  {draft.title}
                </p>
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[length:var(--text-2xs)] text-[var(--color-text-subtle)]">
                  <span className="font-mono">{draft.slug}</span>
                  <span aria-hidden="true">·</span>
                  <span>{draft.locale.toUpperCase()}</span>
                  <span aria-hidden="true">·</span>
                  <span>{kindLabel}</span>
                  {draft.replace ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{isZh ? '覆盖更新' : 'Replace'}</span>
                    </>
                  ) : null}
                  {draft.errorCount > 0 ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[var(--color-text)] tabular-nums">
                        {isZh ? `${draft.errorCount} 处错误` : `${draft.errorCount} errors`}
                      </span>
                    </>
                  ) : null}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatDraftTimestamp(draft.createdAt, locale)}</span>
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Link
                  href={`/${draft.locale}/docs/import-preview/${draft.id}`}
                  className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[length:var(--text-2xs)] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)]"
                >
                  <span>{isZh ? '前往预览' : 'Preview'}</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <button
                  type="button"
                  disabled={isAnyBusy}
                  onClick={() => void handleDiscard(draft.id)}
                  className="cursor-pointer rounded-[6px] px-2 py-1 text-[length:var(--text-2xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isBusy
                    ? isZh
                      ? '废弃中'
                      : 'Discarding'
                    : isZh
                      ? '废弃'
                      : 'Discard'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
