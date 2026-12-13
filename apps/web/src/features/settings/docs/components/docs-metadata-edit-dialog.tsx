'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Switch } from '@incept/ui';
import type { DocsMetadataUpdatePayload } from '../docs-settings-panel';

export type DocsMetadataEditTarget = {
  targetType: 'document' | 'collection';
  targetId: number;
  locale: 'en' | 'zh';
  slug: string;
  title: string;
  summary?: string | null;
  accessRole: 'guest' | 'pro' | 'private';
  isListed?: boolean;
};

type AccessRoleValue = DocsMetadataEditTarget['accessRole'];

type DocsMetadataEditDialogProps = {
  target: DocsMetadataEditTarget;
  onClose: () => void;
  onSaved: (update: DocsMetadataUpdatePayload) => void;
};

const ROLE_OPTIONS: AccessRoleValue[] = ['guest', 'pro', 'private'];

export function DocsMetadataEditDialog({
  target,
  onClose,
  onSaved,
}: DocsMetadataEditDialogProps) {
  const t = useTranslations('docs.library');
  const uiLocale = useLocale();
  const isZh = uiLocale === 'zh';
  const titleId = useId();
  const inputId = useId();
  const summaryId = useId();
  const isListedLabelId = useId();
  const applyToArticlesLabelId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const initialSummary = (target.summary ?? '').trim();
  const initialIsListed = target.isListed ?? true;
  const [draftTitle, setDraftTitle] = useState(target.title);
  const [draftSummary, setDraftSummary] = useState(target.summary ?? '');
  const [draftRole, setDraftRole] = useState<AccessRoleValue>(target.accessRole);
  const [draftIsListed, setDraftIsListed] = useState(initialIsListed);
  const [applyToArticles, setApplyToArticles] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
    inputRef.current?.focus();

    const handleClose = () => {
      // HTMLDialogElement.close() queues the 'close' event asynchronously.
      // In React StrictMode dev remounts, a stale close event from the first
      // cleanup can fire after showModal() reopens the dialog; ignore it while open.
      if (dialog.open) return;
      dialog.returnValue = '';
      onCloseRef.current();
    };
    dialog.addEventListener('close', handleClose);

    // Fallback light-dismiss for browsers without native closedby="any" support.
    let cleanupFallback: (() => void) | undefined;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype)
    ) {
      let pressedOutside = false;
      const isOutside = (event: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        );
      };
      const onPointerDown = (event: PointerEvent) => {
        pressedOutside = isOutside(event);
      };
      const onPointerUp = (event: PointerEvent) => {
        if (pressedOutside && isOutside(event) && dialog.open) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupFallback?.();
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
    };
  }, []);

  function requestDismiss() {
    if (isSaving) return;
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      onClose();
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) {
      setErrorMessage(t('edit.titleRequired'));
      return;
    }

    const trimmedSummary = draftSummary.trim();
    const summaryChanged = target.targetType === 'document' && trimmedSummary !== initialSummary;
    const isListedChanged = target.targetType === 'document' && draftIsListed !== initialIsListed;

    const unchanged =
      trimmedTitle === target.title &&
      draftRole === target.accessRole &&
      !summaryChanged &&
      !isListedChanged &&
      (target.targetType !== 'collection' || !applyToArticles);
    if (unchanged) {
      requestDismiss();
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/internal/docs/metadata', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: target.targetType,
          targetId: target.targetId,
          locale: target.locale,
          title: trimmedTitle,
          accessRole: draftRole,
          ...(summaryChanged ? { summary: trimmedSummary.length > 0 ? trimmedSummary : null } : {}),
          ...(isListedChanged ? { isListed: draftIsListed } : {}),
          ...(target.targetType === 'collection' ? { applyToArticles } : {}),
        }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        ok?: boolean;
        entry?: DocsMetadataUpdatePayload;
      };
      const updated: DocsMetadataUpdatePayload =
        data.entry ??
        (target.targetType === 'collection'
          ? {
              targetType: 'collection',
              collectionId: target.targetId,
              locale: target.locale,
              title: trimmedTitle,
              accessRole: draftRole,
              updatedDocumentIds: [],
              updatedAt: new Date().toISOString(),
            }
          : {
              targetType: 'document',
              documentId: target.targetId,
              locale: target.locale,
              title: trimmedTitle,
              summary: trimmedSummary.length > 0 ? trimmedSummary : null,
              accessRole: draftRole,
              isListed: draftIsListed,
              updatedAt: new Date().toISOString(),
            });
      onSaved(updated);
      const dialog = dialogRef.current;
      if (dialog?.open && typeof dialog.close === 'function') {
        dialog.close();
      } else {
        onClose();
      }
    } catch {
      setErrorMessage(t('edit.saveError'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-[460px] max-h-[calc(100dvh_-_2rem)] overflow-y-auto rounded-[16px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] p-0 text-[var(--color-text)] shadow-[var(--shadow-nav-dropdown)] [&:modal]:overscroll-contain backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/40 backdrop:backdrop-blur-[2px] dark:backdrop:bg-black/68"
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border-faint)] px-5 py-4">
          <div className="min-w-0 space-y-0.5">
            <h1
              id={titleId}
              className="text-[length:var(--text-base)] font-semibold tracking-[-0.015em] text-[var(--color-text)]"
            >
              {target.targetType === 'collection'
                ? t('edit.dialogTitleCollection')
                : isZh
                  ? '编辑文档信息'
                  : 'Edit document'}
            </h1>
            <p className="truncate font-mono text-[length:var(--text-2xs)] text-[var(--color-text-subtle)]">
              {target.slug} · {target.locale.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            aria-label={t('actions.cancel')}
            disabled={isSaving}
            onClick={requestDismiss}
            className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:opacity-50"
          >
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="space-y-1.5">
            <label
              htmlFor={inputId}
              className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]"
            >
              {t('edit.titleLabel')}
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              value={draftTitle}
              maxLength={200}
              disabled={isSaving}
              onChange={(event) => setDraftTitle(event.target.value)}
              className="h-10 w-full rounded-[10px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-bg)] px-3 text-[length:var(--text-sm)] text-[var(--color-text)] outline-none transition-[border-color] focus:border-[var(--color-border-focus,var(--color-border-strong))]"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
              {t('edit.accessRoleLabel')}
            </span>
            <div
              role="radiogroup"
              aria-label={t('edit.accessRoleLabel')}
              className="grid grid-cols-3 gap-1 rounded-[10px] border border-[var(--color-border-subtle,var(--color-border-faint))] bg-[var(--surface-recessed-bg,var(--color-row-bg))] p-1"
            >
              {ROLE_OPTIONS.map((role) => {
                const selected = draftRole === role;
                return (
                  <button
                    key={role}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={isSaving}
                    onClick={() => setDraftRole(role)}
                    className={`h-8 cursor-pointer rounded-[8px] px-2 text-[length:var(--text-xs)] whitespace-nowrap transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] ${
                      selected
                        ? 'border border-[var(--color-pill-active-border,var(--color-border))] bg-[var(--color-pill-active-bg,var(--color-surface-card))] font-medium text-[var(--color-text)] shadow-[var(--shadow-pill-active)]'
                        : 'border border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {t(`roles.${role}`)}
                  </button>
                );
              })}
            </div>
          </div>

          {target.targetType === 'document' ? (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor={summaryId}
                  className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]"
                >
                  {isZh ? '摘要' : 'Summary'}
                </label>
                <textarea
                  id={summaryId}
                  rows={3}
                  maxLength={500}
                  value={draftSummary}
                  disabled={isSaving}
                  placeholder={isZh ? '可选，用于文档首页卡片与目录摘要' : 'Optional summary shown in docs listings'}
                  onChange={(event) => setDraftSummary(event.target.value)}
                  className="w-full resize-y rounded-[10px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-bg)] px-3 py-2 text-[length:var(--text-sm)] leading-relaxed text-[var(--color-text)] outline-none transition-[border-color] placeholder:text-[var(--color-text-soft)] focus:border-[var(--color-border-focus,var(--color-border-strong))]"
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-bg)] px-3 py-2">
                <span
                  id={isListedLabelId}
                  className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]"
                >
                  {isZh ? '在列表中展示' : 'Show in public listings'}
                </span>
                <Switch
                  variant="pill"
                  checked={draftIsListed}
                  disabled={isSaving}
                  ariaLabelledBy={isListedLabelId}
                  stateLabel={
                    draftIsListed
                      ? isZh
                        ? '已展示'
                        : 'Listed'
                      : isZh
                        ? '已隐藏'
                        : 'Hidden'
                  }
                  onCheckedChange={setDraftIsListed}
                />
              </div>
            </>
          ) : null}

          {target.targetType === 'collection' ? (
            <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-bg)] px-3 py-2">
              <span
                id={applyToArticlesLabelId}
                className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]"
              >
                {t('edit.applyToCollectionArticles')}
              </span>
              <Switch
                variant="pill"
                checked={applyToArticles}
                disabled={isSaving}
                ariaLabelledBy={applyToArticlesLabelId}
                stateLabel={
                  applyToArticles
                    ? isZh
                      ? '同步'
                      : 'Sync'
                    : isZh
                      ? '仅合集'
                      : 'Series only'
                }
                onCheckedChange={setApplyToArticles}
              />
            </div>
          ) : null}

          {errorMessage ? (
            <p
              role="alert"
              className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-row-bg)] px-3 py-2 text-[length:var(--text-xs)] text-[var(--color-text)]"
            >
              {errorMessage}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--color-border-faint)] px-5 py-3.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={requestDismiss}
            className="h-9 cursor-pointer rounded-[9px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t('actions.cancel')}
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="h-9 cursor-pointer rounded-[9px] bg-[var(--color-primary-bg)] px-4 text-[length:var(--text-xs)] font-medium text-[color:var(--color-primary-fg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? t('actions.saving') : t('actions.save')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
