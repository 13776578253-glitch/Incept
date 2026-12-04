import { isAbsolute, resolve } from 'node:path';
import { DEFAULT_CAPACITY, SyncTransportError, type CapacityPolicy } from './protocol';

const UUID_PATTERN = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

export type SyncRuntimeConfig = {
  enabled: boolean;
  remoteEnabled: boolean;
  trusted: boolean;
  readMode: string;
  databaseFile: string;
  gatewayInternalUrl: string;
  pollMs: number;
  maxQueue: number;
  timeoutMs: number;
  billingPublicationFile: string;
  policy: CapacityPolicy;
};

export type GatewayRuntimeConfig = {
  port: number;
  host: string;
  webBase: string;
};

function numericEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  return env[name] === undefined ? fallback : Number(env[name]);
}

export function parseDeviceAllowlist(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  const entries = raw.split(',').map(value => value.trim()).filter(Boolean);
  const unique = new Set<string>();
  for (const id of entries) {
    if (!UUID_PATTERN.test(id)) {
      throw new Error('SYNC_CANARY_ALLOWLIST_INVALID');
    }
    unique.add(id);
  }
  return [...unique];
}

export function parseIndependentUsageDevices(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const raw = env.INCEPT_INDEPENDENT_USAGE_DEVICES ?? '';
  return new Set(raw.split(',').map(id => id.trim()).filter(Boolean));
}

export function readSyncCapacityPolicy(env: NodeJS.ProcessEnv = process.env): CapacityPolicy {
  return {
    warnBytes: numericEnv(env, 'INCEPT_SYNC_WARN_BYTES', DEFAULT_CAPACITY.warnBytes),
    reviewBytes: numericEnv(env, 'INCEPT_SYNC_REVIEW_BYTES', DEFAULT_CAPACITY.reviewBytes),
    warnFreeBytes: numericEnv(env, 'INCEPT_SYNC_WARN_FREE_BYTES', DEFAULT_CAPACITY.warnFreeBytes),
    rejectFreeBytes: numericEnv(env, 'INCEPT_SYNC_REJECT_FREE_BYTES', DEFAULT_CAPACITY.rejectFreeBytes),
    maxStoreBytes: numericEnv(env, 'INCEPT_SYNC_MAX_STORE_BYTES', DEFAULT_CAPACITY.maxStoreBytes!),
    memoryPercent: numericEnv(env, 'INCEPT_SYNC_MEMORY_PERCENT', 85),
    maxBatchRecords: numericEnv(env, 'INCEPT_SYNC_MAX_BATCH_RECORDS', 100_000),
  };
}

export function readSyncRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
  legacyPath?: string,
): SyncRuntimeConfig {
  const databaseFile = env.INCEPT_SYNC_DATABASE_FILE ?? '';
  const trusted = env.INCEPT_SYNC_TRUSTED_MODE === '1';

  if (
    !databaseFile
    || !isAbsolute(databaseFile)
    || (!trusted && legacyPath && resolve(databaseFile) === resolve(legacyPath))
  ) {
    throw new SyncTransportError('SYNC_NOT_CONFIGURED');
  }

  return {
    enabled: env.INCEPT_SYNC_ENABLED === '1',
    remoteEnabled: env.INCEPT_SYNC_REMOTE_ENABLED === '1',
    trusted,
    readMode: env.INCEPT_SYNC_READ_MODE ?? 'v1',
    databaseFile,
    gatewayInternalUrl: env.INCEPT_SYNC_GATEWAY_INTERNAL_URL ?? '',
    pollMs: numericEnv(env, 'INCEPT_SYNC_POLL_MS', 300_000),
    maxQueue: numericEnv(env, 'INCEPT_SYNC_MAX_QUEUE', 16),
    timeoutMs: numericEnv(env, 'INCEPT_SYNC_TIMEOUT_MS', 120_000),
    billingPublicationFile: env.INCEPT_BILLING_PUBLICATION_FILE ?? '',
    policy: readSyncCapacityPolicy(env),
  };
}

export function readGatewayRuntimeConfig(env: NodeJS.ProcessEnv = process.env): GatewayRuntimeConfig {
  const port = Number(env.INCEPT_GATEWAY_PORT ?? 3101);
  const host = env.INCEPT_GATEWAY_HOST ?? '127.0.0.1';
  const webBase = env.INCEPT_SYNC_WEB_INTERNAL_URL ?? '';

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('GATEWAY_PORT_INVALID');
  }
  const url = new URL(webBase);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('GATEWAY_WEB_URL_INVALID');
  }

  return { port, host, webBase };
}
