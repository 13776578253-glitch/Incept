import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  checkDeviceIntegrity,
  checkSnapshotLag,
  checkSync504,
  computeCpuPercentDelta,
  computeNetworkTrafficSample,
  parseLinuxMeminfo,
  parseLinuxProcNetDev,
  parseLinuxProcStatCpu,
  parseSystemdServiceSpecs,
  parseSystemdShowOutput,
  runProductionChecks,
  writeOpsTelemetrySnapshot,
} from './production-monitor.mjs';
import {
  isEffectivePageVisit,
  summarizeCaddyAccessLogs,
  summarizeCaddySync504Logs,
} from './production-monitor-proxy-log.mjs';
import {
  parseProcNetTcpEstablishedCount,
  parseSsEstablishedCount,
  parseSshPort,
  summarizeSshJournalOutput,
} from './production-monitor-ssh.mjs';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'incept-monitor-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function createV4Ledger(dbFile, revision) {
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE IF NOT EXISTS sync_meta(id INTEGER PRIMARY KEY CHECK(id=1), schema_version INTEGER NOT NULL, data_revision INTEGER NOT NULL)');
  db.prepare('INSERT OR REPLACE INTO sync_meta(id, schema_version, data_revision) VALUES (1, 3, ?)').run(revision);
  db.close();
}

test('summarizeCaddySync504Logs counts only sync route 504s within window', () => {
  const nowMs = Date.parse('2026-11-28T08:00:00.000Z');
  const logs = [
    // Inside window, sync 504 -> counted
    JSON.stringify({ ts: (nowMs - 60_000) / 1000, status: 504, safe_uri: '/api/dashboard/sync/batches/abc/commit' }),
    // Inside window, sync 200 -> ignored
    JSON.stringify({ ts: (nowMs - 30_000) / 1000, status: 200, safe_uri: '/api/dashboard/sync/batches' }),
    // Inside window, non-sync 504 -> ignored
    JSON.stringify({ ts: (nowMs - 20_000) / 1000, status: 504, safe_uri: '/zh/dashboard' }),
    // Outside 15m window, sync 504 -> ignored
    JSON.stringify({ ts: (nowMs - 20 * 60_000) / 1000, status: 504, safe_uri: '/api/dashboard/sync/batches' }),
    'not-json-line',
  ].join('\n');

  const summary = summarizeCaddySync504Logs(logs, nowMs, 15);
  assert.equal(summary.version, 1);
  assert.equal(summary.sync504Count, 1);
  assert.equal(summary.last504At, new Date(nowMs - 60_000).toISOString());
});

test('checkSync504 passes when zero and fails when count hits threshold or summary is stale', async () => {
  await withTempDir(async dir => {
    const summaryFile = path.join(dir, 'sync-504.json');
    const nowMs = Date.parse('2026-11-28T08:00:00.000Z');

    await fs.writeFile(summaryFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 30_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 0,
      last504At: null,
    }));
    const ok = await checkSync504({ INCEPT_SYNC_504_SUMMARY_FILE: summaryFile }, nowMs);
    assert.equal(ok.sync504Count, 0);

    await fs.writeFile(summaryFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 30_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 1,
      last504At: new Date(nowMs - 45_000).toISOString(),
    }));
    await assert.rejects(() => checkSync504({ INCEPT_SYNC_504_SUMMARY_FILE: summaryFile }, nowMs), /sync 504/i);

    await fs.writeFile(summaryFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 20 * 60_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 0,
      last504At: null,
    }));
    await assert.rejects(() => checkSync504({ INCEPT_SYNC_504_SUMMARY_FILE: summaryFile }, nowMs), /stale/i);
  });
});

