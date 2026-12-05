import 'server-only';

import { readSyncLedgerRevision } from '@incept/dashboard/sync';
import { readDeviceIntegrityMap, resolveIntegrityFilePath } from '@/server/sync/integrity';
import type {
  OpsDataFileStat,
  OpsDeviceSummary,
  OpsOwnerFullResponse,
  OpsSyncJobRow,
} from '@/features/operations/types';
import type { HostTelemetryReadResult } from './host-telemetry';
import type { SyncRecordsSnapshot } from './database-probes';

export const SNAPSHOT_MAX_LAG_SECONDS = 300;

export async function statOpsDataFiles({
  syncDbFile,
  snapshotCacheFile,
  integrityFile,
  statFile,
}: {
  syncDbFile: string;
  snapshotCacheFile: string;
  integrityFile: string | null;
  statFile: (filePath: string) => Promise<{ size: number; mtimeMs: number } | null>;
}): Promise<OpsDataFileStat[]> {
  return Promise.all(
    [
      { key: 'v4_db', label: 'V4 Ledger (v4.db)', target: syncDbFile },
      { key: 'v4_wal', label: 'V4 WAL (v4.db-wal)', target: syncDbFile ? `${syncDbFile}-wal` : '' },
      { key: 'snapshots', label: 'Dashboard Snapshots', target: snapshotCacheFile },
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
  );
}

export async function buildSyncOpsProjection({
  env,
  nowMs,
  syncDbFile,
  snapshotCacheFile,
  fileStats,
  hostSnapshot,
  syncRecords,
  readText,
  readLedgerRevision,
}: {
  env: NodeJS.ProcessEnv;
  nowMs: number;
  syncDbFile: string;
  snapshotCacheFile: string;
  fileStats: OpsDataFileStat[];
  hostSnapshot: HostTelemetryReadResult;
  syncRecords: SyncRecordsSnapshot | null;
  readText: (filePath: string) => Promise<string>;
  readLedgerRevision?: (dbFile: string) => number | null;
}): Promise<OpsOwnerFullResponse['sync']> {
  const readRevision = readLedgerRevision ?? readSyncLedgerRevision;
  const integrityFile = resolveIntegrityFilePath(syncDbFile);

  let ledgerRevision = syncDbFile ? readRevision(syncDbFile) : null;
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

  return {
    enabled: env.INCEPT_SYNC_ENABLED === '1',
    remoteEnabled: env.INCEPT_SYNC_REMOTE_ENABLED === '1',
    readMode: syncDbFile ? 'v2' : 'local',
    trustedMode: Boolean(syncDbFile),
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
  };
}
