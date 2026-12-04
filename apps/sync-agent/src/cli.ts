import { join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  AgentHttp,
  AgentState,
  SyncEngine,
  buildCandidate,
  captureHome,
  reconcileHeads,
  resumeHeld,
  resumeReviewed,
  scopeKey,
  validateEndpoint,
  workerCollector,
  type Config,
} from './engine';
import { SYNC_LIMITS, hash } from '@incept/dashboard/sync/wire';
import { atomicJson, loadToken, protectDirectory, readConfig, storeToken } from './credentials';
import { acquireInstance, isRunning } from './lifecycle';
import { RemoteLink } from './remote';
import { publishStatus } from './snapshot';
import { verifyLineage } from './verify-lineage';
import { version } from '../package.json';

const argv = process.argv.slice(2);
const command = argv[0];

function option(key: string): string | undefined {
  const index = argv.indexOf(`--${key}`);
  return index < 0 ? undefined : argv[index + 1];
}

function parseSinceOption(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const parsed = Date.parse(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error('INVALID_SINCE_TIMESTAMP');
  }
  return new Date(parsed).toISOString();
}

const directory = resolve(option('state') ?? join(process.env.LOCALAPPDATA ?? homedir(), 'Incept', 'sync-agent'));
const output = (value: unknown) => console.log(JSON.stringify(value));