test('checkSnapshotLag allows brief rebuild grace period and alerts once lag exceeds threshold', async () => {
  await withTempDir(async dir => {
    const dbFile = path.join(dir, 'v4.db');
    const cacheFile = path.join(dir, 'snapshots.json');
    const stateFile = path.join(dir, 'state.json');
    createV4Ledger(dbFile, 4615);
    await fs.writeFile(cacheFile, JSON.stringify({ version: 1, sync: { revision: 4615 } }));

    const t0 = Date.parse('2026-11-28T08:00:00.000Z');
    const cfg = {
      INCEPT_SYNC_DATABASE_FILE: dbFile,
      INCEPT_DASHBOARD_CACHE_FILE: cacheFile,
      INCEPT_MONITOR_STATE_FILE: stateFile,
      INCEPT_SNAPSHOT_MAX_LAG_SECONDS: '300',
    };

    // Caught up
    const caughtUp = await checkSnapshotLag(cfg, t0);
    assert.equal(caughtUp.lagRevisions, 0);

    // Advance ledger to 4616 while snapshot stays at 4615; brief lag (t0 -> t0+60s) is tolerated
    createV4Ledger(dbFile, 4616);
    await fs.utimes(cacheFile, new Date(t0 - 10_000), new Date(t0 - 10_000));
    await fs.utimes(dbFile, new Date(t0), new Date(t0));
    const brief = await checkSnapshotLag(cfg, t0 + 60_000);
    assert.equal(brief.lagRevisions, 1);
    assert.equal(brief.lagSeconds, 60);

    // Still behind at t0 + 365s -> triggers snapshot_lag failure even if another commit bumps db mtime
    createV4Ledger(dbFile, 4617);
    await fs.utimes(dbFile, new Date(t0 + 360_000), new Date(t0 + 360_000));
    await assert.rejects(() => checkSnapshotLag(cfg, t0 + 365_000), /Snapshot lagging/i);

    // Catch up snapshot -> clears lag state
    await fs.writeFile(cacheFile, JSON.stringify({ version: 1, sync: { revision: 4617 } }));
    const recovered = await checkSnapshotLag(cfg, t0 + 400_000);
    assert.equal(recovered.lagRevisions, 0);
  });
});

test('runProductionChecks reports exact failing check for backup, sync_504, snapshot_lag, and ok metrics', async () => {
  await withTempDir(async dir => {
    const manifestFile = path.join(dir, 'manifest.json');
    const receiptFile = path.join(dir, 'receipt.json');
    const summaryFile = path.join(dir, 'sync-504.json');
    const dbFile = path.join(dir, 'v4.db');
    const cacheFile = path.join(dir, 'snapshots.json');
    const stateFile = path.join(dir, 'state.json');

    const nowMs = Date.parse('2026-11-28T08:00:00.000Z');
    await fs.writeFile(manifestFile, JSON.stringify({ version: 1, createdAt: new Date(nowMs - 60 * 60_000).toISOString() }));
    await fs.writeFile(receiptFile, JSON.stringify({
      version: 1,
      snapshotId: 'd5ef31712ac46e42459f6e358cbf171c',
      verifiedAt: new Date(nowMs - 30 * 60_000).toISOString(),
      backupCreatedAt: new Date(nowMs - 60 * 60_000).toISOString(),
    }));
    await fs.writeFile(summaryFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 10_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 0,
      last504At: null,
    }));
    createV4Ledger(dbFile, 4615);
    await fs.writeFile(cacheFile, JSON.stringify({ version: 1, sync: { revision: 4615 } }));

    const baseCfg = {
      INCEPT_HEALTH_URL: 'https://site.example/api/health/ready',
      INCEPT_DATA_DIR: dir,
      INCEPT_LAST_BACKUP_MANIFEST: manifestFile,
      INCEPT_LAST_OFFSITE_RECEIPT: receiptFile,
      INCEPT_MONITOR_STATE_FILE: stateFile,
      INCEPT_SYNC_504_SUMMARY_FILE: summaryFile,
      INCEPT_SYNC_DATABASE_FILE: dbFile,
      INCEPT_DASHBOARD_CACHE_FILE: cacheFile,
      INCEPT_SNAPSHOT_MAX_LAG_SECONDS: '300',
    };
    const deps = {
      nowMs,
      fetch: async () => new Response(JSON.stringify({ status: 'ready' }), { status: 200 }),
      statfs: async () => ({ blocks: 100, bavail: 50 }),
    };

    const ok = await runProductionChecks(baseCfg, deps);
    assert.equal(ok.healthy, true);
    assert.equal(ok.check, null);
    assert.equal(ok.metrics.diskFreePercent, 50);
    assert.equal(ok.metrics.sync504Count, 0);
    assert.equal(ok.metrics.snapshotLagRevisions, 0);

    // Trigger sync_504
    await fs.writeFile(summaryFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 10_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 2,
      last504At: new Date(nowMs - 20_000).toISOString(),
    }));
    const fail504 = await runProductionChecks(baseCfg, deps);
    assert.equal(fail504.healthy, false);
    assert.equal(fail504.check, 'sync_504');

    // Clear sync_504, trigger snapshot_lag via stale db mtime
    await fs.writeFile(summaryFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 10_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 0,
      last504At: null,
    }));
    createV4Ledger(dbFile, 4620);
    await fs.utimes(cacheFile, new Date(nowMs - 700_000), new Date(nowMs - 700_000));
    await fs.utimes(dbFile, new Date(nowMs - 400_000), new Date(nowMs - 400_000));
    const failLag = await runProductionChecks(baseCfg, deps);
    assert.equal(failLag.healthy, false);
    assert.equal(failLag.check, 'snapshot_lag');

    // Catch up snapshot and trigger collection_isolation via device integrity report
    await fs.writeFile(cacheFile, JSON.stringify({ version: 1, sync: { revision: 4620 } }));
    const integrityFile = path.join(dir, 'device-integrity.json');
    await fs.writeFile(integrityFile, JSON.stringify({
      version: 1,
      updatedAt: new Date(nowMs).toISOString(),
      devices: {
        'dev-1': { actionableSessions: 2, totalBlockedTokens: 88084618 },
      },
    }));
    const failIso = await runProductionChecks({ ...baseCfg, INCEPT_DEVICE_INTEGRITY_FILE: integrityFile }, deps);
    assert.equal(failIso.healthy, false);
    assert.equal(failIso.check, 'collection_isolation');

    await fs.writeFile(integrityFile, JSON.stringify({
      version: 1,
      updatedAt: new Date(nowMs).toISOString(),
      devices: {
        'dev-1': { actionableSessions: 0, totalBlockedTokens: 0 },
      },
    }));
    const cleanIso = await checkDeviceIntegrity({ INCEPT_DEVICE_INTEGRITY_FILE: integrityFile });
    assert.equal(cleanIso.totalBlockedTokens, 0);
  });
});

