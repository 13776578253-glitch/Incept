import 'server-only';

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveIntegrityFilePath } from '@/server/sync/integrity';
import {
  readHostTelemetrySnapshot,
  recordLocalFallbackSample,
  type HostTelemetryReadResult,
} from './host-telemetry';
import {
  defaultLoadSyncRecords,
  defaultProbeDatabaseFull,
  defaultProbeDatabaseLight,
  type SyncRecordsSnapshot,
} from './database-probes';
import {
  DISK_MIN_FREE_PERCENT,
  MEMORY_WARN_PERCENT,
  defaultReadText,
  defaultStatFile,
  readCgroupMemory,
  resolveDiskMetrics,
  resolveHostResources,
  type StatfsResult,
} from './host-probes';
import {
  SNAPSHOT_MAX_LAG_SECONDS,
  buildSyncOpsProjection,
  statOpsDataFiles,
} from './sync-probes';
import type {
  OpsAlertItem,
  OpsBadgeStatusResponse,
  OpsHealthStatus,
  OpsOwnerFullResponse,
  OpsOwnerPopoverResponse,
  OpsProStatusResponse,
  OpsPublicStatusResponse,
  OpsStatusResponse,
  OpsStatusView,
  OpsTelemetrySource,
} from '@/features/operations/types';

export type OpsStatusDeps = {
  env?: NodeJS.ProcessEnv;
  nowMs?: number;
  readText?: (filePath: string) => Promise<string>;
  statFile?: (filePath: string) => Promise<{ size: number; mtimeMs: number } | null>;
  statfs?: (targetPath: string) => Promise<StatfsResult>;
  readLedgerRevision?: (dbFile: string) => number | null;
  readHostSnapshot?: () => Promise<HostTelemetryReadResult>;
  probeDatabaseLight?: () => Promise<{ status: 'ready' | 'unavailable'; latencyMs: number | null }>;
  probeDatabaseFull?: () => Promise<OpsOwnerFullResponse['database']>;
  loadSyncRecords?: () => Promise<SyncRecordsSnapshot | null>;
};

function buildBackupsAndProbes(
  hostSnapshot: HostTelemetryReadResult,
): OpsOwnerFullResponse['backupsAndProbes'] {
  if (!hostSnapshot.data) {
    return {
      localBackup: { status: 'unconfigured', createdAt: null, ageMinutes: null, imageTag: null, filesCount: null },
      offsiteBackup: { status: 'unconfigured', verifiedAt: null, backupCreatedAt: null, ageMinutes: null, snapshotId: null },
      proxy504: { status: 'unconfigured', collectedAt: null, windowMinutes: null, sync504Count: null },
      monitorState: { status: 'unconfigured', failingCheck: null },
    };
  }
  const { probes } = hostSnapshot.data;
  return {
    localBackup: probes.localBackup,
    offsiteBackup: probes.offsiteBackup,
    proxy504: probes.proxy504,
    monitorState: {
      status: probes.healthy === true ? 'ok' : probes.healthy === false ? 'alert' : 'unconfigured',
      failingCheck: probes.failingCheck,
    },
  };
}

