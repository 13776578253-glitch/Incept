import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const STATIC_EXT_RE = /\.(?:js|mjs|cjs|css|map|ico|png|jpe?g|webp|avif|svg|gif|bmp|woff2?|ttf|eot|otf|mp3|mp4|webm|ogg|wav|flac|xml|txt|json|webmanifest|pdf|zip|gz)$/i;
const EXCLUDED_PATH_PREFIXES = [
  '/_next/',
  '/api/',
  '/_vercel/',
  '/rpc',
  '/healthz',
  '/favicon',
  '/robots',
  '/sitemap',
  '/apple-touch-icon',
  '/manifest',
  '/icon',
];
const MAX_STORED_UV_HASHES = 50_000;
const MAX_SEEN_IDS = 512;

export function isSyncRoute(uri) {
  return uri === '/api/dashboard/sync' || (typeof uri === 'string' && uri.startsWith('/api/dashboard/sync/'));
}

export function getCalendarDayKey(nowMs = Date.now()) {
  // UTC+8 calendar day boundary consistent with network traffic counters
  return new Date(nowMs + 8 * 60 * 60_000).toISOString().slice(0, 10);
}

export function extractClientIp(entry) {
  const raw = entry?.request?.client_ip ?? entry?.request?.remote_ip ?? '';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    return endBracket > 1 ? trimmed.slice(1, endBracket) : null;
  }
  // Strip IPv4 :port when present (keep raw IPv6 addresses intact)
  const colonCount = (trimmed.match(/:/g) ?? []).length;
  if (colonCount === 1) {
    return trimmed.slice(0, trimmed.indexOf(':')) || null;
  }
  return trimmed;
}

export function hashVisitorIp(dayKey, ip) {
  return createHash('sha256').update(`${dayKey}:${ip}`).digest('hex').slice(0, 16);
}

export function isEffectivePageVisit(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const method = entry.request?.method;
  if (typeof method === 'string' && method.toUpperCase() !== 'GET') return false;

  const status = Number(entry.status);
  if (!Number.isInteger(status) || !((status >= 200 && status < 300) || status === 304)) {
    return false;
  }

  const rawUri = entry.safe_uri ?? entry.request?.uri;
  if (typeof rawUri !== 'string' || !rawUri.startsWith('/')) return false;
  const cleanPath = rawUri.split('?')[0].split('#')[0];
  if (!cleanPath) return false;

  const lower = cleanPath.toLowerCase();
  for (const prefix of EXCLUDED_PATH_PREFIXES) {
    if (lower === prefix || lower.startsWith(prefix)) return false;
  }
  if (STATIC_EXT_RE.test(lower)) return false;
  return true;
}

export function summarizeCaddySync504Logs(logText, nowMs = Date.now(), windowMinutes = 15) {
  const cutoffMs = nowMs - windowMinutes * 60_000;
  let sync504Count = 0;
  let last504Ms = null;
  for (const rawLine of logText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    let entry;
    try { entry = JSON.parse(line); }
    catch { continue; }
    if (entry.status !== 504) continue;
    const uri = entry.safe_uri ?? entry.request?.uri;
    if (!isSyncRoute(uri)) continue;
    const tsNumber = Number(entry.ts);
    if (!Number.isFinite(tsNumber)) continue;
    const tsMs = tsNumber > 1e12 ? tsNumber : tsNumber * 1000;
    if (tsMs < cutoffMs || tsMs > nowMs + 60_000) continue;
    sync504Count += 1;
    if (last504Ms === null || tsMs > last504Ms) last504Ms = tsMs;
  }
  return {
    version: 1,
    collectedAt: new Date(nowMs).toISOString(),
    windowMinutes,
    sync504Count,
    last504At: last504Ms === null ? null : new Date(last504Ms).toISOString(),
  };
}