test('parseLinuxMeminfo, parseLinuxProcStatCpu, and computeCpuPercentDelta parse host stats', () => {
  const mem = parseLinuxMeminfo([
    'MemTotal:        2048000 kB',
    'MemFree:          400000 kB',
    'MemAvailable:    1024000 kB',
    'SwapTotal:       4096000 kB',
    'SwapFree:        4000000 kB',
  ].join('\n'));
  assert.equal(mem.memTotalBytes, 2048000 * 1024);
  assert.equal(mem.memAvailableBytes, 1024000 * 1024);
  assert.equal(mem.memUsedPercent, 50);
  assert.equal(mem.swapUsedBytes, 96000 * 1024);

  const c1 = parseLinuxProcStatCpu('cpu  100 0 100 800 0 0 0 0');
  const c2 = parseLinuxProcStatCpu('cpu  200 0 150 1150 0 0 0 0');
  // total delta = 500, idle delta = 350 -> busy = 150 -> 30.0%
  assert.equal(computeCpuPercentDelta(c1, c2), 30);
});

test('writeOpsTelemetrySnapshot writes unified snapshot and caps rolling history at 288 points', async () => {
  await withTempDir(async (dir) => {
    const dockerFile = path.join(dir, 'docker-containers.json');
    const telemetryFile = path.join(dir, 'ops', 'host-telemetry.json');
    const nowMs = Date.parse('2026-11-29T04:00:00.000Z');

    await fs.writeFile(dockerFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(nowMs - 30_000).toISOString(),
      containers: [
        { name: 'incept-app-1', role: 'app', state: 'running', health: 'healthy', restartCount: 0, oomKilled: false, cpuPercent: 3.2, memUsageBytes: 300e6, memLimitBytes: 960e6, memPercent: 31.2 },
        { name: 'incept-proxy-1', role: 'proxy', state: 'running', health: 'none', restartCount: 0, oomKilled: false, cpuPercent: 0.1, memUsageBytes: 24e6, memLimitBytes: 96e6, memPercent: 25.0 },
      ],
    }));

    // Seed 288 existing points to verify rolling cap stays at 288
    const priorHistory = Array.from({ length: 288 }, (_, idx) => ({
      ts: new Date(nowMs - (288 - idx) * 300_000).toISOString(),
      hostCpuPercent: 10,
      hostMemPercent: 40,
      hostDiskFreePercent: 25,
      containers: {},
    }));
    await fs.mkdir(path.dirname(telemetryFile), { recursive: true });
    await fs.writeFile(telemetryFile, JSON.stringify({ version: 1, collectedAt: priorHistory.at(-1).ts, history: priorHistory }));

    const snapshot = await writeOpsTelemetrySnapshot(
      {
        INCEPT_DATA_DIR: dir,
        INCEPT_DOCKER_SUMMARY_FILE: dockerFile,
        INCEPT_OPS_TELEMETRY_FILE: telemetryFile,
      },
      { healthy: true, check: null },
      {
        nowMs,
        statfs: async () => ({ blocks: 1000, bavail: 250, bsize: 4096 }),
      },
    );

    assert.equal(snapshot.version, 1);
    assert.equal(snapshot.containersStatus, 'ok');
    assert.equal(snapshot.containers.length, 2);
    assert.equal(snapshot.history.length, 288);
    assert.equal(snapshot.history.at(-1).ts, new Date(nowMs).toISOString());
    assert.equal(snapshot.history.at(-1).containers.app.cpu, 3.2);

    const diskContent = JSON.parse(await fs.readFile(telemetryFile, 'utf8'));
    assert.equal(diskContent.history.length, 288);
  });
});