function deriveOpsAlerts({
  database,
  diskStatus,
  diskFreePercent,
  memPressurePercent,
  telemetrySource,
  snapshotAgeMinutes,
  containers,
  services,
  backupsAndProbes,
  sync,
}: {
  database: OpsOwnerFullResponse['database'];
  diskStatus: OpsOwnerFullResponse['storage']['diskStatus'];
  diskFreePercent: number | null;
  memPressurePercent: number;
  telemetrySource: OpsTelemetrySource;
  snapshotAgeMinutes: number | null;
  containers: OpsOwnerFullResponse['containers'];
  services: OpsOwnerFullResponse['services'];
  backupsAndProbes: OpsOwnerFullResponse['backupsAndProbes'];
  sync: OpsOwnerFullResponse['sync'];
}): OpsAlertItem[] {
  const alerts: OpsAlertItem[] = [];
  if (database.status !== 'ready') {
    alerts.push({
      id: 'db-unavailable',
      severity: 'critical',
      category: 'database',
      code: 'DATABASE_UNAVAILABLE',
      detail: 'PostgreSQL readiness check failed',
    });
  }
  if (diskStatus === 'critical') {
    alerts.push({
      id: 'disk-critical',
      severity: 'critical',
      category: 'disk',
      code: 'DISK_SPACE_CRITICAL',
      detail: `Free disk ${diskFreePercent ?? 0}%`,
    });
  } else if (diskStatus === 'warning') {
    alerts.push({
      id: 'disk-warning',
      severity: 'warning',
      category: 'disk',
      code: 'DISK_SPACE_LOW',
      detail: `Free disk ${diskFreePercent ?? 0}%`,
    });
  }
  if (memPressurePercent >= MEMORY_WARN_PERCENT) {
    alerts.push({
      id: 'memory-pressure',
      severity: memPressurePercent >= 93 ? 'critical' : 'warning',
      category: 'memory',
      code: 'MEMORY_PRESSURE',
      detail: `Memory usage ${memPressurePercent}%`,
    });
  }
  if (telemetrySource === 'host_snapshot_stale') {
    alerts.push({
      id: 'snapshot-stale',
      severity: 'warning',
      category: 'telemetry',
      code: 'HOST_TELEMETRY_STALE',
      detail: `Last host sample ${snapshotAgeMinutes ?? 0}m ago`,
    });
  }
  for (const container of containers) {
    if (container.state !== 'running') {
      alerts.push({
        id: `container-${container.role}`,
        severity: 'critical',
        category: 'container',
        code: 'CONTAINER_NOT_RUNNING',
        detail: `${container.name}: ${container.state}`,
      });
    } else if (container.health === 'unhealthy' || container.oomKilled) {
      alerts.push({
        id: `container-health-${container.role}`,
        severity: 'critical',
        category: 'container',
        code: container.oomKilled ? 'CONTAINER_OOM_KILLED' : 'CONTAINER_UNHEALTHY',
        detail: `${container.name}: ${container.oomKilled ? 'OOMKilled' : container.health}`,
      });
    }
  }
  for (const service of services) {
    if (service.state !== 'running') {
      alerts.push({
        id: `service-${service.label}`,
        severity: 'warning',
        category: 'container',
        code: 'SERVICE_NOT_RUNNING',
        detail: `${service.label}: ${service.state}`,
      });
    }
  }
  if (backupsAndProbes.localBackup.status === 'overdue' || backupsAndProbes.localBackup.status === 'missing') {
    alerts.push({
      id: 'backup-overdue',
      severity: 'warning',
      category: 'backup',
      code: 'LOCAL_BACKUP_OVERDUE',
      detail:
        backupsAndProbes.localBackup.ageMinutes !== null
          ? `${backupsAndProbes.localBackup.ageMinutes}m ago`
          : 'Manifest missing',
    });
  }
  if (backupsAndProbes.offsiteBackup.status === 'overdue' || backupsAndProbes.offsiteBackup.status === 'missing') {
    alerts.push({
      id: 'offsite-overdue',
      severity: 'warning',
      category: 'offsite',
      code: 'OFFSITE_BACKUP_OVERDUE',
      detail:
        backupsAndProbes.offsiteBackup.ageMinutes !== null
          ? `${backupsAndProbes.offsiteBackup.ageMinutes}m ago`
          : 'Receipt missing',
    });
  }
  if (backupsAndProbes.proxy504.status === 'alert') {
    alerts.push({
      id: 'sync-504',
      severity: 'critical',
      category: 'sync',
      code: 'SYNC_PROXY_504',
      detail: `${backupsAndProbes.proxy504.sync504Count ?? 0} gateway timeout(s)`,
    });
  }
  if (
    sync.snapshotLagRevisions !== null &&
    sync.snapshotLagRevisions > 0 &&
    (sync.snapshotLagSeconds ?? 0) >= SNAPSHOT_MAX_LAG_SECONDS
  ) {
    alerts.push({
      id: 'snapshot-lag',
      severity: 'warning',
      category: 'sync',
      code: 'SNAPSHOT_LAG',
      detail: `Lagging ${sync.snapshotLagRevisions} revision(s), ${sync.snapshotLagSeconds}s`,
    });
  }
  if (sync.isolation.totalBlockedTokens > 0 || sync.isolation.actionableSessions > 0) {
    alerts.push({
      id: 'isolation-active',
      severity: 'warning',
      category: 'isolation',
      code: 'COLLECTION_ISOLATION_ACTIVE',
      detail: `${sync.isolation.actionableSessions} session(s), ${sync.isolation.totalBlockedTokens} tokens blocked`,
    });
  }
  return alerts;
}

