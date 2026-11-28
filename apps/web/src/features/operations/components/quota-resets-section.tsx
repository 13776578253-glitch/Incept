'use client';

import { Clock, Edit3, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  computeNextResetAt,
  QUOTA_PROVIDER_PRESETS,
  QUOTA_RESET_CYCLES,
  QUOTA_RESET_KINDS,
  type QuotaResetCreateInput,
  type QuotaResetCycle,
  type QuotaResetKind,
  type QuotaResetRecord,
} from '../types';
import {
  formatCountdown,
  formatDateTime,
  getCycleLabel,
  getKindLabel,
  toDateTimeLocalInput,
} from '../format';
import { StatusBadge } from './status-badge';

const inputClass =
  'min-h-8.5 w-full min-w-0 rounded-[9px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-2.5 text-[length:var(--text-xs)] text-[var(--color-text)] outline-none placeholder:text-[var(--color-text-subtle)] focus:border-[var(--color-border-focus,var(--color-border-strong))]';
const buttonClass =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-[9px] border border-[var(--color-border-subtle,var(--color-border))] bg-[var(--color-surface-card,var(--color-bg))] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text)] transition-all hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';
const primaryButtonClass =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-[9px] bg-[var(--color-primary-bg)] px-3.5 text-[length:var(--text-xs)] font-medium text-[color:var(--color-primary-fg)] transition-all hover:brightness-[1.06] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';

function kindTone(kind: QuotaResetKind): 'emerald' | 'rose' | 'sky' | 'indigo' {
  switch (kind) {
    case 'reset':
      return 'emerald';
    case 'exhausted':
      return 'rose';
    case 'topup':
      return 'sky';
    case 'window_start':
      return 'indigo';
  }
}

type DraftState = {
  provider: string;
  accountLabel: string;
  modelScope: string;
  cycle: QuotaResetCycle;
  kind: QuotaResetKind;
  resetAtLocal: string;
  nextResetAtLocal: string;
  autoNext: boolean;
  quotaLabel: string;
  note: string;
};

function makeEmptyDraft(nowIso = new Date().toISOString()): DraftState {
  const nextIso = computeNextResetAt(nowIso, 'rolling_5h');
  return {
    provider: '',
    accountLabel: '',
    modelScope: '',
    cycle: 'rolling_5h',
    kind: 'reset',
    resetAtLocal: toDateTimeLocalInput(nowIso),
    nextResetAtLocal: nextIso ? toDateTimeLocalInput(nextIso) : '',
    autoNext: true,
    quotaLabel: '',
    note: '',
  };
}

function recordToDraft(record: QuotaResetRecord): DraftState {
  return {
    provider: record.provider,
    accountLabel: record.accountLabel,
    modelScope: record.modelScope,
    cycle: record.cycle,
    kind: record.kind,
    resetAtLocal: toDateTimeLocalInput(record.resetAt),
    nextResetAtLocal: record.nextResetAt ? toDateTimeLocalInput(record.nextResetAt) : '',
    autoNext: false,
    quotaLabel: record.quotaLabel,
    note: record.note,
  };
}