test('parseLinuxProcNetDev, computeNetworkTrafficSample, and systemd parsers handle traffic and NapCat', () => {
  const procNet = [
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
    '    lo: 100000 100 0 0 0 0 0 0 100000 100 0 0 0 0 0 0',
    'docker0: 50000 50 0 0 0 0 0 0 50000 50 0 0 0 0 0 0',
    '  eth0: 500000000 1000 0 0 0 0 0 0 250000000 900 0 0 0 0 0 0',
  ].join('\n');

  const parsed = parseLinuxProcNetDev(procNet);
  assert.equal(parsed.iface, 'eth0');
  assert.equal(parsed.rxBytes, 500_000_000);
  assert.equal(parsed.txBytes, 250_000_000);

  const t1 = Date.parse('2026-11-29T04:00:00.000Z');
  const first = computeNetworkTrafficSample({ current: parsed, previousCounters: null, previousTotals: null, nowMs: t1, monthlyQuotaGb: 1000 });
  assert.equal(first.network.rxMbps, null);
  assert.equal(first.network.monthlyQuotaBytes, 1000 * 1024 ** 3);

  // 100s later: +12.5 MB rx (1.0 Mbps), +6.25 MB tx (0.5 Mbps)
  const t2 = t1 + 100_000;
  const second = computeNetworkTrafficSample({
    current: { iface: 'eth0', rxBytes: 512_500_000, txBytes: 256_250_000 },
    previousCounters: first.nextCounters,
    previousTotals: first.network,
    nowMs: t2,
    monthlyQuotaGb: 1000,
  });
  assert.equal(second.network.rxMbps, 1);
  assert.equal(second.network.txMbps, 0.5);
  assert.equal(second.network.todayRxBytes, 12_500_000);
  assert.equal(second.network.monthTxBytes, 6_250_000);

  const specs = parseSystemdServiceSpecs('NapCat=napcat.service');
  assert.deepEqual(specs, [{ label: 'NapCat', unit: 'napcat.service' }]);
  assert.throws(() => parseSystemdServiceSpecs('bad=a;rm'), /Invalid systemd service/i);

  const svc = parseSystemdShowOutput('NapCat', 'napcat.service', 'ActiveState=active\nSubState=running\nMemoryCurrent=134217728\nNRestarts=1\n');
  assert.equal(svc.state, 'running');
  assert.equal(svc.memUsageBytes, 134217728);
  assert.equal(svc.restartCount, 1);
});