export async function collectOwnerOpsFull(deps: OpsStatusDeps = {}): Promise<OpsOwnerFullResponse> {
  const env = deps.env ?? process.env;
  const nowMs = deps.nowMs ?? Date.now();
  const readText = deps.readText ?? defaultReadText;
  const statFile = deps.statFile ?? defaultStatFile;
  const statfs = deps.statfs ?? ((target: string) => fs.statfs(target));

  const dataDir =
    env.INCEPT_DATA_DIR?.trim() ||
    env.INCEPT_DASHBOARD_HOME?.trim() ||
    (env.INCEPT_SYNC_DATABASE_FILE ? path.dirname(env.INCEPT_SYNC_DATABASE_FILE) : process.cwd());
  const dataDirLabel = env.INCEPT_DATA_DIR?.trim()
    ? '/data'
    : env.INCEPT_DASHBOARD_HOME?.trim()
      ? path.basename(env.INCEPT_DASHBOARD_HOME.trim()) || 'dashboard'
      : 'workspace';

  const syncDbFile = env.INCEPT_SYNC_DATABASE_FILE?.trim() || '';
  const snapshotCacheFile = env.INCEPT_DASHBOARD_CACHE_FILE?.trim() || '';
  const integrityFile = resolveIntegrityFilePath(syncDbFile);

  const [hostSnapshot, cgroupMemory, database, syncRecords, diskResult, fileStats] = await Promise.all([
    deps.readHostSnapshot ? deps.readHostSnapshot() : readHostTelemetrySnapshot(env, nowMs, readText),
    readCgroupMemory(readText),
    deps.probeDatabaseFull ? deps.probeDatabaseFull() : defaultProbeDatabaseFull(nowMs),
    deps.loadSyncRecords ? deps.loadSyncRecords() : defaultLoadSyncRecords(),
    statfs(dataDir).catch(() => null),
    statOpsDataFiles({ syncDbFile, snapshotCacheFile, integrityFile, statFile }),
  ]);

  const telemetrySource: OpsTelemetrySource =
    hostSnapshot.state === 'ok'
      ? 'host_snapshot'
      : hostSnapshot.state === 'stale'
        ? 'host_snapshot_stale'
        : 'local_fallback';

  const hostResources = resolveHostResources(hostSnapshot);
  const { diskTotalBytes, diskFreeBytes, diskUsedBytes, diskFreePercent, diskStatus } =
    resolveDiskMetrics(hostResources, diskResult);

  const sync = await buildSyncOpsProjection({
    env,
    nowMs,
    syncDbFile,
    snapshotCacheFile,
    fileStats,
    hostSnapshot,
    syncRecords,
    readText,
    readLedgerRevision: deps.readLedgerRevision,
  });

  const containersStatus = hostSnapshot.data ? hostSnapshot.data.containersStatus : 'unconfigured';
  const containers = hostSnapshot.data ? hostSnapshot.data.containers : [];
  const services = hostSnapshot.data ? hostSnapshot.data.services : [];
  const network = hostSnapshot.data ? hostSnapshot.data.network : null;
  const access = hostSnapshot.data ? hostSnapshot.data.access : null;
  const ssh = hostSnapshot.data ? hostSnapshot.data.ssh : null;
  const backupsAndProbes = buildBackupsAndProbes(hostSnapshot);

  const memPressurePercent = cgroupMemory
    ? (cgroupMemory.workingSetPercent ?? cgroupMemory.percent)
    : hostResources.memUsedPercent;

  const alerts = deriveOpsAlerts({
    database,
    diskStatus,
    diskFreePercent,
    memPressurePercent,
    telemetrySource,
    snapshotAgeMinutes: hostSnapshot.ageMinutes,
    containers,
    services,
    backupsAndProbes,
    sync,
  });

  const overallStatus: OpsHealthStatus = alerts.some((a) => a.severity === 'critical')
    ? 'critical'
    : alerts.length > 0
      ? 'degraded'
      : 'healthy';

  const history =
    hostSnapshot.data && hostSnapshot.data.history.length > 0
      ? hostSnapshot.data.history
      : recordLocalFallbackSample({
          ts: new Date(nowMs).toISOString(),
          hostCpuPercent: hostResources.cpuUsagePercent,
          hostMemPercent: memPressurePercent,
          hostDiskFreePercent: diskFreePercent,
          containers: {},
        });

  const procMem = process.memoryUsage();
  return {
    view: 'full',
    tier: 'owner',
    overallStatus,
    checkedAt: new Date(nowMs).toISOString(),
    telemetrySource,
    snapshotCollectedAt: hostSnapshot.data?.collectedAt ?? null,
    snapshotAgeMinutes: hostSnapshot.ageMinutes,
    alerts,
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      environment: env.NODE_ENV ?? 'development',
      uptimeSeconds: Math.round(process.uptime()),
      processMemory: {
        rssBytes: procMem.rss,
        heapUsedBytes: procMem.heapUsed,
        heapTotalBytes: procMem.heapTotal,
      },
      host: {
        cpuCount: hostResources.cpuCount,
        loadAvg: hostResources.loadAvg,
        cpuUsagePercent: hostResources.cpuUsagePercent,
        memTotalBytes: hostResources.memTotalBytes,
        memAvailableBytes: hostResources.memAvailableBytes,
        memUsedPercent: hostResources.memUsedPercent,
        swapTotalBytes: hostResources.swapTotalBytes,
        swapUsedBytes: hostResources.swapUsedBytes,
      },
      cgroupMemory,
    },
    database,
    storage: {
      dataDirLabel,
      diskTotalBytes,
      diskFreeBytes,
      diskUsedBytes,
      diskFreePercent,
      diskStatus,
      files: fileStats,
    },
    containersStatus,
    containers,
    services,
    network,
    access,
    ssh,
    backupsAndProbes,
    sync,
    history,
  };
}

