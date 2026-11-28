import 'server-only';

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { prisma } from '@incept/db';
import { readBillingPublication, readPublishedBilling } from '@incept/dashboard/adapters/billing';
import { readDeviceIntegrityMap, resolveIntegrityFilePath } from '@/server/sync/integrity';
import { resolveQuotaResetsFilePath } from './quota-resets';
import type {
  OpsAlertItem,
  OpsCgroupMemory,
  OpsDataFileStat,
  OpsDeviceSummary,
  OpsHealthStatus,
  OpsOverviewResponse,
  OpsProbeStatus,
  OpsSyncJobRow,
} from '@/features/operations/types';

type StatfsResult = { blocks: number | bigint; bavail: number | bigint; bsize: number | bigint };

export type OpsOverviewDeps = {
  env?: NodeJS.ProcessEnv;
  nowMs?: number;
  readText?: (filePath: string) => Promise<string>;
  statFile?: (filePath: string) => Promise<{ size: number; mtimeMs: number } | null>;
  statfs?: (targetPath: string) => Promise<StatfsResult>;
  readLedgerRevision?: (dbFile: string) => number | null;
  probeDatabase?: () => Promise<OpsOverviewResponse['database']>;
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
  readBilling?: (
    database: string,
    publication: string,
    readMode: string,
    publicationMode: string,
  ) => Promise<OpsOverviewResponse['billing']>;
};

const WARN_FREE_BYTES = 5 * 1024 ** 3;
const REJECT_FREE_BYTES = 2 * 1024 ** 3;
const DISK_MIN_FREE_PERCENT = 15;
const MEMORY_WARN_PERCENT = 85;
const BACKUP_MAX_AGE_MINUTES = 26 * 60;
const SNAPSHOT_MAX_LAG_SECONDS = 300;
const PROXY_504_MAX_STALE_MINUTES = 10;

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

