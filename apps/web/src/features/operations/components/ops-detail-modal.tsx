'use client';

import { Activity, AlertTriangle, Box, Database, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OpsOwnerFullResponse } from '../types';
import { formatAgeMinutes, formatAlertMessage, formatDurationSeconds } from '../format';
import { statusLabel, statusTextClass } from './status-badge';
import { OpsResourcesSection } from './ops-resources-section';
import { OpsServicesSection } from './ops-services-section';
import { OpsSyncSection } from './ops-sync-section';

type ModalSection = 'resources' | 'services' | 'sync';

function ActiveAlertsStrip({
  alerts,
  locale,
}: {
  alerts: OpsOwnerFullResponse['alerts'];
  locale: 'zh' | 'en';
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  if (alerts.length === 0) return null;

  const hasCritical = alerts.some((a) => a.severity === 'critical');
  const boxClass = hasCritical
    ? 'border-[var(--callout-warning-border)] bg-[var(--callout-warning-bg)] text-[var(--callout-warning-accent)]'
    : 'border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] text-[var(--callout-attention-accent)]';

  return (
    <section
      aria-label={t('活跃告警', 'Active alerts')}
      className={`shrink-0 rounded-[11px] border px-3.5 py-2.5 text-[12px] ${boxClass}`}
    >
      {alerts.length === 1 ? (
        (() => {
          const msg = formatAlertMessage(alerts[0], locale);
          return (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="font-medium">{msg.title}</span>
              {msg.detail && (
                <span className="text-[11px] tabular-nums opacity-80">· {msg.detail}</span>
              )}
            </div>
          );
        })()
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium">
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            <span>{t(`${alerts.length} 项告警需要关注`, `${alerts.length} active alerts`)}</span>
          </div>
          <ul className="space-y-1 pl-5 text-[11px]">
            {alerts.map((alert) => {
              const msg = formatAlertMessage(alert, locale);
              return (
                <li key={alert.id} className="flex flex-wrap items-baseline gap-x-1.5">
                  <span
                    aria-hidden="true"
                    className={`inline-block size-1.5 rounded-full ${
                      alert.severity === 'critical'
                        ? 'bg-[var(--callout-warning-accent)]'
                        : 'bg-[var(--callout-attention-accent)]'
                    }`}
                  />
                  <span className="font-medium text-[var(--color-text)]">{msg.title}</span>
                  {msg.detail && (
                    <span className="tabular-nums text-[var(--color-text-muted)]">· {msg.detail}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

export function OpsDetailModal({
  open,
  data,
  loading,
  error,
  locale,
  onClose,
  onRefresh,
}: {
  open: boolean;
  data: OpsOwnerFullResponse | null;
  loading: boolean;
  error: string | null;
  locale: 'zh' | 'en';
  onClose: () => void;
  onRefresh: () => void;
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [activeSection, setActiveSection] = useState<ModalSection>('resources');
  const [autoRefresh, setAutoRefresh] = useState(false);

  // Lock BOTH html and body scroll so underlying pages (including Settings) never scroll
  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      html.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !autoRefresh) return;
    const timer = window.setInterval(onRefresh, 30_000);
    return () => window.clearInterval(timer);
  }, [open, autoRefresh, onRefresh]);

  if (!open) return null;

  const totalServicesCount = (data?.containers.length ?? 0) + (data?.services.length ?? 0);

  const navItems: Array<{ id: ModalSection; label: string; icon: typeof Activity; badge?: number }> = [
    { id: 'resources', label: t('资源与流量', 'Resources & traffic'), icon: Activity },
    {
      id: 'services',
      label: t('服务与容器', 'Services & Docker'),
      icon: Box,
      badge: totalServicesCount > 0 ? totalServicesCount : undefined,
    },
    {
      id: 'sync',
      label: t('同步与备份', 'Sync & backups'),
      icon: Database,
      badge: (data?.sync.devices.active ?? 0) > 0 ? data?.sync.devices.active : undefined,
    },
  ];

  const sourceLabel = !data
    ? ''
    : data.telemetrySource === 'host_snapshot'
      ? t(
          `宿主机快照 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
          `Host snapshot · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
        )
      : data.telemetrySource === 'host_snapshot_stale'
        ? t(
            `快照过期 · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
            `Stale · ${formatAgeMinutes(data.snapshotAgeMinutes, locale)}`,
          )
        : t('本地实时采样', 'Local probe');

  const activeNavTitle = navItems.find((item) => item.id === activeSection)?.label ?? '';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center overscroll-contain bg-black/40 p-0 backdrop-blur-[2px] md:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('服务器与同步运维', 'Server & Sync Operations')}
        className="flex h-[100dvh] max-h-none w-full max-w-none flex-col overflow-hidden rounded-none border-0 bg-[var(--color-bg)] shadow-none md:h-[min(640px,86vh)] md:w-[min(920px,94vw)] md:flex-row md:rounded-[18px] md:border md:border-[var(--color-border-strong)] md:shadow-[var(--shadow-nav-dropdown)] lg:h-[min(700px,86vh)] lg:w-[min(1060px,90vw)] xl:h-[min(780px,88vh)] xl:w-[min(1200px,88vw)] 2xl:h-[min(830px,88vh)] 2xl:w-[min(1300px,84vw)]"
      >
        {/* Left Navigation Rail (Desktop) */}
        <aside className="hidden w-[216px] shrink-0 flex-col justify-between border-r border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4 md:flex xl:w-[228px] xl:p-5">
          <div className="space-y-5">
            <div className="space-y-1 px-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
                  {t('服务器运维', 'Operations')}
                </span>
              </div>
              {data && (
                <>
                  <div className={`text-[12px] font-medium ${statusTextClass(data.overallStatus)}`}>
                    {data.alerts.length > 0
                      ? t(`${data.alerts.length} 项告警`, `${data.alerts.length} alert(s)`)
                      : statusLabel(data.overallStatus, locale)}
                  </div>
                  <div className="text-[11px] tabular-nums text-[var(--color-text-soft)]">
                    {t('已在线', 'Up')} {formatDurationSeconds(data.runtime.uptimeSeconds, locale)}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--color-text-soft)]">
                    {data.runtime.hostname}
                  </div>
                </>
              )}
            </div>

            <nav aria-label={t('运维分区', 'Operations sections')} className="space-y-0.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveSection(item.id)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12px] transition-colors ${
                      active
                        ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                        : 'text-[var(--color-text-muted)] hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                      <span className="whitespace-nowrap">{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span className="shrink-0 rounded-full bg-[var(--surface-chip-bg)] px-1.5 text-[10px] tabular-nums text-[var(--color-text-muted)]">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="space-y-2.5 border-t border-[var(--color-border-faint)] pt-3">
            <div className="px-1 text-[10px] text-[var(--color-text-soft)]">{sourceLabel}</div>
            <div className="flex items-center justify-between gap-2 px-1">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--color-text-muted)] select-none hover:text-[var(--color-text)]">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                />
                <span>{t('30s 刷新', '30s auto')}</span>
              </label>
              <button
                type="button"
                disabled={loading}
                onClick={onRefresh}
                aria-label={t('刷新状态', 'Refresh')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)] disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </aside>

        {/* Right Fixed Canvas */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border-divider)] bg-[var(--color-surface-card)] px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-5 md:py-3 xl:px-6 xl:py-3.5">
            <h2 className="text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
              {activeNavTitle}
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={loading}
                onClick={onRefresh}
                aria-label={t('刷新状态', 'Refresh')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] disabled:opacity-50 md:hidden"
              >
                <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('关闭运维弹窗', 'Close operations modal')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>
          </header>

          {/* Mobile Section Pills */}
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--color-border-faint)] bg-[var(--color-surface)] px-4 py-2 md:hidden">
            {navItems.map((item) => {
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`shrink-0 cursor-pointer rounded-full px-3 py-1 text-[11px] whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[var(--color-nav-item-active)] font-medium text-[var(--color-text)]'
                      : 'text-[var(--color-text-muted)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:p-5 xl:gap-4 xl:p-6">
            {error && (
              <div
                role="alert"
                className="shrink-0 rounded-[10px] border border-[var(--callout-attention-border)] bg-[var(--callout-attention-bg)] px-3 py-2 text-[11px] text-[var(--callout-attention-accent)]"
              >
                {error}
              </div>
            )}

            {!data ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[var(--color-text-muted)]">
                {loading ? t('正在采样运维指标…', 'Collecting telemetry…') : t('暂无采样数据', 'No telemetry available')}
              </div>
            ) : (
              <>
                <ActiveAlertsStrip alerts={data.alerts} locale={locale} />
                {activeSection === 'resources' && <OpsResourcesSection data={data} locale={locale} />}
                {activeSection === 'services' && <OpsServicesSection data={data} locale={locale} />}
                {activeSection === 'sync' && (
                  <OpsSyncSection data={data} locale={locale} onClose={onClose} />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
