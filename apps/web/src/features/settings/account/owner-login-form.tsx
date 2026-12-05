'use client';

import type { FormEvent, ReactNode } from 'react';
import { PasswordInput } from './password-input';
import type { OwnerChallengeState } from './account-types';

const fieldStyle =
  'min-h-9 w-full min-w-0 rounded-[10px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-sm)] text-[var(--color-text)] outline-none transition-[border-color,box-shadow] placeholder:text-[var(--color-text-subtle,var(--color-nav-muted))] focus:border-[var(--color-border-focus,var(--color-border-strong))] focus:outline-none';
const buttonBase =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-full px-4 text-[length:var(--text-xs)] font-medium transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';
const primaryStyle = `${buttonBase} bg-[var(--color-primary-bg)] text-[color:var(--color-primary-fg)] hover:brightness-[1.06]`;
const secondaryStyle = `${buttonBase} border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] text-[var(--color-text)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]`;

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
        {label}
      </label>
      {children}
    </div>
  );
}

export function OwnerLoginForm({
  language,
  idPrefix,
  stage,
  step,
  steps,
  challenge,
  loading,
  busy,
  username,
  password,
  otp,
  riskCode,
  trustDevice,
  useRecovery,
  onUsernameChange,
  onPasswordChange,
  onOtpChange,
  onRiskCodeChange,
  onTrustDeviceChange,
  onToggleRecovery,
  onSubmit,
  onCancel,
}: {
  language: 'zh' | 'en';
  idPrefix: string;
  stage: string;
  step: number;
  steps: string[];
  challenge?: OwnerChallengeState | null;
  loading: boolean;
  busy: boolean;
  username: string;
  password: string;
  otp: string;
  riskCode: string;
  trustDevice: boolean;
  useRecovery: boolean;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onOtpChange: (value: string) => void;
  onRiskCodeChange: (value: string) => void;
  onTrustDeviceChange: (value: boolean) => void;
  onToggleRecovery: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const t = (zh: string, en: string) => (language === 'zh' ? zh : en);
  const inputId = (name: string) => `${idPrefix}-${name}`;

  return (
    <div id="account-owner-login" className="space-y-5 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[length:var(--text-base)] font-medium text-[var(--color-text)]">
            {t('Owner 登录', 'Owner sign in')}
          </h3>
          <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
            {t('可信设备快捷登录，需要时验证身份', 'Quick sign-in on trusted devices, with verification when needed')}
          </p>
        </div>
        <span className="text-[length:var(--text-2xs)] text-[var(--color-text-subtle)]">
          {t(`第 ${step + 1} / ${steps.length} 步`, `Step ${step + 1} of ${steps.length}`)}
        </span>
      </div>

      <ol className="flex max-w-[540px] flex-col" aria-label={t('登录步骤', 'Sign-in steps')}>
        {steps.slice(0, step + 1).map((name, index) => (
          <li
            key={name}
            aria-current={step === index ? 'step' : undefined}
            className="relative flex items-center gap-3 pb-3.5 text-[length:var(--text-xs)]"
          >
            {index < step && (
              <span
                aria-hidden="true"
                className="absolute left-[11px] top-6 h-3.5 w-px bg-[var(--color-border-faint)]"
              />
            )}
            <span
              className={`relative flex size-6 shrink-0 items-center justify-center rounded-full text-[length:var(--text-2xs)] transition-colors ${
                step === index
                  ? 'border border-[var(--color-border-strong)] bg-[var(--color-surface-card,var(--color-bg))] font-semibold text-[var(--color-text)] shadow-[var(--shadow-card-sm)]'
                  : index < step
                    ? 'border border-[var(--badge-emerald-border)] bg-[var(--badge-emerald-bg)] font-medium text-[var(--badge-emerald-fg)]'
                    : 'border border-[var(--color-border-subtle)] bg-[var(--color-surface-card,var(--color-bg))] text-[var(--color-text-subtle)]'
              }`}
            >
              {index < step ? '✓' : index + 1}
            </span>
            <span className={step === index ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-text-muted)]'}>
              {name}
            </span>
            {index < step && (
              <span className="ml-auto text-[length:var(--text-2xs)] text-[var(--color-text-subtle)]">
                {t('已验证', 'Verified')}
              </span>
            )}
          </li>
        ))}
      </ol>

      <form noValidate onSubmit={onSubmit} className="max-w-[540px] space-y-4">
        {stage === 'credentials' ? (
          <>
            <Field id={inputId('username')} label={t('用户名', 'Username')}>
              <input
                id={inputId('username')}
                name="username"
                autoComplete="username"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value)}
                placeholder={t('输入 Owner 用户名', 'Owner username')}
                required
                className={fieldStyle}
              />
            </Field>
            <Field id={inputId('password')} label={t('密码', 'Password')}>
              <PasswordInput
                id={inputId('password')}
                name="password"
                language={language}
                autoComplete="current-password"
                value={password}
                onChange={(e) => onPasswordChange(e.target.value)}
                placeholder={t('输入密码', 'Enter password')}
                required
                className={fieldStyle}
              />
            </Field>
          </>
        ) : stage === 'setup' ? (
          <>
            <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
              {t(
                '填写受控终端初始化时签发的一次性设置码，然后绑定验证器',
                'Enter the one-time setup code issued during terminal initialization, then enroll your authenticator',
              )}
            </p>
            <Field id={inputId('setup')} label={t('一次性设置码', 'One-time setup code')}>
              <input
                id={inputId('setup')}
                autoComplete="one-time-code"
                required
                value={riskCode}
                onChange={(e) => onRiskCodeChange(e.target.value)}
                className={fieldStyle}
              />
            </Field>
          </>
        ) : stage === 'totp' || stage === 'enroll' ? (
          <>
            <div className="space-y-1">
              <h4 className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                {t('验证器确认', 'Authenticator verification')}
              </h4>
              <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                {t(
                  '填写验证器中的 6 位动态码，验证请求5分钟内有效',
                  'Enter the 6-digit authenticator code within the 5-minute verification window',
                )}
              </p>
            </div>
            {stage === 'enroll' && challenge?.secret && (
              <div className="space-y-2 rounded-[10px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card,var(--color-bg))] p-3.5 text-[length:var(--text-xs)]">
                <p>{t('在验证器中添加账户，选择基于时间的6位动态码', 'Add a time-based, six-digit account in your authenticator')}</p>
                <p className="text-[var(--color-text-subtle)]">
                  {t('账户', 'Account')}: Incept / {challenge.username}
                </p>
                <code className="block break-all font-mono text-[length:var(--text-sm)] font-semibold select-all text-[var(--color-text)]">
                  {challenge.secret}
                </code>
              </div>
            )}
            {stage === 'enroll' && (
              <label className="flex items-start gap-2.5 text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                <input
                  type="checkbox"
                  checked={trustDevice}
                  onChange={(e) => onTrustDeviceChange(e.target.checked)}
                  disabled={busy}
                  className="mt-0.5 size-4 shrink-0 rounded accent-[var(--color-accent)]"
                />
                <span>
                  {t('信任此浏览器30天；低风险时可凭密码登录', 'Trust this browser for 30 days; low-risk sign-ins need only your password')}
                </span>
              </label>
            )}
            <Field
              id={inputId('otp')}
              label={useRecovery && stage === 'totp' ? t('恢复码', 'Recovery code') : t('TOTP 动态码', 'TOTP code')}
            >
              <input
                id={inputId('otp')}
                name="totp"
                inputMode={useRecovery ? 'text' : 'numeric'}
                autoComplete="one-time-code"
                pattern={useRecovery ? undefined : '[0-9]{6}'}
                maxLength={useRecovery ? 256 : 6}
                value={otp}
                onChange={(e) => onOtpChange(e.target.value)}
                placeholder={useRecovery ? 'REC-…' : '000000'}
                required
                className={`${fieldStyle} font-mono ${useRecovery ? 'tracking-normal' : 'tracking-[0.25em]'}`}
              />
            </Field>
            {stage === 'totp' && (
              <button
                type="button"
                onClick={onToggleRecovery}
                disabled={busy}
                className="cursor-pointer text-[length:var(--text-xs)] text-[var(--color-text-subtle)] underline underline-offset-4 transition-colors hover:text-[var(--color-text)]"
              >
                {useRecovery ? t('使用验证器', 'Use authenticator') : t('使用恢复码', 'Use recovery code')}
              </button>
            )}
          </>
        ) : (
          <>
            <div className="space-y-1">
              <h4 className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                {t('首次 / 未知设备授权', 'First / unknown device approval')}
              </h4>
              <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                {t(
                  '在已登录设备或受控 SSH 中签发一次性授权码，绑定本次登录，10 分钟有效、仅可用一次',
                  'Issue a login-bound approval code from a signed-in device or controlled SSH. Valid for 10 minutes, once only.',
                )}
              </p>
            </div>
            {challenge?.challengeId && (
              <p className="break-all text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                {t('登录请求编号', 'Sign-in request ID')}:{' '}
                <code className="select-all rounded border border-[var(--color-border-subtle)] bg-[var(--color-surface-card,var(--color-bg))] px-1.5 py-0.5 font-mono text-[var(--color-text)]">
                  {challenge.challengeId}
                </code>
              </p>
            )}
            <Field id={inputId('risk')} label={t('Owner 一次性授权码', 'One-time Owner approval code')}>
              <input
                id={inputId('risk')}
                name="approval"
                autoComplete="one-time-code"
                value={riskCode}
                onChange={(e) => onRiskCodeChange(e.target.value)}
                placeholder={t('粘贴本次登录授权码', 'Paste this login approval code')}
                required
                className={fieldStyle}
              />
            </Field>
            <label className="flex items-start gap-2.5 text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
              <input
                type="checkbox"
                checked={trustDevice}
                onChange={(e) => onTrustDeviceChange(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 rounded accent-[var(--color-accent)]"
              />
              <span>
                {t(
                  '信任此设备30天；低风险时可凭密码登录；公共设备请勿勾选',
                  'Trust this device for 30 days for password-only sign-in at low risk; avoid on public devices',
                )}
              </span>
            </label>
          </>
        )}

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button type="submit" disabled={busy || loading} className={primaryStyle}>
            {busy
              ? t('验证中…', 'Verifying…')
              : stage === 'credentials'
                ? t('登录', 'Sign in')
                : step === steps.length - 1
                  ? t('完成登录', 'Complete sign-in')
                  : t('下一步', 'Continue')}
          </button>
          {step > 0 && (
            <button type="button" className={secondaryStyle} disabled={busy} onClick={onCancel}>
              {t('取消', 'Cancel')}
            </button>
          )}
        </div>
      </form>

      {step < steps.length - 1 && (
        <ol
          start={step + 2}
          className="flex max-w-[540px] flex-col gap-3 border-t border-[var(--color-border-faint)] pt-4"
          aria-label={t('接下来', 'Next steps')}
        >
          {steps.slice(step + 1).map((name, offset) => (
            <li key={name} className="flex items-start gap-3 text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              <span
                aria-hidden="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface-card,var(--color-bg))] text-[length:var(--text-2xs)] text-[var(--color-text-subtle)]"
              >
                {step + offset + 2}
              </span>
              <div className="pt-0.5">
                <p className="font-medium text-[var(--color-text)]">{name}</p>
                <p className="mt-0.5 text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                  {step + offset + 1 === 1
                    ? t('需要时填写验证器动态码', 'Enter an authenticator code when required')
                    : t('首次或风险登录时，使用一次性授权码确认', 'Approve first or risky sign-ins with a one-time code')}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