test('summarizeCaddyAccessLogs counts effective PV/UV, filters noise, deduplicates across windows, and strips IPs', async () => {
  const t1 = Date.parse('2026-11-29T04:00:00.000Z');
  const validPage = (offsetSec, uri, ip, id, status = 200, method = 'GET') =>
    JSON.stringify({
      ts: (t1 - offsetSec * 1000) / 1000,
      status,
      safe_uri: uri,
      request_id: id,
      request: { method, client_ip: ip },
    });

  // Noise checks
  assert.equal(isEffectivePageVisit({ status: 200, safe_uri: '/_next/static/chunk.js', request: { method: 'GET' } }), false);
  assert.equal(isEffectivePageVisit({ status: 200, safe_uri: '/api/health/ready', request: { method: 'GET' } }), false);
  assert.equal(isEffectivePageVisit({ status: 200, safe_uri: '/api/operations/status', request: { method: 'GET' } }), false);
  assert.equal(isEffectivePageVisit({ status: 200, safe_uri: '/favicon.ico', request: { method: 'GET' } }), false);
  assert.equal(isEffectivePageVisit({ status: 404, safe_uri: '/wp-login.php', request: { method: 'GET' } }), false);
  assert.equal(isEffectivePageVisit({ status: 308, safe_uri: '/zh/dashboard', request: { method: 'GET' } }), false);
  assert.equal(isEffectivePageVisit({ status: 200, safe_uri: '/zh/dashboard', request: { method: 'POST' } }), false);
  assert.equal(isEffectivePageVisit({ status: 200, safe_uri: '/zh/dashboard', request: { method: 'GET' } }), true);

  const logsRun1 = [
    validPage(120, '/zh/docs', '203.0.113.10', 'req-1'),
    validPage(90, '/zh/roadmap', '203.0.113.10', 'req-2'), // same IP -> +1 PV, +0 UV
    validPage(60, '/zh/dashboard', '198.51.100.5:54321', 'req-3'), // second IP -> +1 PV, +1 UV
    validPage(45, '/_next/static/app.js', '198.51.100.5', 'req-static'),
    validPage(30, '/api/operations/status', '198.51.100.5', 'req-ops'),
    validPage(20, '/admin.php', '192.0.2.99', 'req-404', 404),
  ].join('\n');

  const first = summarizeCaddyAccessLogs(logsRun1, t1, null, 5);
  assert.equal(first.windowPv, 3);
  assert.equal(first.windowUv, 2);
  assert.equal(first.todayPv, 3);
  assert.equal(first.todayUv, 2);
  assert.equal(first.totalPv, 3);
  assert.equal(first.totalUv, 2);

  // Run 2 five minutes later includes overlapping logs from Run 1 + 2 new visits (1 returning IP, 1 new IP)
  const t2 = t1 + 5 * 60_000;
  const logsRun2 = [
    logsRun1,
    JSON.stringify({ ts: (t2 - 60_000) / 1000, status: 200, safe_uri: '/zh/about', request_id: 'req-4', request: { method: 'GET', client_ip: '203.0.113.10' } }),
    JSON.stringify({ ts: (t2 - 30_000) / 1000, status: 200, safe_uri: '/en/docs', request_id: 'req-5', request: { method: 'GET', client_ip: '198.51.100.77' } }),
  ].join('\n');

  const second = summarizeCaddyAccessLogs(logsRun2, t2, first, 5);
  assert.equal(second.windowPv, 2);
  assert.equal(second.windowUv, 2);
  assert.equal(second.todayPv, 5);
  assert.equal(second.todayUv, 3);
  assert.equal(second.totalPv, 5);
  assert.equal(second.totalUv, 3);
});

