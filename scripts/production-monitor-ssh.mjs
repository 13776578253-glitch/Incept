import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { getCalendarDayKey } from './production-monitor-proxy-log.mjs';

const execFileAsync = promisify(execFile);

const ACCEPTED_SSH_RE = /\bAccepted\s+(?:publickey|password|keyboard-interactive(?:\/pam)?|gssapi[^\s]*|hostbased)\s+for\s+/i;
const MAX_SEEN_KEYS = 256;

export function parseSshPort(raw, fallback = 22) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error('Invalid INCEPT_SSH_PORT');
  }
  return parsed;
}

export function parseSsEstablishedCount(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return 0;
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('State'))
    .length;
}

export function parseProcNetTcpEstablishedCount(rawText, port) {
  if (typeof rawText !== 'string' || !rawText.trim()) return 0;
  const targetPortHex = port.toString(16).toUpperCase().padStart(4, '0');
  let count = 0;
  for (const rawLine of rawText.split(/\r?\n/)) {
    const cols = rawLine.trim().split(/\s+/);
    if (cols.length < 4 || cols[0] === 'sl') continue;
    const localAddr = cols[1];
    const state = cols[3];
    if (state !== '01') continue; // 01 = TCP_ESTABLISHED
    const colon = localAddr.lastIndexOf(':');
    if (colon === -1) continue;
    if (localAddr.slice(colon + 1).toUpperCase() === targetPortHex) {
      count += 1;
    }
  }
  return count;
}

export function summarizeSshJournalOutput(journalText, nowMs = Date.now(), previousSummary = null, port = 22) {
  const dayKey = getCalendarDayKey(nowMs);
  const sameDay = previousSummary?.dayKey === dayKey;
  const prevLastEventTsMs =
    typeof previousSummary?.lastEventTsMs === 'number' && Number.isFinite(previousSummary.lastEventTsMs)
      ? previousSummary.lastEventTsMs
      : null;
  const prevSeenKeys = new Set(Array.isArray(previousSummary?._seenKeys) ? previousSummary._seenKeys : []);

  let windowSessions = 0;
  let maxEventTsMs = prevLastEventTsMs ?? 0;
  const newestKeys = [];

  for (const rawLine of String(journalText ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !ACCEPTED_SSH_RE.test(line)) continue;

    // `journalctl -o short-unix` prefixes each line with `<unix_seconds.microseconds> <host> <unit>: <msg>`
    const match = /^(\d+(?:\.\d+)?)\s+(.+)$/.exec(line);
    if (!match) continue;
    const tsSec = Number(match[1]);
    if (!Number.isFinite(tsSec)) continue;
    const tsMs = Math.round(tsSec * 1000);
    if (tsMs > nowMs + 60_000) continue;

    const eventKey = `${tsMs}:${createHash('sha256').update(match[2]).digest('hex').slice(0, 16)}`;
    if (prevLastEventTsMs !== null) {
      if (tsMs < prevLastEventTsMs) continue;
      if (tsMs === prevLastEventTsMs && prevSeenKeys.has(eventKey)) continue;
    } else if (getCalendarDayKey(tsMs) !== dayKey) {
      continue;
    }

    if (prevSeenKeys.has(eventKey)) continue;

    windowSessions += 1;
    if (tsMs > maxEventTsMs) maxEventTsMs = tsMs;
    newestKeys.push(eventKey);
  }

  const prevTodaySessions = sameDay ? Math.max(0, Number(previousSummary?.todaySessions ?? 0)) : 0;
  const prevTotalSessions = Math.max(0, Number(previousSummary?.totalSessions ?? 0));
  const lastAcceptedMs = maxEventTsMs > 0 ? maxEventTsMs : null;

  return {
    version: 1,
    collectedAt: new Date(nowMs).toISOString(),
    port,
    dayKey,
    windowSessions,
    todaySessions: prevTodaySessions + windowSessions,
    totalSessions: prevTotalSessions + windowSessions,
    lastAcceptedAt:
      lastAcceptedMs !== null
        ? new Date(lastAcceptedMs).toISOString()
        : typeof previousSummary?.lastAcceptedAt === 'string'
          ? previousSummary.lastAcceptedAt
          : null,
    lastEventTsMs: lastAcceptedMs ?? prevLastEventTsMs,
    _seenKeys: [...Array.from(prevSeenKeys), ...newestKeys].slice(-MAX_SEEN_KEYS),
  };
}

export async function probeActiveSshConnections(port, deps = {}) {
  const execImpl = deps.execFile ?? execFileAsync;
  const readFileImpl = deps.readFile ?? fs.readFile;
  try {
    const { stdout } = await execImpl(
      'ss',
      ['-Htn', 'state', 'established', 'sport', '=', `:${port}`],
      { timeout: 4_000, maxBuffer: 512 * 1024 },
    );
    return parseSsEstablishedCount(stdout);
  } catch {
    let total = 0;
    for (const procFile of ['/proc/net/tcp', '/proc/net/tcp6']) {
      try {
        total += parseProcNetTcpEstablishedCount(await readFileImpl(procFile, 'utf8'), port);
      } catch {
        // Ignore missing IPv6 proc file
      }
    }
    return total;
  }
}

async function readPreviousSummary(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  const outputFile =
    process.env.INCEPT_SSH_SUMMARY_FILE ??
    (process.env.INCEPT_MONITOR_STATE_FILE
      ? path.join(path.dirname(process.env.INCEPT_MONITOR_STATE_FILE), 'ssh-sessions.json')
      : '');
  if (!outputFile) return;
  if (!path.isAbsolute(outputFile)) throw new Error('INCEPT_SSH_SUMMARY_FILE must be an absolute path.');

  const port = parseSshPort(process.env.INCEPT_SSH_PORT, 22);
  const nowMs = Date.now();
  const previousSummary = await readPreviousSummary(outputFile);

  const [activeConnections, journalText] = await Promise.all([
    probeActiveSshConnections(port),
    (async () => {
      const sinceEpoch =
        typeof previousSummary?.lastEventTsMs === 'number' && Number.isFinite(previousSummary.lastEventTsMs)
          ? Math.max(0, Math.floor((previousSummary.lastEventTsMs - 60_000) / 1000))
          : Math.floor((nowMs - 24 * 60 * 60_000) / 1000);
      try {
        const { stdout } = await execFileAsync(
          'journalctl',
          ['-u', 'ssh', '-u', 'sshd', '--since', `@${sinceEpoch}`, '--no-pager', '-o', 'short-unix'],
          { timeout: 6_000, maxBuffer: 8 * 1024 * 1024 },
        );
        return stdout;
      } catch {
        return '';
      }
    })(),
  ]);

  const summary = {
    ...summarizeSshJournalOutput(journalText, nowMs, previousSummary, port),
    activeConnections,
  };

  await fs.mkdir(path.dirname(outputFile), { recursive: true, mode: 0o700 });
  const tempFile = `${outputFile}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempFile, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
    await fs.rename(tempFile, outputFile);
  } finally {
    await fs.rm(tempFile, { force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(() => {
    console.error(JSON.stringify({ event: 'production_ssh_probe_failed' }));
    process.exitCode = 1;
  });
}
