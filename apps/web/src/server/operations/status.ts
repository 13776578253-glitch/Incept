import 'server-only';

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { prisma } from '@incept/db';
import { readDeviceIntegrityMap, resolveIntegrityFilePath } from '@/server/sync/integrity';
import {
  readHostTelemetrySnapshot,
  recordLocalFallbackSample,
  type HostTelemetryReadResult,
} from './host-telemetry';
import type {
  OpsAlertItem,
  OpsBadgeStatusResponse,
  OpsDataFileStat,
  OpsDeviceSummary,
  OpsHealthStatus,
  OpsOwnerFullResponse,
  OpsOwnerPopoverResponse,
  OpsProStatusResponse,
  OpsPublicStatusResponse,
  OpsStatusResponse,
  OpsStatusView,
  OpsSyncJobRow,
  OpsTelemetrySource,
} from '@/features/operations/types';

type StatfsResult = { blocks: number | bigint; bavail: number | bigint; bsize: number | bigint };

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
  loadSyncRecords?: () => Promise<{
    devices: Array<{
      id: string;
      name: string;
      revokedAt: Date | null;
      lastUsedAt: Date | null;
      allowedSources: string[];
    }>;
    recentJobs: Array<{
      id: string;
      deviceId: string;
      status: string;
      errorCode: string | null;
      dataRevision: bigint | null;
      createdAt: Date;
      finishedAt: Date | null;
      device: { name: string };
    }>;
  } | null>;
};

const WARN_FREE_BYTES = 5 * 1024 ** 3;
const REJECT_FREE_BYTES = 2 * 1024 ** 3;
const DISK_MIN_FREE_PERCENT = 15;
const MEMORY_WARN_PERCENT = 85;
const SNAPSHOT_MAX_LAG_SECONDS = 300;

async function defaultReadText(filePath: string): Promise<string> {
  return fs.readFile(filePath, 'utf8');
}

async function defaultStatFile(filePath: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const info = await fs.stat(filePath);
    if (!info.isFile()) return null;
    return { size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

function parseCgroupBytes(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

async function readCgroupMemory(
  readText: (p: string) => Promise<string>,
): Promise<OpsOwnerFullResponse['runtime']['cgroupMemory']> {
  let currentBytes: number | null;
  let maximumBytes: number | null;
  try {
    currentBytes = parseCgroupBytes(await readText('/sys/fs/cgroup/memory.current'));
    maximumBytes = parseCgroupBytes(await readText('/sys/fs/cgroup/memory.max'));
  } catch {
    return null;
  }
  if (currentBytes === null || maximumBytes === null || maximumBytes <= 0) return null;

  let inactiveFileBytes: number | null = null;
  try {
    const statText = await readText('/sys/fs/cgroup/memory.stat');
    const match = /^inactive_file[ \t]+(\d+)[ \t]*\r?$/m.exec(statText);
    if (match) inactiveFileBytes = parseCgroupBytes(match[1]);
  } catch {
    // Fallback to raw cgroup charge.
  }

  if (inactiveFileBytes !== null && inactiveFileBytes > currentBytes) inactiveFileBytes = null;
  const workingSetBytes = inactiveFileBytes === null ? null : currentBytes - inactiveFileBytes;
  return {
    currentBytes,
    maximumBytes,
    percent: Math.round((currentBytes / maximumBytes) * 1000) / 10,
    workingSetBytes,
    workingSetPercent:
      workingSetBytes === null ? null : Math.round((workingSetBytes / maximumBytes) * 1000) / 10,
  };
}

function defaultReadLedgerRevision(dbFile: string): number | null {
  if (!dbFile || !path.isAbsolute(dbFile)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbFile, { readOnly: true });
    const row = db.prepare('SELECT data_revision FROM sync_meta WHERE id = 1').get() as
      | { data_revision?: unknown }
      | undefined;
    const rev = Number(row?.data_revision);
    return Number.isFinite(rev) && rev >= 0 ? rev : null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error on read-only probe.
    }
  }
}

async function defaultProbeDatabaseLight(): Promise<{ status: 'ready' | 'unavailable'; latencyMs: number | null }> {
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('DB probe timeout')), 2_000);
        timer.unref();
      }),
    ]);
    return { status: 'ready', latencyMs: Math.max(1, Math.round(performance.now() - started)) };
  } catch {
    return { status: 'unavailable', latencyMs: null };
  } finally {
    clearTimeout(timer);
  }
}

