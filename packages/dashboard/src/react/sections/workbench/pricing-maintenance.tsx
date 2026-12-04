'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { dashboardEndpoints } from '../../../endpoints';
import { formatCompactTokens, formatDateTimeShort } from '../../formatters';
import { OwnerReauthentication } from '../../components/owner-reauthentication';
import { PricingDatePicker } from './pricing-date-picker';
import { IconChevronRight } from './workbench-icons';

type Candidate = {
  id: string; exact: boolean; url: string; observedAt: string; verifiedFrom?: number;
  missing: { model: string; source: string; firstSeen: number; tokens: number };
  rate: { model: string; perMillion: { input: string; output: string; cacheRead: string }; cacheWriteTtl: { '5m': string; '1h': string } };
};
type Report = { candidates: Candidate[]; error?: string; reviewRequired?: boolean };
const disclosures = 'cursor-pointer list-none rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring-focus,var(--color-accent))] [&::-webkit-details-marker]:hidden';

async function submit(url: string, body: object) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export function PricingMaintenance() {
  const t = useTranslations('dashboard.workbench.pricingMaintenance');
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<Report | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch(dashboardEndpoints.pricing, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw Error();
        setReport(await response.json());
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [open]);
  return (
    <div className="space-y-1.5">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
        className={`${disclosures} inline-flex min-h-8 items-center gap-1 px-1 text-[0.7rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]`}>
        <IconChevronRight className={`size-3 transition-transform ${open ? 'rotate-90' : ''}`} />
        {t('title')}
      </button>
      <div id={panelId} hidden={!open} className="space-y-1.5">
        {open && <>
          {failed || report?.error || report?.reviewRequired ? (
            <p role="status" className="rounded-[9px] border border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] px-3 py-2 text-[0.68rem] text-[var(--badge-amber-fg)]">
              {failed || report?.error ? t('unavailable') : t('review')}
            </p>
          ) : null}
          {report?.candidates.length ? (
            <ul className="divide-y divide-[var(--color-border-faint)] rounded-[10px] border border-[var(--color-border-faint)]">
              {report.candidates.map(candidate => <li key={candidate.id}><PricingCandidate candidate={candidate} /></li>)}
            </ul>
          ) : !failed && !report?.error && (
            <p role="status" className="rounded-[9px] border border-[var(--color-border-faint)] px-3 py-2 text-[0.72rem] text-[var(--color-text-muted)]">
              {report === undefined ? t('loading') : t('empty')}
            </p>
          )}
        </>}
      </div>
    </div>
  );
}

