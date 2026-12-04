'use client';

import { useEffect, useState } from 'react';
import { TRANSFER_SOURCES } from '@incept/dashboard/domain';

type Device = {
  id: string;
  name: string;
  tokenHint: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  allowedSources: string[];
};

type SyncReview = {
  id: number | string;
  source: string;
  sessionSummary: string;
  code: string;
  createdAt: string;
  oldDataRetained: boolean;
  nextStep: string;
};

const BUTTON_CLASS =
  'inline-flex min-h-7.5 items-center justify-center rounded-[8px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text)] transition-all hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';

const INPUT_CLASS =
  'min-h-8.5 rounded-[8px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-xs)] text-[var(--color-text)] outline-none placeholder:text-[var(--color-text-subtle)] focus:border-[var(--color-border-focus,var(--color-border-strong))]';

export function SyncDevicesPanel({
  language,
  embedded = false,
}: {
  language: 'zh' | 'en';
  embedded?: boolean;
}) {
  const t = (zh: string, en: string) => (language === 'zh' ? zh : en);
  const sources = TRANSFER_SOURCES;

  const [devices, setDevices] = useState<Device[] | null>(null);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [binding, setBinding] = useState('');
  const [source, setSource] = useState('codex');
  const [session, setSession] = useState('');
  const [origin, setOrigin] = useState('');
  const [legacyId, setLegacyId] = useState('');

  const [reviews, setReviews] = useState<SyncReview[] | null>(null);
  const [editingSources, setEditingSources] = useState('');
  const [sourceDraft, setSourceDraft] = useState<string[]>([]);
  const [allowedSources, setAllowedSources] = useState<string[]>([...sources]);

  useEffect(() => {
    const clearSecretOnHide = () => {
      if (document.visibilityState !== 'visible') {
        setSecret(null);
      }
    };
    document.addEventListener('visibilitychange', clearSecretOnHide);
    return () => document.removeEventListener('visibilitychange', clearSecretOnHide);
  }, []);

  async function request(path = '', method = 'GET', body?: unknown) {
    const result = await fetch(`/api/dashboard/sync/devices${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await result.json();
    if (!result.ok) {
      throw new Error(data.error ?? 'SERVICE_UNAVAILABLE');
    }
    return data;
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setSecret(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SERVICE_UNAVAILABLE');
    } finally {
      setBusy(false);
    }
  }

  async function loadReviews() {
    const result = await fetch('/api/dashboard/sync/reviews', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const data = await result.json();
    if (!result.ok) {
      throw new Error(data.error ?? 'SERVICE_UNAVAILABLE');
    }
    setReviews(data.reviews ?? []);
  }

  async function loadDevices() {
    const data = await request();
    setDevices(data.devices);
  }

  const errorMessage = error === 'SYNC_DISABLED'
    ? t('本地同步入口尚未启用', 'Local sync is disabled.')
    : error === 'reauthentication_required'
      ? t('请先点击上方“验证身份”，再重试', 'Verify your identity above, then retry.')
      : error;

  return (
    <section
      className={embedded ? 'space-y-3' : 'space-y-3 border-t border-[var(--color-border-faint)] pt-4'}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
          {t('Token 同步设备', 'Token sync devices')}
        </h3>
        <div className="flex flex-wrap gap-2">
          <button className={BUTTON_CLASS} disabled={busy} onClick={() => void run(loadDevices)}>
            {t('管理设备', 'Manage devices')}
          </button>
          <button className={BUTTON_CLASS} disabled={busy} onClick={() => void run(loadReviews)}>
            {t('检查历史冲突', 'Check history conflicts')}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-[length:var(--text-xs)] text-[var(--badge-rose-fg)]">
          {errorMessage}
        </p>
      )}

      {devices && (
        <>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={event => {
              event.preventDefault();
              void run(async () => {
                const payload = {
                  name,
                  allowedSources,
                  ...(legacyId ? { legacyDeviceId: legacyId } : {}),
                };
                const result = await request('', 'POST', payload);
                setName('');
                setLegacyId('');
                await loadDevices();
                setSecret(result.token);
              });
            }}
          >
            <input
              aria-label={t('同步设备名称', 'Sync device name')}
              placeholder={t('例如：Windows 台式机', 'e.g. Windows desktop')}
              className={INPUT_CLASS}
              maxLength={80}
              value={name}
              onChange={event => setName(event.target.value)}
              required
            />
            <input
              aria-label={t('已有 v1 设备 UUID（选填）', 'Existing v1 device UUID (optional)')}
              className={INPUT_CLASS}
              maxLength={36}
              value={legacyId}
              onChange={event => setLegacyId(event.target.value)}
            />
            <p className="w-full text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {t(
                '名称只是显示标签，之后可随时改名；v1 UUID 仅在接管旧设备时填写，通常留空',
                'The name is only a label and can be renamed later. Fill the v1 UUID only when taking over an existing device; usually leave it empty.',
              )}
            </p>
            <fieldset className="flex w-full flex-wrap gap-3">
              <legend className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                {t('允许自动同步的数据源', 'Sources allowed to sync automatically')}
              </legend>
              {sources.map(item => (
                <label
                  key={item}
                  className="flex items-center gap-1 text-[length:var(--text-xs)] text-[var(--color-text)]"
                >
                  <input
                    type="checkbox"
                    className="accent-[var(--color-accent)]"
                    checked={allowedSources.includes(item)}
                    onChange={event =>
                      setAllowedSources(current =>
                        event.target.checked
                          ? [...current, item]
                          : current.filter(existing => existing !== item),
                      )
                    }
                  />
                  {item}
                </label>
              ))}
            </fieldset>
            <button className={BUTTON_CLASS} disabled={busy || !allowedSources.length}>
              {t('登记设备', 'Register device')}
            </button>
          </form>

          {devices.map(device => (
            <div
              key={device.id}
              className="space-y-2 rounded-[12px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] p-3.5 text-[length:var(--text-xs)]"
            >
              <p>
                {device.name} · {device.id} · …{device.tokenHint}{' '}
                {device.revokedAt ? t('已吊销', 'Revoked') : ''}
              </p>
              <p className="text-[var(--color-text-muted)]">
                {t('已授权来源：', 'Allowed sources: ')}
                {device.allowedSources.join(', ')}
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  className={BUTTON_CLASS}
                  disabled={busy || !!device.revokedAt}
                  onClick={() =>
                    void run(async () => {
                      const result = await request(`/${device.id}/rotate`, 'POST');
                      await loadDevices();
                      setSecret(result.token);
                    })
                  }
                >
                  {t('轮换凭据', 'Rotate token')}
                </button>
                <button
                  className={BUTTON_CLASS}
                  disabled={busy || !!device.revokedAt}
                  onClick={() =>
                    void run(async () => {
                      await request(`/${device.id}`, 'DELETE');
                      await loadDevices();
                    })
                  }
                >
                  {t('吊销', 'Revoke')}
                </button>
                <button
                  className={BUTTON_CLASS}
                  disabled={busy}
                  onClick={() => {
                    const value = window.prompt(t('新设备名称', 'New device name'), device.name);
                    if (value) {
                      void run(async () => {
                        await request(`/${device.id}`, 'PATCH', { name: value });
                        await loadDevices();
                      });
                    }
                  }}
                >
                  {t('改名', 'Rename')}
                </button>
                <button
                  className={BUTTON_CLASS}
                  disabled={busy || !!device.revokedAt}
                  onClick={() => setBinding(binding === device.id ? '' : device.id)}
                >
                  {t('绑定来源范围', 'Bind source scope')}
                </button>
                <button
                  className={BUTTON_CLASS}
                  disabled={busy || !!device.revokedAt}
                  onClick={() => {
                    setEditingSources(editingSources === device.id ? '' : device.id);
                    setSourceDraft(device.allowedSources);
                  }}
                >
                  {t('编辑来源', 'Edit sources')}
                </button>
              </div>

              {editingSources === device.id && (
                <form
                  className="space-y-2"
                  onSubmit={event => {
                    event.preventDefault();
                    void run(async () => {
                      await request(`/${device.id}`, 'PATCH', { allowedSources: sourceDraft });
                      setEditingSources('');
                      await loadDevices();
                    });
                  }}
                >
                  <fieldset className="flex flex-wrap gap-3">
                    <legend className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
                      {t('允许自动同步的数据源', 'Sources allowed to sync automatically')}
                    </legend>
                    {sources.map(item => (
                      <label key={item} className="flex items-center gap-1 text-[length:var(--text-xs)]">
                        <input
                          type="checkbox"
                          className="accent-[var(--color-accent)]"
                          checked={sourceDraft.includes(item)}
                          onChange={event =>
                            setSourceDraft(current =>
                              event.target.checked
                                ? [...current, item]
                                : current.filter(existing => existing !== item),
                            )
                          }
                        />
                        {item}
                      </label>
                    ))}
                  </fieldset>
                  <button className={BUTTON_CLASS} disabled={busy || !sourceDraft.length}>
                    {t('保存来源', 'Save sources')}
                  </button>
                </form>
              )}

              {binding === device.id && (
                <form
                  className="flex w-full flex-wrap items-center gap-2"
                  onSubmit={event => {
                    event.preventDefault();
                    void run(async () => {
                      await request(`/${device.id}/scopes`, 'POST', {
                        source,
                        sessionId: session,
                        originId: origin,
                      });
                      setBinding('');
                      setSession('');
                      setOrigin('');
                    });
                  }}
                >
                  <select
                    aria-label={t('来源', 'Source')}
                    className={`${INPUT_CLASS} min-w-0 flex-1 basis-32`}
                    value={source}
                    onChange={event => setSource(event.target.value)}
                  >
                    {device.allowedSources.map(item => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                  <input
                    aria-label="Session ID"
                    className={`${INPUT_CLASS} min-w-0 flex-1 basis-48`}
                    value={session}
                    onChange={event => setSession(event.target.value)}
                    required
                    maxLength={512}
                  />
                  <input
                    aria-label="Origin ID"
                    className={`${INPUT_CLASS} min-w-0 flex-1 basis-48`}
                    value={origin}
                    onChange={event => setOrigin(event.target.value)}
                    required
                    maxLength={512}
                  />
                  <button className={`${BUTTON_CLASS} shrink-0`} disabled={busy}>
                    {t('确认绑定', 'Confirm binding')}
                  </button>
                </form>
              )}
            </div>
          ))}
        </>
      )}

      {reviews && (
        <div
          data-testid="sync-review-list"
          className="space-y-2 rounded-[12px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] p-3.5 text-[length:var(--text-xs)]"
        >
          <p className="font-medium text-[var(--color-text)]">
            {t('历史冲突审阅', 'Historical review queue')}
          </p>
          <p className="text-[var(--color-text-muted)]">
            {t(
              '审阅接受暂时冻结，等待账本校验修复；不要删除或重置本地 outbox',
              'Review acceptance is temporarily frozen while ledger validation is repaired. Do not delete or reset the local outbox',
            )}
          </p>
          {reviews.length === 0 ? (
            <p className="text-[var(--color-text-muted)]">
              {t('当前没有待审阅的同步冲突', 'No sync conflicts are waiting for review')}
            </p>
          ) : (
            reviews.map(review => (
              <div
                key={review.id}
                className="space-y-1 border-t border-[var(--color-border-faint)] pt-2 first:border-0 first:pt-0"
              >
                <p>
                  {review.source} · {review.sessionSummary} · {review.code}
                </p>
                <p className="text-[var(--color-text-subtle)]">
                  {new Date(review.createdAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}
                </p>
                <p>
                  {review.oldDataRetained
                    ? t('旧数据仍然可见，未被静默删除', 'The previous visible data remains retained')
                    : t('当前没有上一有效版本', 'No previous visible version is available')}
                </p>
                <p className="text-[var(--color-text-muted)]">
                  {t(
                    '下一步：先修正来源证据；不要删除或重置本地 outbox',
                    'Next: correct the source evidence. Do not delete or reset the local outbox',
                  )}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {secret && (
        <div
          role="status"
          className="space-y-2 rounded-[12px] border border-[var(--badge-emerald-border)] bg-[var(--color-surface-card,var(--color-bg))] p-3.5"
        >
          <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
            {t(
              '凭据仅在本次操作后显示，请存入设备安全存储',
              'This token is shown once. Save it in secure device storage.',
            )}
          </p>
          <code className="block break-all select-all text-[length:var(--text-xs)]">{secret}</code>
          <button className={BUTTON_CLASS} onClick={() => setSecret(null)}>
            {t('关闭凭据', 'Dismiss token')}
          </button>
        </div>
      )}
    </section>
  );
}