export async function buildOpsStatusResponse({
  role,
  view,
  deps = {},
}: {
  role: 'guest' | 'pro' | 'owner';
  view: OpsStatusView;
  deps?: OpsStatusDeps;
}): Promise<OpsStatusResponse> {
  const nowMs = deps.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();

  // Lightweight badge probe for any role: fast DB ping + host snapshot check (zero heavy SQLite/Prisma joins)
  if (view === 'badge') {
    const env = deps.env ?? process.env;
    const readText = deps.readText ?? defaultReadText;
    const [dbLight, hostSnapshot] = await Promise.all([
      deps.probeDatabaseLight ? deps.probeDatabaseLight() : defaultProbeDatabaseLight(),
      deps.readHostSnapshot ? deps.readHostSnapshot() : readHostTelemetrySnapshot(env, nowMs, readText),
    ]);
    let overallStatus: OpsHealthStatus = 'healthy';
    if (dbLight.status !== 'ready') {
      overallStatus = 'critical';
    } else if (hostSnapshot.data) {
      const hasDownContainer = hostSnapshot.data.containers.some(
        (c) => c.state !== 'running' || c.health === 'unhealthy' || c.oomKilled,
      );
      if (hasDownContainer || hostSnapshot.data.probes.proxy504.status === 'alert') {
        overallStatus = 'critical';
      } else if (
        hostSnapshot.state === 'stale' ||
        hostSnapshot.data.probes.healthy === false ||
        (hostSnapshot.data.host.diskFreePercent !== null &&
          hostSnapshot.data.host.diskFreePercent < DISK_MIN_FREE_PERCENT)
      ) {
        overallStatus = 'degraded';
      }
    }
    const badge: OpsBadgeStatusResponse = {
      view: 'badge',
      tier: role === 'owner' ? 'owner' : role === 'pro' ? 'pro' : 'public',
      overallStatus,
      uptimeSeconds: Math.round(process.uptime()),
      checkedAt,
    };
    return badge;
  }

  // Tier 1: Guest -> strictly overallStatus + uptimeSeconds only (even if they pass ?view=full)
  if (role === 'guest') {
    const badge = (await buildOpsStatusResponse({
      role: 'guest',
      view: 'badge',
      deps,
    })) as OpsBadgeStatusResponse;
    const pub: OpsPublicStatusResponse = {
      view: 'popover',
      tier: 'public',
      overallStatus: badge.overallStatus,
      uptimeSeconds: Math.round(process.uptime()),
      checkedAt,
    };
    return pub;
  }

  // Collect full internal snapshot once, then project strictly by role
  const full = await collectOwnerOpsFull(deps);

  // Tier 2: Pro -> strictly sanitized resource % + DB latency + sync freshness (no hostnames/paths/IDs/quotas)
  if (role === 'pro') {
    const memUsedPercent = full.runtime.cgroupMemory
      ? (full.runtime.cgroupMemory.workingSetPercent ?? full.runtime.cgroupMemory.percent)
      : full.runtime.host.memUsedPercent;
    const syncState: OpsProStatusResponse['sync']['state'] =
      full.sync.snapshotLagRevisions === null
        ? 'unavailable'
        : full.sync.snapshotLagRevisions === 0
          ? 'caught_up'
          : 'lagging';

    const proPayload: OpsProStatusResponse = {
      view: 'popover',
      tier: 'pro',
      overallStatus: full.overallStatus,
      uptimeSeconds: full.runtime.uptimeSeconds,
      checkedAt: full.checkedAt,
      metrics: {
        dbStatus: full.database.status,
        dbLatencyMs: full.database.latencyMs,
        memUsedPercent,
        diskFreePercent: full.storage.diskFreePercent,
      },
      sync: {
        state: syncState,
        updatedAt: full.sync.snapshotUpdatedAt,
        activeDevices: full.sync.devices.total > 0 ? full.sync.devices.active : null,
      },
    };
    return proPayload;
  }

  // Tier 3a: Owner Popover quick glance
  if (view === 'popover') {
    const memUsedPercent = full.runtime.cgroupMemory
      ? (full.runtime.cgroupMemory.workingSetPercent ?? full.runtime.cgroupMemory.percent)
      : full.runtime.host.memUsedPercent;
    const ownerPopover: OpsOwnerPopoverResponse = {
      view: 'popover',
      tier: 'owner',
      overallStatus: full.overallStatus,
      uptimeSeconds: full.runtime.uptimeSeconds,
      checkedAt: full.checkedAt,
      telemetrySource: full.telemetrySource,
      snapshotAgeMinutes: full.snapshotAgeMinutes,
      alertCount: full.alerts.length,
      topAlerts: full.alerts.slice(0, 3),
      metrics: {
        dbStatus: full.database.status,
        dbLatencyMs: full.database.latencyMs,
        cpuUsagePercent: full.runtime.host.cpuUsagePercent,
        memUsedPercent,
        diskFreePercent: full.storage.diskFreePercent,
        diskFreeBytes: full.storage.diskFreeBytes,
      },
      containers: full.containers.map((c) => ({
        role: c.role,
        name: c.name,
        state: c.state,
        health: c.health,
        memPercent: c.memPercent,
        restartCount: c.restartCount,
      })),
      sync: {
        ledgerRevision: full.sync.ledgerRevision,
        snapshotRevision: full.sync.snapshotRevision,
        lagRevisions: full.sync.snapshotLagRevisions,
        activeDevices: full.sync.devices.active,
        actionableSessions: full.sync.isolation.actionableSessions,
        blockedTokens: full.sync.isolation.totalBlockedTokens,
      },
    };
    return ownerPopover;
  }

  // Tier 3b: Owner Full Modal
  return full;
}
