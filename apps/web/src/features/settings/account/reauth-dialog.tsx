'use client';

import { useEffect, useRef, type FormEvent } from 'react';
import { PasswordInput } from './password-input';

const reauthFieldStyle =
  'min-h-9 w-full min-w-0 rounded-[10px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-sm)] text-[var(--color-text)] outline-none transition-[border-color,box-shadow] placeholder:text-[var(--color-text-subtle,var(--color-nav-muted))] focus:border-[var(--color-border-focus,var(--color-border-strong))] focus:ring-2 focus:ring-[var(--color-ring-focus)] focus:outline-none';

export function ReauthDialog({
  open,
  language,
  busy,
  errorText,
  password,
  code,
  idPrefix,
  onPasswordChange,
  onCodeChange,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  language: 'zh' | 'en';
  busy: boolean;
  errorText: string | null;
  password: string;
  code: string;
  idPrefix: string;
  onPasswordChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const t = (zh: string, en: string) => (language === 'zh' ? zh : en);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current!;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    formRef.current?.querySelector('input')?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  const titleId = `${idPrefix}-reauth-title`;
  const descId = `${idPrefix}-reauth-description`;
  const passwordId = `${idPrefix}-reauth-password`;
  const codeId = `${idPrefix}-reauth-code`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      aria-modal="true"
      className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-[460px] max-h-[calc(100dvh_-_2rem)] overflow-y-auto rounded-[16px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] p-0 text-[var(--color-text)] shadow-[var(--shadow-nav-dropdown)] backdrop:bg-black/45 backdrop:backdrop-blur-[3px] dark:backdrop:bg-black/72"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <form
        ref={formRef}
        noValidate
        onSubmit={onSubmit}
        className="space-y-4 p-6 [&_label]:text-[length:var(--text-xs)] [&_label]:text-[var(--color-text-muted)]"
      >
        <div className="space-y-1.5">
          <h3
            id={titleId}
            className="text-[length:var(--text-lg)] font-semibold leading-snug tracking-[-0.015em] text-[var(--color-text)]"
          >
            {t('确认敏感操作', 'Confirm sensitive action')}
          </h3>
          <p id={descId} className="text-[length:var(--text-xs)] leading-relaxed text-[var(--color-text-muted)]">
            {t('需要重新验证身份以继续', 'Re-authentication required to continue')}
          </p>
        </div>

        {errorText ? (
          <p
            role="alert"
            className="rounded-[10px] border border-[var(--badge-rose-border)] bg-[var(--badge-rose-bg)] px-3 py-2 text-[length:var(--text-xs)] text-[var(--badge-rose-fg)]"
          >
            {errorText}
          </p>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor={passwordId} className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
            {t('当前密码', 'Current password')}
          </label>
          <PasswordInput
            id={passwordId}
            language={language}
            passwordLabel={t('当前密码', 'current password')}
            autoComplete="current-password"
            placeholder={t('输入当前密码', 'Enter current password')}
            required
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            className={reauthFieldStyle}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={codeId} className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
            {t('当前 TOTP', 'Current TOTP')}
          </label>
          <input
            id={codeId}
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            placeholder="000000"
            required
            value={code}
            onChange={(e) => onCodeChange(e.target.value)}
            className={`${reauthFieldStyle} font-mono tracking-[0.25em]`}
          />
        </div>

        <div className="-mx-6 -mb-6 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border-faint,var(--color-border))] px-6 py-4">
          <button
            type="button"
            disabled={busy}
            className="inline-flex min-h-8 cursor-pointer items-center justify-center rounded-full border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onCancel}
          >
            {t('取消', 'Cancel')}
          </button>
          <button
            disabled={busy}
            className="inline-flex min-h-8 cursor-pointer items-center justify-center rounded-full bg-[var(--color-primary-bg)] px-4 text-[length:var(--text-xs)] font-medium text-[color:var(--color-primary-fg)] transition-all hover:brightness-[1.06] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t('验证中…', 'Verifying…') : t('验证并继续', 'Verify and continue')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
