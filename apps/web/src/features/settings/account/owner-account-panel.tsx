'use client';

import { UnderlineTabs } from '@incept/ui';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { SETTINGS_NAVIGATE_EVENT, type SettingsNavigateDetail } from '../shared/settings-search-index';
import { OwnerSecurityPanel } from './owner-security-panel';
import { SyncDevicesPanel } from './sync-devices-panel';
import { RecoveryCodesDialog } from './recovery-codes-dialog';
import { OwnerLoginCompletion, LOGIN_STEP_ANIMATION_MS, LOGIN_SUCCESS_HOLD_MS } from './owner-login-completion';
import { OwnerLoginForm } from './owner-login-form';
import { ProGrantsPanel } from './pro-grants-panel';
import { ReauthDialog } from './reauth-dialog';
import type { OwnerAccountState, OwnerChallengeState } from './account-types';

const buttonBase =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-full px-4 text-[length:var(--text-xs)] font-medium transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';
const secondaryStyle = `${buttonBase} border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] text-[var(--color-text)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]`;

const ERROR_MESSAGES: Record<string, [string, string]> = {
  invalid_credentials: ['账号、密码或验证码不正确', 'Incorrect credentials or verification code'],
  invalid_code: ['验证码无效或已使用，请检查后重试', 'The code is invalid or already used'],
  challenge_expired: ['本次验证已过期，请取消后重新登录', 'Verification expired. Cancel and sign in again'],
  rate_limited: ['尝试次数过多，请10分钟后再试', 'Too many attempts. Try again in 10 minutes'],
  owner_not_initialized: ['Owner账户尚未初始化，请通过受控终端完成初始化', 'Initialize the Owner account from the controlled terminal first'],
  reauthentication_required: ['请验证密码与当前TOTP，再执行此操作', 'Verify your password and current TOTP before continuing'],
  session_expired: ['登录已失效，请重新登录', 'Your session expired. Sign in again'],
  forbidden: ['没有执行此操作的权限，请重新登录', 'This action requires a valid Owner session'],
  password_policy: ['新密码至少8个字符', 'Use a password of at least 8 characters'],
  username_required: ['请填写用户名', 'Enter your username'],
  password_required: ['请填写密码', 'Enter your password'],
  totp_format: ['请填写6位动态码', 'Enter a 6-digit authenticator code'],
  recovery_code_required: ['请填写恢复码', 'Enter a recovery code'],
  setup_code_required: ['请填写一次性设置码', 'Enter the one-time setup code'],
  approval_code_required: ['请填写一次性授权码', 'Enter the one-time approval code'],
  service_unavailable: ['操作未完成，服务暂时不可用，请重试', 'The action was not completed. Please try again'],
  invalid_request: ['请检查填写内容', 'Check the submitted values'],
};