function PricingCandidate({ candidate }: { candidate: Candidate }) {
  const t = useTranslations('dashboard.workbench.pricingMaintenance');
  const suggested = Math.min(candidate.missing.firstSeen, candidate.verifiedFrom ?? candidate.missing.firstSeen);
  const [effective, setEffective] = useState(new Date(suggested).toISOString().slice(0, 10));
  const [state, setState] = useState<'idle' | 'saved' | 'failed' | 'reauth'>('idle');
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const rate = candidate.rate;
  const inputId = useId();
  const formId = `${inputId}-form`;
  const fields = [
    ['input', rate.perMillion.input],
    ['output', rate.perMillion.output],
    ['cacheRead', rate.perMillion.cacheRead],
    ['write5m', rate.cacheWriteTtl['5m']],
    ['write1h', rate.cacheWriteTtl['1h']],
  ] as const;

  async function confirm(credentials?: { password: string; code: string }) {
    setBusy(true);
    setAuthError('');
    try {
      if (credentials) {
        const auth = await submit(dashboardEndpoints.reauthenticate, credentials);
        if (!auth.ok) {
          const { error } = await auth.json() as { error?: string };
          setAuthError(error ?? 'service_unavailable');
          return;
        }
      }
      const result = await submit(dashboardEndpoints.pricing, { id: candidate.id, effectiveFrom: Date.parse(effective + 'T00:00:00Z') });
      setState(result.status === 428 ? 'reauth' : result.ok ? 'saved' : 'failed');
    } catch {
      if (credentials) setAuthError('service_unavailable');
      else setState('failed');
    } finally { setBusy(false); }
  }
  function submitDate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void confirm();
  }

  return <details className="group">
    <summary className={`${disclosures} flex min-h-9 items-center justify-between gap-2 px-3 py-1.5 text-[0.72rem] transition-colors hover:bg-[var(--color-row-bg)]`}>
      <span className="flex min-w-0 items-center gap-1.5">
        <IconChevronRight className="size-3 shrink-0 text-[var(--color-text-muted)] transition-transform group-open:rotate-90" />
        <span className="truncate font-mono text-[0.68rem] text-[var(--color-text)]" title={candidate.missing.model}>{candidate.missing.model}</span>
      </span>
      <span className="shrink-0 font-mono text-[0.68rem] tabular-nums text-[var(--color-text-muted)]">{formatCompactTokens(candidate.missing.tokens)}</span>
    </summary>
    <div className="space-y-2.5 border-t border-[var(--color-border-faint)] px-3 pt-2.5 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="min-w-0 break-all font-mono text-[0.71rem] text-[var(--color-text)]">{rate.model}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className={`rounded-full px-1.5 py-0.5 text-[0.62rem] ${candidate.exact
            ? 'bg-[var(--surface-chip-bg,var(--color-row-bg))] text-[var(--color-text-muted)]'
            : 'bg-[var(--badge-amber-bg)] text-[var(--badge-amber-fg)]'}`}>
            {t(candidate.exact ? 'exact' : 'alias')}
          </span>
          {state !== 'reauth' && state !== 'saved' ? (
            <button
              type="submit"
              form={formId}
              disabled={busy}
              className="inline-flex h-7 cursor-pointer items-center rounded-full border border-[var(--color-border)] bg-[var(--color-row-bg)] px-2.5 text-[0.65rem] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--surface-chip-bg,var(--color-row-bg))] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ring-focus,var(--color-accent))] disabled:cursor-default disabled:opacity-50"
            >
              {t(busy ? 'saving' : 'confirm')}
            </button>
          ) : null}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[0.65rem] text-[var(--color-text-muted)]">
        <span className="min-w-0 font-mono tabular-nums">{candidate.missing.source} · {t('observed', { date: formatDateTimeShort(candidate.observedAt) })}</span>
        <a className="font-medium underline decoration-[var(--color-border)] underline-offset-2 hover:text-[var(--color-text)]"
          href={candidate.url} target="_blank" rel="noreferrer">{t('official')}</a>
      </div>
      <div className="space-y-1.5 rounded-[8px] bg-[var(--color-row-bg)] px-2.5 py-2">
        <p className="text-[0.62rem] text-[var(--color-text-soft)]">{t('unit')}</p>
        <dl className="grid grid-cols-3 gap-x-2 gap-y-1.5">
          {fields.map(([label, amount]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-[0.64rem] text-[var(--color-text-muted)]">{t(label)}</dt>
              <dd className="font-mono text-[0.72rem] tabular-nums text-[var(--color-text)]">${amount}</dd>
            </div>
          ))}
        </dl>
      </div>
      {state === 'reauth' ? (
        <OwnerReauthentication busy={busy} authError={authError}
          reauthenticate={(password, code) => confirm({ password, code })}
          cancelReauthentication={() => setState('idle')}
          labels={{ hint: t('authHint'), action: t('reauth'), pending: t('saving') }} />
      ) : state !== 'saved' ? (
        <form id={formId} className="flex flex-wrap items-center gap-x-2 gap-y-1.5" onSubmit={submitDate}>
          <label className="text-[0.65rem] text-[var(--color-text-muted)]" htmlFor={inputId}>
            {t('effective')}
          </label>
          <PricingDatePicker
            id={inputId}
            value={effective}
            max={new Date(candidate.missing.firstSeen).toISOString().slice(0, 10)}
            disabled={busy}
            onChange={setEffective}
          />
        </form>
      ) : null}
      <div role="status" id={inputId + '-feedback'} className="empty:hidden">
        {state === 'saved' ? (
          <p className="flex items-center gap-1.5 rounded-[8px] border border-[var(--color-border-faint)] px-2.5 py-1.5 text-[0.7rem] text-[var(--color-text-muted)]">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--badge-emerald-dot)]" />
            {t('saved')}
          </p>
        ) : state === 'failed' ? <p className="text-[0.7rem] text-[var(--badge-rose-fg)]">{t('failed')}</p> : null}
      </div>
    </div>
  </details>;
}
