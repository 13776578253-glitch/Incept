'use client';

import { AlertTriangle, BarChart3, RefreshCw, Server, Settings } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { OpsOverviewResponse, QuotaResetRecord } from './types';
import { formatDateTime } from './format';
import { probeLabel, probeTone, StatusBadge } from './components/status-badge';
import { ResourceAndProbesSection } from './components/resource-and-probes-section';
import { SyncAndDevicesSection } from './components/sync-and-devices-section';
import { QuotaResetsSection } from './components/quota-resets-section';

type OperationsTab = 'all' | 'resources' | 'sync' | 'quotas';

export function OperationsConsole({
  initialOverview,
  initialQuotaResets,
  locale,
}: {
  initialOverview: OpsOverviewResponse;
  initialQuotaResets: QuotaResetRecord[];
  locale: 'zh' | 'en';
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [overview, setOverview] = useState<OpsOverviewResponse>(initialOverview);
  const [quotaResets, setQuotaResets] = useState<QuotaResetRecord[]>(initialQuotaResets);
  const [activeTab, setActiveTab] = useState<OperationsTab>('all');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [overviewRes, quotaRes] = await Promise.all([
        fetch('/api/internal/operations/overview', { credentials: 'same-origin', cache: 'no-store' }),
        fetch('/api/internal/operations/quota-resets', { credentials: 'same-origin', cache: 'no-store' }),
      ]);
      if (!overviewRes.ok) {
        throw new Error(`Overview HTTP ${overviewRes.status}`);
      }
      const nextOverview = (await overviewRes.json()) as OpsOverviewResponse;
      setOverview(nextOverview);

      if (quotaRes.ok) {
        const nextQuota = (await quotaRes.json()) as { records?: QuotaResetRecord[] };
        if (Array.isArray(nextQuota.records)) {
          setQuotaResets(nextQuota.records);
        }
      }
    } catch {
      setRefreshError(
        locale === 'zh'
          ? '刷新运维指标失败，已保留上一次采样数据'
          : 'Failed to refresh telemetry; keeping previous snapshot.',
      );
    } finally {
      setRefreshing(false);
    }
  }, [locale]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void handleRefresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, handleRefresh]);

  const tabs: Array<{ id: OperationsTab; label: string; badge?: number }> = [
    { id: 'all', label: t('全部总览', 'Overview') },
    { id: 'resources', label: t('资源与备份', 'Resources & backups') },
    { id: 'sync', label: t('同步与设备', 'Sync & devices'), badge: overview.sync.devices.active },
    { id: 'quotas', label: t('额度重置记录', 'Quota resets'), badge: quotaResets.length },
  ];

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Top Console Header */}
      <header className="flex flex-col gap-4 border-b border-[var(--color-border-divider)] pb-5 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-[10px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] text-[var(--color-text)] shadow-[var(--shadow-card-sm)]">
              <Server aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </span>
            <h1 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.02em] text-[var(--color-text)]">
              {t('服务器运维面板', 'Server Operations Console')}
            </h1>
            <StatusBadge
              tone={probeTone(overview.overallStatus)}
              label={probeLabel(overview.overallStatus, locale)}
            />
          </div>
          <p className="text-[length:var(--text-xs)] text-[var(--color-text-muted)]">
            <span className="font-mono">{overview.runtime.hostname}</span>
            <span> · </span>
            <span className="font-mono">{overview.runtime.environment}</span>
            <span> · </span>
            <span>
              {t('采样于', 'Sampled')} {formatDateTime(overview.collectedAt, locale)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[9px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2.5 py-1.5 text-[length:var(--text-xs)] text-[var(--color-text-muted)] select-none hover:text-[var(--color-text)]">
            <input
              type="checkbox"
              className="accent-[var(--color-accent)]"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            <span>{t('30s 自动刷新', 'Auto 30s')}</span>
          </label>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[9px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
          >
            <RefreshCw aria-hidden="true" className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? t('采样中…', 'Refreshing…') : t('刷新状态', 'Refresh')}</span>
          </button>

          <Link
            href={`/${locale}/dashboard`}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-[9px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]"
          >
            <BarChart3 aria-hidden="true" className="size-3.5" />
            <span>{t('仪表盘', 'Dashboard')}</span>
          </Link>

          <Link
            href={`/${locale}/settings?section=account&tab=devices`}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-[9px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-3 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]"
          >
            <Settings aria-hidden="true" className="size-3.5" />
            <span>{t('设置', 'Settings')}</span>
          </Link>
        </div>
      </header>

      {/* Refresh Error */}
      {refreshError && (
        <div
          role="alert"
          className="rounded-[11px] border border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] px-3.5 py-2.5 text-[length:var(--text-xs)] text-[var(--badge-amber-fg)]"
        >
          {refreshError}
        </div>
      )}

      {/* Active Alerts Strip */}
      {overview.alerts.length > 0 && (
        <section
          aria-label={t('活跃告警', 'Active alerts')}
          className="space-y-2 rounded-[13px] border border-[var(--badge-amber-border)] bg-[var(--badge-amber-bg)] p-3.5"
        >
          <div className="flex items-center gap-2 text-[length:var(--text-xs)] font-semibold text-[var(--badge-amber-fg)]">
            <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
            <span>
              {t(`当前有 ${overview.alerts.length} 项需要关注的运维告警`, `${overview.alerts.length} active operational alert(s)`)}
            </span>
          </div>
          <ul className="flex flex-wrap gap-2">
            {overview.alerts.map((alert) => (
              <li
                key={alert.id}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2.5 py-1 text-[11px]"
              >
                <StatusBadge
                  tone={alert.severity === 'critical' ? 'rose' : 'amber'}
                  label={alert.code}
                />
                <span className="text-[var(--color-text-muted)]">{alert.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label={t('运维分区切换', 'Operations sections')}
        className="flex flex-wrap items-center gap-1 border-b border-[var(--color-border-divider)]"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`relative -mb-px inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-[length:var(--text-xs)] font-medium transition-colors ${
                active
                  ? 'border-[var(--color-text)] text-[var(--color-text)]'
                  : 'border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span className="rounded-full bg-[var(--surface-chip-bg)] px-1.5 py-0.25 font-mono text-[10px] tabular-nums text-[var(--color-text-muted)]">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="space-y-8 pb-12">
        {(activeTab === 'all' || activeTab === 'resources') && (
          <ResourceAndProbesSection overview={overview} locale={locale} />
        )}

        {(activeTab === 'all' || activeTab === 'sync') && (
          <SyncAndDevicesSection overview={overview} locale={locale} />
        )}

        {(activeTab === 'all' || activeTab === 'quotas') && (
          <QuotaResetsSection
            records={quotaResets}
            locale={locale}
            initialNowIso={overview.collectedAt}
            onRecordsChange={setQuotaResets}
          />
        )}
      </div>
    </div>
  );
}