async function defaultProbeDatabaseFull(nowMs: number): Promise<OpsOwnerFullResponse['database']> {
  const light = await defaultProbeDatabaseLight();
  if (light.status !== 'ready') {
    return {
      status: 'unavailable',
      latencyMs: null,
      postgresVersion: null,
      databaseSizeBytes: null,
      counts: null,
    };
  }

  let postgresVersion: string | null = null;
  let databaseSizeBytes: number | null = null;
  try {
    const [verRow] = await prisma.$queryRaw<Array<{ version: string }>>`SELECT version() AS version`;
    if (verRow?.version) {
      const shortMatch = /PostgreSQL\s+[\d.]+/i.exec(verRow.version);
      postgresVersion = shortMatch ? shortMatch[0] : verRow.version.slice(0, 48);
    }
  } catch {
    // Ignore version query failure.
  }
  try {
    const [sizeRow] = await prisma.$queryRaw<Array<{ size: bigint | number }>>`
      SELECT pg_database_size(current_database()) AS size
    `;
    if (sizeRow?.size !== undefined) {
      const parsed = Number(sizeRow.size);
      if (Number.isFinite(parsed) && parsed >= 0) databaseSizeBytes = parsed;
    }
  } catch {
    // Ignore size query failure.
  }

  try {
    const nowDate = new Date(nowMs);
    const since24h = new Date(nowMs - 24 * 60 * 60_000);
    const [activeSessions, activeGrants, agentDevices, syncJobs24h, failedSyncJobs24h] = await Promise.all([
      prisma.accessSession.count({
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: nowDate } }] },
      }),
      prisma.accessGrant.count({
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: nowDate } }] },
      }),
      prisma.agentDevice.count({ where: { revokedAt: null } }),
      prisma.syncJob.count({ where: { createdAt: { gte: since24h } } }),
      prisma.syncJob.count({
        where: {
          createdAt: { gte: since24h },
          status: { in: ['failed', 'expired', 'offline', 'review_required'] },
        },
      }),
    ]);

    return {
      status: 'ready',
      latencyMs: light.latencyMs,
      postgresVersion,
      databaseSizeBytes,
      counts: { activeSessions, activeGrants, agentDevices, syncJobs24h, failedSyncJobs24h },
    };
  } catch {
    return {
      status: 'ready',
      latencyMs: light.latencyMs,
      postgresVersion,
      databaseSizeBytes,
      counts: null,
    };
  }
}

