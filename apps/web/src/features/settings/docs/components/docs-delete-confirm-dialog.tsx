'use client';

import { useEffect, useId, useRef } from 'react';
import { useLocale } from 'next-intl';
import type { DocsLibraryEntryModel } from '../types';

type DocsDeleteConfirmDialogProps = {
  entry: DocsLibraryEntryModel;
  isDeleting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onConfirm: () => void;
};

export function DocsDeleteConfirmDialog({
  entry,
  isDeleting,
  errorMessage,
  onClose,
  onConfirm,
}: DocsDeleteConfirmDialogProps) {
  const locale = useLocale();
  const isZh = locale === 'zh';
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
    cancelRef.current?.focus();

    const handleClose = () => {
      if (dialog.open) return;
      dialog.returnValue = '';
      onCloseRef.current();
    };
    dialog.addEventListener('close', handleClose);

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
    };
  }, []);

  function requestDismiss() {
    if (isDeleting) return;
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      onClose();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-[420px] overflow-y-auto rounded-[16px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] p-0 text-[var(--color-text)] shadow-[var(--shadow-nav-dropdown)] backdrop:bg-black/40 backdrop:backdrop-blur-[2px] dark:backdrop:bg-black/68"
    >
      <div className="space-y-2 border-b border-[var(--color-border-faint)] px-5 py-4">
        <h2
          id={titleId}
          className="text-[length:var(--text-base)] font-semibold tracking-[-0.015em] text-[var(--color-text)]"
        >
          {isZh ? '永久删除文档' : 'Permanently delete document'}
        </h2>
        <p className="truncate font-mono text-[length:var(--text-2xs)] text-[var(--color-text-subtle)]">
          {entry.locale}/{entry.slug}
        </p>
      </div>

      <div className="space-y-3 px-5 py-4 text-[length:var(--text-xs)] leading-relaxed text-[var(--color-text-muted)]">
        <p>
          {isZh
            ? `确定永久删除「${entry.title}」吗？此操作无法撤销，若该文档没有其他语言版本，将同时清理文档记录与首页精选状态`
            : `Permanently delete "${entry.title}"? This cannot be undone, and removes the parent document record if no other locales remain.`}
        </p>
        {errorMessage ? (
          <p
            role="alert"
            className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-row-bg)] px-3 py-2 text-[var(--color-text)]"
          >
            {errorMessage}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[var(--color-border-faint)] px-5 py-3.5">
        <button
          ref={cancelRef}
          type="button"
          disabled={isDeleting}
          onClick={requestDismiss}
          className="h-9 cursor-pointer rounded-[9px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isZh ? '取消' : 'Cancel'}
        </button>
        <button
          type="button"
          disabled={isDeleting}
          onClick={onConfirm}
          className="h-9 cursor-pointer rounded-[9px] bg-[var(--color-primary-bg)] px-4 text-[length:var(--text-xs)] font-medium text-[color:var(--color-primary-fg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isDeleting
            ? isZh
              ? '删除中'
              : 'Deleting'
            : isZh
              ? '确认删除'
              : 'Confirm delete'}
        </button>
      </div>
    </dialog>
  );
}
