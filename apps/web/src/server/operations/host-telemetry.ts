import 'server-only';

import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  OpsContainerSnapshot,
  OpsHistoryPoint,
  OpsProbeStatus,
} from '@/features/operations/types';

export const HOST_SNAPSHOT_MAX_STALE_MINUTES = 15;
const MAX_LOCAL_HISTORY_POINTS = 60;
const LOCAL_SAMPLE_MIN_INTERVAL_MS = 30_000;

export type HostTelemetrySnapshot = {
  version: 1;
  collectedAt: string;
  intervalSeconds: number;
  host: {
    cpuCount: number;
    loadAvg: [number, number, number];
    cpuUsagePercent: number | null;
    memTotalBytes: number;
    memAvailableBytes: number;
    memUsedPercent: number;
    swapTotalBytes: number;
    swapUsedBytes: number;
    diskTotalBytes: number | null;
    diskFreeBytes: number | null;
    diskFreePercent: number | null;
  };
  containersStatus: OpsProbeStatus;
  containersCollectedAt: string | null;
  containers: OpsContainerSnapshot[];
  probes: {
    healthy: boolean | null;
    failingCheck: string | null;
    localBackup: {
      status: OpsProbeStatus;
      createdAt: string | null;
      ageMinutes: number | null;
      imageTag: string | null;
      filesCount: number | null;
    };
    offsiteBackup: {
      status: OpsProbeStatus;
      verifiedAt: string | null;
      backupCreatedAt: string | null;
      ageMinutes: number | null;
      snapshotId: string | null;
    };
    proxy504: {
      status: OpsProbeStatus;
      collectedAt: string | null;
      windowMinutes: number | null;
      sync504Count: number | null;
    };
    snapshotLag: {
      ledgerRevision: number;
      snapshotRevision: number;
      lagRevisions: number;
      lagSeconds: number;
    } | null;
    isolation: {
      actionableSessions: number;
      totalBlockedTokens: number;
    } | null;
  };
  history: OpsHistoryPoint[];
};

export type HostTelemetryReadResult =
  | { state: 'unconfigured'; ageMinutes: null; data: null }
  | { state: 'missing'; ageMinutes: null; data: null }
  | { state: 'ok' | 'stale'; ageMinutes: number; data: HostTelemetrySnapshot };

export function resolveHostTelemetryFilePath(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.INCEPT_OPS_TELEMETRY_FILE?.trim();
  if (explicit && path.isAbsolute(explicit)) return explicit;

  const dataDir = env.INCEPT_DATA_DIR?.trim();
  if (dataDir && path.isAbsolute(dataDir)) {
    return path.join(dataDir, 'ops', 'host-telemetry.json');
  }

  const dashboardHome = env.INCEPT_DASHBOARD_HOME?.trim();
  if (dashboardHome && path.isAbsolute(dashboardHome)) {
    return path.join(path.dirname(dashboardHome), 'ops', 'host-telemetry.json');
  }

  return null;
}

function asFiniteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asProbeStatus(value: unknown): OpsProbeStatus {
  const allowed = new Set<OpsProbeStatus>(['ok', 'warning', 'alert', 'overdue', 'stale', 'missing', 'unconfigured']);
  return typeof value === 'string' && allowed.has(value as OpsProbeStatus)
    ? (value as OpsProbeStatus)
    : 'missing';
}

function sanitizeContainer(raw: unknown): OpsContainerSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.name !== 'string' || typeof row.role !== 'string') return null;
  const allowedHealth = new Set<OpsContainerSnapshot['health']>(['healthy', 'unhealthy', 'starting', 'none', 'unknown']);
  const health =
    typeof row.health === 'string' && allowedHealth.has(row.health as OpsContainerSnapshot['health'])
      ? (row.health as OpsContainerSnapshot['health'])
      : 'unknown';
  return {
    name: row.name,
    role: row.role,
    state: typeof row.state === 'string' ? row.state : 'unknown',
    health,
    restartCount: typeof row.restartCount === 'number' && Number.isInteger(row.restartCount) ? row.restartCount : null,
    oomKilled: Boolean(row.oomKilled),
    startedAt: typeof row.startedAt === 'string' ? row.startedAt : null,
    cpuPercent: asFiniteOrNull(row.cpuPercent),
    memUsageBytes: asFiniteOrNull(row.memUsageBytes),
    memLimitBytes: asFiniteOrNull(row.memLimitBytes),
    memPercent: asFiniteOrNull(row.memPercent),
  };
}