function log(code: string): void {
  const file = join(directory, 'agent.log');
  try {
    if (existsSync(file) && statSync(file).size > 512 * 1024) {
      for (let i = 2; i >= 0; i--) {
        const from = i ? `${file}.${i}` : file;
        if (existsSync(from)) renameSync(from, `${file}.${i + 1}`);
      }
    }
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), code })}\n`, { mode: 0o600 });
  } catch {
    // Ignore local log rotation errors.
  }
}

async function stdinToken(): Promise<string> {
  let value = '';
  for await (const chunk of process.stdin) {
    value += chunk.toString();
    if (value.length > 256) throw new Error('TOKEN_INPUT_LIMIT');
  }
  return value.trim();
}

async function withInstanceLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const lock = await acquireInstance(dir);
  lock.unref();
  try {
    return await fn();
  } finally {
    await new Promise<void>(resolveClose => lock.close(() => resolveClose()));
  }
}

async function main(): Promise<void> {
  if (command === 'version') {
    output({ version, node: process.version });
    return;
  }

  if (command === 'status') {
    if (!existsSync(join(directory, 'config.json'))) {
      output({ configured: false, running: false, paused: false });
      return;
    }
    const running = await isRunning(directory);
    if (!existsSync(join(directory, 'state.db'))) {
      output({ configured: true, running, paused: false, remoteOnline: false, outbox: [], confirmedScopes: 0, receiptCount: 0 });
      return;
    }
    const state = new AgentState(directory, { readOnly: true });
    try {
      output({
        configured: true,
        ...state.status(),
        running,
        paused: state.get('paused') === true,
        remoteOnline: running && state.get('remoteOnline') === true,
      });
    } finally {
      state.close();
    }
    return;
  }

  if (command === 'pause' || command === 'resume') {
    if (!existsSync(join(directory, 'config.json'))) throw new Error('AGENT_NOT_CONFIGURED');
    const state = new AgentState(directory, { allowMigration: false });
    try {
      const paused = command === 'pause';
      state.set('paused', paused);
      publishStatus(state, await isRunning(directory), true);
      output({ paused });
    } finally {
      state.close();
    }
    return;
  }

  if (command === 'performance-enable' || command === 'performance-disable') {
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    const config = readConfig<Config>(directory);
    config.performance = command === 'performance-enable';
    atomicJson(join(directory, 'config.json'), config);
    output({ performance: config.performance });
    return;
  }

  if (command === 'quarantine-status') {
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    await withInstanceLock(directory, async () => {
      const state = new AgentState(directory, { allowMigration: true });
      try {
        output({ isolations: state.sessionIsolations() });
      } finally {
        state.close();
      }
    });
    return;
  }

  if (command === 'recover-session') {
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    const source = option('source');
    const sessionId = option('session');
    const afterTimestampMs = Date.parse(option('after') ?? '');
    if (source !== 'codex' || !sessionId || !Number.isSafeInteger(afterTimestampMs) || afterTimestampMs <= 0) {
      throw new Error('RECOVERY_SESSION_AND_ANCHOR_REQUIRED');
    }
    const config = readConfig<Config>(directory);
    if (!config.allowedSources.includes(source)) throw new Error('SOURCE_NOT_AUTHORIZED');
    await withInstanceLock(directory, async () => {
      const state = new AgentState(directory, { allowMigration: true });
      try {
        const problems = state
          .sessionIsolations()
          .filter(item => item.active && item.source === source && item.sessionId === sessionId);
        const validOpening = problems.length > 0 && problems.every(
          item =>
            (item.reason === 'OPENING_PREFIX_MISSING' || item.reason === 'OPENING_USAGE_UNCERTAIN')
            && item.recoveryAfterTimestampMs !== undefined
            && afterTimestampMs >= item.recoveryAfterTimestampMs,
        );
        if (!validOpening) throw new Error('RECOVERY_ANCHOR_NOT_VERIFIED');

        const parent = state.tail(scopeKey(source, sessionId))?.parent;
        if (parent && !parent.proofs.every(proof => proof.recoveryAfterTimestampMs === afterTimestampMs)) {
          throw new Error('EXISTING_LINEAGE_RECOVERY_REQUIRES_REVIEW');
        }
        state.set('recoveryRanges', [
          ...state.recoveryRanges().filter(item => item.source !== source || item.sessionId !== sessionId),
          { source, sessionId, afterTimestampMs },
        ]);
        output({ recoveryConfigured: true, source, sessionId, afterTimestampMs, historicalGapRetained: true });
      } finally {
        state.close();
      }
    });
    return;
  }

  if (command === 'resume-reviewed') {
    if (!argv.includes('--confirm-reviewed')) throw new Error('OWNER_REVIEW_CONFIRMATION_REQUIRED');
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    const batch = option('batch');
    if (!batch || !/^[a-zA-Z0-9_-]{1,128}$/.test(batch)) throw new Error('BATCH_REQUIRED');
    await withInstanceLock(directory, async () => {
      const state = new AgentState(directory, { allowMigration: true });
      const config = readConfig<Config>(directory);
      try {
        const http = new AgentHttp(config.endpoint, loadToken(directory), { allowLoopbackHttp: config.allowLoopbackHttp });
        output(await resumeReviewed(state, http, batch));
      } finally {
        state.close();
      }
    });
    return;
  }

  if (command === 'resume-held') {
    if (!argv.includes('--confirm-reviewed')) throw new Error('OWNER_REVIEW_CONFIRMATION_REQUIRED');
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    const batch = option('batch');
    if (!batch || !/^[a-zA-Z0-9_-]{1,128}$/.test(batch)) throw new Error('BATCH_REQUIRED');
    await withInstanceLock(directory, async () => {
      const state = new AgentState(directory, { allowMigration: true });
      const config = readConfig<Config>(directory);
      try {
        const http = new AgentHttp(config.endpoint, loadToken(directory), { allowLoopbackHttp: config.allowLoopbackHttp });
        output(await resumeHeld(state, http, config, batch, { collector: workerCollector(directory) }));
      } finally {
        state.close();
      }
    });
    return;
  }

  if (command === 'reconcile-heads') {
    if (!argv.includes('--confirm-reviewed')) throw new Error('OWNER_REVIEW_CONFIRMATION_REQUIRED');
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    await withInstanceLock(directory, async () => {
      const state = new AgentState(directory, { allowMigration: true });
      const config = readConfig<Config>(directory);
      try {
        const http = new AgentHttp(config.endpoint, loadToken(directory), { allowLoopbackHttp: config.allowLoopbackHttp });
        output(await reconcileHeads(state, http, { session: option('session') }));
      } finally {
        state.close();
      }
    });
    return;
  }

  if (command === 'export-review') {
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    const batch = option('batch');
    if (!batch || !/^[a-zA-Z0-9_-]{1,128}$/.test(batch)) throw new Error('BATCH_REQUIRED');
    await withInstanceLock(directory, async () => {
      const state = new AgentState(directory, { allowMigration: true });
      try {
        const row = state.db.prepare("SELECT header_json FROM outbox WHERE batch=? AND state='review'").get(batch);
        if (!row) throw new Error('REVIEW_BATCH_REQUIRED');
        const header = JSON.parse(String(row.header_json));
        const records = [];
        if (header.manifest.recordCount > SYNC_LIMITS.largeBatchRecords) throw new Error('REVIEW_EXPORT_LIMIT');
        for (let offset = 0; offset < header.manifest.recordCount;) {
          const page = state.page(batch, offset);
          if (!page.length) throw new Error('REVIEW_RECORDS_MISSING');
          records.push(...page);
          offset += page.length;
        }
        atomicJson(join(directory, `review-${batch}.json`), { header, records });
        output({ exported: true, manifest: header.manifest.manifestHash });
      } finally {
        state.close();
      }
    });
    return;
  }

  if (command === 'export-rebase') {
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');
    const config = readConfig<Config>(directory);
    const source = option('source') as Config['allowedSources'][number] | undefined;
    const sessions = (option('sessions') ?? option('session') ?? '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean);
    if (!source || !sessions.length || !config.allowedSources.includes(source)) {
      throw new Error('REBASE_SCOPE_REQUIRED');
    }
    const singleOut = option('out') ? resolve(option('out')!) : undefined;
    if (singleOut && sessions.length !== 1) throw new Error('SINGLE_REBASE_OUTPUT_ONLY');

    const snapshot = mkdtempSync(join(tmpdir(), 'incept-rebase-'));
    try {
      const result = await captureHome(config.home, snapshot, [source], [], { sessionIds: sessions });
      const exported = [];
      for (const sessionId of sessions) {
        const capture = result.captures.find(item => item.source === source && item.sessionId === sessionId);
        if (!capture) throw new Error(`REBASE_SOURCE_UNAVAILABLE:${sessionId}`);
        const scope = {
          deviceId: config.deviceId,
          source: capture.source,
          sessionId: capture.sessionId,
          originId: hash(['incept-origin/1', capture.source, capture.sessionId]),
        };
        const candidate = buildCandidate(capture, scope, undefined, randomUUID());
        if (!candidate.records.length) throw new Error(`REBASE_SOURCE_EMPTY:${sessionId}`);
        const outPath = singleOut ?? join(directory, `rebase-${source}-${hash([source, sessionId]).slice(0, 12)}.json`);
        atomicJson(outPath, {
          exportedAt: new Date().toISOString(),
          source: capture.source,
          sessionId: capture.sessionId,
          header: candidate.header,
          records: candidate.records,
          issues: result.issues,
        });
        exported.push({
          sessionId,
          path: outPath,
          records: candidate.records.length,
          manifest: candidate.header.manifest.manifestHash,
          commitment: candidate.header.manifest.ranges.map(range => range.commitment ?? null),
        });
      }
      output({ exported: exported.length, files: exported });
    } finally {
      rmSync(snapshot, { recursive: true, force: true });
    }
    return;
  }

  if (command === 'sync-now' || command === 'stop') {
    if (!(await isRunning(directory))) throw new Error('AGENT_NOT_RUNNING');
    const state = new AgentState(directory, { allowMigration: false });
    try {
      const id = randomUUID();
      state.db
        .prepare("INSERT INTO commands VALUES(?, ?, 'pending', ?)")
        .run(id, command === 'stop' ? 'stop' : 'sync', Date.now());
      output({ requestId: id, queued: true });
    } finally {
      state.close();
    }
    return;
  }

  if (command === 'bind') {
    if (!argv.includes('--token-stdin')) throw new Error('USE_BIND_POWERSHELL_OR_TOKEN_STDIN');
    const allowLoopbackHttp = argv.includes('--allow-loopback-http');
    const endpoint = validateEndpoint(option('endpoint') ?? '', allowLoopbackHttp);
    const home = resolve(option('home') ?? homedir());
    const since = parseSinceOption(option('since'));
    const token = await stdinToken();
    if (!/^isync_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('INVALID_DEVICE_TOKEN');

    const identity = await new AgentHttp(endpoint, token, { allowLoopbackHttp }).request('/agent');
    if (typeof identity.deviceId !== 'string' || !Array.isArray(identity.allowedSources)) {
      throw new Error('INVALID_DEVICE_IDENTITY');
    }

    const old = existsSync(join(directory, 'config.json')) ? readConfig<Config>(directory) : undefined;
    if (old && (old.deviceId !== identity.deviceId || old.endpoint !== endpoint || old.home !== home)) {
      throw new Error('BINDING_CHANGE_REQUIRES_NEW_STATE');
    }

    protectDirectory(directory);
    storeToken(directory, token);
    const config: Config = {
      version: 1,
      endpoint,
      home,
      deviceId: identity.deviceId,
      allowedSources: identity.allowedSources,
      ...(allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    };
    if (argv.includes('--remote')) config.remote = true;
    if (argv.includes('--performance') || old?.performance) config.performance = true;
    if (since ?? old?.since) config.since = since ?? old?.since;
    if (argv.includes('--independent-requests') || old?.independentRequests) {
      config.independentRequests = true;
      config.independentRequestsFrom = old?.independentRequestsFrom ?? new Date().toISOString();
    }

    atomicJson(join(directory, 'config.json'), config);
    if (!(await isRunning(directory))) {
      await withInstanceLock(directory, async () => {
        const state = new AgentState(directory, { allowMigration: true });
        state.close();
      });
    }
    output({
      bound: true,
      deviceId: config.deviceId,
      allowedSources: config.allowedSources,
      remote: !!config.remote,
      ...(config.since ? { since: config.since } : {}),
    });
    return;
  }

  if (command === 'supervise') {
    let stopped = false;
    let attempt = 0;
    const stopSupervisor = () => {
      stopped = true;
      try {
        const state = new AgentState(directory, { allowMigration: false });
        try {
          state.db.prepare("INSERT INTO commands VALUES(?, ?, 'pending', ?)").run(randomUUID(), 'stop', Date.now());
        } finally {
          state.close();
        }
      } catch {
        // Ignore shutdown signal race.
      }
    };
    process.once('SIGTERM', stopSupervisor);
    process.once('SIGINT', stopSupervisor);

    while (!stopped) {
      const start = Date.now();
      const code = await new Promise<number>(resolveExit => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'daemon', '--state', directory], {
          windowsHide: true,
          stdio: 'ignore',
          env: { ...process.env, INCEPT_AGENT_SUPERVISOR_PID: String(process.pid) },
        });
        child.once('exit', exitCode => resolveExit(exitCode ?? 1));
        child.once('error', () => resolveExit(1));
      });
      if (code === 0) break;
      attempt = Date.now() - start > 300_000 ? 0 : attempt + 1;
      await new Promise(resolveWait => setTimeout(resolveWait, Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6))));
    }
    return;
  }

  if (command === 'verify-lineage') {
    const snapshot = option('snapshot');
    if (!snapshot) throw new Error('REMOTE_SNAPSHOT_REQUIRED');
    if (argv.includes('--online') === argv.includes('--snapshot-only')) throw new Error('VERIFICATION_MODE_REQUIRED');
    if (await isRunning(directory)) throw new Error('STOP_AGENT_FOR_MAINTENANCE');

    const config = readConfig<Config>(directory);
    const lock = await acquireInstance(directory);
    lock.unref();
    try {
      const db = new DatabaseSync(join(directory, 'state.db'), { readOnly: true });
      try {
        db.exec('BEGIN');
        const http = argv.includes('--snapshot-only')
          ? undefined
          : new AgentHttp(config.endpoint, loadToken(directory), { allowLoopbackHttp: config.allowLoopbackHttp });
        const result = await verifyLineage(
          db,
          JSON.parse(readFileSync(resolve(snapshot), 'utf8')),
          config,
          http ? (path, method, body) => http.request(path, method, body) : undefined,
        );
        output(result);
        if (!result.passed) process.exitCode = 2;
        return;
      } finally {
        db.close();
      }
    } finally {
      await new Promise<void>(resolveClose => lock.close(() => resolveClose()));
    }
  }

  if (command !== 'run-once' && command !== 'daemon' && command !== 'flush') {
    throw new Error('COMMAND_REQUIRED');
  }

  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 24 || minor < 15) throw new Error('NODE_24_15_REQUIRED');

  const sinceOverride = parseSinceOption(option('since'));
  protectDirectory(directory);
  const lock = await acquireInstance(directory);
  lock.unref();
  const state = new AgentState(directory);
  let config = readConfig<Config>(directory);
  if (sinceOverride) {
    config = { ...config, since: sinceOverride };
  }

  const abort = new AbortController();
  // Only our own disposable local snapshots are removed. Source HOME is read-only.
  for (const item of readdirSync(directory)) {
    if (/^capture-[a-f0-9-]{36}$/.test(item)) {
      rmSync(join(directory, item), { recursive: true, force: true });
    }
  }

  const token = loadToken(directory);
  const http = new AgentHttp(config.endpoint, token, {
    allowLoopbackHttp: config.allowLoopbackHttp,
    signal: abort.signal,
  });

  // Owner may widen/narrow sources without rotating the device token.
  try {
    const identity = await http.request<{ deviceId: string; allowedSources: string[] }>('/agent');
    if (
      identity.deviceId === config.deviceId
      && Array.isArray(identity.allowedSources)
      && JSON.stringify([...identity.allowedSources].sort()) !== JSON.stringify([...config.allowedSources].sort())
    ) {
      config = { ...config, allowedSources: identity.allowedSources as Config['allowedSources'] };
      atomicJson(join(directory, 'config.json'), config);
    }
  } catch {
    // Keep the last verified local policy while offline.
  }

  const engine = new SyncEngine(state, config, http);
  let remote: RemoteLink | undefined;
  let performanceWorker: Worker | undefined;
  let performancePaused: boolean | undefined;
  let nextPerformanceRestart = 0;
  let timer: NodeJS.Timeout | undefined;
  let job: Promise<unknown> | undefined;
  let stopping = false;
  let next = 0;

  const stop = () => {
    stopping = true;
    remote?.stop();
    performanceWorker?.postMessage('stop');
    abort.abort();
    if (timer) clearInterval(timer);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  state.db.exec("UPDATE commands SET state='pending' WHERE state='running'");

  const tick = () => {
    const parentPid = Number(process.env.INCEPT_AGENT_SUPERVISOR_PID);
    if (Number.isSafeInteger(parentPid) && parentPid > 0) {
      try {
        process.kill(parentPid, 0);
      } catch {
        stop();
        return;
      }
    }

    state.set('heartbeat', { pid: process.pid, at: Date.now(), rssBytes: process.memoryUsage().rss, cpu: process.cpuUsage() });
    publishStatus(state);

    const commands = state.db.prepare("SELECT id, kind FROM commands WHERE state='pending'").all();
    if (commands.some(item => item.kind === 'stop')) {
      state.db.prepare("UPDATE commands SET state='done' WHERE kind='stop'").run();
      stop();
      return;
    }

    const paused = state.get<boolean>('paused') === true;
    if (config.performance && !performanceWorker && !stopping && Date.now() >= nextPerformanceRestart) {
      try {
        const worker = new Worker(fileURLToPath(new URL('./performance-worker.mjs', import.meta.url)), {
          workerData: {
            directory,
            home: config.home,
            endpoint: config.endpoint,
            token,
            allowedSources: config.allowedSources,
            paused,
          },
          resourceLimits: { maxOldGenerationSizeMb: 1024 },
        });
        performanceWorker = worker;
        performancePaused = paused;
        worker.on('message', (status: unknown) => {
          state.set('performanceStatus', status);
        });
        worker.on('error', () => {
          log('PERFORMANCE_WORKER_FAILED');
        });
        worker.on('exit', () => {
          if (performanceWorker === worker) performanceWorker = undefined;
          nextPerformanceRestart = Date.now() + 30_000;
        });
      } catch {
        nextPerformanceRestart = Date.now() + 30_000;
        log('PERFORMANCE_WORKER_FAILED');
      }
    }

    if (performanceWorker && performancePaused !== paused) {
      performancePaused = paused;
      performanceWorker.postMessage(paused ? 'pause' : 'resume');
    }

    if (job || stopping) return;
    if (paused && !commands.some(item => item.kind === 'sync')) return;
    void remote?.discover();

    const dueCycle = Date.now() >= next || commands.length > 0 || Boolean(remote?.hasPending());
    if (!dueCycle) {
      if (state.pending().length) {
        log('FLUSHING_PENDING');
        job = engine
          .flush(abort.signal)
          .then(() => {
            log('FLUSH_FINISHED');
          })
          .catch(() => {
            state.set('lastErrorCode', 'CYCLE_FAILED');
            state.set('lastErrorAt', new Date().toISOString());
            log('CYCLE_FAILED');
          })
          .finally(() => {
            job = undefined;
          });
      }
      return;
    }

    state.db.prepare("DELETE FROM commands WHERE state IN ('done','failed') AND at<?").run(Date.now() - 86_400_000);
    state.db.prepare("UPDATE commands SET state='running' WHERE state='pending' AND kind='sync'").run();
    next = Date.now() + 300_000;
    log('COLLECTING');

    job = (remote?.hasPending() ? remote.execute(() => engine.run(abort.signal)) : engine.run(abort.signal))
      .then(() => {
        log('CYCLE_FINISHED');
        state.db.prepare("UPDATE commands SET state='done' WHERE state='running'").run();
        const retryableErrors = [
          'NETWORK_UNAVAILABLE',
          'UPSTREAM_TIMEOUT',
          'UPSTREAM_UNAVAILABLE',
          'RATE_LIMITED',
          'QUEUE_FULL',
          'BACKEND_UNAVAILABLE',
        ];
        const hasRetryablePending =
          retryableErrors.includes(String(state.get('lastErrorCode') ?? ''))
          || !!state.db.prepare("SELECT 1 FROM outbox WHERE state='pending' LIMIT 1").get();
        if (hasRetryablePending) {
          log('PENDING_RETRY_SCHEDULED');
        }
      })
      .catch(() => {
        state.set('lastErrorCode', 'CYCLE_FAILED');
        state.set('lastErrorAt', new Date().toISOString());
        log('CYCLE_FAILED');
        state.db.prepare("UPDATE commands SET state='failed' WHERE state='running'").run();
      })
      .finally(() => {
        job = undefined;
      });
  };

  try {
    if (command === 'flush') {
      const result = await engine.flush(abort.signal);
      output(result);
      // Exit 2 strictly for active unresolved outbox states (never terminal 'superseded' rows).
      if (state.hasActiveOutbox()) process.exitCode = 2;
    } else if (command === 'run-once') {
      const result = await engine.run(abort.signal);
      output(result);
      const sourceFailed = result && typeof result === 'object' && 'outcome' in result && result.outcome === 'source_failed';
      if (sourceFailed || state.hasActiveOutbox()) process.exitCode = 2;
    } else {
      if (config.remote) {
        remote = new RemoteLink(state, config, http, token, () => {
          next = 0;
        });
        remote.start();
      }
      timer = setInterval(tick, 1000);
      tick();
      while (!stopping) {
        await new Promise(resolveWait => setTimeout(resolveWait, 100));
      }
      await job;
    }
  } finally {
    remote?.stop();
    if (timer) clearInterval(timer);
    await job;
    if (performanceWorker) {
      performanceWorker.postMessage('stop');
      await performanceWorker.terminate();
    }
    state.set('heartbeat', null);
    publishStatus(state, false, true);
    state.close();
    await new Promise<void>(resolveClose => lock.close(() => resolveClose()));
  }
}

main().catch(error => {
  const code = typeof error?.message === 'string' && /^[A-Z][A-Z0-9_]{0,80}$/.test(error.message)
    ? error.message
    : 'AGENT_COMMAND_FAILED';
  if (process.env.INCEPT_CAPTURE_DEBUG) console.error(error);
  if (command === 'daemon') log(code);
  output({ error: code });
  process.exitCode = code === 'ALREADY_RUNNING' && command !== 'verify-lineage' ? 0 : 1;
});
