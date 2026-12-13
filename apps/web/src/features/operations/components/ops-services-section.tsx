'use client';

import type { OpsOwnerFullResponse } from '../types';
import { formatBytes } from '../format';
import { HatchedMeterBar, statusLabel, statusTextClass, statusTone, StatusBadge } from './status-badge';

export function OpsServicesSection({
  data,
  locale,
}: {
  data: OpsOwnerFullResponse;
  locale: 'zh' | 'en';
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const totalServicesCount = data.containers.length + data.services.length;
  const runningServicesCount =
    data.containers.filter((c) => c.state === 'running').length +
    data.services.filter((s) => s.state === 'running').length;

  return (
    <div className="space-y-4">
      {totalServicesCount === 0 ? (
        <div className="space-y-3 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-[var(--color-text)]">
              {t('宿主机服务与容器', 'Host services & containers')}
            </span>
            <span className="text-[11px] text-[var(--color-text-soft)]">
              {t('本地降级态', 'Local fallback')}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--color-text-muted)]">
            {t(
              '当前未挂载宿主机快照，启用生产端 incept-monitor.service 后将自动呈现白名单内的 Docker 容器（如 app / sync-gateway / postgres / proxy）与 systemd 服务（如 NapCat）',
              'Host snapshot not mounted. Once incept-monitor.service is active, allowlisted Docker containers and systemd services appear here automatically',
            )}
          </p>
        </div>
      ) : (
        <section className="space-y-2.5 rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex items-center justify-between text-[12px]">
            <h3 className="font-semibold text-[var(--color-text)]">
              {t('运行中服务', 'Monitored services')}
            </h3>
            <span className="text-[11px] tabular-nums text-[var(--color-text-muted)]">
              {runningServicesCount} / {totalServicesCount} {t('在线', 'running')}
            </span>
          </div>

          <div className="space-y-2.5">
            {data.containers.map((container, idx) => {
              const bad =
                container.state !== 'running' || container.health === 'unhealthy' || container.oomKilled;
              return (
                <div
                  key={container.name}
                  className="space-y-2 rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                        {idx + 1}
                      </span>
                      <span className="truncate font-mono text-[12px] font-medium text-[var(--color-text)]">
                        {container.name}
                      </span>
                      <span className="shrink-0 rounded bg-[var(--surface-chip-bg)] px-1.5 py-0.5 text-[10px] text-[var(--color-text-soft)]">
                        docker · {container.role}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      {bad || container.health === 'starting' ? (
                        <>
                          <StatusBadge
                            tone={statusTone(container.state)}
                            label={statusLabel(container.state, locale)}
                          />
                          <StatusBadge
                            tone={statusTone(container.health)}
                            label={statusLabel(container.health, locale)}
                          />
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-[var(--callout-tip-accent)]"
                          />
                          <span>{statusLabel(container.state, locale)}</span>
                          {container.health === 'none' && (
                            <span className="text-[10px] text-[var(--color-text-soft)]">
                              · {statusLabel(container.health, locale)}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_auto]">
                    <HatchedMeterBar
                      percent={container.memPercent ?? 0}
                      severity={
                        bad
                          ? 'danger'
                          : (container.memPercent ?? 0) >= 85
                            ? 'warn'
                            : 'normal'
                      }
                      label={
                        container.memUsageBytes !== null
                          ? `${formatBytes(container.memUsageBytes)}${
                              container.memLimitBytes ? ` / ${formatBytes(container.memLimitBytes)}` : ''
                            }`
                          : '—'
                      }
                      size="sm"
                    />
                    <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--color-text-muted)]">
                      <span>
                        CPU {container.cpuPercent !== null ? `${container.cpuPercent.toFixed(1)}%` : '—'}
                      </span>
                      <span
                        className={
                          (container.restartCount ?? 0) > 0 || container.oomKilled
                            ? 'font-medium text-[var(--callout-warning-accent)]'
                            : ''
                        }
                      >
                        {t('重启', 'Restarts')} {container.restartCount ?? '—'}
                        {container.oomKilled ? ' · OOM' : ''}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {data.services.map((service, idx) => (
              <div
                key={service.name}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] p-3 text-[12px]"
              >
                <div className="flex items-center gap-2">
                  <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-[var(--surface-chip-bg)] text-[10px] font-medium tabular-nums text-[var(--color-text-muted)]">
                    {data.containers.length + idx + 1}
                  </span>
                  <span className="font-medium text-[var(--color-text)]">{service.label}</span>
                  <span className="rounded bg-[var(--surface-chip-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-text-soft)]">
                    systemd · {service.name}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--color-text-muted)]">
                  {service.memUsageBytes !== null && <span>{formatBytes(service.memUsageBytes)}</span>}
                  {service.restartCount !== null && (
                    <span>
                      {t('重启', 'Restarts')} {service.restartCount}
                    </span>
                  )}
                  {service.state !== 'running' ? (
                    <StatusBadge
                      tone={statusTone(service.state)}
                      label={statusLabel(service.state, locale)}
                    />
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full bg-[var(--callout-tip-accent)]"
                      />
                      <span>{statusLabel(service.state, locale)}</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Always-live Runtime & PostgreSQL Row */}
      <section className="rounded-[13px] border border-[var(--color-border-card)] bg-[var(--color-surface-card)] p-4 shadow-[var(--shadow-card-sm)]">
        <div className="grid grid-cols-1 gap-3 text-[12px] sm:grid-cols-2">
          <div className="flex items-center justify-between">
            <span className="text-[var(--color-text-muted)]">
              {t('应用进程', 'App process')} ({data.runtime.nodeVersion})
            </span>
            <span className="tabular-nums text-[var(--color-text)]">
              RSS {formatBytes(data.runtime.processMemory.rssBytes)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--color-text-muted)]">
              {data.database.postgresVersion ?? 'PostgreSQL'}
            </span>
            <span className={`tabular-nums ${statusTextClass(data.database.status)}`}>
              {data.database.latencyMs !== null ? `${data.database.latencyMs}ms · ` : ''}
              {formatBytes(data.database.databaseSizeBytes)}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