// The server owns authentication state; form fields only hold the current, unsent input.
export function OwnerAccountPanel({
  language,
  viewerRole,
  hideHeader = false,
}: {
  language: 'zh' | 'en';
  viewerRole: 'guest' | 'pro' | 'owner';
  hideHeader?: boolean;
}) {
  const prefix = useId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = (zh: string, en: string) => (language === 'zh' ? zh : en);
  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'grants' | 'security' | 'devices'>(
    urlTab === 'security' || urlTab === 'devices' ? urlTab : 'grants',
  );
  const [state, setState] = useState<OwnerAccountState | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [signInComplete, setSignInComplete] = useState(false);
  const [completionFrom, setCompletionFrom] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [trustDevice, setTrustDevice] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [pending, setPending] = useState<{ action: string; body: Record<string, unknown> } | null>(null);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthCode, setReauthCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [riskCode, setRiskCode] = useState('');
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [issuedApproval, setIssuedApproval] = useState<string | null>(null);

  const challenge = state?.challenge;
  const stage = challenge?.stage ?? 'credentials';
  const enrolling = stage === 'setup' || stage === 'enroll';
  const step = stage === 'credentials' ? 0 : stage === 'totp' || stage === 'setup' ? 1 : 2;
  const role = state?.role ?? viewerRole;
  const steps = enrolling
    ? [t('账号密码', 'Credentials'), t('初始化授权', 'Setup approval'), t('绑定验证器', 'Enroll authenticator')]
    : [t('账号密码', 'Credentials'), 'TOTP', t('授权确认', 'Approval')];

  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const detail = (event as CustomEvent<SettingsNavigateDetail>).detail;
      if (detail?.sectionId === 'account' && (detail.tabId === 'grants' || detail.tabId === 'security' || detail.tabId === 'devices')) {
        setActiveTab(detail.tabId);
      }
    };
    const handlePopState = () => {
      const tab = new URLSearchParams(window.location.search).get('tab');
      setActiveTab(tab === 'security' || tab === 'devices' ? tab : 'grants');
    };
    window.addEventListener(SETTINGS_NAVIGATE_EVENT, handleNavigate);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener(SETTINGS_NAVIGATE_EVENT, handleNavigate);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const selectTab = (next: 'grants' | 'security' | 'devices') => {
    setActiveTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'grants') url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth/owner/state', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('service_unavailable');
        const data = (await response.json()) as OwnerAccountState;
        if (!controller.signal.aborted) {
          setState(data);
          setCheckedAt(Date.now());
          setError(null);
          setIssuedCode(null);
          setPending(null);
        }
        if (!controller.signal.aborted && data.role !== 'owner') {
          setRecoveryCodes([]);
          setIssuedApproval(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('service_unavailable');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [viewerRole]);

  useEffect(() => {
    const controller = new AbortController();
    const viewport = window.matchMedia('(min-width: 1024px)');
    const refreshVisibleState = () => {
      if (document.visibilityState !== 'visible') return;
      fetch('/api/auth/owner/state', { cache: 'no-store', signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) return;
          const data = (await response.json()) as OwnerAccountState;
          if (controller.signal.aborted) return;
          setState(data);
          setCheckedAt(Date.now());
          if (data.role !== 'owner') {
            setRecoveryCodes([]);
            setIssuedApproval(null);
            setIssuedCode(null);
            setPending(null);
          }
        })
        .catch(() => {});
    };
    viewport.addEventListener('change', refreshVisibleState);
    window.addEventListener('focus', refreshVisibleState);
    document.addEventListener('visibilitychange', refreshVisibleState);
    return () => {
      controller.abort();
      viewport.removeEventListener('change', refreshVisibleState);
      window.removeEventListener('focus', refreshVisibleState);
      document.removeEventListener('visibilitychange', refreshVisibleState);
    };
  }, []);

  async function reloadState() {
    const response = await fetch('/api/auth/owner/state', { cache: 'no-store' });
    if (!response.ok) {
      setError('service_unavailable');
      return;
    }
    setState((await response.json()) as OwnerAccountState);
    setCheckedAt(Date.now());
  }

  const finishSignIn = useCallback(() => {
    const requested = searchParams.get('returnTo');
    if (requested?.startsWith('/') && !requested.startsWith('//') && !/[\\\u0000-\u001f]/.test(requested)) {
      const destination = new URL(requested, window.location.origin);
      if (
        destination.origin === window.location.origin &&
        /^\/(?:zh|en)(?:\/(?:docs|roadmap|dashboard|about|settings)(?:\/|$)|\/?$)/.test(destination.pathname)
      ) {
        router.replace(destination.pathname + destination.search + destination.hash);
      }
    }
    router.refresh();
  }, [router, searchParams]);

  useEffect(() => {
    if (!signInComplete) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      async () => {
        try {
          const response = await fetch('/api/auth/owner/state', { cache: 'no-store', signal: controller.signal });
          if (response.ok && !controller.signal.aborted) {
            setState((await response.json()) as OwnerAccountState);
            setCheckedAt(Date.now());
          }
        } catch {
          // The completed server session remains valid if the management refresh is interrupted.
        }
        if (!controller.signal.aborted) {
          setSignInComplete(false);
          finishSignIn();
        }
      },
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 0
        : (3 - completionFrom) * LOGIN_STEP_ANIMATION_MS + LOGIN_SUCCESS_HOLD_MS,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [signInComplete, completionFrom, finishSignIn]);

  async function action(name: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/auth/owner/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        if (response.status === 428) setPending({ action: name, body });
        setError(typeof result.error === 'string' ? result.error : 'service_unavailable');
        return null;
      }
      if (name === 'login' || name === 'verify' || name === 'totp') {
        setPassword('');
        setOtp('');
        setRiskCode('');
        if (result.stage && result.stage !== 'complete') {
          setState((current) => (current ? { ...current, challenge: result as OwnerChallengeState } : current));
        }
        if (result.stage === 'complete') {
          setUseRecovery(false);
          setTrustDevice(false);
          setState((current) => ({ ...(current ?? { configured: true }), role: 'owner', challenge: null }));
          if (!Array.isArray(result.recoveryCodes)) {
            setCompletionFrom(step);
            setSignInComplete(true);
          } else {
            await reloadState();
          }
        }
      }
      if (Array.isArray(result.recoveryCodes)) setRecoveryCodes(result.recoveryCodes as string[]);
      if (result.signedOut) {
        setIssuedCode(null);
        setRecoveryCodes([]);
        setPending(null);
        await reloadState();
        router.refresh();
      } else if (!['login', 'verify', 'reauthenticate', 'totp'].includes(name)) {
        await reloadState();
      }
      return result;
    } catch {
      setError('service_unavailable');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stage === 'credentials' && (!username.trim() || !password)) {
      setError(!username.trim() ? 'username_required' : 'password_required');
      return;
    }
    if ((stage === 'totp' || stage === 'enroll') && !(useRecovery && stage === 'totp' ? otp.trim() : /^\d{6}$/.test(otp))) {
      setError(useRecovery && stage === 'totp' ? 'recovery_code_required' : 'totp_format');
      return;
    }
    if ((stage === 'setup' || stage === 'approval') && !riskCode.trim()) {
      setError(stage === 'setup' ? 'setup_code_required' : 'approval_code_required');
      return;
    }
    if (stage === 'credentials') {
      await action('login', { username, password });
    } else {
      await action('verify', {
        code: stage === 'totp' || stage === 'enroll' ? otp : riskCode,
        recovery: stage === 'totp' && useRecovery,
        trustDevice,
      });
    }
  }

  async function cancelChallenge() {
    const result = await action('cancel', {});
    if (result) {
      setPassword('');
      setOtp('');
      setRiskCode('');
      setUseRecovery(false);
      await reloadState();
    }
  }

  async function reauthenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reauthPassword || !/^\d{6}$/.test(reauthCode)) {
      setError(!reauthPassword ? 'password_required' : 'totp_format');
      return;
    }
    const result = await action('reauthenticate', { password: reauthPassword, code: reauthCode });
    setReauthPassword('');
    setReauthCode('');
    if (result && pending) {
      const next = pending;
      setPending(null);
      if (next.action) {
        const completed = await action(next.action, next.body);
        if (completed?.code) {
          if (next.action === 'approval') setIssuedApproval(completed.code as string);
          else setIssuedCode(completed.code as string);
        }
      } else {
        await reloadState();
      }
    }
  }

  function cancelReauthentication() {
    setPending(null);
    setReauthPassword('');
    setReauthCode('');
    setError(null);
  }

  const reauthErrorText =
    error && error !== 'reauthentication_required'
      ? t(...(ERROR_MESSAGES[error] ?? ERROR_MESSAGES.service_unavailable))
      : null;

  return (
    <section aria-label={t('账户与访问', 'Account and access')} className="space-y-6 text-[var(--color-text)]">
      {!hideHeader && (
        <header className="space-y-1">
          <h2 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.025em] text-[var(--color-text)]">
            {t('账户与访问', 'Account & access')}
          </h2>
        </header>
      )}

      {loading && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[var(--radius-card,14px)] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface)] px-3.5 py-2.5 text-[length:var(--text-xs)] text-[var(--color-text-muted)]"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--color-accent)]" />
          <span>{t('正在读取账户状态…', 'Loading account status…')}</span>
        </div>
      )}

      {error && !pending && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-[var(--radius-card,14px)] border border-[var(--badge-rose-border)] bg-[var(--badge-rose-bg)] px-3.5 py-2.5 text-[length:var(--text-xs)] text-[var(--badge-rose-fg)]"
        >
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--badge-rose-dot)]" />
            <span>{t(...(ERROR_MESSAGES[error] ?? ERROR_MESSAGES.service_unavailable))}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="cursor-pointer text-[length:var(--text-xs)] opacity-70 transition-opacity hover:opacity-100"
            aria-label={t('关闭提示', 'Dismiss')}
          >
            ✕
          </button>
        </div>
      )}

      <ReauthDialog
        open={pending !== null}
        language={language}
        busy={busy}
        errorText={reauthErrorText}
        password={reauthPassword}
        code={reauthCode}
        idPrefix={prefix}
        onPasswordChange={setReauthPassword}
        onCodeChange={setReauthCode}
        onSubmit={reauthenticate}
        onCancel={cancelReauthentication}
      />

      {recoveryCodes.length > 0 && (
        <RecoveryCodesDialog
          codes={recoveryCodes}
          language={language}
          onContinue={() => {
            setRecoveryCodes([]);
            finishSignIn();
          }}
        />
      )}

      {issuedApproval && role === 'owner' && (
        <div
          role="status"
          className="max-w-[540px] space-y-3 rounded-[var(--radius-card,14px)] border border-[var(--badge-emerald-border)] bg-[var(--color-surface)] p-4 sm:p-5"
        >
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--badge-emerald-dot)]" />
            <h3 className="text-[length:var(--text-base)] font-medium text-[var(--color-text)]">
              {t('本次登录的 Owner 授权码', 'Owner approval for this sign-in')}
            </h3>
          </div>
          <code className="block break-all select-all rounded-[10px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] p-3 font-mono text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
            {issuedApproval}
          </code>
          <button className={secondaryStyle} onClick={() => setIssuedApproval(null)}>
            {t('关闭', 'Dismiss')}
          </button>
        </div>
      )}

      {signInComplete ? (
        <OwnerLoginCompletion language={language} fromStep={completionFrom} />
      ) : (
        (role !== 'owner' || stage === 'enroll') && (
          <OwnerLoginForm
            language={language}
            idPrefix={prefix}
            stage={stage}
            step={step}
            steps={steps}
            challenge={challenge}
            loading={loading}
            busy={busy}
            username={username}
            password={password}
            otp={otp}
            riskCode={riskCode}
            trustDevice={trustDevice}
            useRecovery={useRecovery}
            onUsernameChange={setUsername}
            onPasswordChange={setPassword}
            onOtpChange={setOtp}
            onRiskCodeChange={setRiskCode}
            onTrustDeviceChange={setTrustDevice}
            onToggleRecovery={() => {
              setUseRecovery((current) => !current);
              setOtp('');
            }}
            onSubmit={advance}
            onCancel={cancelChallenge}
          />
        )
      )}

      {!signInComplete && role === 'owner' && state?.management && (
        <div className="space-y-6 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[length:var(--text-base)] font-medium text-[var(--color-text)]">
                {t('Owner 账户', 'Owner account')}
              </h3>
              <p className="mt-0.5 text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                {t('安全设置、Pro 授权与同步设备', 'Security settings, Pro access, and sync devices')}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              className={secondaryStyle}
              onClick={() => setPending({ action: '', body: {} })}
            >
              {t('验证身份', 'Verify identity')}
            </button>
          </div>

          <UnderlineTabs<'grants' | 'security' | 'devices'>
            ariaLabel={t('Owner 管理分组', 'Owner management sections')}
            value={activeTab}
            onValueChange={selectTab}
            items={[
              { id: 'grants', label: t('Pro 授权', 'Pro access'), count: state.management.grants.length },
              { id: 'security', label: t('安全设置', 'Security') },
              { id: 'devices', label: t('同步设备', 'Sync devices') },
            ]}
          />

          {activeTab === 'grants' && (
            <ProGrantsPanel
              language={language}
              idPrefix={prefix}
              grants={state.management.grants}
              checkedAt={checkedAt}
              busy={busy}
              issuedCode={issuedCode}
              onIssuedCodeChange={setIssuedCode}
              action={action}
            />
          )}

          {activeTab === 'security' && (
            <div id="account-security" className="space-y-3">
              <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                {t('敏感操作需要5分钟内再认证', 'Sensitive actions require reauthentication within 5 minutes')}
              </p>
              <OwnerSecurityPanel
                state={state.management}
                language={language}
                busy={busy}
                action={action}
                onEnrollment={(result) =>
                  setState((current) => (current ? { ...current, challenge: result as OwnerChallengeState } : current))
                }
                onRecoveryCodes={setRecoveryCodes}
              />
            </div>
          )}

          {activeTab === 'devices' && (
            <div id="account-devices">
              <SyncDevicesPanel language={language} embedded />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