test('SSH probe parses port, active TCP connections, accepted sessions, and ignores failed logins', async () => {
  assert.equal(parseSshPort(undefined, 22), 22);
  assert.equal(parseSshPort('2222', 22), 2222);
  assert.throws(() => parseSshPort('70000', 22), /Invalid INCEPT_SSH_PORT/);

  const ssOut = [
    'ESTAB 0 0 10.0.0.2:22 198.51.100.1:51120',
    'ESTAB 0 0 10.0.0.2:22 198.51.100.1:51121',
  ].join('\n');
  assert.equal(parseSsEstablishedCount(ssOut), 2);

  // /proc/net/tcp: port 22 = 0x0016, state 01 = ESTABLISHED, 0A = LISTEN
  const procTcp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1234',
    '   1: 0200000A:0016 016433C6:C7B0 01 00000000:00000000 00:00000000 00000000     0        0 5678',
    '   2: 0200000A:01BB 016433C6:C7B1 01 00000000:00000000 00:00000000 00000000     0        0 5679',
  ].join('\n');
  assert.equal(parseProcNetTcpEstablishedCount(procTcp, 22), 1);

  const t1 = Date.parse('2026-11-29T04:00:00.000Z');
  const journal = [
    `${((t1 - 120_000) / 1000).toFixed(6)} vps sshd[101]: Failed password for invalid user root from 192.0.2.5 port 44444 ssh2`,
    `${((t1 - 90_000) / 1000).toFixed(6)} vps sshd[102]: Connection closed by authenticating user root 192.0.2.5 port 44445 [preauth]`,
    `${((t1 - 60_000) / 1000).toFixed(6)} vps sshd[103]: Accepted publickey for incept from 198.51.100.1 port 51120 ssh2: ED25519 SHA256:abc`,
    `${((t1 - 30_000) / 1000).toFixed(6)} vps sshd[104]: Accepted password for incept from 198.51.100.1 port 51121 ssh2`,
  ].join('\n');

  const first = summarizeSshJournalOutput(journal, t1, null, 22);
  assert.equal(first.windowSessions, 2);
  assert.equal(first.todaySessions, 2);
  assert.equal(first.totalSessions, 2);
  assert.equal(first.port, 22);
  assert.equal(first.lastAcceptedAt, new Date(t1 - 30_000).toISOString());

  // Re-running with same log lines does not double-count
  const second = summarizeSshJournalOutput(journal, t1 + 300_000, first, 22);
  assert.equal(second.windowSessions, 0);
  assert.equal(second.todaySessions, 2);
  assert.equal(second.totalSessions, 2);

  // Verify writeOpsTelemetrySnapshot persists sanitized access & ssh stats without raw hashes/keys
  await withTempDir(async (dir) => {
    const proxyFile = path.join(dir, 'sync-proxy-504.json');
    const sshFile = path.join(dir, 'ssh-sessions.json');
    const telemetryFile = path.join(dir, 'ops', 'host-telemetry.json');
    await fs.writeFile(proxyFile, JSON.stringify({
      version: 1,
      collectedAt: new Date(t1 - 10_000).toISOString(),
      windowMinutes: 15,
      sync504Count: 0,
      last504At: null,
      access: {
        dayKey: '2026-11-29',
        windowPv: 4,
        windowUv: 2,
        todayPv: 18,
        todayUv: 7,
        totalPv: 1240,
        totalUv: 310,
        _todayUvHashes: ['secret-hash-must-not-leak'],
      },
    }));
    await fs.writeFile(sshFile, JSON.stringify({
      ...first,
      activeConnections: 1,
    }));

    const snap = await writeOpsTelemetrySnapshot(
      {
        INCEPT_DATA_DIR: dir,
        INCEPT_SYNC_504_SUMMARY_FILE: proxyFile,
        INCEPT_SSH_SUMMARY_FILE: sshFile,
        INCEPT_OPS_TELEMETRY_FILE: telemetryFile,
      },
      { healthy: true, check: null },
      { nowMs: t1, statfs: async () => ({ blocks: 1000, bavail: 300, bsize: 4096 }) },
    );

    assert.equal(snap.access.todayPv, 18);
    assert.equal(snap.access.todayUv, 7);
    assert.equal(snap.access.totalPv, 1240);
    assert.equal('_todayUvHashes' in snap.access, false);
    assert.equal(snap.ssh.port, 22);
    assert.equal(snap.ssh.activeConnections, 1);
    assert.equal(snap.ssh.todaySessions, 2);
    assert.equal('_seenKeys' in snap.ssh, false);
    assert.equal(snap.history.at(-1).sitePv, 4);
    assert.equal(snap.history.at(-1).siteUv, 2);
    assert.equal(snap.history.at(-1).sshActive, 1);
    assert.equal(snap.history.at(-1).sshSessions, 2);
  });
});
