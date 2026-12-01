import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { collectLocalPerformance } from '../../../packages/dashboard/src/performance/local';
import { isPerformanceObservation } from '../../../packages/dashboard/src/performance/types';
import type { PerformanceObservation } from '../../../packages/dashboard/src/performance/types';

type Options = {
  directory: string;
  home: string;
  endpoint: string;
  token: string;
  allowedSources: string[];
  paused: boolean;
};

const options = workerData as Options;
const db = new DatabaseSync(join(options.directory, 'performance-outbox.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS observations (
    identity TEXT PRIMARY KEY, source TEXT NOT NULL, observed_at INTEGER NOT NULL,
    payload TEXT NOT NULL, digest TEXT NOT NULL, acknowledged_digest TEXT
  );
  CREATE INDEX IF NOT EXISTS observations_pending ON observations(acknowledged_digest, observed_at);`);

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const abort = new AbortController();
let stopped = false;
let paused = options.paused;
let lastScan = 0;
let running = false;

function report(status: 'ready' | 'retrying') {
  const pending = Number(db.prepare(`SELECT COUNT(*) AS count FROM observations
    WHERE acknowledged_digest IS NULL OR acknowledged_digest<>digest`).get()?.count ?? 0);
  parentPort?.postMessage({ status, pending, at: new Date().toISOString() });
}

parentPort?.on('message', (message: unknown) => {
  if (message === 'stop') {
    stopped = true;
    abort.abort();
    if (!running) {
      clearInterval(timer);
      db.close();
      parentPort?.close();
    }
  } else if (message === 'pause') {
    paused = true;
  } else if (message === 'resume') {
    paused = false;
    void cycle();
  }
});

async function request(method: 'GET' | 'POST', body?: unknown) {
  const response = await fetch(new URL('/api/dashboard/performance/ingest', options.endpoint), {
    method,
    redirect: 'error',
    headers: {
      authorization: `Bearer ${options.token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok) throw new Error('PERFORMANCE_UPLOAD_FAILED');
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  if (contentLength > 4096) throw new Error('PERFORMANCE_RESPONSE_LIMIT');
  const text = await response.text();
  if (Buffer.byteLength(text) > 4096) throw new Error('PERFORMANCE_RESPONSE_LIMIT');
  return JSON.parse(text) as Record<string, unknown>;
}

function collect(allowedSources: Set<string>) {
  const rows = collectLocalPerformance(options.home);
  const upsert = db.prepare(`INSERT INTO observations(identity, source, observed_at, payload, digest)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(identity) DO UPDATE SET source=excluded.source, observed_at=excluded.observed_at,
      payload=excluded.payload, digest=excluded.digest
    WHERE observations.digest<>excluded.digest`);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const observation of rows) {
      if (!isPerformanceObservation(observation) || !allowedSources.has(observation.source)) continue;
      const payload = JSON.stringify(observation);
      upsert.run(`${observation.source}:${observation.key}`, observation.source, observation.atMs, payload, digest(payload));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function upload(allowedSources: Set<string>) {
  const sources = [...allowedSources];
  if (!sources.length) return;
  const mark = db.prepare('UPDATE observations SET acknowledged_digest=? WHERE identity=? AND digest=?');
  for (let page = 0; page < 6 && !stopped && !paused; page++) {
    // Alternate newest and oldest so historical backfill does not delay recent observations.
    const order = page % 2 === 0 ? 'DESC' : 'ASC';
    const rows = db.prepare(`SELECT identity, source, payload, digest FROM observations
      WHERE (acknowledged_digest IS NULL OR acknowledged_digest<>digest)
        AND source IN (${sources.map(() => '?').join(',')})
      ORDER BY observed_at ${order}, identity ${order} LIMIT 200`).all(...sources);
    const authorized = rows;
    if (!authorized.length) return;
    const observations = authorized.map(row => JSON.parse(String(row.payload)) as PerformanceObservation);
    const batchId = digest(JSON.stringify(observations));
    const receipt = await request('POST', { batchId, observations });
    if (receipt.batchId !== batchId || receipt.received !== observations.length) {
      throw new Error('PERFORMANCE_RECEIPT_MISMATCH');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of authorized) mark.run(String(row.digest), String(row.identity), String(row.digest));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

async function cycle() {
  if (running || stopped || paused) return;
  running = true;
  try {
    if (Date.now() - lastScan >= 300_000) {
      collect(new Set(options.allowedSources));
      lastScan = Date.now();
    }
    const capability = await request('GET');
    if (capability.enabled !== true || !Array.isArray(capability.allowedSources)) return;
    const allowedSources = new Set(capability.allowedSources.filter((source): source is string =>
      typeof source === 'string' && options.allowedSources.includes(source)));
    await upload(allowedSources);
    report('ready');
  } catch {
    // Samples stay in the independent outbox for the next attempt.
    if (!stopped) report('retrying');
  } finally {
    running = false;
    if (stopped) {
      clearInterval(timer);
      db.close();
      parentPort?.close();
    }
  }
}

const timer = setInterval(() => {
  if (stopped && !running) {
    clearInterval(timer);
    db.close();
    parentPort?.close();
  } else {
    void cycle();
  }
}, 30_000);
void cycle();
