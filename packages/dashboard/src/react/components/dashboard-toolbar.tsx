'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { TokenDashboardData } from '../../domain';
import { formatCompactTokens, formatDateTimeShort } from '../formatters';
import { DASHBOARD_REFRESH_INTERVAL, type DashboardWindow, type SnapshotLagState } from '../hooks/use-dashboard-window';
import { isRetryableRemoteJobStatus, type RemoteStatus } from '../hooks/remote-refresh';
import {
  dismissDiagnosticsNotice,
  useDismissedDiagnosticsNotice,
  type DiagnosticsSummary,
} from '../sections/workbench/diagnostics-sections';
import { IconDiagnostics, IconRefresh, IconUpload } from '../sections/workbench/workbench-icons';

type DashboardToolbarProps = {
  rangePreset: DashboardWindow['rangePreset'];
  setRangePreset: DashboardWindow['setRangePreset'];
  setSelectedTrendIndex: DashboardWindow['setSelectedTrendIndex'];
  viewMode?: 'range' | 'day';
  onSelectRangeMode?: () => void;
  onSelectSingleDay?: () => void;
  diagnosticsSummary?: DiagnosticsSummary | null;
  canManagePricing?: boolean;
  data: TokenDashboardData;
  isRefreshing: boolean;
  isRemoteSyncing?: boolean;
  activeRemoteJobId?: string | null;
  snapshotLag?: SnapshotLagState | null;
  refreshError: boolean;
  onRefresh: () => void;
  onRefreshCharts?: () => void;
  onTriggerRemoteSync?: () => void;
  refreshCycle: number;
  isPollingPaused: boolean;
  onOpenImport?: () => void;
  hasSnapshot?: boolean;
  showingHistory?: boolean;
  remoteAvailable?: boolean;
  remoteInfo?: RemoteStatus | null;
  remoteDevice?: string;
  setRemoteDevice?: (id: string) => void;
  remoteState?: string;
  refreshInterval?: number;
  lastPageUpdatedAt?: string;
};