async function defaultLoadSyncRecords() {
  try {
    const [devices, recentJobs] = await Promise.all([
      prisma.agentDevice.findMany({
        select: {
          id: true,
          name: true,
          revokedAt: true,
          lastUsedAt: true,
          allowedSources: true,
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
      }),
      prisma.syncJob.findMany({
        select: {
          id: true,
          deviceId: true,
          status: true,
          errorCode: true,
          dataRevision: true,
          createdAt: true,
          finishedAt: true,
          device: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 24,
      }),
    ]);
    return { devices, recentJobs };
  } catch {
    return null;
  }
}

function evaluateDiskStatus(freeBytes: number | null, freePercent: number | null): 'ok' | 'warning' | 'critical' | 'unavailable' {
  if (freeBytes === null || freePercent === null) return 'unavailable';
  if (freeBytes < REJECT_FREE_BYTES || freePercent < 8) return 'critical';
  if (freeBytes < WARN_FREE_BYTES || freePercent < DISK_MIN_FREE_PERCENT) return 'warning';
  return 'ok';
}

export async function collectOwnerOpsFull(deps: OpsStatusDeps = {}): Promise<OpsOwnerFullResponse> {
  const env = deps.env ?? process.env;
  const nowMs = deps.nowMs ?? Date.now();
  const readText = deps.readText ?? defaultReadText;
  const statFile = deps.statFile ?? defaultStatFile;
  const statfs = deps.statfs ?? ((target: string) => fs.statfs(target));
  const readLedgerRev = deps.readLedgerRevision ?? defaultReadLedgerRevision;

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
  const importsFile = env.INCEPT_DASHBOARD_IMPORTS_FILE?.trim() || '';
  const integrityFile = resolveIntegrityFilePath(syncDbFile);

  const [hostSnapshot, cgroupMemory, database, syncRecords, diskResult, fileStats] = await Promise.all([
    deps.readHostSnapshot ? deps.readHostSnapshot() : readHostTelemetrySnapshot(env, nowMs, readText),
    readCgroupMemory(readText),
    deps.probeDatabaseFull ? deps.probeDatabaseFull() : defaultProbeDatabaseFull(nowMs),
    deps.loadSyncRecords ? deps.loadSyncRecords() : defaultLoadSyncRecords(),
    statfs(dataDir).catch(() => null),
    Promise.all(
      [
        { key: 'v4_db', label: 'V4 Ledger (v4.db)', target: syncDbFile },
        { key: 'v4_wal', label: 'V4 WAL (v4.db-wal)', target: syncDbFile ? `${syncDbFile}-wal` : '' },
        { key: 'snapshots', label: 'Dashboard Snapshots', target: snapshotCacheFile },
        { key: 'imports', label: 'Legacy Imports (imports.db)', target: importsFile },
        { key: 'integrity', label: 'Device Integrity Report', target: integrityFile ?? '' },
      ].map(async (entry): Promise<OpsDataFileStat> => {
        if (!entry.target) {
          return { key: entry.key, label: entry.label, exists: false, sizeBytes: null, updatedAt: null };
        }
        const info = await statFile(entry.target);
        return {
          key: entry.key,
          label: entry.label,
          exists: info !== null,
          sizeBytes: info ? info.size : null,
          updatedAt: info ? new Date(info.mtimeMs).toISOString() : null,
        };
      }),
    ),
  ]);

  const telemetrySource: OpsTelemetrySource =
    hostSnapshot.state === 'ok'
      ? 'host_snapshot'
      : hostSnapshot.state === 'stale'
        ? 'host_snapshot_stale'
        : 'local_fallback';

  // Host resources: prefer host snapshot when available, fallback to local OS
  const fallbackTotalMem = os.totalmem();
  const fallbackFreeMem = os.freemem();
  const [l1, l5, l15] = os.loadavg();
  const hostResources = hostSnapshot.data
    ? hostSnapshot.data.host
    : {
        cpuCount: os.cpus().length,
        loadAvg: [Math.round(l1 * 100) / 100, Math.round(l5 * 100) / 100, Math.round(l15 * 100) / 100] as [
          number,
          number,
          number,
        ],
        cpuUsagePercent: null,
        memTotalBytes: fallbackTotalMem,
        memAvailableBytes: fallbackFreeMem,
        memUsedPercent:
          fallbackTotalMem > 0 ? Math.round(((fallbackTotalMem - fallbackFreeMem) / fallbackTotalMem) * 1000) / 10 : 0,
        swapTotalBytes: 0,
        swapUsedBytes: 0,
        diskTotalBytes: null,
        diskFreeBytes: null,
        diskFreePercent: null,
      };

  // Disk calculations (prefer live statfs; fall back to host snapshot disk if statfs fails)
  let diskTotalBytes = hostResources.diskTotalBytes;
  let diskFreeBytes = hostResources.diskFreeBytes;
  let diskFreePercent = hostResources.diskFreePercent;
  if (diskResult && Number(diskResult.blocks) > 0) {
    const bsize = Number(diskResult.bsize);
    diskTotalBytes = Number(diskResult.blocks) * bsize;
    diskFreeBytes = Number(diskResult.bavail) * bsize;
    diskFreePercent = Math.round((Number(diskResult.bavail) / Number(diskResult.blocks)) * 1000) / 10;
  }
  const diskUsedBytes =
    diskTotalBytes !== null && diskFreeBytes !== null ? Math.max(0, diskTotalBytes - diskFreeBytes) : null;
  const diskStatus = evaluateDiskStatus(diskFreeBytes, diskFreePercent);

  // Ledger & snapshot revision
  let ledgerRevision = syncDbFile ? readLedgerRev(syncDbFile) : null;
  let snapshotRevision: number | null = null;
  let snapshotUpdatedAt: string | null = null;
  if (snapshotCacheFile) {
    try {
      const parsed = JSON.parse(await readText(snapshotCacheFile)) as {
        sync?: { revision?: unknown };
        updatedAt?: unknown;
      };
      const rev = Number(parsed?.sync?.revision);
      if (Number.isFinite(rev) && rev >= 0) snapshotRevision = rev;
      if (typeof parsed?.updatedAt === 'string') snapshotUpdatedAt = parsed.updatedAt;
    } catch {
      // Snapshot file absent or unreadable.
    }
  }
  const hostLag = hostSnapshot.data?.probes.snapshotLag ?? null;
  if (ledgerRevision === null && hostLag) ledgerRevision = hostLag.ledgerRevision;
  if (snapshotRevision === null && hostLag) snapshotRevision = hostLag.snapshotRevision;

  const snapshotStat = fileStats.find((f) => f.key === 'snapshots');
  const v4DbStat = fileStats.find((f) => f.key === 'v4_db');
  const v4WalStat = fileStats.find((f) => f.key === 'v4_wal');
  if (!snapshotUpdatedAt && snapshotStat?.updatedAt) {
    snapshotUpdatedAt = snapshotStat.updatedAt;
  }

  const snapshotLagRevisions =
    ledgerRevision !== null && snapshotRevision !== null
      ? Math.max(0, ledgerRevision - snapshotRevision)
      : (hostLag?.lagRevisions ?? null);
  let snapshotLagSeconds: number | null = hostLag?.lagSeconds ?? null;
  if (snapshotLagRevisions !== null && snapshotLagSeconds === null) {
    if (snapshotLagRevisions === 0) {
      snapshotLagSeconds = 0;
    } else {
      const dbMtime = Math.max(
        v4DbStat?.updatedAt ? Date.parse(v4DbStat.updatedAt) : 0,
        v4WalStat?.updatedAt ? Date.parse(v4WalStat.updatedAt) : 0,
      );
      const snapMtime = snapshotStat?.updatedAt ? Date.parse(snapshotStat.updatedAt) : 0;
      snapshotLagSeconds = dbMtime > snapMtime ? Math.max(0, Math.round((nowMs - dbMtime) / 1000)) : 0;
    }
  }

  // Device integrity & sync jobs
  const integrityMap = integrityFile ? readDeviceIntegrityMap(integrityFile) : {};
  let totalActionableSessions = 0;
  let totalBlockedTokens = 0;
  let totalBlockedRecords = 0;
  let earliestAffectedAt: string | null = null;
  let affectedDevices = 0;

  for (const report of Object.values(integrityMap)) {
    const actionable = Number(report?.actionableSessions ?? 0);
    const blockedTok = Number(report?.totalBlockedTokens ?? 0);
    const blockedRec = Number(report?.totalBlockedRecords ?? 0);
    totalActionableSessions += actionable;
    totalBlockedTokens += blockedTok;
    totalBlockedRecords += blockedRec;
    if (actionable > 0 || blockedTok > 0) affectedDevices += 1;
    if (report?.earliestAffectedAt) {
      if (!earliestAffectedAt || Date.parse(report.earliestAffectedAt) < Date.parse(earliestAffectedAt)) {
        earliestAffectedAt = report.earliestAffectedAt;
      }
    }
  }
  if (totalActionableSessions === 0 && totalBlockedTokens === 0 && hostSnapshot.data?.probes.isolation) {
    totalActionableSessions = hostSnapshot.data.probes.isolation.actionableSessions;
    totalBlockedTokens = hostSnapshot.data.probes.isolation.totalBlockedTokens;
  }

  const latestJobByDevice = new Map<string, OpsSyncJobRow>();
  const recentJobs: OpsSyncJobRow[] = (syncRecords?.recentJobs ?? []).map((job) => {
    const row: OpsSyncJobRow = {
      id: job.id,
      deviceId: job.deviceId,
      deviceName: job.device.name,
      status: job.status,
      errorCode: job.errorCode,
      dataRevision: job.dataRevision === null ? null : Number(job.dataRevision),
      createdAt: job.createdAt.toISOString(),
      finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
      durationMs: job.finishedAt ? Math.max(0, job.finishedAt.getTime() - job.createdAt.getTime()) : null,
    };
    if (!latestJobByDevice.has(job.deviceId)) latestJobByDevice.set(job.deviceId, row);
    return row;
  });

  const deviceRows: OpsDeviceSummary[] = (syncRecords?.devices ?? []).map((device) => {
    const latest = latestJobByDevice.get(device.id);
    const integrity = integrityMap[device.id];
    return {
      id: device.id,
      name: device.name,
      revokedAt: device.revokedAt ? device.revokedAt.toISOString() : null,
      lastUsedAt: device.lastUsedAt ? device.lastUsedAt.toISOString() : null,
      allowedSources: device.allowedSources,
      latestJobStatus: latest?.status ?? null,
      latestJobError: latest?.errorCode ?? null,
      latestJobAt: latest?.finishedAt ?? latest?.createdAt ?? null,
      latestDataRevision: latest?.dataRevision ?? null,
      integrityOutcome: integrity?.outcome ?? null,
      actionableSessions: integrity?.actionableSessions ?? 0,
      blockedTokens: integrity?.totalBlockedTokens ?? 0,
      integrityReportedAt: integrity?.reportedAt ?? null,
    };
  });

  const containersStatus = hostSnapshot.data ? hostSnapshot.data.containersStatus : 'unconfigured';
  const containers = hostSnapshot.data ? hostSnapshot.data.containers : [];
  const services = hostSnapshot.data ? hostSnapshot.data.services : [];
  const network = hostSnapshot.data ? hostSnapshot.data.network : null;
  const access = hostSnapshot.data ? hostSnapshot.data.access : null;
  const ssh = hostSnapshot.data ? hostSnapshot.data.ssh : null;

  const backupsAndProbes: OpsOwnerFullResponse['backupsAndProbes'] = hostSnapshot.data
    ? {
        localBackup: hostSnapshot.data.probes.localBackup,
        offsiteBackup: hostSnapshot.data.probes.offsiteBackup,
        proxy504: hostSnapshot.data.probes.proxy504,
        monitorState: {
          status:
            hostSnapshot.data.probes.healthy === true
              ? 'ok'
              : hostSnapshot.data.probes.healthy === false
                ? 'alert'
                : 'unconfigured',
          failingCheck: hostSnapshot.data.probes.failingCheck,
        },
      }
    : {
        localBackup: { status: 'unconfigured', createdAt: null, ageMinutes: null, imageTag: null, filesCount: null },
        offsiteBackup: { status: 'unconfigured', verifiedAt: null, backupCreatedAt: null, ageMinutes: null, snapshotId: null },
        proxy504: { status: 'unconfigured', collectedAt: null, windowMinutes: null, sync504Count: null },
        monitorState: { status: 'unconfigured', failingCheck: null },
      };

  // Alerts derivation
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
  const memPressurePercent = cgroupMemory ? (cgroupMemory.workingSetPercent ?? cgroupMemory.percent) : hostResources.memUsedPercent;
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
      detail: `Last host sample ${hostSnapshot.ageMinutes ?? 0}m ago`,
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
      detail: backupsAndProbes.localBackup.ageMinutes !== null ? `${backupsAndProbes.localBackup.ageMinutes}m ago` : 'Manifest missing',
    });
  }
  if (backupsAndProbes.offsiteBackup.status === 'overdue' || backupsAndProbes.offsiteBackup.status === 'missing') {
    alerts.push({
      id: 'offsite-overdue',
      severity: 'warning',
      category: 'offsite',
      code: 'OFFSITE_BACKUP_OVERDUE',
      detail: backupsAndProbes.offsiteBackup.ageMinutes !== null ? `${backupsAndProbes.offsiteBackup.ageMinutes}m ago` : 'Receipt missing',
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
  if (snapshotLagRevisions !== null && snapshotLagRevisions > 0 && (snapshotLagSeconds ?? 0) >= SNAPSHOT_MAX_LAG_SECONDS) {
    alerts.push({
      id: 'snapshot-lag',
      severity: 'warning',
      category: 'sync',
      code: 'SNAPSHOT_LAG',
      detail: `Lagging ${snapshotLagRevisions} revision(s), ${snapshotLagSeconds}s`,
    });
  }
  if (totalBlockedTokens > 0 || totalActionableSessions > 0) {
    alerts.push({
      id: 'isolation-active',
      severity: 'warning',
      category: 'isolation',
      code: 'COLLECTION_ISOLATION_ACTIVE',
      detail: `${totalActionableSessions} session(s), ${totalBlockedTokens} tokens blocked`,
    });
  }

  const overallStatus: OpsHealthStatus = alerts.some((a) => a.severity === 'critical')
    ? 'critical'
    : alerts.length > 0
      ? 'degraded'
      : 'healthy';

  // History: use host snapshot 288-point history when present, else lightweight local fallback buffer
  const history =
    hostSnapshot.data && hostSnapshot.data.history.length > 0
      ? hostSnapshot.data.history
      : recordLocalFallbackSample({
          ts: new Date(nowMs).toISOString(),
          hostCpuPercent: hostResources.cpuUsagePercent,
          hostMemPercent: cgroupMemory ? (cgroupMemory.workingSetPercent ?? cgroupMemory.percent) : hostResources.memUsedPercent,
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
    sync: {
      enabled: env.INCEPT_SYNC_ENABLED === '1',
      remoteEnabled: env.INCEPT_SYNC_REMOTE_ENABLED === '1',
      readMode: env.INCEPT_SYNC_READ_MODE ?? 'v1',
      trustedMode: env.INCEPT_SYNC_TRUSTED_MODE === '1',
      ledgerRevision,
      snapshotRevision,
      snapshotUpdatedAt,
      snapshotLagRevisions,
      snapshotLagSeconds,
      isolation: {
        actionableSessions: totalActionableSessions,
        totalBlockedTokens,
        totalBlockedRecords,
        earliestAffectedAt,
        affectedDevices,
      },
      devices: {
        total: deviceRows.length,
        active: deviceRows.filter((d) => !d.revokedAt).length,
        revoked: deviceRows.filter((d) => Boolean(d.revokedAt)).length,
        rows: deviceRows,
      },
      recentJobs: recentJobs.slice(0, 12),
    },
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
        (hostSnapshot.data.host.diskFreePercent !== null && hostSnapshot.data.host.diskFreePercent < DISK_MIN_FREE_PERCENT)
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
    const badge = (await buildOpsStatusResponse({ role: 'guest', view: 'badge', deps })) as OpsBadgeStatusResponse;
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
