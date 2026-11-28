export type OpsHealthStatus = 'healthy' | 'degraded' | 'critical';

export type OpsProbeStatus = 'ok' | 'warning' | 'alert' | 'overdue' | 'stale' | 'missing' | 'unconfigured';

export type OpsAlertItem = {
  id: string;
  severity: 'warning' | 'critical';
  category: 'database' | 'disk' | 'memory' | 'backup' | 'offsite' | 'sync' | 'isolation' | 'billing';
  code: string;
  detail: string;
};

export type OpsCgroupMemory = {
  currentBytes: number;
  maximumBytes: number;
  percent: number;
  inactiveFileBytes: number | null;
  workingSetBytes: number | null;
  workingSetPercent: number | null;
};

export type OpsDataFileStat = {
  key: string;
  label: string;
  exists: boolean;
  sizeBytes: number | null;
  updatedAt: string | null;
};

export type OpsDeviceSummary = {
  id: string;
  name: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  allowedSources: string[];
  latestJobStatus: string | null;
  latestJobError: string | null;
  latestJobAt: string | null;
  latestDataRevision: number | null;
  integrityOutcome: string | null;
  actionableSessions: number;
  blockedTokens: number;
  integrityReportedAt: string | null;
};

export type OpsSyncJobRow = {
  id: string;
  deviceId: string;
  deviceName: string;
  status: string;
  errorCode: string | null;
  dataRevision: number | null;
  createdAt: string;
  finishedAt: string | null;
  durationMs: number | null;
};

export type OpsOverviewResponse = {
  collectedAt: string;
  overallStatus: OpsHealthStatus;
  alerts: OpsAlertItem[];
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
    hostname: string;
    environment: string;
    uptimeSeconds: number;
    processMemory: {
      rssBytes: number;
      heapUsedBytes: number;
      heapTotalBytes: number;
      externalBytes: number;
    };
    cgroupMemory: OpsCgroupMemory | null;
    hostResources: {
      cpuCount: number;
      loadAvg1m: number;
      loadAvg5m: number;
      loadAvg15m: number;
      totalMemBytes: number;
      freeMemBytes: number;
      usedMemPercent: number;
    };
  };
  database: {
    status: 'ready' | 'unavailable';
    latencyMs: number | null;
    postgresVersion: string | null;
    databaseSizeBytes: number | null;
    counts: {
      activeSessions: number;
      activeGrants: number;
      agentDevices: number;
      syncJobs24h: number;
      failedSyncJobs24h: number;
    } | null;
  };
  storage: {
    dataDirLabel: string;
    diskTotalBytes: number | null;
    diskFreeBytes: number | null;
    diskUsedBytes: number | null;
    diskFreePercent: number | null;
    diskStatus: 'ok' | 'warning' | 'critical' | 'unavailable';
    files: OpsDataFileStat[];
  };
  sync: {
    enabled: boolean;
    remoteEnabled: boolean;
    readMode: string;
    trustedMode: boolean;
    ledgerRevision: number | null;
    snapshotRevision: number | null;
    snapshotUpdatedAt: string | null;
    snapshotLagRevisions: number | null;
    snapshotLagSeconds: number | null;
    isolation: {
      actionableSessions: number;
      totalBlockedTokens: number;
      totalBlockedRecords: number;
      earliestAffectedAt: string | null;
      affectedDevices: number;
    };
    devices: {
      total: number;
      active: number;
      revoked: number;
      rows: OpsDeviceSummary[];
    };
    recentJobs: OpsSyncJobRow[];
  };
  backupsAndProbes: {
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
    monitorState: {
      status: OpsProbeStatus;
      lastStatus: string | null;
      failingCheck: string | null;
      since: string | null;
      lastAlertAt: string | null;
    };
  };
  billing: {
    readMode: string;
    publicationMode: string;
    status: 'ready' | 'stale' | 'unconfigured' | 'unavailable';
    run: string | null;
    revision: number | null;
    liveRevision: number | null;
    asOf: string | null;
    window30d: {
      estimatedCostUsd: string;
      estimatedTokens: number;
      unpricedTokens: number;
      excludedTokens: number;
      totalTokens: number;
      coveragePercent: number;
    } | null;
  };
};

export const QUOTA_RESET_CYCLES = ['rolling_5h', 'daily', 'weekly', 'monthly', 'manual'] as const;
export type QuotaResetCycle = (typeof QUOTA_RESET_CYCLES)[number];

export const QUOTA_RESET_KINDS = ['reset', 'exhausted', 'topup', 'window_start'] as const;
export type QuotaResetKind = (typeof QUOTA_RESET_KINDS)[number];

export type QuotaResetRecord = {
  id: string;
  provider: string;
  accountLabel: string;
  modelScope: string;
  cycle: QuotaResetCycle;
  kind: QuotaResetKind;
  resetAt: string;
  nextResetAt: string | null;
  quotaLabel: string;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type QuotaResetStoreData = {
  version: 1;
  updatedAt: string | null;
  records: QuotaResetRecord[];
};

export type QuotaResetCreateInput = {
  provider: string;
  accountLabel?: string;
  modelScope?: string;
  cycle: QuotaResetCycle;
  kind: QuotaResetKind;
  resetAt: string;
  nextResetAt?: string | null;
  quotaLabel?: string;
  note?: string;
};

export type QuotaResetUpdateInput = Partial<QuotaResetCreateInput>;

export const QUOTA_PROVIDER_PRESETS = [
  'Claude Code',
  'Codex',
  'Antigravity / Gemini',
  'Kimi',
  'DeepSeek',
  'OpenCode',
  'Cursor',
] as const;

export function computeNextResetAt(resetAtIso: string, cycle: QuotaResetCycle): string | null {
  const baseMs = Date.parse(resetAtIso);
  if (!Number.isFinite(baseMs)) return null;
  const date = new Date(baseMs);
  switch (cycle) {
    case 'rolling_5h':
      return new Date(baseMs + 5 * 60 * 60_000).toISOString();
    case 'daily':
      return new Date(baseMs + 24 * 60 * 60_000).toISOString();
    case 'weekly':
      return new Date(baseMs + 7 * 24 * 60 * 60_000).toISOString();
    case 'monthly': {
      const next = new Date(date.getTime());
      next.setUTCMonth(next.getUTCMonth() + 1);
      return next.toISOString();
    }
    case 'manual':
      return null;
  }
}
