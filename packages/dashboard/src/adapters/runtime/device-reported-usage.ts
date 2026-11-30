import 'server-only';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  applyReportedUsageOverlay,
  mergeReportedUsageBuckets,
  type ReportedUsageBucket,
  type TokenDashboardData,
} from '../../domain';

type CachedBuckets = {
  fingerprint: string;
  buckets: ReportedUsageBucket[];
};

const cache = new Map<string, CachedBuckets>();

function integrityFilePath(syncDatabaseFile?: string): string | null {
  const target = syncDatabaseFile ?? process.env.INCEPT_SYNC_DATABASE_FILE;
  if (!target || !path.isAbsolute(target)) return null;
  return path.join(path.dirname(target), 'device-integrity.json');
}

export function readDeviceReportedUsageBuckets(syncDatabaseFile?: string): ReportedUsageBucket[] {
  const filePath = integrityFilePath(syncDatabaseFile);
  if (!filePath) return [];
  try {
    const st = statSync(filePath);
    const fingerprint = `${st.size}:${st.mtimeMs}`;
    const cached = cache.get(filePath);
    if (cached?.fingerprint === fingerprint) return cached.buckets;

    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
      version?: number;
      devices?: Record<string, { reportedUsageBuckets?: ReportedUsageBucket[] }>;
    };
    if (parsed?.version !== 1 || !parsed.devices || typeof parsed.devices !== 'object') {
      cache.set(filePath, { fingerprint, buckets: [] });
      return [];
    }
    const buckets = mergeReportedUsageBuckets(
      Object.values(parsed.devices).map((device) => device?.reportedUsageBuckets),
    );
    cache.set(filePath, { fingerprint, buckets });
    return buckets;
  } catch {
    cache.delete(filePath);
    return [];
  }
}

export function overlayDeviceReportedUsage(
  data: TokenDashboardData,
  syncDatabaseFile?: string,
): TokenDashboardData {
  const buckets = readDeviceReportedUsageBuckets(syncDatabaseFile);
  if (!buckets.length) return data;
  return applyReportedUsageOverlay(data, buckets);
}
