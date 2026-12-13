'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import {
  isExcludedBillingModelName,
  isInformationalRequestUsageGap,
  type BillingReadResponse,
  type TokenDashboardData,
} from '../../../domain';
import { dashboardEndpoints } from '../../../endpoints';
import { formatCompactTokens, formatDateTimeShort } from '../../formatters';
import { remoteStatus, type RemoteDevice, type RemoteStatus } from '../../hooks/remote-refresh';
import type { BillingPreview } from '../../hooks/use-billing-preview';
import { PricingMaintenance } from './pricing-maintenance';

export type DashboardOverviewData = TokenDashboardData;
export type PublicBillingSnapshot = BillingPreview;

export type DiagnosticsSummary = {
  alertCount: number;
  unpricedCount: number;
  unpricedModels: string[];
  informationalGapCount: number;
  activeSourceCount: number;
  totalSourceCount: number;
  managedBillingUnavailable: boolean;
  attentionFingerprint: string | null;
};

type UnpricedDiagnosticItem = {
  key: string;
  model: string;
  reasonKey:
    | 'diagnosticsReasonRateMissing'
    | 'diagnosticsReasonComponentMissing'
    | 'diagnosticsReasonOther';
  tokens: number;
  observations?: number;
};

const COMPACT_UNPRICED_LIMIT = 6;
const COLLECTOR_LABELS = {
  codex: 'Codex',
  commandcode: 'CommandCode',
  claudeCode: 'Claude Code',
  kimiCode: 'Kimi Code',
};

export const DASHBOARD_DISMISSED_NOTICE_STORAGE_KEY = 'incept-dashboard-dismissed-notice-v1';
const DASHBOARD_DISMISSED_NOTICE_EVENT = 'incept:dashboard-dismissed-notice-change';

