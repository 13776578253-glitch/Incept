import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TRANSFER_SOURCES, type TransferSource } from '@incept/dashboard/domain';
import { REQUEST_USAGE_GAP_REASONS, type CollectorSessionIssue, type ReportedUsageBucket, type RequestUsageGap, type RequestUsageSyncStatus } from '@incept/dashboard/sync';

export type DeviceIntegrityItem = {
  source: TransferSource;
  sessionHash: string;
  models: string[];
  reason: string;
  affectedRecords: number;
  blockedRecords: number;
  blockedTokens: number;
  firstAffectedAt: string | null;
  lastAffectedAt: string | null;
  lastConfirmedRevision: number | null;
};

export type DeviceIntegrityReport = {
  version: 1;
  collectedAt: string;
  reportedAt: string;
  outcome: string;
  lastConfirmedRevision: number | null;
  totalIsolatedSessions: number;
  actionableSessions: number;
  totalBlockedRecords: number;
  totalBlockedTokens: number;
  earliestAffectedAt: string | null;
  items: DeviceIntegrityItem[];
  requestUsageGaps?: RequestUsageGap[];
  reportedUsageBuckets?: ReportedUsageBucket[];
  collectorSessionIssues?: CollectorSessionIssue[];
  requestUsageSync?: RequestUsageSyncStatus[];
};

const VALID_SOURCES = new Set<string>(TRANSFER_SOURCES);
const VALID_OUTCOMES = new Set(['complete_success', 'partial_success', 'no_change', 'source_failed']);
const MAX_ITEMS = 32;

function safeIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) {
    throw new Error('INVALID_INTEGRITY_TIMESTAMP');
  }
  return new Date(Date.parse(value)).toISOString();
}

function safeNonNegInt(value: unknown, max = 1e13): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error('INVALID_INTEGRITY_COUNT');
  }
  return value;
}

function safeNullableRevision(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return safeNonNegInt(value, 1e9);
}

