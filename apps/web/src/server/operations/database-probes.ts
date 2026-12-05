import 'server-only';

import { prisma } from '@incept/db';
import type { OpsOwnerFullResponse } from '@/features/operations/types';

export type SyncRecordsSnapshot = {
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
};

export async function defaultProbeDatabaseLight(): Promise<{
  status: 'ready' | 'unavailable';
  latencyMs: number | null;
}> {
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

export async function defaultProbeDatabaseFull(
  nowMs: number,
): Promise<OpsOwnerFullResponse['database']> {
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
    const [activeSessions, activeGrants, agentDevices, syncJobs24h, failedSyncJobs24h] =
      await Promise.all([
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

export async function defaultLoadSyncRecords(): Promise<SyncRecordsSnapshot | null> {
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
