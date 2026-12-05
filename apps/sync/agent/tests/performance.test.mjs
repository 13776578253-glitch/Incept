import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';

async function until(check, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for performance worker');
}

test('performance outbox retains offline samples, retries and acknowledges them exactly once', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'incept-performance-test-'));
  const home = join(directory, 'home');
  const sourceDir = join(home, '.zcode', 'cli', 'db');
  mkdirSync(sourceDir, { recursive: true });
  const sourceDb = new DatabaseSync(join(sourceDir, 'db.sqlite'));
  const start = Date.now() - 5_000;
  sourceDb.exec(`CREATE TABLE model_usage (status TEXT, started_at INTEGER, completed_at INTEGER,
    duration_ms INTEGER, output_tokens INTEGER, first_token_at INTEGER, time_to_first_token_ms INTEGER,
    logical_request_id TEXT, attempt_index INTEGER, model_id TEXT, provider_id TEXT, variant TEXT)`);
  sourceDb.prepare('INSERT INTO model_usage VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('completed', start, start + 2_000, 2_000, 80, start + 500, 500, 'request-a', 0, 'fixture-model', 'provider', 'high');
  sourceDb.close();

  let available = false;
  const requests = [];
  const received = [];
  const server = createServer(async (request, response) => {
    requests.push(request.method);
    assert.equal(request.url, '/api/dashboard/performance/ingest');
    assert.equal(request.headers.authorization, 'Bearer fixture-token');
    if (!available) { response.writeHead(503).end('{}'); return; }
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET') {
      response.end(JSON.stringify({ enabled: true, allowedSources: ['zcode'] }));
      return;
    }
    let body = '';
    for await (const part of request) body += part;
    const batch = JSON.parse(body);
    received.push(batch);
    response.end(JSON.stringify({ batchId: batch.batchId, received: batch.observations.length }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  const options = { directory, home, endpoint, token: 'fixture-token', allowedSources: ['zcode'], paused: false };
  let worker;
  const outbox = () => {
    try {
      const db = new DatabaseSync(join(directory, 'performance-outbox.db'), { readOnly: true });
      try { return db.prepare('SELECT * FROM observations').all(); } finally { db.close(); }
    } catch { return []; }
  };
  try {
    worker = new Worker(new URL('../dist/performance-worker.mjs', import.meta.url), { workerData: options });
    await until(() => outbox().length === 1);
    assert.equal(outbox()[0].acknowledged_digest, null);
    await worker.terminate();

    available = true;
    worker = new Worker(new URL('../dist/performance-worker.mjs', import.meta.url), { workerData: options });
    try {
      await until(() => outbox()[0]?.acknowledged_digest === outbox()[0]?.digest && received.length === 1);
    } catch (error) {
      throw new Error(`retry failed: requests=${JSON.stringify(requests)} received=${received.length} pending=${outbox().length}`, { cause: error });
    }
    assert.equal(received[0].observations.length, 1);
    assert.equal(received[0].observations[0].source, 'zcode');
    await worker.terminate();

    worker = new Worker(new URL('../dist/performance-worker.mjs', import.meta.url), { workerData: options });
    await until(() => outbox()[0]?.acknowledged_digest === outbox()[0]?.digest);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(received.length, 1);
  } finally {
    await worker?.terminate();
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
