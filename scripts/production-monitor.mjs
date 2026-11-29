import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { notifyProbe } from './production-alert.mjs';

const execFileAsync = promisify(execFile);
const MAX_TELEMETRY_HISTORY_POINTS = 288;
const DOCKER_SUMMARY_MAX_STALE_MS = 15 * 60_000;
const VIRTUAL_IFACE_PREFIXES = ['lo', 'docker', 'br-', 'veth', 'virbr', 'tailscale', 'wg', 'cni', 'flannel', 'tun'];
const SYSTEMD_UNIT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,63}$/;
const SERVICE_LABEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/;

function parseBoundedNumber(raw, fallback, min, max, label) {
  const value = Number(raw ?? String(fallback));
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid ${label}`);
  }
  return value;
}

async function persistJsonAtomic(filePath, value, { dirMode = 0o700, fileMode = 0o600 } = {}) {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: dirMode });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: fileMode });
    await fs.rename(temporary, filePath);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export function parseLinuxMeminfo(rawText) {
  if (typeof rawText !== 'string') return null;
  const pickKiB = (key) => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(rawText);
    return match ? Number(match[1]) * 1024 : null;
  };
  const memTotalBytes = pickKiB('MemTotal');
  if (!memTotalBytes || memTotalBytes <= 0) return null;
  const memAvailableBytes = pickKiB('MemAvailable') ?? pickKiB('MemFree') ?? 0;
  const swapTotalBytes = pickKiB('SwapTotal') ?? 0;
  const swapFreeBytes = pickKiB('SwapFree') ?? swapTotalBytes;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
  const memUsedPercent = Math.round(((memTotalBytes - memAvailableBytes) / memTotalBytes) * 1000) / 10;
  return { memTotalBytes, memAvailableBytes, memUsedPercent, swapTotalBytes, swapUsedBytes };
}

export function parseLinuxProcStatCpu(rawText) {
  if (typeof rawText !== 'string') return null;
  const match = /^cpu\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/m.exec(rawText);
  if (!match) return null;
  const values = match.slice(1).map(Number);
  if (values.some((v) => !Number.isFinite(v))) return null;
  const total = values.reduce((sum, v) => sum + v, 0);
  const idle = values[3] + values[4];
  return { total, idle };
}

export function computeCpuPercentDelta(previous, current) {
  if (!previous || !current) return null;
  const totalDelta = current.total - previous.total;
  const idleDelta = current.idle - previous.idle;
  if (!Number.isFinite(totalDelta) || totalDelta <= 0 || !Number.isFinite(idleDelta) || idleDelta < 0) {
    return null;
  }
  const busy = Math.max(0, Math.min(totalDelta, totalDelta - idleDelta));
  return Math.round((busy / totalDelta) * 1000) / 10;
}

export function parseLinuxProcNetDev(rawText, preferredIface = '') {
  if (typeof rawText !== 'string') return null;
  const candidates = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const colon = rawLine.indexOf(':');
    if (colon === -1) continue;
    const iface = rawLine.slice(0, colon).trim();
    if (!iface || iface.includes(' ')) continue;
    const cols = rawLine.slice(colon + 1).trim().split(/\s+/);
    if (cols.length < 9) continue;
    const rxBytes = Number(cols[0]);
    const txBytes = Number(cols[8]);
    if (!Number.isFinite(rxBytes) || !Number.isFinite(txBytes) || rxBytes < 0 || txBytes < 0) continue;
    candidates.push({ iface, rxBytes, txBytes });
  }
  if (candidates.length === 0) return null;
  const wanted = preferredIface.trim();
  if (wanted) {
    return candidates.find((c) => c.iface === wanted) ?? null;
  }
  const physical = candidates.filter((c) => !VIRTUAL_IFACE_PREFIXES.some((prefix) => c.iface === prefix || c.iface.startsWith(prefix)));
  const pool = physical.length > 0 ? physical : candidates.filter((c) => c.iface !== 'lo');
  if (pool.length === 0) return null;
  pool.sort((a, b) => (b.rxBytes + b.txBytes) - (a.rxBytes + a.txBytes));
  return pool[0];
}

export function computeNetworkTrafficSample({
  current,
  previousCounters,
  previousTotals,
  nowMs,
  monthlyQuotaGb = null,
}) {
  if (!current) return { network: null, nextCounters: null };
  const dateObj = new Date(nowMs + 8 * 60 * 60_000); // UTC+8 calendar day/month boundary
  const dayKey = dateObj.toISOString().slice(0, 10);
  const monthKey = dateObj.toISOString().slice(0, 7);

  let deltaRx = 0;
  let deltaTx = 0;
  let rxMbps = null;
  let txMbps = null;

  if (
    previousCounters &&
    previousCounters.iface === current.iface &&
    typeof previousCounters.tsMs === 'number' &&
    nowMs > previousCounters.tsMs
  ) {
    const elapsedSec = (nowMs - previousCounters.tsMs) / 1000;
    // Handle kernel counter reset after host reboot gracefully
    deltaRx = current.rxBytes >= previousCounters.rxBytes ? current.rxBytes - previousCounters.rxBytes : current.rxBytes;
    deltaTx = current.txBytes >= previousCounters.txBytes ? current.txBytes - previousCounters.txBytes : current.txBytes;
    if (elapsedSec > 0 && elapsedSec <= 3600) {
      rxMbps = Math.round(((deltaRx * 8) / elapsedSec / 1_000_000) * 100) / 100;
      txMbps = Math.round(((deltaTx * 8) / elapsedSec / 1_000_000) * 100) / 100;
    }
  }

  const sameDay = previousTotals?.dayKey === dayKey;
  const sameMonth = previousTotals?.monthKey === monthKey;
  const todayRxBytes = (sameDay ? Number(previousTotals?.todayRxBytes ?? 0) : 0) + deltaRx;
  const todayTxBytes = (sameDay ? Number(previousTotals?.todayTxBytes ?? 0) : 0) + deltaTx;
  const monthRxBytes = (sameMonth ? Number(previousTotals?.monthRxBytes ?? 0) : 0) + deltaRx;
  const monthTxBytes = (sameMonth ? Number(previousTotals?.monthTxBytes ?? 0) : 0) + deltaTx;
  const quotaBytes =
    typeof monthlyQuotaGb === 'number' && Number.isFinite(monthlyQuotaGb) && monthlyQuotaGb > 0
      ? Math.round(monthlyQuotaGb * 1024 ** 3)
      : null;

  return {
    network: {
      iface: current.iface,
      rxMbps,
      txMbps,
      dayKey,
      monthKey,
      todayRxBytes,
      todayTxBytes,
      monthRxBytes,
      monthTxBytes,
      monthlyQuotaBytes: quotaBytes,
    },
    nextCounters: {
      iface: current.iface,
      rxBytes: current.rxBytes,
      txBytes: current.txBytes,
      tsMs: nowMs,
    },
  };
}

export function parseSystemdServiceSpecs(raw) {
  if (!raw || !String(raw).trim()) return [];
  const specs = [];
  for (const part of String(raw).split(',')) {
    const token = part.trim();
    if (!token) continue;
    const eq = token.indexOf('=');
    const label = eq === -1 ? token.replace(/\.service$/, '') : token.slice(0, eq).trim();
    const unit = eq === -1 ? token : token.slice(eq + 1).trim();
    if (!SERVICE_LABEL_RE.test(label) || !SYSTEMD_UNIT_RE.test(unit)) {
      throw new Error(`Invalid systemd service specification: ${token}`);
    }
    specs.push({ label, unit });
  }
  return specs.slice(0, 12);
}

export function parseSystemdShowOutput(label, unit, rawText) {
  const map = new Map();
  for (const line of String(rawText ?? '').split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    map.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  const activeState = map.get('ActiveState') || 'unknown';
  const subState = map.get('SubState') || 'unknown';
  const rawMem = map.get('MemoryCurrent');
  const memUsageBytes = rawMem && /^\d+$/.test(rawMem) && Number(rawMem) < 1e16 ? Number(rawMem) : null;
  const rawRestarts = map.get('NRestarts');
  const restartCount = rawRestarts && /^\d+$/.test(rawRestarts) ? Number(rawRestarts) : null;
  return {
    kind: 'systemd',
    name: unit,
    label,
    state: activeState === 'active' ? 'running' : activeState,
    subState,
    memUsageBytes,
    restartCount,
  };
}

async function probeSystemdServices(specs, execImpl = execFileAsync) {
  if (!specs.length) return [];
  return Promise.all(
    specs.map(async (spec) => {
      try {
        const { stdout } = await execImpl(
          'systemctl',
          ['show', spec.unit, '--no-pager', '-p', 'ActiveState', '-p', 'SubState', '-p', 'MemoryCurrent', '-p', 'NRestarts'],
          { timeout: 4_000, maxBuffer: 64 * 1024 },
        );
        return parseSystemdShowOutput(spec.label, spec.unit, stdout);
      } catch {
        return {
          kind: 'systemd',
          name: spec.unit,
          label: spec.label,
          state: 'unknown',
          subState: 'unavailable',
          memUsageBytes: null,
          restartCount: null,
        };
      }
    }),
  );
}

async function statMtimeMs(filePath) {
  try {
    return (await fs.stat(filePath)).mtimeMs;
  } catch (error) {
    if (error?.code === 'ENOENT') return 0;
    throw error;
  }
}

export function readLedgerRevision(dbFile) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const row = db.prepare('SELECT data_revision FROM sync_meta WHERE id = 1').get();
    const revision = Number(row?.data_revision);
    if (!Number.isFinite(revision) || revision < 0) {
      throw new Error('Invalid ledger data_revision');
    }
    return revision;
  } finally {
    db.close();
  }
}

export async function checkSnapshotLag(configuration, nowMs = Date.now(), deps = {}) {
  const dbFile = configuration.INCEPT_SYNC_DATABASE_FILE;
  const cacheFile = configuration.INCEPT_DASHBOARD_CACHE_FILE;
  if (!dbFile && !cacheFile) return null;
  if (!dbFile || !cacheFile) throw new Error('Both INCEPT_SYNC_DATABASE_FILE and INCEPT_DASHBOARD_CACHE_FILE are required for snapshot lag check');
  const maxLagSeconds = parseBoundedNumber(configuration.INCEPT_SNAPSHOT_MAX_LAG_SECONDS, 300, 30, 3600, 'snapshot lag threshold');
  const readRevision = deps.readLedgerRevision ?? readLedgerRevision;
  const ledgerRevision = readRevision(dbFile);
  const cache = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
  const snapshotRevision = Number(cache?.sync?.revision ?? 0);
  if (!Number.isFinite(snapshotRevision) || snapshotRevision < 0) {
    throw new Error('Invalid snapshot revision');
  }
  const lagStateFile = configuration.INCEPT_SNAPSHOT_LAG_STATE_FILE
    ?? (configuration.INCEPT_MONITOR_STATE_FILE ? `${configuration.INCEPT_MONITOR_STATE_FILE}.snapshot-lag.json` : null);
  const lagRevisions = Math.max(0, ledgerRevision - snapshotRevision);
  if (lagRevisions === 0) {
    if (lagStateFile) await fs.rm(lagStateFile, { force: true });
    return { ledgerRevision, snapshotRevision, lagRevisions: 0, lagSeconds: 0 };
  }
  const dbMtimeMs = Math.max(await statMtimeMs(dbFile), await statMtimeMs(`${dbFile}-wal`));
  const snapMtimeMs = await statMtimeMs(cacheFile);
  let lagState = null;
  if (lagStateFile) {
    try {
      lagState = JSON.parse(await fs.readFile(lagStateFile, 'utf8'));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  const firstSeenBehindAt = Number.isFinite(lagState?.firstSeenBehindAt) && lagState?.snapshotRevision === snapshotRevision
    ? lagState.firstSeenBehindAt
    : nowMs;
  if (lagStateFile && (!lagState || lagState.snapshotRevision !== snapshotRevision)) {
    await persistJsonAtomic(lagStateFile, { snapshotRevision, firstSeenBehindAt });
  }
  const mtimeLagMs = dbMtimeMs > snapMtimeMs ? Math.max(0, nowMs - dbMtimeMs) : 0;
  const observedLagMs = Math.max(0, nowMs - firstSeenBehindAt);
  const effectiveLagMs = Math.max(observedLagMs, mtimeLagMs);
  const lagSeconds = Math.round(effectiveLagMs / 1000);
  if (effectiveLagMs >= maxLagSeconds * 1000) {
    throw new Error(`Snapshot lagging behind ledger by ${lagRevisions} revision(s) for ${lagSeconds}s`);
  }
  return { ledgerRevision, snapshotRevision, lagRevisions, lagSeconds };
}

export async function checkSync504(configuration, nowMs = Date.now()) {
  const summaryFile = configuration.INCEPT_SYNC_504_SUMMARY_FILE;
  if (!summaryFile) return null;
  const maxCount = parseBoundedNumber(configuration.INCEPT_SYNC_504_MAX_COUNT, 1, 1, 1000, 'sync 504 threshold');
  const maxStaleMinutes = parseBoundedNumber(configuration.INCEPT_SYNC_504_MAX_STALE_MINUTES, 10, 2, 120, 'sync 504 summary freshness');
  const summary = JSON.parse(await fs.readFile(summaryFile, 'utf8'));
  const collectedAt = Date.parse(summary?.collectedAt);
  if (summary?.version !== 1 || !Number.isFinite(collectedAt) || collectedAt > nowMs + 60_000 || nowMs - collectedAt > maxStaleMinutes * 60_000) {
    throw new Error('Sync 504 proxy summary missing or stale');
  }
  const sync504Count = Number(summary.sync504Count);
  if (!Number.isInteger(sync504Count) || sync504Count < 0) {
    throw new Error('Invalid sync 504 count');
  }
  if (sync504Count >= maxCount) {
    throw new Error(`Detected ${sync504Count} sync 504 response(s) in window`);
  }
  return { sync504Count, windowMinutes: summary.windowMinutes ?? null };
}

export async function checkDeviceIntegrity(configuration) {
  const integrityFile = configuration.INCEPT_DEVICE_INTEGRITY_FILE;
  if (!integrityFile) return null;
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(integrityFile, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return { actionableSessions: 0, totalBlockedTokens: 0 };
    throw error;
  }
  if (parsed?.version !== 1 || !parsed.devices || typeof parsed.devices !== 'object') {
    throw new Error('Invalid device integrity file');
  }
  const maxBlockedTokens = parseBoundedNumber(configuration.INCEPT_ISOLATION_MAX_BLOCKED_TOKENS, 1, 1, 1e14, 'isolation blocked token threshold');
  let actionableSessions = 0;
  let totalBlockedTokens = 0;
  for (const report of Object.values(parsed.devices)) {
    actionableSessions += Number(report?.actionableSessions ?? 0);
    totalBlockedTokens += Number(report?.totalBlockedTokens ?? 0);
  }
  if (totalBlockedTokens >= maxBlockedTokens) {
    throw new Error(`Pre-commit collection isolation blocked ${totalBlockedTokens} token(s) across ${actionableSessions} session(s)`);
  }
  return { actionableSessions, totalBlockedTokens };
}

export async function runProductionChecks(configuration = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const statfsImpl = deps.statfs ?? fs.statfs;
  const url = configuration.INCEPT_HEALTH_URL;
  let check = 'configuration';
  try {
    if (!url || new URL(url).protocol !== 'https:') throw new Error('Missing HTTPS probe URL');

    check = 'health';
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
    if (!response.ok || (await response.json()).status !== 'ready') throw new Error('Service unavailable');

    check = 'disk';
    const storage = await statfsImpl(configuration.INCEPT_DATA_DIR);
    const minimumFreePercent = parseBoundedNumber(configuration.INCEPT_DISK_MIN_FREE_PERCENT, 15, 15, 100, 'disk threshold');
    const diskFreePercent = Number(storage.blocks) > 0
      ? Number(storage.bavail) / Number(storage.blocks) * 100
      : 0;
    if (!(Number(storage.blocks) > 0) || diskFreePercent < minimumFreePercent) throw new Error('Low disk space');

    check = 'backup';
    const maxBackupAgeHours = parseBoundedNumber(configuration.INCEPT_BACKUP_MAX_AGE_HOURS, 26, 1, 168, 'backup max age');
    const maxBackupAgeMs = maxBackupAgeHours * 60 * 60_000;
    const manifest = JSON.parse(await fs.readFile(configuration.INCEPT_LAST_BACKUP_MANIFEST, 'utf8'));
    const createdAt = Date.parse(manifest.createdAt);
    if (!Number.isFinite(createdAt) || createdAt > nowMs || nowMs - createdAt > maxBackupAgeMs) throw new Error('Backup overdue');
    const offsite = JSON.parse(await fs.readFile(configuration.INCEPT_LAST_OFFSITE_RECEIPT, 'utf8'));
    const verifiedAt = Date.parse(offsite.verifiedAt), backupCreatedAt = Date.parse(offsite.backupCreatedAt);
    if (offsite.version !== 1 || !/^[a-f0-9]{8,64}$/.test(offsite.snapshotId ?? '') ||
      ![verifiedAt, backupCreatedAt].every(time => Number.isFinite(time) && time <= nowMs && nowMs - time <= maxBackupAgeMs)) {
      throw new Error('Verified offsite backup overdue');
    }

    check = 'sync_504';
    const sync504 = await checkSync504(configuration, nowMs);

    check = 'snapshot_lag';
    const snapshotLag = await checkSnapshotLag(configuration, nowMs, deps);

    check = 'collection_isolation';
    const collectionIsolation = await checkDeviceIntegrity(configuration);

    return {
      healthy: true,
      check: null,
      metrics: {
        diskFreePercent: Math.round(diskFreePercent * 10) / 10,
        backupAgeMinutes: Math.round((nowMs - createdAt) / 60_000),
        offsiteAgeMinutes: Math.round((nowMs - verifiedAt) / 60_000),
        ...(sync504 ? { sync504Count: sync504.sync504Count } : {}),
        ...(snapshotLag ? {
          ledgerRevision: snapshotLag.ledgerRevision,
          snapshotRevision: snapshotLag.snapshotRevision,
          snapshotLagRevisions: snapshotLag.lagRevisions,
          snapshotLagSeconds: snapshotLag.lagSeconds,
        } : {}),
        ...(collectionIsolation ? {
          actionableIsolatedSessions: collectionIsolation.actionableSessions,
          blockedIsolationTokens: collectionIsolation.totalBlockedTokens,
        } : {}),
      },
    };
  } catch {
    return { healthy: false, check, metrics: null };
  }
}

async function readJsonFileOrNull(filePath, readFileImpl = fs.readFile) {
  if (!filePath) return null;
  try {
    return JSON.parse(await readFileImpl(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export async function collectOpsTelemetrySnapshot(configuration = process.env, checkResult = null, deps = {}) {
  const nowMs = deps.nowMs ?? Date.now();
  const readFileImpl = deps.readFile ?? fs.readFile;
  const statfsImpl = deps.statfs ?? fs.statfs;
  const existingSnapshot = deps.existingSnapshot ?? await readJsonFileOrNull(configuration.INCEPT_OPS_TELEMETRY_FILE, readFileImpl);

  // Host memory & CPU
  let memInfo = null;
  try {
    memInfo = parseLinuxMeminfo(await readFileImpl('/proc/meminfo', 'utf8'));
  } catch {
    memInfo = null;
  }
  if (!memInfo) {
    const total = os.totalmem();
    const free = os.freemem();
    memInfo = {
      memTotalBytes: total,
      memAvailableBytes: free,
      memUsedPercent: total > 0 ? Math.round(((total - free) / total) * 1000) / 10 : 0,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    };
  }

  let cpuCounters = null;
  try {
    cpuCounters = parseLinuxProcStatCpu(await readFileImpl('/proc/stat', 'utf8'));
  } catch {
    cpuCounters = null;
  }
  const cpuUsagePercent = computeCpuPercentDelta(existingSnapshot?._cpuCounters ?? null, cpuCounters);
  const loadAvg = (deps.loadavg ?? os.loadavg)().map((n) => Math.round(n * 100) / 100);
  const cpuCount = deps.cpuCount ?? os.cpus().length;

  // Disk
  let diskTotalBytes = null;
  let diskFreeBytes = null;
  let diskFreePercent = null;
  if (configuration.INCEPT_DATA_DIR) {
    try {
      const storage = await statfsImpl(configuration.INCEPT_DATA_DIR);
      if (Number(storage.blocks) > 0) {
        const bsize = Number(storage.bsize);
        diskTotalBytes = Number(storage.blocks) * bsize;
        diskFreeBytes = Number(storage.bavail) * bsize;
        diskFreePercent = Math.round((Number(storage.bavail) / Number(storage.blocks)) * 1000) / 10;
      }
    } catch {
      // Leave disk fields null when statfs fails.
    }
  }

  // Network traffic (/proc/net/dev)
  let rawNetSample = null;
  try {
    rawNetSample = parseLinuxProcNetDev(
      await readFileImpl('/proc/net/dev', 'utf8'),
      configuration.INCEPT_NET_IFACE ?? '',
    );
  } catch {
    rawNetSample = null;
  }
  const quotaGbRaw = configuration.INCEPT_NET_MONTHLY_QUOTA_GB ? Number(configuration.INCEPT_NET_MONTHLY_QUOTA_GB) : null;
  const { network, nextCounters: nextNetCounters } = computeNetworkTrafficSample({
    current: rawNetSample,
    previousCounters: existingSnapshot?._netCounters ?? null,
    previousTotals: existingSnapshot?.network ?? null,
    nowMs,
    monthlyQuotaGb: quotaGbRaw,
  });

  // Extra systemd services (e.g., NapCat) configured via allowlist
  let services = [];
  if (configuration.INCEPT_MONITOR_SYSTEMD_SERVICES) {
    try {
      const specs = parseSystemdServiceSpecs(configuration.INCEPT_MONITOR_SYSTEMD_SERVICES);
      services = await probeSystemdServices(specs, deps.execFile ?? execFileAsync);
    } catch {
      services = [];
    }
  }

  // Docker containers summary (written by privileged ExecStartPre)
  let containersStatus = 'unconfigured';
  let containersCollectedAt = null;
  let containers = [];
  if (configuration.INCEPT_DOCKER_SUMMARY_FILE) {
    const dockerSummary = await readJsonFileOrNull(configuration.INCEPT_DOCKER_SUMMARY_FILE, readFileImpl);
    if (dockerSummary?.version === 1 && Array.isArray(dockerSummary.containers)) {
      const collectedMs = Date.parse(dockerSummary.collectedAt);
      containersCollectedAt = Number.isFinite(collectedMs) ? new Date(collectedMs).toISOString() : null;
      containersStatus = Number.isFinite(collectedMs) && nowMs - collectedMs <= DOCKER_SUMMARY_MAX_STALE_MS ? 'ok' : 'stale';
      containers = dockerSummary.containers;
    } else {
      containersStatus = 'missing';
    }
  }

  // Non-throwing probe summaries so snapshot still captures all healthy/failing checks
  const maxBackupAgeHours = Number(configuration.INCEPT_BACKUP_MAX_AGE_HOURS ?? 26);
  const maxBackupAgeMs = (Number.isFinite(maxBackupAgeHours) ? maxBackupAgeHours : 26) * 60 * 60_000;

  let localBackup = { status: 'unconfigured', createdAt: null, ageMinutes: null, imageTag: null, filesCount: null };
  if (configuration.INCEPT_LAST_BACKUP_MANIFEST) {
    const manifest = await readJsonFileOrNull(configuration.INCEPT_LAST_BACKUP_MANIFEST, readFileImpl);
    const createdMs = Date.parse(manifest?.createdAt ?? '');
    if (Number.isFinite(createdMs) && createdMs <= nowMs) {
      const ageMinutes = Math.round((nowMs - createdMs) / 60_000);
      localBackup = {
        status: nowMs - createdMs > maxBackupAgeMs ? 'overdue' : 'ok',
        createdAt: new Date(createdMs).toISOString(),
        ageMinutes,
        imageTag: typeof manifest.image === 'string' ? manifest.image : null,
        filesCount: Array.isArray(manifest.files) ? manifest.files.length : null,
      };
    } else {
      localBackup = { status: 'missing', createdAt: null, ageMinutes: null, imageTag: null, filesCount: null };
    }
  }

  let offsiteBackup = { status: 'unconfigured', verifiedAt: null, backupCreatedAt: null, ageMinutes: null, snapshotId: null };
  if (configuration.INCEPT_LAST_OFFSITE_RECEIPT) {
    const receipt = await readJsonFileOrNull(configuration.INCEPT_LAST_OFFSITE_RECEIPT, readFileImpl);
    const verifiedMs = Date.parse(receipt?.verifiedAt ?? '');
    const backupMs = Date.parse(receipt?.backupCreatedAt ?? '');
    const snapshotId = typeof receipt?.snapshotId === 'string' ? receipt.snapshotId : null;
    if (receipt?.version === 1 && snapshotId && Number.isFinite(verifiedMs) && Number.isFinite(backupMs)) {
      const overdue = nowMs - verifiedMs > maxBackupAgeMs || nowMs - backupMs > maxBackupAgeMs;
      offsiteBackup = {
        status: overdue ? 'overdue' : 'ok',
        verifiedAt: new Date(verifiedMs).toISOString(),
        backupCreatedAt: new Date(backupMs).toISOString(),
        ageMinutes: Math.round((nowMs - verifiedMs) / 60_000),
        snapshotId,
      };
    } else {
      offsiteBackup = { status: 'missing', verifiedAt: null, backupCreatedAt: null, ageMinutes: null, snapshotId };
    }
  }

  let proxy504 = { status: 'unconfigured', collectedAt: null, windowMinutes: null, sync504Count: null };
  let access = null;
  if (configuration.INCEPT_SYNC_504_SUMMARY_FILE) {
    const summary = await readJsonFileOrNull(configuration.INCEPT_SYNC_504_SUMMARY_FILE, readFileImpl);
    const collectedMs = Date.parse(summary?.collectedAt ?? '');
    const count = Number(summary?.sync504Count);
    if (summary?.version === 1 && Number.isFinite(collectedMs) && Number.isInteger(count) && count >= 0) {
      const stale = nowMs - collectedMs > 10 * 60_000;
      proxy504 = {
        status: count >= 1 ? 'alert' : stale ? 'stale' : 'ok',
        collectedAt: new Date(collectedMs).toISOString(),
        windowMinutes: typeof summary.windowMinutes === 'number' ? summary.windowMinutes : null,
        sync504Count: count,
      };
      if (summary.access && typeof summary.access === 'object') {
        const rawAccess = summary.access;
        const asNonNegInt = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
        access = {
          dayKey: typeof rawAccess.dayKey === 'string' ? rawAccess.dayKey : '',
          todayPv: asNonNegInt(rawAccess.todayPv),
          todayUv: asNonNegInt(rawAccess.todayUv),
          totalPv: asNonNegInt(rawAccess.totalPv),
          totalUv: asNonNegInt(rawAccess.totalUv),
          windowPv: asNonNegInt(rawAccess.windowPv),
          windowUv: asNonNegInt(rawAccess.windowUv),
        };
      }
    } else {
      proxy504 = { status: 'missing', collectedAt: null, windowMinutes: null, sync504Count: null };
    }
  }

  let ssh = null;
  const sshSummaryFile =
    configuration.INCEPT_SSH_SUMMARY_FILE ||
    (configuration.INCEPT_MONITOR_STATE_FILE
      ? path.join(path.dirname(configuration.INCEPT_MONITOR_STATE_FILE), 'ssh-sessions.json')
      : '');
  if (sshSummaryFile) {
    const sshSummary = await readJsonFileOrNull(sshSummaryFile, readFileImpl);
    const sshCollectedMs = Date.parse(sshSummary?.collectedAt ?? '');
    if (sshSummary?.version === 1 && Number.isFinite(sshCollectedMs)) {
      const asNonNegInt = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
      ssh = {
        port: typeof sshSummary.port === 'number' && Number.isInteger(sshSummary.port) ? sshSummary.port : 22,
        dayKey: typeof sshSummary.dayKey === 'string' ? sshSummary.dayKey : '',
        activeConnections: asNonNegInt(sshSummary.activeConnections),
        windowSessions: asNonNegInt(sshSummary.windowSessions),
        todaySessions: asNonNegInt(sshSummary.todaySessions),
        totalSessions: asNonNegInt(sshSummary.totalSessions),
        lastAcceptedAt: typeof sshSummary.lastAcceptedAt === 'string' ? sshSummary.lastAcceptedAt : null,
      };
    }
  }

  let snapshotLag = null;
  if (configuration.INCEPT_SYNC_DATABASE_FILE && configuration.INCEPT_DASHBOARD_CACHE_FILE) {
    try {
      snapshotLag = await checkSnapshotLag(configuration, nowMs, deps);
    } catch {
      const readRevision = deps.readLedgerRevision ?? readLedgerRevision;
      try {
        const ledgerRevision = readRevision(configuration.INCEPT_SYNC_DATABASE_FILE);
        const cache = await readJsonFileOrNull(configuration.INCEPT_DASHBOARD_CACHE_FILE, readFileImpl);
        const snapshotRevision = Number(cache?.sync?.revision ?? 0);
        snapshotLag = {
          ledgerRevision,
          snapshotRevision: Number.isFinite(snapshotRevision) ? snapshotRevision : 0,
          lagRevisions: Math.max(0, ledgerRevision - (Number.isFinite(snapshotRevision) ? snapshotRevision : 0)),
          lagSeconds: Number(configuration.INCEPT_SNAPSHOT_MAX_LAG_SECONDS ?? 300),
        };
      } catch {
        snapshotLag = null;
      }
    }
  }

  let isolation = null;
  if (configuration.INCEPT_DEVICE_INTEGRITY_FILE) {
    const integrity = await readJsonFileOrNull(configuration.INCEPT_DEVICE_INTEGRITY_FILE, readFileImpl);
    if (integrity?.version === 1 && integrity.devices && typeof integrity.devices === 'object') {
      let actionableSessions = 0;
      let totalBlockedTokens = 0;
      for (const report of Object.values(integrity.devices)) {
        actionableSessions += Number(report?.actionableSessions ?? 0);
        totalBlockedTokens += Number(report?.totalBlockedTokens ?? 0);
      }
      isolation = { actionableSessions, totalBlockedTokens };
    } else {
      isolation = { actionableSessions: 0, totalBlockedTokens: 0 };
    }
  }

  const containerPoint = {};
  for (const item of containers) {
    if (item && typeof item.role === 'string') {
      containerPoint[item.role] = {
        cpu: typeof item.cpuPercent === 'number' ? item.cpuPercent : null,
        mem: typeof item.memPercent === 'number' ? item.memPercent : null,
      };
    }
  }

  const prevHistory = Array.isArray(existingSnapshot?.history) ? existingSnapshot.history : [];
  const nextPoint = {
    ts: new Date(nowMs).toISOString(),
    hostCpuPercent: cpuUsagePercent,
    hostMemPercent: memInfo.memUsedPercent,
    hostDiskFreePercent: diskFreePercent,
    netRxMbps: network?.rxMbps ?? null,
    netTxMbps: network?.txMbps ?? null,
    sitePv: access?.windowPv ?? null,
    siteUv: access?.windowUv ?? null,
    sshActive: ssh?.activeConnections ?? null,
    sshSessions: ssh?.windowSessions ?? null,
    containers: containerPoint,
  };
  const history = [...prevHistory, nextPoint].slice(-MAX_TELEMETRY_HISTORY_POINTS);

  return {
    version: 1,
    collectedAt: new Date(nowMs).toISOString(),
    intervalSeconds: 300,
    host: {
      cpuCount,
      loadAvg,
      cpuUsagePercent,
      memTotalBytes: memInfo.memTotalBytes,
      memAvailableBytes: memInfo.memAvailableBytes,
      memUsedPercent: memInfo.memUsedPercent,
      swapTotalBytes: memInfo.swapTotalBytes,
      swapUsedBytes: memInfo.swapUsedBytes,
      diskTotalBytes,
      diskFreeBytes,
      diskFreePercent,
    },
    network,
    access,
    ssh,
    services,
    containersStatus,
    containersCollectedAt,
    containers,
    probes: {
      healthy: checkResult ? Boolean(checkResult.healthy) : null,
      failingCheck: checkResult ? (checkResult.check ?? null) : null,
      localBackup,
      offsiteBackup,
      proxy504,
      snapshotLag,
      isolation,
    },
    history,
    ...(cpuCounters ? { _cpuCounters: cpuCounters } : {}),
    ...(nextNetCounters ? { _netCounters: nextNetCounters } : {}),
  };
}

export async function writeOpsTelemetrySnapshot(configuration = process.env, checkResult = null, deps = {}) {
  const outputFile = configuration.INCEPT_OPS_TELEMETRY_FILE;
  if (!outputFile) return null;
  if (!path.isAbsolute(outputFile)) {
    throw new Error('INCEPT_OPS_TELEMETRY_FILE must be an absolute path.');
  }
  const snapshot = await collectOpsTelemetrySnapshot(configuration, checkResult, deps);
  await persistJsonAtomic(outputFile, snapshot, { dirMode: 0o755, fileMode: 0o644 });
  return snapshot;
}

// A timer can turn a failing exit into the operator's configured alert channel.
async function main() {
  const result = await runProductionChecks(process.env);
  if (result.healthy) {
    console.log(JSON.stringify({ event: 'production_probe_ok', checks: result.metrics }));
  } else {
    console.error(JSON.stringify({ event: 'production_probe_failed', check: result.check }));
    process.exitCode = 1;
  }
  try {
    await writeOpsTelemetrySnapshot(process.env, result);
  } catch {
    console.error(JSON.stringify({ event: 'production_ops_telemetry_write_failed' }));
  }
  try {
    await notifyProbe(result.healthy, result.healthy ? null : result.check);
  } catch {
    console.error(JSON.stringify({ event: 'production_alert_failed' }));
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
