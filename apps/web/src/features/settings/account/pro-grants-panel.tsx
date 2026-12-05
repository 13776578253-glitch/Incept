'use client';

import { useState, type FormEvent } from 'react';
import { SettingsSelect } from '../shared/settings-select';
import type { OwnerManagementState } from './account-types';

const fieldStyle =
  'min-h-9 w-full min-w-0 rounded-[10px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-sm)] text-[var(--color-text)] outline-none transition-[border-color,box-shadow] placeholder:text-[var(--color-text-subtle,var(--color-nav-muted))] focus:border-[var(--color-border-focus,var(--color-border-strong))] focus:outline-none';
const buttonBase =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-full px-4 text-[length:var(--text-xs)] font-medium transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';
const primaryStyle = `${buttonBase} bg-[var(--color-primary-bg)] text-[color:var(--color-primary-fg)] hover:brightness-[1.06]`;
const secondaryStyle = `${buttonBase} border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] text-[var(--color-text)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]`;
const INITIAL_VISIBLE_GRANTS = 5;
const GRANT_PAGE_SIZE = 10;

export function ProGrantsPanel({
  language,
  idPrefix,
  grants: rawGrants,
  checkedAt,
  busy,
  issuedCode,
  onIssuedCodeChange,
  action,
}: {
  language: 'zh' | 'en';
  idPrefix: string;
  grants: OwnerManagementState['grants'];
  checkedAt: number;
  busy: boolean;
  issuedCode: string | null;
  onIssuedCodeChange: (code: string | null) => void;
  action: (name: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
}) {
  const t = (zh: string, en: string) => (language === 'zh' ? zh : en);
  const inputId = (name: string) => `${idPrefix}-${name}`;

  const [kind, setKind] = useState<'single' | 'shared'>('single');
  const [label, setLabel] = useState('');
  const [lifetimeDays, setLifetimeDays] = useState('7');
  const [lifetimeHours, setLifetimeHours] = useState('6');
  const [limit, setLimit] = useState('10');
  const [confirmGrant, setConfirmGrant] = useState<string | null>(null);
  const [grantFilter, setGrantFilter] = useState<'all' | 'active'>('all');
  const [visibleGrantCount, setVisibleGrantCount] = useState(INITIAL_VISIBLE_GRANTS);

  const grants = rawGrants.map((grant) => ({
    ...grant,
    kind: grant.mode ?? 'shared',
    revoked: !!grant.revokedAt,
  }));
  const isGrantInactive = (grant: (typeof grants)[number]) =>
    grant.revoked || Boolean(grant.expiresAt && new Date(grant.expiresAt).getTime() <= checkedAt);
  const activeGrantCount = grants.filter((grant) => !isGrantInactive(grant)).length;
  const inactiveGrantCount = grants.length - activeGrantCount;
  const filteredGrants = grantFilter === 'active' ? grants.filter((grant) => !isGrantInactive(grant)) : grants;
  const displayedGrants = filteredGrants.slice(0, visibleGrantCount);
  const remainingGrantCount = Math.max(0, filteredGrants.length - displayedGrants.length);

  const summary =
    kind === 'single'
      ? lifetimeDays === 'permanent'
        ? t(
            '点对点邀请，仅可兑换一次；邀请码与阅读权限永久有效，直到手动撤销',
            'A point-to-point invitation, redeemable once; the invitation and reading access remain valid until manually revoked',
          )
        : t(
            `签发后 ${lifetimeDays} 天统一到期，仅可兑换一次；邀请码与已兑换阅读权限在同一时间结束`,
            `Expires ${lifetimeDays} days after issuance, redeemable once; the invitation and redeemed reading access share the same deadline`,
          )
      : t(
          `签发后 ${lifetimeHours} 小时统一到期，最多 ${limit} 个浏览器凭据；适合团队或公开分享，所有已兑换权限同时结束`,
          `Expires ${lifetimeHours} hours after issuance, for up to ${limit} browser credentials; suited to team or public sharing, with all redeemed access ending together`,
        );

  function selectKind(next: 'single' | 'shared') {
    setKind(next);
    onIssuedCodeChange(null);
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await action(
      'grant',
      kind === 'single'
        ? { kind, label, lifetimeDays: lifetimeDays === 'permanent' ? null : Number(lifetimeDays) }
        : { kind, label, lifetimeHours: Number(lifetimeHours), limit: Number(limit) },
    );
    if (result?.code) {
      onIssuedCodeChange(result.code as string);
      setLabel('');
    }
  }

  return (
    <div id="account-grants" className="space-y-6">
      <div className="space-y-2">
        <p className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
          {t('授权方式', 'Grant mode')}
        </p>
        <div className="grid max-w-[540px] grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(['single', 'shared'] as const).map((mode) => {
            const active = kind === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => selectKind(mode)}
                className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3 text-left transition-all ${
                  active
                    ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-text)]'
                    : 'border-[var(--color-border-subtle)] bg-transparent text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    active ? 'border-[var(--color-accent)] bg-transparent' : 'border-[var(--color-border-strong)] bg-transparent'
                  }`}
                >
                  {active && <span className="size-1.5 rounded-full bg-[var(--color-accent)]" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                    {mode === 'single' ? t('单次邀请', 'Single invitation') : t('范围分享', 'Group sharing')}
                  </span>
                  <span className="mt-0.5 block text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                    {mode === 'single'
                      ? t('点对点分发，长期可控', 'Point-to-point, long-term control')
                      : t('团队或公开分发，短期有效', 'Team or public distribution, short-lived')}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <form onSubmit={generate} className="max-w-[540px] space-y-3.5">
        <div className="space-y-1.5">
          <label htmlFor={inputId('label')} className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
            {t('用途标签', 'Purpose label')}
          </label>
          <input
            id={inputId('label')}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('例如：作品审阅 / 朋友阅读', 'e.g. Portfolio review / friends')}
            className={fieldStyle}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={inputId('lifetime')} className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
              {t('有效时间', 'Lifetime')}
            </label>
            <SettingsSelect
              id={inputId('lifetime')}
              value={kind === 'single' ? lifetimeDays : lifetimeHours}
              onChange={(val) => (kind === 'single' ? setLifetimeDays(val) : setLifetimeHours(val))}
              options={(kind === 'single' ? ['1', '7', '30', 'permanent'] : ['1', '6', '24']).map((value) => ({
                value,
                label: `${
                  value === 'permanent'
                    ? t('永久（手动撤销）', 'Permanent (manual revocation)')
                    : `${value} ${kind === 'single' ? t('天', 'days') : t('小时', 'hours')}`
                }${value === (kind === 'single' ? '7' : '6') ? t('（默认）', ' (default)') : ''}`,
              }))}
              disabled={busy}
            />
          </div>

          {kind === 'shared' && (
            <div className="space-y-1.5">
              <label htmlFor={inputId('limit')} className="block text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                {t('浏览器凭据上限', 'Browser credential limit')}
              </label>
              <SettingsSelect
                id={inputId('limit')}
                value={limit}
                onChange={(val) => setLimit(val)}
                options={['2', '5', '10', '20'].map((value) => ({
                  value,
                  label: `${value} ${t('个浏览器', 'browsers')}${value === '10' ? t('（默认）', ' (default)') : ''}`,
                }))}
                disabled={busy}
              />
            </div>
          )}
        </div>

        <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">{summary}</p>

        <button type="submit" disabled={busy} className={primaryStyle}>
          {busy ? t('生成中…', 'Generating…') : t('生成授权码', 'Generate access code')}
        </button>
      </form>

      {issuedCode && (
        <div
          role="status"
          className="max-w-[540px] space-y-2.5 rounded-[10px] border border-[var(--badge-emerald-border)] bg-[var(--color-surface)] p-4"
        >
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--badge-emerald-dot)]" />
            <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t('完整授权码仅此次显示，关闭前请保存', 'The full access code is shown once. Save it before dismissal')}
            </p>
          </div>
          <code className="block break-all select-all rounded-[8px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 py-2 font-mono text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
            {issuedCode}
          </code>
          <button type="button" className={secondaryStyle} onClick={() => onIssuedCodeChange(null)}>
            {t('关闭', 'Dismiss')}
          </button>
        </div>
      )}

      <div className="space-y-3 border-t border-[var(--color-border-faint)] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
            {t('授权记录', 'Grant records')}
          </h4>
          <div className="flex items-center gap-2.5">
            {inactiveGrantCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setGrantFilter((current) => (current === 'all' ? 'active' : 'all'));
                  setVisibleGrantCount(INITIAL_VISIBLE_GRANTS);
                }}
                className="inline-flex h-6 cursor-pointer items-center rounded-full border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-2.5 text-[length:var(--text-2xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]"
              >
                {grantFilter === 'all'
                  ? t(`仅看有效 (${activeGrantCount})`, `Active only (${activeGrantCount})`)
                  : t(`显示全部 (${grants.length})`, `Show all (${grants.length})`)}
              </button>
            )}
            <span className="text-[length:var(--text-2xs)] tabular-nums text-[var(--color-text-subtle)]">
              {filteredGrants.length > displayedGrants.length
                ? t(
                    `显示 ${displayedGrants.length} / ${filteredGrants.length} 条`,
                    `Showing ${displayedGrants.length} of ${filteredGrants.length}`,
                  )
                : t(`${filteredGrants.length} 条记录`, `${filteredGrants.length} record(s)`)}
            </span>
          </div>
        </div>

        {grants.length === 0 ? (
          <p className="py-4 text-center text-[length:var(--text-xs)] text-[var(--color-text-subtle)]">
            {t('暂无授权记录', 'No grants yet')}
          </p>
        ) : filteredGrants.length === 0 ? (
          <div className="space-y-2 py-4 text-center">
            <p className="text-[length:var(--text-xs)] text-[var(--color-text-subtle)]">
              {t('暂无有效授权记录', 'No active grants')}
            </p>
            <button
              type="button"
              onClick={() => {
                setGrantFilter('all');
                setVisibleGrantCount(INITIAL_VISIBLE_GRANTS);
              }}
              className="inline-flex cursor-pointer items-center text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] underline-offset-4 hover:text-[var(--color-text)] hover:underline"
            >
              {t(`查看已失效历史 (${inactiveGrantCount})`, `View inactive history (${inactiveGrantCount})`)}
            </button>
          </div>
        ) : (
          <ul
            className={`divide-y divide-[var(--color-border-faint)] ${
              displayedGrants.length > INITIAL_VISIBLE_GRANTS
                ? 'max-h-[26rem] overflow-y-auto overscroll-contain pr-1.5 [scrollbar-width:thin] [scrollbar-color:var(--color-border)_transparent]'
                : ''
            }`}
          >
            {displayedGrants.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <p className="break-words text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                      {grant.label || t('未命名授权', 'Untitled grant')}
                    </p>
                    <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full"
                        style={{
                          backgroundColor: grant.revoked ? 'var(--badge-rose-dot)' : 'var(--badge-emerald-dot)',
                        }}
                      />
                      <span>{grant.kind === 'single' ? t('邀请', 'Invitation') : t('分享', 'Sharing')}</span>
                      <span>·</span>
                      <span>
                        {grant.revoked
                          ? t('已撤销', 'Revoked')
                          : grant.expiresAt && new Date(grant.expiresAt).getTime() <= checkedAt
                            ? t('已到期', 'Expired')
                            : grant.mode === 'single' && grant.redeemedCount > 0
                              ? t('已兑换', 'Redeemed')
                              : grant.redeemExpiresAt && new Date(grant.redeemExpiresAt).getTime() <= checkedAt
                                ? t('兑换已截止', 'Redemption closed')
                                : grant.mode === 'shared' &&
                                    grant.maxRedemptions !== null &&
                                    grant.redeemedCount >= grant.maxRedemptions
                                  ? t('仅已有浏览器', 'Existing browsers only')
                                  : t('可兑换', 'Redeemable')}
                      </span>
                    </span>
                  </div>
                  <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-muted)]">
                    {grant.kind === 'single' && grant.entitlementSeconds !== null
                      ? t(
                          `旧邀请：兑换截止 ${grant.redeemExpiresAt ? new Date(grant.redeemExpiresAt).toLocaleString('zh-CN') : '—'} · 兑换后 ${grant.entitlementSeconds / 3600} 小时`,
                          `Legacy invitation: redeem by ${grant.redeemExpiresAt ? new Date(grant.redeemExpiresAt).toLocaleString('en-US') : '—'} · ${grant.entitlementSeconds / 3600}h after redemption`,
                        )
                      : grant.kind === 'single'
                        ? grant.expiresAt
                          ? t(
                              `统一到期 ${new Date(grant.expiresAt).toLocaleString('zh-CN')} · 仅可兑换一次`,
                              `Expires ${new Date(grant.expiresAt).toLocaleString('en-US')} · redeemable once`,
                            )
                          : t('永久 · 手动撤销 · 仅可兑换一次', 'Permanent · manual revocation · redeemable once')
                        : t(
                            `统一到期 ${grant.expiresAt ? new Date(grant.expiresAt).toLocaleString('zh-CN') : '—'} · ${grant.redeemedCount}/${grant.maxRedemptions ?? '不限'} 个浏览器`,
                            `Expires ${grant.expiresAt ? new Date(grant.expiresAt).toLocaleString('en-US') : '—'} · ${grant.redeemedCount}/${grant.maxRedemptions ?? 'unlimited'} browsers`,
                          )}{' '}
                    · {grant.codeHint ? `••••${grant.codeHint}` : t('旧授权', 'Legacy grant')}
                  </p>
                </div>
                {!grant.revoked && (
                  <button
                    type="button"
                    disabled={busy}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] px-2.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={async () => {
                      if (confirmGrant !== grant.id) {
                        setConfirmGrant(grant.id);
                        return;
                      }
                      const result = await action('revoke-grant', { grantId: grant.id });
                      if (result) {
                        setConfirmGrant(null);
                        onIssuedCodeChange(null);
                      }
                    }}
                  >
                    {confirmGrant === grant.id ? t('确认撤销', 'Confirm revoke') : t('撤销', 'Revoke')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {filteredGrants.length > INITIAL_VISIBLE_GRANTS && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {remainingGrantCount > 0 ? (
              <button
                type="button"
                onClick={() => setVisibleGrantCount((count) => count + GRANT_PAGE_SIZE)}
                className="inline-flex h-7 cursor-pointer items-center rounded-full border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]"
              >
                {t(`展开更多（剩余 ${remainingGrantCount} 条）`, `Show more (${remainingGrantCount} remaining)`)}
              </button>
            ) : (
              <span />
            )}
            {visibleGrantCount > INITIAL_VISIBLE_GRANTS && (
              <button
                type="button"
                onClick={() => setVisibleGrantCount(INITIAL_VISIBLE_GRANTS)}
                className="inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
              >
                {t('收起', 'Collapse')}
              </button>
            )}
          </div>
        )}

        <p className="text-[length:var(--text-xs)] leading-5 text-[var(--color-text-subtle)]">
          {t(
            '撤销后，对应授权与会话立即失效；列表最多保留展示最近 100 条记录',
            'Revocation immediately invalidates the associated grant and sessions; up to the latest 100 records are shown',
          )}
        </p>
      </div>
    </div>
  );
}
