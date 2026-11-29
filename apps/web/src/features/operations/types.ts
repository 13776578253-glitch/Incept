export type OpsHealthStatus = 'healthy' | 'degraded' | 'critical';
export type OpsAccessTier = 'public' | 'pro' | 'owner';
export type OpsStatusView = 'badge' | 'popover' | 'full';
export type OpsProbeStatus = 'ok' | 'warning' | 'alert' | 'overdue' | 'stale' | 'missing' | 'unconfigured';
export type OpsTelemetrySource = 'host_snapshot' | 'host_snapshot_stale' | 'local_fallback';

export type OpsAlertItem = {
  id: string;
  severity: 'warning' | 'critical';
  category: 'database' | 'disk' | 'memory' | 'container' | 'backup' | 'offsite' | 'sync' | 'isolation' | 'telemetry';
  code: string;
  detail: string;
};

export type OpsContainerSnapshot = {
  name: string;
  role: string;
  state: string;
  health: 'healthy' | 'unhealthy' | 'starting' | 'none' | 'unknown';
  restartCount: number | null;
  oomKilled: boolean;
  startedAt: string | null;
  cpuPercent: number | null;
  memUsageBytes: number | null;
  memLimitBytes: number | null;
  memPercent: number | null;
};

export type OpsNetworkTrafficSnapshot = {
  iface: string;
  rxMbps: number | null;
  txMbps: number | null;
  dayKey: string;
  monthKey: string;
  todayRxBytes: number;
  todayTxBytes: number;
  monthRxBytes: number;
  monthTxBytes: number;
  monthlyQuotaBytes: number | null;
};

export type OpsAccessStatsSnapshot = {
  dayKey: string;
  todayPv: number;
  todayUv: number;
  totalPv: number;
  totalUv: number;
  windowPv: number;
  windowUv: number;
};

export type OpsSshStatsSnapshot = {
  port: number;
  dayKey: string;
  activeConnections: number;
  windowSessions: number;
  todaySessions: number;
  totalSessions: number;
  lastAcceptedAt: string | null;
};

export type OpsSystemdServiceSnapshot = {
  kind: 'systemd';
  name: string;
  label: string;
  state: string;
  subState: string;
  memUsageBytes: number | null;
  restartCount: number | null;
};

export type OpsHistoryPoint = {
  ts: string;
  hostCpuPercent: number | null;
  hostMemPercent: number | null;
  hostDiskFreePercent: number | null;
  netRxMbps?: number | null;
  netTxMbps?: number | null;
  sitePv?: number | null;
  siteUv?: number | null;
  sshActive?: number | null;
  sshSessions?: number | null;
  containers: Record<string, { cpu: number | null; mem: number | null }>;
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

// Lightweight badge check (on mount)
export type OpsBadgeStatusResponse = {
  view: 'badge';
  tier: OpsAccessTier;
  overallStatus: OpsHealthStatus;
  uptimeSeconds: number;
  checkedAt: string;
};

// Tier 1: Guest (strictly public-safe)
export type OpsPublicStatusResponse = {
  view: 'popover';
  tier: 'public';
  overallStatus: OpsHealthStatus;
  uptimeSeconds: number;
  checkedAt: string;
};

// Tier 2: Pro (sanitized high-level server & sync metrics; no hostnames, paths, IDs, or quotas)
export type OpsProStatusResponse = {
  view: 'popover';
  tier: 'pro';
  overallStatus: OpsHealthStatus;
  uptimeSeconds: number;
  checkedAt: string;
  metrics: {
    dbStatus: 'ready' | 'unavailable';
    dbLatencyMs: number | null;
    memUsedPercent: number | null;
    diskFreePercent: number | null;
  };
  sync: {
    state: 'caught_up' | 'lagging' | 'unavailable';
    updatedAt: string | null;
    activeDevices: number | null;
  };
};

// Tier 3a: Owner Popover quick glance
export type OpsOwnerPopoverResponse = {
  view: 'popover';
  tier: 'owner';
  overallStatus: OpsHealthStatus;
  uptimeSeconds: number;
  checkedAt: string;
  telemetrySource: OpsTelemetrySource;
  snapshotAgeMinutes: number | null;
  alertCount: number;
  topAlerts: OpsAlertItem[];
  metrics: {
    dbStatus: 'ready' | 'unavailable';
    dbLatencyMs: number | null;
    cpuUsagePercent: number | null;
    memUsedPercent: number | null;
    diskFreePercent: number | null;
    diskFreeBytes: number | null;
  };
  containers: Array<{
    role: string;
    name: string;
    state: string;
    health: OpsContainerSnapshot['health'];
    memPercent: number | null;
    restartCount: number | null;
  }>;
  sync: {
    ledgerRevision: number | null;
    snapshotRevision: number | null;
    lagRevisions: number | null;
    activeDevices: number;
    actionableSessions: number;
    blockedTokens: number;
  };
};

// Tier 3b: Owner Full Modal payload
export type OpsOwnerFullResponse = {
  view: 'full';
  tier: 'owner';
  overallStatus: OpsHealthStatus;
  checkedAt: string;
  telemetrySource: OpsTelemetrySource;
  snapshotCollectedAt: string | null;
  snapshotAgeMinutes: number | null;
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
    };
    host: {
      cpuCount: number;
      loadAvg: [number, number, number];
      cpuUsagePercent: number | null;
      memTotalBytes: number;
      memAvailableBytes: number;
      memUsedPercent: number;
      swapTotalBytes: number;
      swapUsedBytes: number;
    };
    cgroupMemory: {
      currentBytes: number;
      maximumBytes: number;
      percent: number;
      workingSetBytes: number | null;
      workingSetPercent: number | null;
    } | null;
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
  containersStatus: OpsProbeStatus;
  containers: OpsContainerSnapshot[];
  services: OpsSystemdServiceSnapshot[];
  network: OpsNetworkTrafficSnapshot | null;
  access: OpsAccessStatsSnapshot | null;
  ssh: OpsSshStatsSnapshot | null;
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
      failingCheck: string | null;
    };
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
  history: OpsHistoryPoint[];
};

export type OpsStatusResponse =
  | OpsBadgeStatusResponse
  | OpsPublicStatusResponse
  | OpsProStatusResponse
  | OpsOwnerPopoverResponse
  | OpsOwnerFullResponse;