export function QuotaResetsSection({
  records,
  locale,
  initialNowIso,
  onRecordsChange,
}: {
  records: QuotaResetRecord[];
  locale: 'zh' | 'en';
  initialNowIso: string;
  onRecordsChange: (nextRecords: QuotaResetRecord[]) => void;
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [nowMs, setNowMs] = useState(() => Date.parse(initialNowIso) || 0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState>(() => makeEmptyDraft(initialNowIso));
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const syncNow = () => setNowMs(Date.now());
    syncNow();
    const timer = window.setInterval(syncNow, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Group latest record per (provider, accountLabel, modelScope) pool for countdown cards
  const activePools = useMemo(() => {
    const map = new Map<string, QuotaResetRecord>();
    for (const record of records) {
      const key = `${record.provider.toLowerCase()}::${record.accountLabel.toLowerCase()}::${record.modelScope.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, record);
      }
    }
    return [...map.values()].sort((a, b) => {
      const aNext = a.nextResetAt ? Date.parse(a.nextResetAt) : Number.POSITIVE_INFINITY;
      const bNext = b.nextResetAt ? Date.parse(b.nextResetAt) : Number.POSITIVE_INFINITY;
      if (aNext !== bNext) return aNext - bNext;
      return Date.parse(b.resetAt) - Date.parse(a.resetAt);
    });
  }, [records]);

  const providers = useMemo(
    () => [...new Set(records.map((item) => item.provider))].sort((a, b) => a.localeCompare(b)),
    [records],
  );

  const filteredRecords = useMemo(
    () =>
      records.filter((record) => {
        if (providerFilter !== 'all' && record.provider !== providerFilter) return false;
        if (kindFilter !== 'all' && record.kind !== kindFilter) return false;
        return true;
      }),
    [records, providerFilter, kindFilter],
  );

  function openCreateForm() {
    setEditingId(null);
    setDraft(makeEmptyDraft());
    setError(null);
    setFormOpen(true);
  }

  function openEditForm(record: QuotaResetRecord) {
    setEditingId(record.id);
    setDraft(recordToDraft(record));
    setError(null);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setError(null);
  }

  function updateDraftResetOrCycle(patch: Partial<Pick<DraftState, 'resetAtLocal' | 'cycle'>>) {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      if (next.autoNext && next.resetAtLocal) {
        const parsed = Date.parse(next.resetAtLocal);
        if (Number.isFinite(parsed)) {
          const computed = computeNextResetAt(new Date(parsed).toISOString(), next.cycle);
          next.nextResetAtLocal = computed ? toDateTimeLocalInput(computed) : '';
        }
      }
      return next;
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const resetMs = Date.parse(draft.resetAtLocal);
    if (!Number.isFinite(resetMs)) {
      setError(t('请填写有效的记录时间', 'Please enter a valid reset timestamp.'));
      return;
    }
    const resetAtIso = new Date(resetMs).toISOString();
    let nextResetAtIso: string | null = null;
    if (draft.nextResetAtLocal.trim()) {
      const nextMs = Date.parse(draft.nextResetAtLocal);
      if (!Number.isFinite(nextMs)) {
        setError(t('请填写有效的下次重置时间', 'Please enter a valid next reset timestamp.'));
        return;
      }
      nextResetAtIso = new Date(nextMs).toISOString();
    }

    const payload: QuotaResetCreateInput = {
      provider: draft.provider.trim(),
      accountLabel: draft.accountLabel.trim(),
      modelScope: draft.modelScope.trim(),
      cycle: draft.cycle,
      kind: draft.kind,
      resetAt: resetAtIso,
      nextResetAt: nextResetAtIso,
      quotaLabel: draft.quotaLabel.trim(),
      note: draft.note.trim(),
    };

    setBusy(true);
    try {
      const endpoint = editingId
        ? `/api/internal/operations/quota-resets/${editingId}`
        : '/api/internal/operations/quota-resets';
      const response = await fetch(endpoint, {
        method: editingId ? 'PATCH' : 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as {
        store?: { updatedAt?: string | null; records: QuotaResetRecord[] };
        error?: string;
      };
      if (!response.ok || !data.store) {
        throw new Error(data.error ?? 'SAVE_FAILED');
      }
      onRecordsChange(data.store.records);
      if (data.store.updatedAt) {
        const parsed = Date.parse(data.store.updatedAt);
        if (Number.isFinite(parsed)) setNowMs(parsed);
      }
      closeForm();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('保存记录失败，请稍后重试', 'Failed to save quota reset record.'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickReset(pool: QuotaResetRecord) {
    setBusy(true);
    setError(null);
    const nowIso = new Date().toISOString();
    const payload: QuotaResetCreateInput = {
      provider: pool.provider,
      accountLabel: pool.accountLabel,
      modelScope: pool.modelScope,
      cycle: pool.cycle,
      kind: 'reset',
      resetAt: nowIso,
      nextResetAt: computeNextResetAt(nowIso, pool.cycle),
      quotaLabel: pool.quotaLabel,
      note: '',
    };
    try {
      const response = await fetch('/api/internal/operations/quota-resets', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as {
        store?: { updatedAt?: string | null; records: QuotaResetRecord[] };
        error?: string;
      };
      if (!response.ok || !data.store) {
        throw new Error(data.error ?? 'QUICK_RESET_FAILED');
      }
      onRecordsChange(data.store.records);
      const parsed = Date.parse(data.store.updatedAt ?? nowIso);
      if (Number.isFinite(parsed)) setNowMs(parsed);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('快捷记录失败，请稍后重试', 'Quick reset failed.'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/internal/operations/quota-resets/${id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = (await response.json()) as { store?: { records: QuotaResetRecord[] }; error?: string };
      if (!response.ok || !data.store) {
        throw new Error(data.error ?? 'DELETE_FAILED');
      }
      onRecordsChange(data.store.records);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('删除记录失败，请稍后重试', 'Failed to delete record.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header & Add Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
            {t('模型额度重置记录', 'Model quota reset records')}
          </h3>
          <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
            {t(
              '记录各订阅或模型池的 5h 滚动窗口、周/月额度重置、触顶耗尽与补充节点',
              'Track 5h rolling windows, weekly/monthly subscription resets, exhaustion events, and credit top-ups.',
            )}
          </p>
        </div>
        <button
          type="button"
          className={primaryButtonClass}
          onClick={() => (formOpen && !editingId ? closeForm() : openCreateForm())}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          <span>{t('新增重置记录', 'Log quota event')}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[var(--badge-rose-border)] bg-[var(--badge-rose-bg)] px-3 py-2 text-[length:var(--text-xs)] text-[var(--badge-rose-fg)]"
        >
          {error}
        </div>
      )}

      {/* Active Pools & Countdowns */}
      {activePools.length > 0 && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {activePools.map((pool) => {
            const countdown = formatCountdown(pool.nextResetAt, nowMs, locale);
            return (
              <article
                key={pool.id}
                className="flex flex-col justify-between gap-3 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-card-sm)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4 className="truncate text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
                        {pool.provider}
                      </h4>
                      {pool.accountLabel && (
                        <span className="rounded-md bg-[var(--surface-chip-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                          {pool.accountLabel}
                        </span>
                      )}
                    </div>
                    {pool.modelScope && (
                      <p className="mt-0.5 truncate text-[11px] text-[var(--color-text-muted)]">
                        {pool.modelScope}
                      </p>
                    )}
                  </div>
                  <StatusBadge tone={kindTone(pool.kind)} label={getKindLabel(pool.kind, locale)} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] bg-[var(--color-surface)] px-2.5 py-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--color-text)]">
                    <Clock aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                    <span className={countdown.isDue ? 'text-[var(--badge-amber-fg)]' : ''}>
                      {countdown.label}
                    </span>
                  </span>
                  <span className="rounded bg-[var(--surface-chip-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-text-muted)]">
                    {getCycleLabel(pool.cycle, locale)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border-faint)] pt-2.5 text-[11px]">
                  <div className="min-w-0 text-[var(--color-text-subtle)]">
                    <span className="font-mono tabular-nums">
                      {t('上次', 'Last')} {formatDateTime(pool.resetAt, locale)}
                    </span>
                    {pool.quotaLabel && <span className="ml-2 text-[var(--color-text-muted)]">{pool.quotaLabel}</span>}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleQuickReset(pool)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-[7px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2 py-1 text-[11px] font-medium text-[var(--color-text)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
                  >
                    <RotateCcw aria-hidden="true" className="size-3" />
                    <span>{t('记录刚重置', 'Reset now')}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Form */}
      {formOpen && (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="space-y-3 rounded-[14px] border border-[var(--color-border-strong)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
              {editingId
                ? t('编辑额度重置记录', 'Edit quota reset record')
                : t('记录新的额度事件', 'New quota event')}
            </h4>
            <button
              type="button"
              onClick={closeForm}
              aria-label={t('关闭表单', 'Close form')}
              className="rounded-md p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] cursor-pointer"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          {/* Provider Preset Chips */}
          <div className="flex flex-wrap gap-1.5">
            {QUOTA_PROVIDER_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, provider: preset }))}
                className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                  draft.provider === preset
                    ? 'border-[var(--color-border-strong)] bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                    : 'border-[var(--color-border-faint)] bg-[var(--surface-chip-bg)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('服务商 / 来源 *', 'Provider / source *')}
              </span>
              <input
                type="text"
                required
                maxLength={80}
                placeholder={t('例如 Claude Code / Codex', 'e.g. Claude Code / Codex')}
                className={inputClass}
                value={draft.provider}
                onChange={(e) => setDraft((prev) => ({ ...prev, provider: e.target.value }))}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('账号 / 订阅档位', 'Account / plan')}
              </span>
              <input
                type="text"
                maxLength={80}
                placeholder={t('例如 Max 20x / Pro / 主号', 'e.g. Max 20x / Pro')}
                className={inputClass}
                value={draft.accountLabel}
                onChange={(e) => setDraft((prev) => ({ ...prev, accountLabel: e.target.value }))}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('模型范围', 'Model scope')}
              </span>
              <input
                type="text"
                maxLength={120}
                placeholder={t('例如 Opus 4.6 / GPT-5.4 / 全模型', 'e.g. Opus / GPT-5 / All models')}
                className={inputClass}
                value={draft.modelScope}
                onChange={(e) => setDraft((prev) => ({ ...prev, modelScope: e.target.value }))}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('事件类型', 'Event kind')}
              </span>
              <select
                className={inputClass}
                value={draft.kind}
                onChange={(e) => setDraft((prev) => ({ ...prev, kind: e.target.value as QuotaResetKind }))}
              >
                {QUOTA_RESET_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {getKindLabel(kind, locale)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('重置周期', 'Reset cycle')}
              </span>
              <select
                className={inputClass}
                value={draft.cycle}
                onChange={(e) => updateDraftResetOrCycle({ cycle: e.target.value as QuotaResetCycle })}
              >
                {QUOTA_RESET_CYCLES.map((cycle) => (
                  <option key={cycle} value={cycle}>
                    {getCycleLabel(cycle, locale)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('额度标注（选填）', 'Quota label (optional)')}
              </span>
              <input
                type="text"
                maxLength={80}
                placeholder={t('例如 100% / $200 / 500次', 'e.g. 100% / $200 / 500 reqs')}
                className={inputClass}
                value={draft.quotaLabel}
                onChange={(e) => setDraft((prev) => ({ ...prev, quotaLabel: e.target.value }))}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('发生时间 *', 'Event time *')}
              </span>
              <input
                type="datetime-local"
                required
                className={inputClass}
                value={draft.resetAtLocal}
                onChange={(e) => updateDraftResetOrCycle({ resetAtLocal: e.target.value })}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('下次预计重置', 'Next expected reset')}
              </span>
              <input
                type="datetime-local"
                className={inputClass}
                value={draft.nextResetAtLocal}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoNext: false, nextResetAtLocal: e.target.value }))
                }
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--color-text-muted)]">
                {t('备注', 'Note')}
              </span>
              <input
                type="text"
                maxLength={500}
                placeholder={t('例如 触发 5h 限流，切至备用模型', 'e.g. Hit 5h cap, switched to fallback')}
                className={inputClass}
                value={draft.note}
                onChange={(e) => setDraft((prev) => ({ ...prev, note: e.target.value }))}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border-faint)] pt-3">
            <button type="button" className={buttonClass} onClick={closeForm} disabled={busy}>
              {t('取消', 'Cancel')}
            </button>
            <button type="submit" className={primaryButtonClass} disabled={busy || !draft.provider.trim()}>
              {editingId ? t('保存修改', 'Save changes') : t('保存记录', 'Save record')}
            </button>
          </div>
        </form>
      )}

      {/* Filterable Timeline Table */}
      <section className="rounded-[14px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t('按服务商筛选', 'Filter by provider')}
              className="min-h-7.5 rounded-[8px] border border-[var(--color-border-input,var(--color-border))] bg-[var(--color-surface)] px-2.5 text-[11px] text-[var(--color-text)] outline-none"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
            >
              <option value="all">{t('全部服务商', 'All providers')}</option>
              {providers.map((provider) => (
                <option key={provider} value={provider}>
                  {provider}
                </option>
              ))}
            </select>

            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] ${
                  kindFilter === 'all'
                    ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                    : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                {t('全部', 'All')}
              </button>
              {QUOTA_RESET_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setKindFilter(kind)}
                  className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] ${
                    kindFilter === kind
                      ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {getKindLabel(kind, locale)}
                </button>
              ))}
            </div>
          </div>

          <span className="font-mono text-[11px] text-[var(--color-text-subtle)]">
            {filteredRecords.length} / {records.length} {t('条记录', 'records')}
          </span>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[var(--color-border-subtle)] px-4 py-8 text-center">
            <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
              {records.length === 0
                ? t(
                    '暂无模型额度重置记录，点击右上角「新增重置记录」开始追踪',
                    'No quota reset records yet. Click "Log quota event" to start tracking.',
                  )
                : t('当前筛选条件下没有匹配记录', 'No records match the current filter.')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead>
                <tr className="border-b border-[var(--color-border-table-head)] text-[var(--color-text-subtle)]">
                  <th className="py-1.5 pr-3 font-medium">{t('服务商 / 模型池', 'Provider / pool')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('事件', 'Event')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('周期', 'Cycle')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('发生时间', 'Occurred at')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('下次重置', 'Next reset')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('额度与备注', 'Quota & note')}</th>
                  <th className="py-1.5 text-right font-medium">{t('操作', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border-faint)]">
                {filteredRecords.map((record) => (
                  <tr key={record.id} className="hover:bg-[var(--color-row-hover-bg)]">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[var(--color-text)]">
                        {record.provider}
                        {record.accountLabel && (
                          <span className="ml-1.5 font-normal text-[var(--color-text-muted)]">
                            · {record.accountLabel}
                          </span>
                        )}
                      </div>
                      {record.modelScope && (
                        <div className="text-[10px] text-[var(--color-text-subtle)]">{record.modelScope}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge tone={kindTone(record.kind)} label={getKindLabel(record.kind, locale)} />
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[var(--color-text-muted)]">
                      {getCycleLabel(record.cycle, locale)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-[var(--color-text)]">
                      {formatDateTime(record.resetAt, locale)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-[var(--color-text-muted)]">
                      {formatDateTime(record.nextResetAt, locale)}
                    </td>
                    <td className="max-w-[260px] py-2.5 pr-3">
                      {record.quotaLabel && (
                        <span className="mr-1.5 rounded bg-[var(--surface-chip-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-text)]">
                          {record.quotaLabel}
                        </span>
                      )}
                      <span className="text-[var(--color-text-muted)]">{record.note || '—'}</span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {confirmDeleteId === record.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(record.id)}
                            className="cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium text-[var(--badge-rose-fg)] hover:bg-[var(--badge-rose-bg)]"
                          >
                            {t('确认删除', 'Confirm')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                          >
                            {t('取消', 'Cancel')}
                          </button>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={t(`编辑 ${record.provider}`, `Edit ${record.provider}`)}
                            onClick={() => openEditForm(record)}
                            className="cursor-pointer rounded p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
                          >
                            <Edit3 aria-hidden="true" className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t(`删除 ${record.provider}`, `Delete ${record.provider}`)}
                            onClick={() => setConfirmDeleteId(record.id)}
                            className="cursor-pointer rounded p-1 text-[var(--color-text-muted)] hover:bg-[var(--badge-rose-bg)] hover:text-[var(--badge-rose-fg)]"
                          >
                            <Trash2 aria-hidden="true" className="size-3.5" />
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
