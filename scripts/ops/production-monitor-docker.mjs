import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_MONITOR_CONTAINERS = [
  { role: 'app', name: 'incept-app-1' },
  { role: 'sync-gateway', name: 'incept-sync-gateway-1' },
  { role: 'postgres', name: 'incept-postgres-1' },
  { role: 'proxy', name: 'incept-proxy-1' },
];

const CONTAINER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const ROLE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function parseContainerSpecs(raw) {
  if (!raw || !String(raw).trim()) return DEFAULT_MONITOR_CONTAINERS;
  const specs = [];
  for (const part of String(raw).split(',')) {
    const token = part.trim();
    if (!token) continue;
    const eqIndex = token.indexOf('=');
    const role = eqIndex === -1 ? token.replace(/^incept-/, '').replace(/-\d+$/, '').toLowerCase() : token.slice(0, eqIndex).trim().toLowerCase();
    const name = eqIndex === -1 ? token : token.slice(eqIndex + 1).trim();
    if (!ROLE_NAME_RE.test(role) || !CONTAINER_NAME_RE.test(name)) {
      throw new Error(`Invalid monitor container specification: ${token}`);
    }
    specs.push({ role, name });
  }
  if (specs.length === 0 || specs.length > 12) {
    throw new Error('INCEPT_MONITOR_CONTAINERS must list 1 to 12 containers.');
  }
  return specs;
}

export function parseDockerSizeBytes(raw) {
  if (typeof raw !== 'string') return null;
  const match = /^\s*([\d.]+)\s*(B|KiB|MiB|GiB|TiB|kB|KB|MB|GB|TB)\s*$/i.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  const unit = match[2];
  const multipliers = {
    B: 1,
    b: 1,
    KiB: 1024,
    MiB: 1024 ** 2,
    GiB: 1024 ** 3,
    TiB: 1024 ** 4,
    kB: 1000,
    KB: 1000,
    MB: 1000 ** 2,
    GB: 1000 ** 3,
    TB: 1000 ** 4,
  };
  const scale = multipliers[unit];
  return scale ? Math.round(value * scale) : null;
}

export function parseDockerPercent(raw) {
  if (typeof raw !== 'string') return null;
  const match = /^\s*([\d.]+)\s*%\s*$/.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 10) / 10 : null;
}

export function parseMemUsagePair(raw) {
  if (typeof raw !== 'string' || !raw.includes('/')) return { usageBytes: null, limitBytes: null };
  const [left, right] = raw.split('/', 2);
  return {
    usageBytes: parseDockerSizeBytes(left),
    limitBytes: parseDockerSizeBytes(right),
  };
}