async function readCgroupMemory(readText: (p: string) => Promise<string>): Promise<OpsCgroupMemory | null> {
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
    // Fallback to raw cgroup charge when memory.stat is unavailable.
  }

  if (inactiveFileBytes !== null && inactiveFileBytes > currentBytes) {
    inactiveFileBytes = null;
  }
  const workingSetBytes = inactiveFileBytes === null ? null : currentBytes - inactiveFileBytes;
  return {
    currentBytes,
    maximumBytes,
    percent: Math.round((currentBytes / maximumBytes) * 1000) / 10,
    inactiveFileBytes,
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

async function defaultProbeDatabase(nowMs: number): Promise<OpsOverviewResponse['database']> {
  const started = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const latencyMs = Math.max(1, Math.round(performance.now() - started));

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
      // Ignore size query failure if role lacks permission.
    }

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
      latencyMs,
      postgresVersion,
      databaseSizeBytes,
      counts: {
        activeSessions,
        activeGrants,
        agentDevices,
        syncJobs24h,
        failedSyncJobs24h,
      },
    };
  } catch {
    return {
      status: 'unavailable',
      latencyMs: null,
      postgresVersion: null,
      databaseSizeBytes: null,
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

async function defaultReadBilling(
  database: string,
  publication: string,
  readMode: string,
  publicationMode: string,
): Promise<OpsOverviewResponse['billing']> {
  if (!readMode || !publication) {
    return {
      readMode: readMode || 'disabled',
      publicationMode: publicationMode || 'static',
      status: 'unconfigured',
      run: null,
      revision: null,
      liveRevision: null,
      asOf: null,
      window30d: null,
    };
  }

  try {
    const live = await readPublishedBilling('30d', database, publication);
    const totalTokens = live.tokens;
    const coveragePercent =
      totalTokens > 0 ? Math.round(((live.estimatedTokens + live.excludedTokens) / totalTokens) * 1000) / 10 : 100;
    const isStale = live.liveRevision !== undefined && live.liveRevision > live.revision;
    return {
      readMode,
      publicationMode: publicationMode || 'static',
      status: isStale ? 'stale' : 'ready',
      run: live.run,
      revision: live.revision,
      liveRevision: live.liveRevision ?? live.revision,
      asOf: live.asOf,
      window30d: {
        estimatedCostUsd: live.estimatedCostUsd,
        estimatedTokens: live.estimatedTokens,
        unpricedTokens: live.unpricedTokens,
        excludedTokens: live.excludedTokens,
        totalTokens,
        coveragePercent,
      },
    };
  } catch {
    try {
      const pub = await readBillingPublication(publication);
      const w30 = pub.windows.find((w) => w.range === '30d');
      const totalTokens = w30?.tokens ?? 0;
      const coveragePercent =
        w30 && totalTokens > 0
          ? Math.round(((w30.estimatedTokens + w30.excludedTokens) / totalTokens) * 1000) / 10
          : 0;
      return {
        readMode,
        publicationMode: publicationMode || 'static',
        status: 'stale',
        run: pub.run,
        revision: pub.revision,
        liveRevision: null,
        asOf: pub.asOf,
        window30d: w30
          ? {
              estimatedCostUsd: w30.estimatedCostUsd,
              estimatedTokens: w30.estimatedTokens,
              unpricedTokens: w30.unpricedTokens,
              excludedTokens: w30.excludedTokens,
              totalTokens,
              coveragePercent,
            }
          : null,
      };
    } catch {
      return {
        readMode,
        publicationMode: publicationMode || 'static',
        status: 'unavailable',
        run: null,
        revision: null,
        liveRevision: null,
        asOf: null,
        window30d: null,
      };
    }
  }
}

async function readJsonSafe<T>(filePath: string | undefined, readText: (p: string) => Promise<string>): Promise<
  | { state: 'unconfigured' }
  | { state: 'missing' }
  | { state: 'ok'; data: T }
> {
  if (!filePath || !filePath.trim()) return { state: 'unconfigured' };
  try {
    const raw = await readText(filePath.trim());
    return { state: 'ok', data: JSON.parse(raw) as T };
  } catch {
    return { state: 'missing' };
  }
}

export async function collectOpsOverview(deps: OpsOverviewDeps = {}): Promise<OpsOverviewResponse> {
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
  const managedBillingFile = env.INCEPT_BILLING_MANAGED_STATE?.trim() || '';
  const integrityFile = resolveIntegrityFilePath(syncDbFile);
  const quotaResetsFile = resolveQuotaResetsFilePath(env);

  const [
    cgroupMemory,
    database,
    syncRecords,
    diskResult,
    fileStats,
    localBackupRaw,
    offsiteRaw,
    proxy504Raw,
    monitorRaw,
    billing,
  ] = await Promise.all([
    readCgroupMemory(readText),
    deps.probeDatabase ? deps.probeDatabase() : defaultProbeDatabase(nowMs),
    deps.loadSyncRecords ? deps.loadSyncRecords() : defaultLoadSyncRecords(),
    statfs(dataDir).catch(() => null),
    Promise.all([
      { key: 'v4_db', label: 'V4 Ledger (v4.db)', target: syncDbFile },
      { key: 'v4_wal', label: 'V4 WAL (v4.db-wal)', target: syncDbFile ? `${syncDbFile}-wal` : '' },
      { key: 'snapshots', label: 'Dashboard Snapshots', target: snapshotCacheFile },
      { key: 'imports', label: 'Legacy Imports (imports.db)', target: importsFile },
      { key: 'managed_billing', label: 'Managed Billing DB', target: managedBillingFile },
      { key: 'integrity', label: 'Device Integrity Report', target: integrityFile ?? '' },
      { key: 'quota_resets', label: 'Quota Reset Records', target: quotaResetsFile },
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
    })),
    readJsonSafe<{ createdAt?: string; image?: string; files?: unknown[] }>(
      env.INCEPT_LAST_BACKUP_MANIFEST,
      readText,
    ),
    readJsonSafe<{ version?: number; verifiedAt?: string; backupCreatedAt?: string; snapshotId?: string }>(
      env.INCEPT_LAST_OFFSITE_RECEIPT,
      readText,
    ),
    readJsonSafe<{ version?: number; collectedAt?: string; windowMinutes?: number; sync504Count?: number }>(
      env.INCEPT_SYNC_504_SUMMARY_FILE,
      readText,
    ),
    readJsonSafe<{ status?: string; check?: string | null; since?: string; lastAlertAt?: string | null }>(
      env.INCEPT_MONITOR_STATE_FILE,
      readText,
    ),
    deps.readBilling
      ? deps.readBilling(
          syncDbFile,
          env.INCEPT_BILLING_PUBLICATION_FILE ?? '',
          env.INCEPT_BILLING_READ_MODE ?? '',
          env.INCEPT_BILLING_PUBLICATION_MODE ?? '',
        )
      : defaultReadBilling(
          syncDbFile,
          env.INCEPT_BILLING_PUBLICATION_FILE ?? '',
          env.INCEPT_BILLING_READ_MODE ?? '',
          env.INCEPT_BILLING_PUBLICATION_MODE ?? '',
        ),
  ]);

  // Disk calculations
  let diskTotalBytes: number | null = null;
  let diskFreeBytes: number | null = null;
  let diskUsedBytes: number | null = null;
  let diskFreePercent: number | null = null;
  let diskStatus: OpsOverviewResponse['storage']['diskStatus'] = 'unavailable';

  if (diskResult && Number(diskResult.blocks) > 0) {
    const bsize = Number(diskResult.bsize);
    const total = Number(diskResult.blocks) * bsize;
    const free = Number(diskResult.bavail) * bsize;
    diskTotalBytes = total;
    diskFreeBytes = free;
    diskUsedBytes = Math.max(0, total - free);
    diskFreePercent = Math.round((free / total) * 1000) / 10;
    if (free < REJECT_FREE_BYTES || diskFreePercent < 8) {
      diskStatus = 'critical';
    } else if (free < WARN_FREE_BYTES || diskFreePercent < DISK_MIN_FREE_PERCENT) {
      diskStatus = 'warning';
    } else {
      diskStatus = 'ok';
    }
  }

  // Ledger & snapshot lag
  const ledgerRevision = syncDbFile ? readLedgerRev(syncDbFile) : null;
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
  const snapshotStat = fileStats.find((f) => f.key === 'snapshots');
  const v4DbStat = fileStats.find((f) => f.key === 'v4_db');
  const v4WalStat = fileStats.find((f) => f.key === 'v4_wal');
  if (!snapshotUpdatedAt && snapshotStat?.updatedAt) {
    snapshotUpdatedAt = snapshotStat.updatedAt;
  }

  const snapshotLagRevisions =
    ledgerRevision !== null && snapshotRevision !== null ? Math.max(0, ledgerRevision - snapshotRevision) : null;
  let snapshotLagSeconds: number | null = null;
  if (snapshotLagRevisions !== null) {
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

  // Device integrity & sync devices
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
    if (!latestJobByDevice.has(job.deviceId)) {
      latestJobByDevice.set(job.deviceId, row);
    }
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

  // Backups & Probes
  const localBackup = (() => {
    if (localBackupRaw.state === 'unconfigured') {
      return { status: 'unconfigured' as OpsProbeStatus, createdAt: null, ageMinutes: null, imageTag: null, filesCount: null };
    }
    if (localBackupRaw.state === 'missing') {
      return { status: 'missing' as OpsProbeStatus, createdAt: null, ageMinutes: null, imageTag: null, filesCount: null };
    }
    const createdAtMs = Date.parse(localBackupRaw.data.createdAt ?? '');
    if (!Number.isFinite(createdAtMs) || createdAtMs > nowMs) {
      return { status: 'missing' as OpsProbeStatus, createdAt: null, ageMinutes: null, imageTag: null, filesCount: null };
    }
    const ageMinutes = Math.round((nowMs - createdAtMs) / 60_000);
    return {
      status: (ageMinutes > BACKUP_MAX_AGE_MINUTES ? 'overdue' : 'ok') as OpsProbeStatus,
      createdAt: new Date(createdAtMs).toISOString(),
      ageMinutes,
      imageTag: typeof localBackupRaw.data.image === 'string' ? localBackupRaw.data.image : null,
      filesCount: Array.isArray(localBackupRaw.data.files) ? localBackupRaw.data.files.length : null,
    };
  })();

  const offsiteBackup = (() => {
    if (offsiteRaw.state === 'unconfigured') {
      return {
        status: 'unconfigured' as OpsProbeStatus,
        verifiedAt: null,
        backupCreatedAt: null,
        ageMinutes: null,
        snapshotId: null,
      };
    }
    if (offsiteRaw.state === 'missing') {
      return {
        status: 'missing' as OpsProbeStatus,
        verifiedAt: null,
        backupCreatedAt: null,
        ageMinutes: null,
        snapshotId: null,
      };
    }
    const verifiedMs = Date.parse(offsiteRaw.data.verifiedAt ?? '');
    const backupMs = Date.parse(offsiteRaw.data.backupCreatedAt ?? '');
    const snapshotId = typeof offsiteRaw.data.snapshotId === 'string' ? offsiteRaw.data.snapshotId : null;
    if (!Number.isFinite(verifiedMs) || !Number.isFinite(backupMs) || !snapshotId) {
      return {
        status: 'missing' as OpsProbeStatus,
        verifiedAt: null,
        backupCreatedAt: null,
        ageMinutes: null,
        snapshotId,
      };
    }
    const ageMinutes = Math.round((nowMs - verifiedMs) / 60_000);
    const overdue = nowMs - verifiedMs > BACKUP_MAX_AGE_MINUTES * 60_000 || nowMs - backupMs > BACKUP_MAX_AGE_MINUTES * 60_000;
    return {
      status: (overdue ? 'overdue' : 'ok') as OpsProbeStatus,
      verifiedAt: new Date(verifiedMs).toISOString(),
      backupCreatedAt: new Date(backupMs).toISOString(),
      ageMinutes,
      snapshotId,
    };
  })();

  const proxy504 = (() => {
    if (proxy504Raw.state === 'unconfigured') {
      return { status: 'unconfigured' as OpsProbeStatus, collectedAt: null, windowMinutes: null, sync504Count: null };
    }
    if (proxy504Raw.state === 'missing') {
      return { status: 'missing' as OpsProbeStatus, collectedAt: null, windowMinutes: null, sync504Count: null };
    }
    const collectedMs = Date.parse(proxy504Raw.data.collectedAt ?? '');
    const count = Number(proxy504Raw.data.sync504Count);
    if (!Number.isFinite(collectedMs) || !Number.isInteger(count) || count < 0) {
      return { status: 'stale' as OpsProbeStatus, collectedAt: null, windowMinutes: null, sync504Count: null };
    }
    const isStale = nowMs - collectedMs > PROXY_504_MAX_STALE_MINUTES * 60_000;
    const status: OpsProbeStatus = count >= 1 ? 'alert' : isStale ? 'stale' : 'ok';
    return {
      status,
      collectedAt: new Date(collectedMs).toISOString(),
      windowMinutes: typeof proxy504Raw.data.windowMinutes === 'number' ? proxy504Raw.data.windowMinutes : null,
      sync504Count: count,
    };
  })();

  const monitorState = (() => {
    if (monitorRaw.state === 'unconfigured') {
      return { status: 'unconfigured' as OpsProbeStatus, lastStatus: null, failingCheck: null, since: null, lastAlertAt: null };
    }
    if (monitorRaw.state === 'missing') {
      return { status: 'missing' as OpsProbeStatus, lastStatus: null, failingCheck: null, since: null, lastAlertAt: null };
    }
    const lastStatus = typeof monitorRaw.data.status === 'string' ? monitorRaw.data.status : null;
    const failingCheck = typeof monitorRaw.data.check === 'string' ? monitorRaw.data.check : null;
    return {
      status: (lastStatus === 'ok' ? 'ok' : lastStatus ? 'alert' : 'missing') as OpsProbeStatus,
      lastStatus,
      failingCheck,
      since: typeof monitorRaw.data.since === 'string' ? monitorRaw.data.since : null,
      lastAlertAt: typeof monitorRaw.data.lastAlertAt === 'string' ? monitorRaw.data.lastAlertAt : null,
    };
  })();

  // Derive alerts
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
  const memPressurePercent = cgroupMemory ? (cgroupMemory.workingSetPercent ?? cgroupMemory.percent) : null;
  if (memPressurePercent !== null && memPressurePercent >= MEMORY_WARN_PERCENT) {
    alerts.push({
      id: 'memory-pressure',
      severity: memPressurePercent >= 93 ? 'critical' : 'warning',
      category: 'memory',
      code: 'CGROUP_MEMORY_PRESSURE',
      detail: `Container memory ${memPressurePercent}%`,
    });
  }
  if (localBackup.status === 'overdue' || localBackup.status === 'missing') {
    alerts.push({
      id: 'backup-overdue',
      severity: 'warning',
      category: 'backup',
      code: 'LOCAL_BACKUP_OVERDUE',
      detail: localBackup.ageMinutes !== null ? `${localBackup.ageMinutes}m ago` : 'Manifest missing',
    });
  }
  if (offsiteBackup.status === 'overdue' || offsiteBackup.status === 'missing') {
    alerts.push({
      id: 'offsite-overdue',
      severity: 'warning',
      category: 'offsite',
      code: 'OFFSITE_BACKUP_OVERDUE',
      detail: offsiteBackup.ageMinutes !== null ? `${offsiteBackup.ageMinutes}m ago` : 'Receipt missing',
    });
  }
  if (proxy504.status === 'alert') {
    alerts.push({
      id: 'sync-504',
      severity: 'critical',
      category: 'sync',
      code: 'SYNC_PROXY_504',
      detail: `${proxy504.sync504Count ?? 0} gateway timeout(s)`,
    });
  }
  if (snapshotLagRevisions !== null && snapshotLagRevisions > 0 && (snapshotLagSeconds ?? 0) >= SNAPSHOT_MAX_LAG_SECONDS) {
    alerts.push({
      id: 'snapshot-lag',
      severity: 'warning',
      category: 'sync',
      code: 'SNAPSHOT_LAG',
      detail: `Lagging by ${snapshotLagRevisions} revision(s), ${snapshotLagSeconds}s`,
    });
  }
  if (totalBlockedTokens > 0 || totalActionableSessions > 0) {
    alerts.push({
      id: 'precommit-isolation',
      severity: 'warning',
      category: 'isolation',
      code: 'COLLECTION_ISOLATION_ACTIVE',
      detail: `${totalActionableSessions} session(s), ${totalBlockedTokens} tokens blocked`,
    });
  }
  if (billing.status === 'unavailable') {
    alerts.push({
      id: 'billing-unavailable',
      severity: 'warning',
      category: 'billing',
      code: 'BILLING_PUBLICATION_UNAVAILABLE',
      detail: 'Billing publication could not be read',
    });
  }

  const overallStatus: OpsHealthStatus = alerts.some((a) => a.severity === 'critical')
    ? 'critical'
    : alerts.length > 0
      ? 'degraded'
      : 'healthy';

  const memUsage = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const [load1, load5, load15] = os.loadavg();

  return {
    collectedAt: new Date(nowMs).toISOString(),
    overallStatus,
    alerts,
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      environment: env.NODE_ENV ?? 'development',
      uptimeSeconds: Math.round(process.uptime()),
      processMemory: {
        rssBytes: memUsage.rss,
        heapUsedBytes: memUsage.heapUsed,
        heapTotalBytes: memUsage.heapTotal,
        externalBytes: memUsage.external,
      },
      cgroupMemory,
      hostResources: {
        cpuCount: os.cpus().length,
        loadAvg1m: Math.round(load1 * 100) / 100,
        loadAvg5m: Math.round(load5 * 100) / 100,
        loadAvg15m: Math.round(load15 * 100) / 100,
        totalMemBytes: totalMem,
        freeMemBytes: freeMem,
        usedMemPercent: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10 : 0,
      },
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
    backupsAndProbes: {
      localBackup,
      offsiteBackup,
      proxy504,
      monitorState,
    },
    billing,
  };
}