export function validateDeviceIntegrityPayload(input: unknown, reportedAt = new Date().toISOString()): DeviceIntegrityReport {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('INVALID_INTEGRITY_REPORT');
  }
  const body = input as Record<string, unknown>;
  const allowedTop = new Set([
    'version',
    'collectedAt',
    'outcome',
    'lastConfirmedRevision',
    'totalIsolatedSessions',
    'actionableSessions',
    'totalBlockedRecords',
    'totalBlockedTokens',
    'earliestAffectedAt',
    'items',
    'requestUsageGaps',
    'reportedUsageBuckets',
    'collectorSessionIssues',
    'requestUsageSync',
  ]);
  for (const key of Object.keys(body)) {
    if (!allowedTop.has(key)) throw new Error('INVALID_INTEGRITY_REPORT');
  }
  if (body.version !== 1) throw new Error('INVALID_INTEGRITY_VERSION');
  const collectedAt = safeIsoOrNull(body.collectedAt);
  if (!collectedAt) throw new Error('INVALID_INTEGRITY_TIMESTAMP');
  const outcome = typeof body.outcome === 'string' && VALID_OUTCOMES.has(body.outcome) ? body.outcome : null;
  if (!outcome) throw new Error('INVALID_INTEGRITY_OUTCOME');
  if (!Array.isArray(body.items) || body.items.length > MAX_ITEMS) {
    throw new Error('INVALID_INTEGRITY_ITEMS');
  }
  const allowedItem = new Set([
    'source',
    'sessionHash',
    'models',
    'reason',
    'affectedRecords',
    'blockedRecords',
    'blockedTokens',
    'firstAffectedAt',
    'lastAffectedAt',
    'lastConfirmedRevision',
  ]);
  const items: DeviceIntegrityItem[] = body.items.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('INVALID_INTEGRITY_ITEM');
    }
    const row = raw as Record<string, unknown>;
    for (const key of Object.keys(row)) {
      if (!allowedItem.has(key)) throw new Error('INVALID_INTEGRITY_ITEM');
    }
    if (typeof row.source !== 'string' || !VALID_SOURCES.has(row.source)) {
      throw new Error('INVALID_INTEGRITY_SOURCE');
    }
    if (typeof row.sessionHash !== 'string' || !/^[a-f0-9]{8,32}$/i.test(row.sessionHash)) {
      throw new Error('INVALID_INTEGRITY_SESSION_HASH');
    }
    if (typeof row.reason !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(row.reason)) {
      throw new Error('INVALID_INTEGRITY_REASON');
    }
    if (!Array.isArray(row.models) || row.models.length > 12) {
      throw new Error('INVALID_INTEGRITY_MODELS');
    }
    const models = row.models.map((m) => {
      if (typeof m !== 'string' || !m.trim() || m.length > 120 || /[\x00-\x1f]/.test(m)) {
        throw new Error('INVALID_INTEGRITY_MODELS');
      }
      return m.trim();
    });
    return {
      source: row.source as TransferSource,
      sessionHash: row.sessionHash.toLowerCase(),
      models,
      reason: row.reason,
      affectedRecords: safeNonNegInt(row.affectedRecords, 1e8),
      blockedRecords: safeNonNegInt(row.blockedRecords, 1e8),
      blockedTokens: safeNonNegInt(row.blockedTokens, 1e13),
      firstAffectedAt: safeIsoOrNull(row.firstAffectedAt),
      lastAffectedAt: safeIsoOrNull(row.lastAffectedAt),
      lastConfirmedRevision: safeNullableRevision(row.lastConfirmedRevision),
    };
  });

  const gaps = body.requestUsageGaps;
  if (gaps !== undefined && (!Array.isArray(gaps) || gaps.length > 8)) throw new Error('INVALID_REQUEST_USAGE_GAPS');
  const requestUsageGaps = (gaps as unknown[] | undefined)?.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('INVALID_REQUEST_USAGE_GAPS');
    const row = raw as RequestUsageGap;
    if (Object.keys(row).some(key => !['source','reason','records','reportedTokens'].includes(key))
      || row.source !== 'codex' && row.source !== 'commandcode' || !REQUEST_USAGE_GAP_REASONS.includes(row.reason))
      throw new Error('INVALID_REQUEST_USAGE_GAPS');
    return { source:row.source, reason:row.reason, records:safeNonNegInt(row.records,1e8), reportedTokens:safeNonNegInt(row.reportedTokens) };
  });
  const buckets = body.reportedUsageBuckets;
  if (buckets !== undefined && (!Array.isArray(buckets) || buckets.length > 2048)) throw new Error('INVALID_REPORTED_USAGE_BUCKETS');
  const reportedUsageBuckets = (buckets as unknown[] | undefined)?.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('INVALID_REPORTED_USAGE_BUCKETS');
    const row = raw as ReportedUsageBucket;
    if (Object.keys(row).some(key => !['source','date','hour','model','records','reportedTokens'].includes(key))
      || row.source !== 'commandcode'
      || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
      || typeof row.hour !== 'number' || !Number.isSafeInteger(row.hour) || row.hour < 0 || row.hour > 23
      || typeof row.model !== 'string' || !row.model.trim() || row.model.trim() === 'unknown'
      || row.model.length > 120 || /[\x00-\x1f]/.test(row.model))
      throw new Error('INVALID_REPORTED_USAGE_BUCKETS');
    const records = safeNonNegInt(row.records, 1e8);
    const reportedTokens = safeNonNegInt(row.reportedTokens);
    if (records <= 0 || reportedTokens <= 0) throw new Error('INVALID_REPORTED_USAGE_BUCKETS');
    return { source: row.source, date: row.date, hour: row.hour, model: row.model.trim(), records, reportedTokens };
  });
  const issues = body.collectorSessionIssues;
  if (issues !== undefined && (!Array.isArray(issues) || issues.length > MAX_ITEMS)) throw new Error('INVALID_COLLECTOR_SESSION_ISSUES');
  const collectorSessionIssues = (issues as unknown[] | undefined)?.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('INVALID_COLLECTOR_SESSION_ISSUES');
    const row = raw as CollectorSessionIssue;
    if (Object.keys(row).some(key => !['source','reason','sessionHash'].includes(key))
      || row.source !== 'claudeCode' && row.source !== 'kimiCode' || typeof row.reason !== 'string'
      || !/^[A-Z][A-Z0-9_]{1,63}$/.test(row.reason) || typeof row.sessionHash !== 'string' || !/^[a-f0-9]{12}$/.test(row.sessionHash))
      throw new Error('INVALID_COLLECTOR_SESSION_ISSUES');
    return { source:row.source, reason:row.reason, sessionHash:row.sessionHash };
  });
  const usage = body.requestUsageSync;
  if (usage !== undefined && (!Array.isArray(usage) || usage.length > 2)) throw new Error('INVALID_REQUEST_USAGE_STATUS');
  const requestUsageSync = (usage as unknown[] | undefined)?.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('INVALID_REQUEST_USAGE_STATUS');
    const row = raw as RequestUsageSyncStatus;
    if (Object.keys(row).some(key => !['source','observedRecords','pendingScopes','reviewScopes','committedRecords'].includes(key))
      || row.source !== 'codex' && row.source !== 'commandcode') throw new Error('INVALID_REQUEST_USAGE_STATUS');
    return { source:row.source, observedRecords:safeNonNegInt(row.observedRecords,1e8), pendingScopes:safeNonNegInt(row.pendingScopes,1e6),
      reviewScopes:safeNonNegInt(row.reviewScopes,1e6), committedRecords:safeNonNegInt(row.committedRecords,1e9) };
  });
  if (requestUsageSync && new Set(requestUsageSync.map(row=>row.source)).size!==requestUsageSync.length) throw new Error('INVALID_REQUEST_USAGE_STATUS');
  return {
    version: 1,
    collectedAt,
    reportedAt,
    outcome,
    lastConfirmedRevision: safeNullableRevision(body.lastConfirmedRevision),
    totalIsolatedSessions: safeNonNegInt(body.totalIsolatedSessions, 1e6),
    actionableSessions: safeNonNegInt(body.actionableSessions, 1e6),
    totalBlockedRecords: safeNonNegInt(body.totalBlockedRecords, 1e9),
    totalBlockedTokens: safeNonNegInt(body.totalBlockedTokens, 1e14),
    earliestAffectedAt: safeIsoOrNull(body.earliestAffectedAt),
    items,
    ...(requestUsageGaps?{requestUsageGaps}:{}),
    ...(reportedUsageBuckets?{reportedUsageBuckets}:{}),
    ...(collectorSessionIssues?{collectorSessionIssues}:{}),
    ...(requestUsageSync?{requestUsageSync}:{}),
  };
}