export function DashboardToolbar({
  rangePreset,
  setRangePreset,
  setSelectedTrendIndex,
  viewMode = 'range',
  onSelectRangeMode,
  onSelectSingleDay,
  diagnosticsSummary = null,
  canManagePricing = false,
  data,
  isRefreshing,
  isRemoteSyncing = false,
  activeRemoteJobId,
  snapshotLag = null,
  refreshError,
  onRefresh,
  onRefreshCharts,
  onTriggerRemoteSync,
  refreshCycle,
  isPollingPaused,
  hasSnapshot = true,
  showingHistory = false,
  remoteAvailable,
  remoteInfo,
  remoteDevice,
  setRemoteDevice,
  remoteState,
  refreshInterval = DASHBOARD_REFRESH_INTERVAL,
  lastPageUpdatedAt,
}: DashboardToolbarProps) {
  const t = useTranslations('dashboard');
  const locale = useLocale() === 'en' ? 'en' : 'zh';
  const dismissedFingerprint = useDismissedDiagnosticsNotice();
  const [noticePopoverPinned, setNoticePopoverPinned] = useState(false);
  const [noticePopoverHovered, setNoticePopoverHovered] = useState(false);
  const noticeGroupRef = useRef<HTMLDivElement>(null);
  const noticeHoverCloseTimerRef = useRef<number | null>(null);
  const noticePopoverOpen = noticePopoverPinned || noticePopoverHovered;

  const [syncPopoverPinned, setSyncPopoverPinned] = useState(false);
  const [syncPopoverHovered, setSyncPopoverHovered] = useState(false);
  const syncGroupRef = useRef<HTMLDivElement>(null);
  const syncHoverCloseTimerRef = useRef<number | null>(null);
  const syncPopoverOpen = syncPopoverPinned || syncPopoverHovered;

  const clearNoticeHoverTimer = useCallback(() => {
    if (noticeHoverCloseTimerRef.current !== null) {
      window.clearTimeout(noticeHoverCloseTimerRef.current);
      noticeHoverCloseTimerRef.current = null;
    }
  }, []);

  const dismissNoticePopover = useCallback(() => {
    clearNoticeHoverTimer();
    setNoticePopoverPinned(false);
    setNoticePopoverHovered(false);
  }, [clearNoticeHoverTimer]);

  const clearSyncHoverTimer = useCallback(() => {
    if (syncHoverCloseTimerRef.current !== null) {
      window.clearTimeout(syncHoverCloseTimerRef.current);
      syncHoverCloseTimerRef.current = null;
    }
  }, []);

  const dismissSyncPopover = useCallback(() => {
    clearSyncHoverTimer();
    setSyncPopoverPinned(false);
    setSyncPopoverHovered(false);
  }, [clearSyncHoverTimer]);

  useEffect(() => {
    return () => {
      clearNoticeHoverTimer();
      clearSyncHoverTimer();
    };
  }, [clearNoticeHoverTimer, clearSyncHoverTimer]);

  useEffect(() => {
    if (!noticePopoverOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (noticeGroupRef.current && !noticeGroupRef.current.contains(event.target as Node)) {
        dismissNoticePopover();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      dismissNoticePopover();
      if (
        noticeGroupRef.current &&
        document.activeElement instanceof HTMLElement &&
        noticeGroupRef.current.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [noticePopoverOpen, dismissNoticePopover]);

  useEffect(() => {
    if (!syncPopoverOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (syncGroupRef.current && !syncGroupRef.current.contains(event.target as Node)) {
        dismissSyncPopover();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      dismissSyncPopover();
      if (
        syncGroupRef.current &&
        document.activeElement instanceof HTMLElement &&
        syncGroupRef.current.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [syncPopoverOpen, dismissSyncPopover]);

  const handleNoticeMouseEnter = () => {
    clearNoticeHoverTimer();
    setNoticePopoverHovered(true);
  };

  const handleNoticeMouseLeave = () => {
    clearNoticeHoverTimer();
    noticeHoverCloseTimerRef.current = window.setTimeout(() => {
      setNoticePopoverHovered(false);
      noticeHoverCloseTimerRef.current = null;
    }, 180);
  };

  const handleSyncMouseEnter = () => {
    clearSyncHoverTimer();
    setSyncPopoverHovered(true);
  };

  const handleSyncMouseLeave = () => {
    clearSyncHoverTimer();
    syncHoverCloseTimerRef.current = window.setTimeout(() => {
      setSyncPopoverHovered(false);
      syncHoverCloseTimerRef.current = null;
    }, 180);
  };
  const canUpload = remoteAvailable ?? Boolean(remoteInfo);
  const selectedDevice =
    remoteInfo?.devices.find((d) => d.id === remoteDevice) ??
    remoteInfo?.devices.find((d) => d.online) ??
    remoteInfo?.devices[0];
  const lastJob = selectedDevice?.lastJob;
  const job = (activeRemoteJobId && lastJob?.id !== activeRemoteJobId) || (remoteState === 'failed' && lastJob?.status !== 'failed')
    ? undefined
    : lastJob;
  const chartRevision = data.sync?.readMode === 'v2' && typeof data.sync.dataRevision === 'number'
    ? data.sync.dataRevision
    : undefined;
  // "offline" describes the remote link, not the device, so it gets its own wording.
  const phaseLabel = (state?: string) =>
    t(state === 'offline' ? 'remote.unreachable' : 'remote.' + (state || 'idle'));
  const currentPhase = remoteState && remoteState !== 'idle' ? remoteState : job?.phase;
  const refreshState = phaseLabel(currentPhase);
  const remoteText = canUpload
    ? [remoteInfo && t(selectedDevice?.online ? 'remote.online' : 'remote.offline'), refreshState].filter(Boolean).join(' · ')
    : '';
  const historyReviews = job?.reviewTotal ?? 0;
  const preCommitIntegrity = selectedDevice?.integrity ?? null;
  const preCommitIsolatedSessions = preCommitIntegrity?.actionableSessions ?? 0;
  const legacyImportedAt = data.sync?.readMode === 'v2' ? data.sync.legacyImportedAt : undefined;
  const hasNoticeAttention = Boolean(
    diagnosticsSummary &&
      diagnosticsSummary.attentionFingerprint &&
      (diagnosticsSummary.alertCount > 0 ||
        diagnosticsSummary.unpricedCount > 0 ||
        diagnosticsSummary.managedBillingUnavailable),
  );
  const showNoticeCue =
    hasNoticeAttention &&
    diagnosticsSummary?.attentionFingerprint !== null &&
    dismissedFingerprint !== diagnosticsSummary?.attentionFingerprint;
  const showManagePricingLink = Boolean(canManagePricing && (diagnosticsSummary?.unpricedCount ?? 0) > 0);
  const settingsPricingHref = `/${locale}/settings?section=dashboard&returnTo=${encodeURIComponent(`/${locale}/dashboard`)}#diagnostics-pricing`;
  const noticeSampleModels = (diagnosticsSummary?.unpricedModels ?? []).slice(0, 3);
  const noticeHasMoreModels = (diagnosticsSummary?.unpricedModels.length ?? 0) > noticeSampleModels.length;
  const needsRemoteAttention =
    Boolean(remoteInfo) &&
    (preCommitIsolatedSessions > 0 ||
      remoteState === 'needs_review' ||
      remoteState === 'review_required' ||
      remoteState === 'failed' ||
      remoteState === 'offline' ||
      !selectedDevice?.online);
  const remoteBusy = isRemoteSyncing || (Boolean(remoteInfo) && isRefreshing && ['requesting', 'collecting', 'uploading', 'committing', 'reading'].includes(remoteState ?? ''));
  const uploadFailed = !remoteBusy && isRetryableRemoteJobStatus(currentPhase);
  const chartFailed = refreshError && hasSnapshot;
  const remoteActionLabel = remoteBusy
    ? phaseLabel(remoteState)
    : remoteState === 'still_syncing'
      ? t('remote.still_syncing')
      : t(uploadFailed ? 'page.retryUpload' : 'remote.collectNow');
  const chartRefreshAriaLabel = t(isRefreshing ? 'page.refreshing' : chartFailed ? 'page.retryCharts' : canUpload ? 'page.refreshCharts' : 'page.refresh');
  const updatedTimeLabel = t('page.updatedAt', {
    time: lastPageUpdatedAt || data.updatedAt ? formatDateTimeShort(lastPageUpdatedAt || data.updatedAt) : '—',
  });
  const refreshIntervalSeconds = Math.max(1, Math.round(refreshInterval / 1000));
  const updateStateLine = chartFailed
    ? t('page.refreshFailed')
    : snapshotLag
      ? t('remote.updating_charts')
      : showingHistory
        ? t('page.showingHistory')
        : isRefreshing
          ? t('page.refreshing')
          : isPollingPaused
            ? t('page.autoRefreshPaused')
            : null;
  const uploadDetails = [remoteActionLabel, t(selectedDevice?.online ? 'remote.online' : 'remote.offline'), refreshState, job?.errorCode].filter(Boolean).join(' · ');

  return (
    <header className="pb-3.5">
      <h1 className="sr-only">{t('page.title')}</h1>
      <p role="status" aria-atomic="true" className="sr-only">
        {showingHistory ? t('page.showingHistory') : ''}
      </p>
      <p
        role="status"
        aria-atomic="true"
        data-remote-phase={canUpload ? currentPhase || 'idle' : undefined}
        data-remote-online={remoteInfo ? String(!!selectedDevice?.online) : undefined}
        className="sr-only"
      >
        {remoteText}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="dashboard-segmented" role="group" aria-label={t('page.window')}>
          {onSelectSingleDay ? (
            <button
              type="button"
              aria-pressed={viewMode === 'day'}
              data-active={viewMode === 'day'}
              onClick={onSelectSingleDay}
            >
              {t('workbench.range1d')}
            </button>
          ) : null}
          {(['7d', '30d', '90d', 'all'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={viewMode === 'range' && rangePreset === preset}
              data-active={viewMode === 'range' && rangePreset === preset}
              onClick={() => {
                onSelectRangeMode?.();
                setRangePreset(preset);
                setSelectedTrendIndex(999);
              }}
            >
              {t(preset === 'all' ? 'page.rangeAll' : `page.range${preset}`)}
            </button>
          ))}
        </div>

        <div className="relative ml-auto flex max-w-full items-center justify-end gap-2">
          <span role="status" className="sr-only">{chartFailed ? t('page.refreshFailed') : ''}</span>

          <div className="group relative flex shrink-0 items-center">
            <button
              type="button"
              aria-label={`${t('page.autoRefreshInterval', { seconds: refreshIntervalSeconds })} · ${updatedTimeLabel}`}
              className="dashboard-update-ring-btn cursor-default"
            >
              <svg
                key={refreshCycle}
                role="progressbar"
                aria-label={t(isRefreshing ? 'page.refreshing' : 'page.autoRefresh')}
                aria-busy={isRefreshing}
                data-running={isRefreshing}
                data-paused={isPollingPaused}
                viewBox="0 0 24 24"
                className="dashboard-update-ring-svg size-5 -rotate-90"
                style={{ animationDuration: refreshInterval + 'ms' }}
              >
                <circle
                  cx="12"
                  cy="12"
                  r="8"
                  fill="none"
                  stroke="color-mix(in srgb, var(--color-text-muted) 22%, transparent)"
                  strokeWidth="2.4"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="8"
                  fill="none"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  className="dashboard-update-ring-arc"
                  style={{ animationDuration: refreshInterval + 'ms' }}
                />
              </svg>
              {showingHistory ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--badge-amber-dot)]"
                />
              ) : null}
            </button>

            <div className="dashboard-update-popover space-y-0.5 text-[0.7rem] leading-snug tabular-nums">
              <div className="font-mono font-medium text-[var(--color-text)]">
                {updatedTimeLabel}
              </div>
              {updateStateLine ? <div className="text-[0.67rem] text-[var(--color-text-muted)]">{updateStateLine}</div> : null}
            </div>
          </div>

          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label={chartRefreshAriaLabel}
              title={chartFailed ? `${chartRefreshAriaLabel} · ${t('page.refreshFailed')}` : chartRefreshAriaLabel}
              onClick={onRefreshCharts ?? onRefresh}
              disabled={isRefreshing}
              data-tone={chartFailed ? 'error' : undefined}
              className="dashboard-refresh-icon-btn cursor-pointer"
            >
              <IconRefresh className={isRefreshing ? 'size-4 motion-safe:animate-spin' : 'size-4'} />
              {chartFailed ? <span aria-hidden="true" className="dashboard-action-dot" /> : null}
            </button>

            {canUpload ? (
              <div
                ref={syncGroupRef}
                onMouseEnter={handleSyncMouseEnter}
                onMouseLeave={handleSyncMouseLeave}
                className="group relative flex min-w-0 items-center gap-2"
              >
                <button
                  type="button"
                  aria-label={remoteActionLabel}
                  aria-expanded={syncPopoverOpen}
                  title={uploadDetails}
                  onClick={() => {
                    setSyncPopoverPinned(true);
                    (onTriggerRemoteSync ?? onRefresh)();
                  }}
                  disabled={remoteBusy}
                  aria-busy={remoteBusy}
                  data-tone={uploadFailed ? 'error' : needsRemoteAttention ? 'attention' : selectedDevice?.online ? 'online' : undefined}
                  className="dashboard-refresh-icon-btn cursor-pointer"
                >
                  {remoteBusy ? <IconRefresh className="size-4 motion-safe:animate-spin" /> : <IconUpload />}
                  <span aria-hidden="true" className="dashboard-action-dot" />
                </button>

                <div
                  data-testid="sync-timeline"
                  data-open={syncPopoverOpen ? 'true' : undefined}
                  className="dashboard-sync-popover space-y-1.5 text-[0.7rem] tabular-nums text-[var(--color-text-muted)]"
                >
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border-faint)] pb-1 text-[0.68rem] font-medium text-[var(--color-text)]">
                    <span className="shrink-0 whitespace-nowrap">
                      {t('remote.device')} · {t(selectedDevice?.online ? 'remote.online' : 'remote.offline')}
                    </span>
                    <span className="truncate text-right text-[var(--color-text-soft)]" title={refreshState}>{refreshState}</span>
                  </div>
                  {remoteInfo && remoteInfo.devices.length > 1 ? (
                    <div
                      role="group"
                      aria-label={t('remote.device')}
                      className="flex flex-wrap items-center gap-1 border-b border-[var(--color-border-faint)] pb-1.5"
                    >
                      {remoteInfo.devices.map((device, index) => {
                        const active = device.id === selectedDevice?.id;
                        return (
                          <button
                            key={device.id}
                            type="button"
                            aria-pressed={active}
                            disabled={remoteBusy}
                            onClick={() => {
                              setSyncPopoverPinned(true);
                              setRemoteDevice?.(device.id);
                            }}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.65rem] font-medium transition-colors disabled:cursor-default disabled:opacity-50 ${
                              active
                                ? 'border-[var(--color-border-strong,var(--color-border))] bg-[var(--color-row-bg)] text-[var(--color-text)]'
                                : 'border-transparent text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`size-1.5 shrink-0 rounded-full ${
                                device.online
                                  ? 'bg-[var(--badge-emerald-dot)]'
                                  : 'bg-[var(--color-text-soft)] opacity-60'
                              }`}
                            />
                            <span>{t('remote.deviceSlot', { index: index + 1 })}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="shrink-0 whitespace-nowrap">{t('remote.collected')} </span>
                    <span className="text-right font-mono text-[var(--color-text)]">
                      {selectedDevice?.lastCollectedAt ? formatDateTimeShort(selectedDevice.lastCollectedAt) : '—'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="shrink-0 whitespace-nowrap">{t('remote.cloudCommitted')} </span>
                    <span className="text-right font-mono text-[var(--color-text)]">
                      {selectedDevice?.lastCommittedAt ? formatDateTimeShort(selectedDevice.lastCommittedAt) : '—'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="shrink-0 whitespace-nowrap">{t('remote.thisRefresh')} </span>
                    <span className="flex min-w-0 items-baseline gap-1.5 font-mono text-[var(--color-text)]">
                      <span className="min-w-0 truncate" title={job?.errorCode ? `${refreshState} · ${job.errorCode}` : refreshState}>{refreshState}</span>
                      {job?.dataRevision !== null && job?.dataRevision !== undefined ? <span className="shrink-0 whitespace-nowrap">rev {job.dataRevision}</span> : null}
                      {job?.newTokens ? (
                        <span className="shrink-0 whitespace-nowrap" title={t('page.refreshTokens', { tokens: job.newTokens })}>
                          {t('page.refreshTokens', { tokens: formatCompactTokens(job.newTokens) })}
                        </span>
                      ) : null}
                    </span>
                  </div>
                  {chartRevision !== undefined || snapshotLag ? (
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="shrink-0 whitespace-nowrap">{t('remote.chartRevision')} </span>
                      <span className="text-right font-mono text-[var(--color-text)]">
                        {snapshotLag
                          ? `rev ${snapshotLag.publishedRevision} → ${snapshotLag.targetRevision}`
                          : `rev ${chartRevision}`}
                      </span>
                    </div>
                  ) : null}
                  {preCommitIsolatedSessions > 0 && preCommitIntegrity ? (
                    <div
                      data-testid="sync-timeline-isolation"
                      className="flex items-baseline justify-between gap-4 text-[var(--badge-amber-fg)]"
                    >
                      <span className="shrink-0 whitespace-nowrap">{t('workbench.diagnosticsSectionPreCommitIsolation')} </span>
                      <span className="text-right font-mono font-medium">
                        {t('workbench.diagnosticsPreCommitSummary', {
                          sessions: preCommitIsolatedSessions,
                          tokens: formatCompactTokens(preCommitIntegrity.totalBlockedTokens),
                        })}
                      </span>
                    </div>
                  ) : null}
                  {historyReviews > 0 ? (
                    <div className="flex items-baseline justify-between gap-4 text-[var(--badge-amber-fg)]">
                      <span className="shrink-0 whitespace-nowrap">{t('remote.historyReviews')} </span>
                      <span className="text-right font-mono font-medium">{historyReviews}</span>
                    </div>
                  ) : null}
                  {legacyImportedAt ? (
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="shrink-0 whitespace-nowrap">{t('remote.v1Imported')} </span>
                      <span className="text-right font-mono text-[var(--color-text)]">
                        {formatDateTimeShort(legacyImportedAt)}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showNoticeCue && diagnosticsSummary ? (
              <div
                ref={noticeGroupRef}
                onMouseEnter={handleNoticeMouseEnter}
                onMouseLeave={handleNoticeMouseLeave}
                className="group relative flex shrink-0 items-center"
              >
                <button
                  type="button"
                  aria-label={t('workbench.noticeTriggerLabel')}
                  aria-expanded={noticePopoverOpen}
                  title={t('workbench.noticeTriggerLabel')}
                  onClick={() => setNoticePopoverPinned((prev) => !prev)}
                  data-tone="attention"
                  className="dashboard-refresh-icon-btn cursor-pointer"
                >
                  <IconDiagnostics />
                </button>

                <div
                  data-testid="dashboard-notice-popover"
                  data-open={noticePopoverOpen ? 'true' : undefined}
                  className="dashboard-notice-popover space-y-2 text-[0.7rem] leading-snug text-[var(--color-text-muted)]"
                >
                  <div className="border-b border-[var(--color-border-faint)] pb-1.5 text-[0.7rem] font-medium text-[var(--color-text)]">
                    {t('workbench.noticeTitle')}
                  </div>

                  <div className="space-y-1">
                    {diagnosticsSummary.alertCount > 0 ? (
                      <p className="text-[var(--color-text)]">
                        {t('workbench.noticeAlertsLine', { count: diagnosticsSummary.alertCount })}
                      </p>
                    ) : null}

                    {diagnosticsSummary.unpricedCount > 0 ? (
                      <p className="text-[var(--color-text)]">
                        <span>{t('workbench.noticeUnpricedLine', { count: diagnosticsSummary.unpricedCount })}</span>
                        {noticeSampleModels.length > 0 ? (
                          <span className="mt-0.5 block truncate font-mono text-[0.65rem] text-[var(--color-text-muted)]">
                            {noticeSampleModels.join(', ')}
                            {noticeHasMoreModels ? '…' : ''}
                          </span>
                        ) : null}
                      </p>
                    ) : null}

                    {diagnosticsSummary.managedBillingUnavailable ? (
                      <p className="text-[var(--color-text-muted)]">
                        {t('workbench.noticeBillingUnavailableLine')}
                      </p>
                    ) : null}
                  </div>

                  <div
                    className={`flex items-center gap-2 border-t border-[var(--color-border-faint)] pt-1.5 text-[0.68rem] ${
                      showManagePricingLink ? 'justify-between' : 'justify-end'
                    }`}
                  >
                    {showManagePricingLink ? (
                      <a
                        href={settingsPricingHref}
                        className="inline-flex items-center gap-1 font-medium text-[var(--color-text)] no-underline transition-opacity hover:opacity-75"
                      >
                        <span>{t('workbench.noticeViewInSettings')}</span>
                        <span aria-hidden="true">→</span>
                      </a>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        if (diagnosticsSummary.attentionFingerprint) {
                          dismissDiagnosticsNotice(diagnosticsSummary.attentionFingerprint);
                        }
                        dismissNoticePopover();
                      }}
                      className="cursor-pointer text-[var(--color-text-soft)] transition-colors hover:text-[var(--color-text)]"
                    >
                      {t('workbench.noticeDismiss')}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