export function summarizeCaddyAccessLogs(logText, nowMs = Date.now(), previousAccess = null, fallbackWindowMinutes = 5) {
  const dayKey = getCalendarDayKey(nowMs);
  const sameDay = previousAccess?.dayKey === dayKey;
  const prevLastEventTsMs =
    typeof previousAccess?.lastEventTsMs === 'number' && Number.isFinite(previousAccess.lastEventTsMs)
      ? previousAccess.lastEventTsMs
      : null;
  const cutoffMs = prevLastEventTsMs !== null ? prevLastEventTsMs : nowMs - fallbackWindowMinutes * 60_000;
  const prevSeenIds = new Set(Array.isArray(previousAccess?._seenIds) ? previousAccess._seenIds : []);
  const todayUvSet = new Set(
    sameDay && Array.isArray(previousAccess?._todayUvHashes) ? previousAccess._todayUvHashes : [],
  );

  let windowPv = 0;
  const windowUvSet = new Set();
  let newlyAddedTodayUv = 0;
  let maxEventTsMs = prevLastEventTsMs ?? 0;
  const newestIds = [];

  for (const rawLine of logText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    let entry;
    try { entry = JSON.parse(line); }
    catch { continue; }
    if (!isEffectivePageVisit(entry)) continue;

    const tsNumber = Number(entry.ts);
    if (!Number.isFinite(tsNumber)) continue;
    const tsMs = tsNumber > 1e12 ? tsNumber : tsNumber * 1000;
    if (tsMs > nowMs + 60_000) continue;

    const eventId =
      typeof entry.request_id === 'string' && entry.request_id
        ? entry.request_id
        : `${tsMs}:${entry.safe_uri ?? entry.request?.uri ?? ''}`;
    if (prevLastEventTsMs !== null) {
      if (tsMs < prevLastEventTsMs) continue;
      if (tsMs === prevLastEventTsMs && prevSeenIds.has(eventId)) continue;
    } else if (tsMs < cutoffMs) {
      continue;
    }

    if (prevSeenIds.has(eventId)) continue;

    windowPv += 1;
    if (tsMs > maxEventTsMs) maxEventTsMs = tsMs;
    newestIds.push(eventId);

    const ip = extractClientIp(entry);
    if (ip) {
      const ipHash = hashVisitorIp(dayKey, ip);
      windowUvSet.add(ipHash);
      if (getCalendarDayKey(tsMs) === dayKey && !todayUvSet.has(ipHash) && todayUvSet.size < MAX_STORED_UV_HASHES) {
        todayUvSet.add(ipHash);
        newlyAddedTodayUv += 1;
      }
    }
  }

  const prevTodayPv = sameDay ? Math.max(0, Number(previousAccess?.todayPv ?? 0)) : 0;
  const prevTotalPv = Math.max(0, Number(previousAccess?.totalPv ?? 0));
  const prevTotalUv = Math.max(0, Number(previousAccess?.totalUv ?? 0));

  const todayPv = prevTodayPv + windowPv;
  const todayUv = todayUvSet.size;
  const totalPv = prevTotalPv + windowPv;
  const totalUv = prevTotalUv + newlyAddedTodayUv;
  const mergedSeenIds = [...Array.from(prevSeenIds), ...newestIds].slice(-MAX_SEEN_IDS);

  return {
    dayKey,
    windowPv,
    windowUv: windowUvSet.size,
    todayPv,
    todayUv,
    totalPv,
    totalUv,
    lastEventTsMs: maxEventTsMs > 0 ? maxEventTsMs : prevLastEventTsMs,
    _seenIds: mergedSeenIds,
    _todayUvHashes: Array.from(todayUvSet),
  };
}

async function readPreviousSummary(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  const outputFile = process.env.INCEPT_SYNC_504_SUMMARY_FILE;
  if (!outputFile) return;
  if (!path.isAbsolute(outputFile)) throw new Error('INCEPT_SYNC_504_SUMMARY_FILE must be an absolute path.');
  const container = process.env.INCEPT_PROXY_CONTAINER ?? 'incept-proxy-1';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(container)) throw new Error('Invalid proxy container name.');
  const windowMinutes = Number(process.env.INCEPT_SYNC_504_WINDOW_MINUTES ?? '15');
  if (!Number.isFinite(windowMinutes) || windowMinutes < 1 || windowMinutes > 1440) {
    throw new Error('Invalid INCEPT_SYNC_504_WINDOW_MINUTES.');
  }
  const nowMs = Date.now();
  const previousSummary = await readPreviousSummary(outputFile);
  const { stdout, stderr } = await execFileAsync(
    'docker',
    ['logs', '--since', `${Math.ceil(windowMinutes)}m`, container],
    { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 },
  );
  const combinedLogs = `${stdout}\n${stderr}`;
  const summary = {
    ...summarizeCaddySync504Logs(combinedLogs, nowMs, windowMinutes),
    access: summarizeCaddyAccessLogs(combinedLogs, nowMs, previousSummary?.access ?? null, 5),
    container,
  };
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
    console.error(JSON.stringify({ event: 'production_proxy_log_extract_failed' }));
    process.exitCode = 1;
  });
}