function sanitizeHistoryPoint(raw: unknown): OpsHistoryPoint | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.ts !== 'string' || !Number.isFinite(Date.parse(row.ts))) return null;
  const containers: Record<string, { cpu: number | null; mem: number | null }> = {};
  if (row.containers && typeof row.containers === 'object' && !Array.isArray(row.containers)) {
    for (const [role, value] of Object.entries(row.containers as Record<string, unknown>)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as Record<string, unknown>;
        containers[role] = {
          cpu: asFiniteOrNull(entry.cpu),
          mem: asFiniteOrNull(entry.mem),
        };
      }
    }
  }
  return {
    ts: row.ts,
    hostCpuPercent: asFiniteOrNull(row.hostCpuPercent),
    hostMemPercent: asFiniteOrNull(row.hostMemPercent),
    hostDiskFreePercent: asFiniteOrNull(row.hostDiskFreePercent),
    containers,
  };
}

export async function readHostTelemetrySnapshot(
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
  readText: (filePath: string) => Promise<string> = (p) => fs.readFile(p, 'utf8'),
): Promise<HostTelemetryReadResult> {
  const filePath = resolveHostTelemetryFilePath(env);
  if (!filePath) return { state: 'unconfigured', ageMinutes: null, data: null };

  let rawText: string;
  try {
    rawText = await readText(filePath);
  } catch {
    return { state: 'missing', ageMinutes: null, data: null };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return { state: 'missing', ageMinutes: null, data: null };
  }

  if (parsed?.version !== 1 || typeof parsed.collectedAt !== 'string') {
    return { state: 'missing', ageMinutes: null, data: null };
  }
  const collectedMs = Date.parse(parsed.collectedAt);
  if (!Number.isFinite(collectedMs) || !parsed.host || typeof parsed.host !== 'object') {
    return { state: 'missing', ageMinutes: null, data: null };
  }

  const hostObj = parsed.host as Record<string, unknown>;
  const rawLoad = Array.isArray(hostObj.loadAvg) ? hostObj.loadAvg : [0, 0, 0];
  const loadAvg: [number, number, number] = [
    asFiniteOrNull(rawLoad[0]) ?? 0,
    asFiniteOrNull(rawLoad[1]) ?? 0,
    asFiniteOrNull(rawLoad[2]) ?? 0,
  ];

  const probesObj = (parsed.probes && typeof parsed.probes === 'object' ? parsed.probes : {}) as Record<string, unknown>;
  const localB = (probesObj.localBackup && typeof probesObj.localBackup === 'object'
    ? probesObj.localBackup
    : {}) as Record<string, unknown>;
  const offsiteB = (probesObj.offsiteBackup && typeof probesObj.offsiteBackup === 'object'
    ? probesObj.offsiteBackup
    : {}) as Record<string, unknown>;
  const proxy504 = (probesObj.proxy504 && typeof probesObj.proxy504 === 'object'
    ? probesObj.proxy504
    : {}) as Record<string, unknown>;
  const snapLag =
    probesObj.snapshotLag && typeof probesObj.snapshotLag === 'object'
      ? (probesObj.snapshotLag as Record<string, unknown>)
      : null;
  const isoObj =
    probesObj.isolation && typeof probesObj.isolation === 'object'
      ? (probesObj.isolation as Record<string, unknown>)
      : null;

  const containers = Array.isArray(parsed.containers)
    ? parsed.containers.map(sanitizeContainer).filter((c): c is OpsContainerSnapshot => c !== null)
    : [];
  const history = Array.isArray(parsed.history)
    ? parsed.history.map(sanitizeHistoryPoint).filter((h): h is OpsHistoryPoint => h !== null).slice(-288)
    : [];

  const ageMinutes = Math.max(0, Math.round((nowMs - collectedMs) / 60_000));
  const state = nowMs - collectedMs > HOST_SNAPSHOT_MAX_STALE_MINUTES * 60_000 ? 'stale' : 'ok';

  return {
    state,
    ageMinutes,
    data: {
      version: 1,
      collectedAt: new Date(collectedMs).toISOString(),
      intervalSeconds: asFiniteOrNull(parsed.intervalSeconds) ?? 300,
      host: {
        cpuCount: asFiniteOrNull(hostObj.cpuCount) ?? 1,
        loadAvg,
        cpuUsagePercent: asFiniteOrNull(hostObj.cpuUsagePercent),
        memTotalBytes: asFiniteOrNull(hostObj.memTotalBytes) ?? 0,
        memAvailableBytes: asFiniteOrNull(hostObj.memAvailableBytes) ?? 0,
        memUsedPercent: asFiniteOrNull(hostObj.memUsedPercent) ?? 0,
        swapTotalBytes: asFiniteOrNull(hostObj.swapTotalBytes) ?? 0,
        swapUsedBytes: asFiniteOrNull(hostObj.swapUsedBytes) ?? 0,
        diskTotalBytes: asFiniteOrNull(hostObj.diskTotalBytes),
        diskFreeBytes: asFiniteOrNull(hostObj.diskFreeBytes),
        diskFreePercent: asFiniteOrNull(hostObj.diskFreePercent),
      },
      containersStatus: asProbeStatus(parsed.containersStatus),
      containersCollectedAt: typeof parsed.containersCollectedAt === 'string' ? parsed.containersCollectedAt : null,
      containers,
      probes: {
        healthy: typeof probesObj.healthy === 'boolean' ? probesObj.healthy : null,
        failingCheck: typeof probesObj.failingCheck === 'string' ? probesObj.failingCheck : null,
        localBackup: {
          status: asProbeStatus(localB.status),
          createdAt: typeof localB.createdAt === 'string' ? localB.createdAt : null,
          ageMinutes: asFiniteOrNull(localB.ageMinutes),
          imageTag: typeof localB.imageTag === 'string' ? localB.imageTag : null,
          filesCount: asFiniteOrNull(localB.filesCount),
        },
        offsiteBackup: {
          status: asProbeStatus(offsiteB.status),
          verifiedAt: typeof offsiteB.verifiedAt === 'string' ? offsiteB.verifiedAt : null,
          backupCreatedAt: typeof offsiteB.backupCreatedAt === 'string' ? offsiteB.backupCreatedAt : null,
          ageMinutes: asFiniteOrNull(offsiteB.ageMinutes),
          snapshotId: typeof offsiteB.snapshotId === 'string' ? offsiteB.snapshotId : null,
        },
        proxy504: {
          status: asProbeStatus(proxy504.status),
          collectedAt: typeof proxy504.collectedAt === 'string' ? proxy504.collectedAt : null,
          windowMinutes: asFiniteOrNull(proxy504.windowMinutes),
          sync504Count: asFiniteOrNull(proxy504.sync504Count),
        },
        snapshotLag: snapLag
          ? {
              ledgerRevision: asFiniteOrNull(snapLag.ledgerRevision) ?? 0,
              snapshotRevision: asFiniteOrNull(snapLag.snapshotRevision) ?? 0,
              lagRevisions: asFiniteOrNull(snapLag.lagRevisions) ?? 0,
              lagSeconds: asFiniteOrNull(snapLag.lagSeconds) ?? 0,
            }
          : null,
        isolation: isoObj
          ? {
              actionableSessions: asFiniteOrNull(isoObj.actionableSessions) ?? 0,
              totalBlockedTokens: asFiniteOrNull(isoObj.totalBlockedTokens) ?? 0,
            }
          : null,
      },
      history,
    },
  };
}

// Lightweight in-memory ring buffer for local dev / unmounted environments
declare global {
  var __inceptLocalOpsHistory: OpsHistoryPoint[] | undefined;
}

export function recordLocalFallbackSample(point: OpsHistoryPoint): OpsHistoryPoint[] {
  const buffer = (globalThis.__inceptLocalOpsHistory ??= []);
  const last = buffer.at(-1);
  if (!last || Date.parse(point.ts) - Date.parse(last.ts) >= LOCAL_SAMPLE_MIN_INTERVAL_MS) {
    buffer.push(point);
    if (buffer.length > MAX_LOCAL_HISTORY_POINTS) {
      buffer.splice(0, buffer.length - MAX_LOCAL_HISTORY_POINTS);
    }
  }
  return [...buffer];
}