export function resolveIntegrityFilePath(syncDatabaseFile = process.env.INCEPT_SYNC_DATABASE_FILE): string | null {
  if (!syncDatabaseFile || !path.isAbsolute(syncDatabaseFile)) return null;
  return path.join(path.dirname(syncDatabaseFile), 'device-integrity.json');
}

export function readDeviceIntegrityMap(filePath: string | null): Record<string, DeviceIntegrityReport> {
  if (!filePath) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { version?: number; devices?: Record<string, DeviceIntegrityReport> };
    if (parsed?.version !== 1 || !parsed.devices || typeof parsed.devices !== 'object') return {};
    return parsed.devices;
  } catch {
    return {};
  }
}

export function writeDeviceIntegrityReport(filePath: string | null, deviceId: string, report: DeviceIntegrityReport): void {
  if (!filePath) return;
  const existing = readDeviceIntegrityMap(filePath);
  if (existing[deviceId]?.collectedAt > report.collectedAt) return;
  const next = {
    version: 1,
    updatedAt: report.reportedAt,
    devices: {
      ...existing,
      [deviceId]: report,
    },
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempFile = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempFile, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(tempFile, filePath);
  } finally {
    try { fs.rmSync(tempFile, { force: true }); } catch { /* ignore */ }
  }
}