export function readDismissedDiagnosticsNotice(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage.getItem(DASHBOARD_DISMISSED_NOTICE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function dismissDiagnosticsNotice(fingerprint: string): void {
  if (typeof window === 'undefined' || !fingerprint) return;
  try {
    window.localStorage.setItem(DASHBOARD_DISMISSED_NOTICE_STORAGE_KEY, fingerprint);
  } catch {
    // Ignore private browsing / storage quota errors
  }
  window.dispatchEvent(new CustomEvent(DASHBOARD_DISMISSED_NOTICE_EVENT));
}

export function clearDismissedDiagnosticsNotice(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DASHBOARD_DISMISSED_NOTICE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(DASHBOARD_DISMISSED_NOTICE_EVENT));
}

function subscribeDismissedNotice(callback: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const onCustom = () => callback();
  const onStorage = (event: StorageEvent) => {
    if (event.key === DASHBOARD_DISMISSED_NOTICE_STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener(DASHBOARD_DISMISSED_NOTICE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DASHBOARD_DISMISSED_NOTICE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export function useDismissedDiagnosticsNotice(): string | null {
  return useSyncExternalStore(
    subscribeDismissedNotice,
    readDismissedDiagnosticsNotice,
    () => null,
  );
}

function pickDiagnosticDevice(
  remoteInfo?: RemoteStatus | null,
  remoteDevice?: string,
): RemoteDevice | undefined {
  if (!remoteInfo?.devices?.length) return undefined;
  if (remoteDevice) {
    const exact = remoteInfo.devices.find((d) => d.id === remoteDevice);
    if (exact) return exact;
  }
  return remoteInfo.devices.find((d) => d.online) ?? remoteInfo.devices[0];
}

function collectUnpricedItems(
  data?: DashboardOverviewData | null,
  billing?: PublicBillingSnapshot | null,
): UnpricedDiagnosticItem[] {
  if (billing?.status === 'ready') {
    const tokenLookup = new Map<string, number>();
    for (const modelRow of billing.data.breakdown?.models ?? []) {
      for (const ch of modelRow.channels) {
        if (ch.unpricedTokens > 0) {
          const k = `${ch.channel}:${modelRow.model}`;
          tokenLookup.set(k, (tokenLookup.get(k) ?? 0) + ch.unpricedTokens);
        }
      }
    }
    return (billing.data.breakdown?.unpriced ?? [])
      .filter((item) => Boolean(item.model))
      .map(
        (item): UnpricedDiagnosticItem => ({
          key: `${item.channel}:${item.model}:${item.reason}`,
          model: item.model,
          reasonKey:
            item.reason === 'RATE_COMPONENT_MISSING'
              ? 'diagnosticsReasonComponentMissing'
              : item.reason === 'RATE_NOT_FOUND'
                ? 'diagnosticsReasonRateMissing'
                : 'diagnosticsReasonOther',
          tokens: tokenLookup.get(`${item.channel}:${item.model}`) ?? 0,
          observations: item.observations,
        }),
      )
      .sort(
        (a, b) =>
          b.tokens - a.tokens ||
          (b.observations ?? 0) - (a.observations ?? 0) ||
          a.model.localeCompare(b.model),
      );
  }

  const byModel = new Map<string, number>();
  for (const item of data?.costs.unpricedModels ?? []) {
    if (!item.modelName || isExcludedBillingModelName(item.modelName)) continue;
    byModel.set(item.modelName, (byModel.get(item.modelName) ?? 0) + item.totalTokens);
  }
  return [...byModel.entries()]
    .map(
      ([model, tokens]): UnpricedDiagnosticItem => ({
        key: model,
        model,
        reasonKey: 'diagnosticsReasonRateMissing',
        tokens,
      }),
    )
    .sort((a, b) => b.tokens - a.tokens || a.model.localeCompare(b.model));
}

export function getDiagnosticsSummary(
  data: DashboardOverviewData | null,
  billing?: PublicBillingSnapshot | null,
  remoteInfo?: RemoteStatus | null,
  remoteDevice?: string,
): DiagnosticsSummary {
  const collectionIssues = data?.collectionIssues ?? [];
  const device = pickDiagnosticDevice(remoteInfo, remoteDevice);
  const integrity = device?.integrity ?? null;
  const preCommitItems = integrity?.items ?? [];
  const preCommitCount = integrity?.actionableSessions ?? 0;
  const requestUsageGaps = integrity?.requestUsageGaps ?? [];
  const alertRequestUsageGaps = requestUsageGaps.filter((gap) => !isInformationalRequestUsageGap(gap));
  const informationalGapCount = requestUsageGaps.filter(isInformationalRequestUsageGap).length;
  const collectorSessionIssues = integrity?.collectorSessionIssues ?? [];

  const alertCount =
    collectionIssues.length +
    preCommitCount +
    alertRequestUsageGaps.length +
    collectorSessionIssues.length;

  const unpricedItems = collectUnpricedItems(data, billing);
  const unpricedCount = unpricedItems.length;
  const unpricedModels = Array.from(new Set(unpricedItems.map((item) => item.model)));

  const sources = data?.sources ?? [];
  const activeSourceCount = sources.filter(
    (src) => src.status === 'active' || src.totalTokens > 0 || src.sessionCount > 0,
  ).length;
  const totalSourceCount = sources.length;
  const managedBillingUnavailable = billing?.status === 'unavailable';

  const hasAttention = alertCount > 0 || unpricedCount > 0 || managedBillingUnavailable;
  const attentionFingerprint = hasAttention
    ? JSON.stringify({
        issues: [...collectionIssues].sort(),
        preCommit: preCommitItems
          .map((item) => `${item.source}:${item.sessionHash}:${item.reason}`)
          .sort(),
        preCommitCount,
        gaps: alertRequestUsageGaps
          .map((item) => `${item.source}:${item.reason}:${item.records}`)
          .sort(),
        collector: collectorSessionIssues
          .map((item) => `${item.source}:${item.sessionHash}:${item.reason}`)
          .sort(),
        unpriced: [...unpricedModels].sort(),
        billingUnavailable: managedBillingUnavailable,
      })
    : null;

  return {
    alertCount,
    unpricedCount,
    unpricedModels,
    informationalGapCount,
    activeSourceCount,
    totalSourceCount,
    managedBillingUnavailable,
    attentionFingerprint,
  };
}

export function useDashboardDiagnosticsData(range: '30d' | 'all' = '30d'): {
  data: DashboardOverviewData | null;
  billing: PublicBillingSnapshot | null;
  remoteInfo: RemoteStatus | null;
  loading: boolean;
  error: boolean;
  refresh: () => void;
} {
  const [data, setData] = useState<DashboardOverviewData | null>(null);
  const [billing, setBilling] = useState<PublicBillingSnapshot | null>(null);
  const [remoteInfo, setRemoteInfo] = useState<RemoteStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const refresh = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setLoading(true);
      setError(false);

      const query = new URLSearchParams({ range });
      const usagePromise = fetch(`${dashboardEndpoints.usage}?${query}`, {
        cache: 'no-store',
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error('USAGE_UNAVAILABLE');
        return (await response.json()) as DashboardOverviewData;
      });

      const billingPromise = fetch(`${dashboardEndpoints.billing}?${query}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response): Promise<PublicBillingSnapshot | null> => {
          if (response.status === 401 || response.status === 403 || response.status === 404) {
            return null;
          }
          if (!response.ok) {
            return { status: 'unavailable' };
          }
          const payload = (await response.json()) as BillingReadResponse;
          return { status: 'ready', data: payload };
        })
        .catch((): PublicBillingSnapshot | null => null);

      const remotePromise = remoteStatus(controller.signal).catch(() => null);

      try {
        const [usageResult, billingResult, remoteResult] = await Promise.all([
          usagePromise,
          billingPromise,
          remotePromise,
        ]);
        if (!active || controller.signal.aborted) return;
        setData(usageResult);
        setBilling(billingResult);
        setRemoteInfo(remoteResult);
        setError(false);
      } catch {
        if (!active || controller.signal.aborted) return;
        setError(true);
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [range, reloadTick]);

  return { data, billing, remoteInfo, loading, error, refresh };
}

export function DashboardDiagnosticsAlertsBody({
  data,
  remoteInfo,
  remoteDevice,
}: {
  data: DashboardOverviewData;
  billing?: PublicBillingSnapshot | null;
  remoteInfo?: RemoteStatus | null;
  remoteDevice?: string;
}) {
  const t = useTranslations('dashboard');
  const collectionIssues = data.collectionIssues ?? [];
  const selectedDevice = pickDiagnosticDevice(remoteInfo, remoteDevice);
  const integrity = selectedDevice?.integrity ?? null;
  const preCommitItems = integrity?.items ?? [];
  const preCommitCount = integrity?.actionableSessions ?? 0;
  const requestUsageGaps = integrity?.requestUsageGaps ?? [];
  const alertRequestUsageGaps = requestUsageGaps.filter((gap) => !isInformationalRequestUsageGap(gap));
  const informationalRequestUsageGaps = requestUsageGaps.filter(isInformationalRequestUsageGap);
  const collectorSessionIssues = integrity?.collectorSessionIssues ?? [];
  const collectionAlertCount =
    collectionIssues.length +
    preCommitCount +
    alertRequestUsageGaps.length +
    collectorSessionIssues.length;

  return (
    <div className="space-y-2.5 px-0 text-[0.76rem]">
      {integrity?.requestUsageSync?.length ? (
        <ul className="divide-y divide-[var(--color-border-faint)]">
          {integrity.requestUsageSync.map((item) => (
            <li
              key={item.source}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5 first:pt-2"
            >
              <span className="font-medium text-[var(--color-text)]">
                {COLLECTOR_LABELS[item.source]}
              </span>
              <span className="sr-only">
                {t('workbench.diagnosticsRequestUsageStatus', {
                  observed: item.observedRecords,
                  pending: item.pendingScopes,
                  review: item.reviewScopes,
                  committed: item.committedRecords,
                })}
              </span>
              <div
                aria-hidden="true"
                className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.68rem] tabular-nums text-[var(--color-text-muted)]"
              >
                <span>{t('workbench.diagnosticsSyncObserved', { count: item.observedRecords })}</span>
                <span>{t('workbench.diagnosticsSyncPending', { count: item.pendingScopes })}</span>
                <span className={item.reviewScopes > 0 ? 'font-medium text-[var(--color-text)]' : undefined}>
                  {t('workbench.diagnosticsSyncReview', { count: item.reviewScopes })}
                </span>
                <span className="text-[var(--color-text)]">
                  {t('workbench.diagnosticsSyncCommitted', { count: item.committedRecords })}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {collectionAlertCount === 0 ? (
        <p className="py-3 text-[0.78rem] text-[var(--color-text-muted)]">
          {t('workbench.diagnosticsNoAlerts')}
        </p>
      ) : (
        <div className="space-y-2.5 py-2">
          {alertRequestUsageGaps.length > 0 || collectorSessionIssues.length > 0 ? (
            <ul className="divide-y divide-[var(--color-border-faint)] border-l-2 border-[var(--color-text-muted)] pl-3">
              {alertRequestUsageGaps.map((item) => (
                <li
                  key={`${item.source}:${item.reason}`}
                  className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-[var(--color-text)]">
                      {COLLECTOR_LABELS[item.source]}
                    </span>
                    <span className="ml-2 text-[var(--color-text-muted)]">
                      {t(`workbench.requestUsageReasons.${item.reason}`)}
                    </span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-mono text-[0.7rem] tabular-nums text-[var(--color-text-muted)]">
                    {item.reportedTokens > 0
                      ? t('workbench.diagnosticsReportedUsage', {
                          count: item.records,
                          tokens: formatCompactTokens(item.reportedTokens),
                        })
                      : t('workbench.diagnosticsEvidenceCount', { count: item.records })}
                  </span>
                </li>
              ))}
              {collectorSessionIssues.map((item) => (
                <li
                  key={`${item.source}:${item.sessionHash}:${item.reason}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0"
                >
                  <span className="font-medium text-[var(--color-text)]">
                    {COLLECTOR_LABELS[item.source]} · {t('workbench.diagnosticsSessionIsolated')}
                  </span>
                  <span className="break-all font-mono text-[0.68rem] text-[var(--color-text-muted)]">
                    {item.sessionHash} · {item.reason}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          {preCommitCount > 0 && integrity ? (
            <div
              data-testid="pre-commit-isolation-panel"
              className="space-y-1.5 border-l-2 border-[var(--color-text-muted)] py-1.5 pl-3 text-[var(--color-text)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[0.74rem] font-medium">
                <span>{t('workbench.diagnosticsSectionPreCommitIsolation')}</span>
                <span className="font-mono text-[0.7rem] tabular-nums text-[var(--color-text-muted)]">
                  {t('workbench.diagnosticsPreCommitSummary', {
                    sessions: preCommitCount,
                    tokens: formatCompactTokens(integrity.totalBlockedTokens),
                  })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[0.66rem] text-[var(--color-text-soft)]">
                {integrity.earliestAffectedAt ? (
                  <span>
                    {t('workbench.diagnosticsPreCommitEarliest', {
                      time: formatDateTimeShort(integrity.earliestAffectedAt),
                    })}
                  </span>
                ) : null}
                {integrity.lastConfirmedRevision !== null ? (
                  <span>
                    {t('workbench.diagnosticsPreCommitConfirmedRev', {
                      rev: integrity.lastConfirmedRevision,
                    })}
                  </span>
                ) : null}
              </div>
              {preCommitItems.length > 0 ? (
                <ul className="divide-y divide-[var(--color-border-faint)] border-t border-[var(--color-border-faint)] pt-1">
                  {preCommitItems.slice(0, 6).map((item) => (
                    <li
                      key={`${item.source}:${item.sessionHash}:${item.reason}`}
                      className="space-y-0.5 py-1.5 text-[0.7rem] last:pb-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono font-medium text-[var(--color-text)]">
                          {item.models.length > 0
                            ? item.models.join(', ')
                            : t('workbench.diagnosticsPreCommitNoModels')}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-[var(--color-text-muted)]">
                          {formatCompactTokens(item.blockedTokens)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[0.64rem] text-[var(--color-text-soft)]">
                        <span>
                          {item.source} · {item.sessionHash} · {item.reason}
                        </span>
                        <span>
                          {item.firstAffectedAt ? formatDateTimeShort(item.firstAffectedAt) : '—'}
                          {item.lastConfirmedRevision !== null
                            ? ` · rev ${item.lastConfirmedRevision}`
                            : ''}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {collectionIssues.length > 0 ? (
            <ul className="divide-y divide-[var(--color-border-faint)] border-l-2 border-[var(--color-text-muted)] pl-3">
              {collectionIssues.map((issue, idx) => (
                <li
                  key={`${issue}-${idx}`}
                  className="py-1.5 font-mono text-[0.71rem] text-[var(--color-text)]"
                >
                  {issue}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}

      {informationalRequestUsageGaps.length > 0 ? (
        <details
          data-testid="diagnostics-log-notes"
          className="group border-t border-[var(--color-border-faint)] pt-2.5 pb-1"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-0.5 text-[0.74rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)] [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block text-[0.6rem] transition-transform motion-reduce:transition-none group-open:rotate-90"
              >
                ▸
              </span>
              <span className="truncate">{t('workbench.diagnosticsSectionLogNotes')}</span>
              <span className="shrink-0 text-[0.66rem] font-normal text-[var(--color-text-soft)]">
                · {t('workbench.diagnosticsLogNotesWindow')}
              </span>
            </span>
            <span className="shrink-0 font-mono text-[0.7rem] tabular-nums text-[var(--color-text-soft)]">
              {informationalRequestUsageGaps.length}
            </span>
          </summary>
          <div className="mt-1.5 space-y-1.5 pl-3">
            <p className="text-[0.68rem] text-[var(--color-text-soft)]">
              {t('workbench.diagnosticsLogNotesHint')}
            </p>
            <ul className="divide-y divide-[var(--color-border-faint)]">
              {informationalRequestUsageGaps.map((item) => (
                <li
                  key={`${item.source}:${item.reason}`}
                  className="flex items-baseline justify-between gap-3 py-1.5"
                >
                  <div className="min-w-0 text-[0.72rem]">
                    <span className="font-medium text-[var(--color-text-muted)]">
                      {COLLECTOR_LABELS[item.source]}
                    </span>
                    <span className="ml-1.5 text-[var(--color-text-soft)]">
                      {t(`workbench.requestUsageReasons.${item.reason}`)}
                    </span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-mono text-[0.68rem] tabular-nums text-[var(--color-text-soft)]">
                    {item.reportedTokens > 0
                      ? t('workbench.diagnosticsReportedUsage', {
                          count: item.records,
                          tokens: formatCompactTokens(item.reportedTokens),
                        })
                      : t('workbench.diagnosticsEvidenceCount', { count: item.records })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      ) : null}
    </div>
  );
}

export function DashboardDiagnosticsPricingBody({
  data,
  billing,
  showPricingMaintenance,
}: {
  data?: DashboardOverviewData | null;
  billing: PublicBillingSnapshot | null;
  showPricingMaintenance: boolean;
}) {
  const t = useTranslations('dashboard');
  const [showAllUnpriced, setShowAllUnpriced] = useState(false);

  const isManagedReady = billing?.status === 'ready';
  const pricingBasisKey = isManagedReady
    ? 'workbench.diagnosticsBasisManaged'
    : billing?.status === 'loading'
      ? 'workbench.diagnosticsBasisFallbackLoading'
      : billing?.status === 'unavailable'
        ? 'workbench.diagnosticsBasisFallbackUnavailable'
        : 'workbench.diagnosticsBasisUsage';

  const unpricedItems = collectUnpricedItems(data, billing);
  const visibleUnpriced = showAllUnpriced
    ? unpricedItems
    : unpricedItems.slice(0, COMPACT_UNPRICED_LIMIT);

  const excludedTokens = isManagedReady
    ? billing.data.excludedTokens
    : (data?.models ?? [])
        .filter(
          (model) => model.slotStatus !== 'configured' && isExcludedBillingModelName(model.modelName),
        )
        .reduce((sum, model) => sum + model.totalTokens, 0);

  return (
    <div className="px-0 text-[0.76rem]">
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[0.74rem] text-[var(--color-text-muted)]">
        <span>{t(pricingBasisKey)}</span>
        {excludedTokens > 0 ? (
          <span className="font-mono text-[0.7rem] tabular-nums text-[var(--color-text-soft)]">
            {t('workbench.diagnosticsExcludedSummary', {
              tokens: formatCompactTokens(excludedTokens),
            })}
          </span>
        ) : null}
      </div>

      {billing?.status === 'ready' && !!billing.data.breakdown?.cacheWritesEstimatedAt5m ? (
        <p className="pb-2 text-[0.68rem] text-[var(--color-text-soft)]">
          {t('workbench.pricingMaintenance.defaultTtl', {
            count: billing.data.breakdown.cacheWritesEstimatedAt5m,
          })}
        </p>
      ) : null}

      {unpricedItems.length === 0 ? (
        <p className="border-t border-[var(--color-border-faint)] py-3 text-[0.78rem] text-[var(--color-text-muted)]">
          {t('workbench.diagnosticsAllPriced')}
        </p>
      ) : (
        <div>
          <ul className="divide-y divide-[var(--color-border-faint)] border-t border-[var(--color-border-faint)]">
            {visibleUnpriced.map((item) => (
              <li
                key={item.key}
                className="flex items-center justify-between gap-3 py-2 text-[0.75rem]"
              >
                <span className="flex min-w-0 items-baseline gap-2.5">
                  <span
                    className="truncate font-mono text-[0.73rem] text-[var(--color-text)]"
                    title={item.model}
                  >
                    {item.model}
                  </span>
                  <span className="shrink-0 text-[0.68rem] text-[var(--color-text-soft)]">
                    {t(`workbench.${item.reasonKey}`)}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[0.72rem] tabular-nums text-[var(--color-text-muted)]">
                  {item.tokens > 0
                    ? formatCompactTokens(item.tokens)
                    : item.observations !== undefined
                      ? `${item.observations}`
                      : '—'}
                </span>
              </li>
            ))}
          </ul>
          {unpricedItems.length > COMPACT_UNPRICED_LIMIT ? (
            <div className="pt-1.5 pb-1">
              <button
                type="button"
                onClick={() => setShowAllUnpriced((prev) => !prev)}
                className="cursor-pointer text-[0.71rem] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
              >
                {showAllUnpriced
                  ? t('workbench.diagnosticsUnpricedCollapse', { count: COMPACT_UNPRICED_LIMIT })
                  : t('workbench.diagnosticsUnpricedShowAll', { count: unpricedItems.length })}
              </button>
            </div>
          ) : null}
        </div>
      )}

      {showPricingMaintenance ? (
        <div className="border-t border-[var(--color-border-faint)] pt-2">
          <PricingMaintenance />
        </div>
      ) : null}
    </div>
  );
}

export function DashboardDiagnosticsSourcesBody({
  sources,
}: {
  sources: DashboardOverviewData['sources'];
}) {
  const t = useTranslations('dashboard');

  if (sources.length === 0) {
    return (
      <p className="px-0 py-3 text-[0.78rem] text-[var(--color-text-soft)]">
        {t('workbench.noData')}
      </p>
    );
  }

  return (
    <ul className="divide-y divide-[var(--color-border-faint)] px-0 text-[0.76rem]">
      {sources.map((src) => {
        const isActive = src.status === 'active' || src.totalTokens > 0 || src.sessionCount > 0;
        return (
          <li
            key={src.sourceId}
            className="flex items-center justify-between gap-3 py-2"
          >
            <span
              className={`min-w-0 truncate ${
                isActive ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-text-soft)]'
              }`}
            >
              {src.label || src.sourceId}
            </span>
            <span
              className={`shrink-0 whitespace-nowrap font-mono text-[0.72rem] tabular-nums ${
                isActive ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-soft)]'
              }`}
            >
              {isActive
                ? `${src.sessionCount} · ${formatCompactTokens(src.totalTokens)}`
                : t('workbench.diagnosticsSourceIdle')}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