export function summarizeDockerContainers({ specs = DEFAULT_MONITOR_CONTAINERS, inspectRows = [], statsRows = [], nowMs = Date.now() }) {
  const inspectByName = new Map();
  for (const row of inspectRows) {
    if (!row || typeof row !== 'object') continue;
    const rawName = typeof row.Name === 'string' ? row.Name.replace(/^\/+/, '') : '';
    if (rawName) inspectByName.set(rawName, row);
  }

  const statsByName = new Map();
  for (const row of statsRows) {
    if (!row || typeof row !== 'object') continue;
    const rawName = typeof row.Name === 'string' ? row.Name.replace(/^\/+/, '') : '';
    if (rawName) statsByName.set(rawName, row);
  }

  const containers = specs.map((spec) => {
    const inspected = inspectByName.get(spec.name);
    if (!inspected) {
      return {
        name: spec.name,
        role: spec.role,
        state: 'missing',
        health: 'unknown',
        restartCount: null,
        oomKilled: false,
        startedAt: null,
        cpuPercent: null,
        memUsageBytes: null,
        memLimitBytes: null,
        memPercent: null,
      };
    }

    const stateObj = inspected.State ?? {};
    const state = typeof stateObj.Status === 'string' && stateObj.Status ? stateObj.Status : 'unknown';
    const rawHealth = stateObj.Health?.Status;
    // Mark missing healthcheck honestly as 'none' instead of faking 'healthy'.
    const health = typeof rawHealth === 'string' && rawHealth ? rawHealth : 'none';
    const restartCount = Number.isInteger(inspected.RestartCount) && inspected.RestartCount >= 0 ? inspected.RestartCount : 0;
    const oomKilled = Boolean(stateObj.OOMKilled);
    const startedAt =
      typeof stateObj.StartedAt === 'string' && Number.isFinite(Date.parse(stateObj.StartedAt)) && !stateObj.StartedAt.startsWith('0001-')
        ? new Date(Date.parse(stateObj.StartedAt)).toISOString()
        : null;

    const stats = statsByName.get(spec.name);
    const cpuPercent = stats ? parseDockerPercent(stats.CPUPerc) : null;
    const memPair = stats ? parseMemUsagePair(stats.MemUsage) : { usageBytes: null, limitBytes: null };
    const hostConfigLimit =
      typeof inspected.HostConfig?.Memory === 'number' && inspected.HostConfig.Memory > 0
        ? inspected.HostConfig.Memory
        : null;
    const memLimitBytes = memPair.limitBytes ?? hostConfigLimit;
    const memUsageBytes = memPair.usageBytes;
    const memPercent =
      stats && parseDockerPercent(stats.MemPerc) !== null
        ? parseDockerPercent(stats.MemPerc)
        : memUsageBytes !== null && memLimitBytes !== null && memLimitBytes > 0
          ? Math.round((memUsageBytes / memLimitBytes) * 1000) / 10
          : null;

    return {
      name: spec.name,
      role: spec.role,
      state,
      health,
      restartCount,
      oomKilled,
      startedAt,
      cpuPercent,
      memUsageBytes,
      memLimitBytes,
      memPercent,
    };
  });

  return {
    version: 1,
    collectedAt: new Date(nowMs).toISOString(),
    containers,
  };
}

async function inspectOneContainer(name) {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', name], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: 5_000,
    });
    const parsed = JSON.parse(stdout);
    return Array.isArray(parsed) && parsed[0] ? parsed[0] : null;
  } catch {
    return null;
  }
}

async function collectStats(names) {
  if (names.length === 0) return [];
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['stats', '--no-stream', '--format', '{{json .}}', ...names],
      { maxBuffer: 4 * 1024 * 1024, timeout: 10_000 },
    );
    const rows = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith('{')) continue;
      try {
        rows.push(JSON.parse(line));
      } catch {
        // Ignore malformed stats line.
      }
    }
    return rows;
  } catch {
    return [];
  }
}

async function main() {
  const outputFile = process.env.INCEPT_DOCKER_SUMMARY_FILE;
  if (!outputFile) return;
  if (!path.isAbsolute(outputFile)) {
    throw new Error('INCEPT_DOCKER_SUMMARY_FILE must be an absolute path.');
  }
  const specs = parseContainerSpecs(process.env.INCEPT_MONITOR_CONTAINERS);
  const inspected = (await Promise.all(specs.map((spec) => inspectOneContainer(spec.name)))).filter(Boolean);
  const runningNames = inspected
    .filter((row) => row?.State?.Status === 'running')
    .map((row) => String(row.Name ?? '').replace(/^\/+/, ''))
    .filter(Boolean);
  const statsRows = await collectStats(runningNames);
  const summary = summarizeDockerContainers({
    specs,
    inspectRows: inspected,
    statsRows,
    nowMs: Date.now(),
  });

  await fs.mkdir(path.dirname(outputFile), { recursive: true, mode: 0o700 });
  const tempFile = `${outputFile}.${randomUUID()}.tmp`;
  try {
    // Monitor directory is 0700 owned by the monitor user; 0644 lets that user read without root/docker access.
    await fs.writeFile(tempFile, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
    await fs.rename(tempFile, outputFile);
  } finally {
    await fs.rm(tempFile, { force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(() => {
    console.error(JSON.stringify({ event: 'production_docker_stats_extract_failed' }));
    process.exitCode = 1;
  });
}
