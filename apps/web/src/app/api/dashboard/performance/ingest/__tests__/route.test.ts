// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@incept/db/agent', () => ({
  AgentAuthError: class AgentAuthError extends Error {
    constructor(readonly status: number, readonly code: string) { super(code); }
  },
  authenticateAgent: auth,
}));

import { GET, POST } from '../route';

const identity = { deviceId: 'performance-test-device', ownerAccountId: 'owner', version: 1, allowedSources: ['zcode'] };
const sample = {
  key: 'a'.repeat(64), source: 'zcode', modelId: 'fixture-model', modelName: 'fixture-model',
  atMs: Date.UTC(2026, 10, 1), attribution: 'attempt-start', clock: 'client-wall',
  outputScope: 'source-output-unspecified',
  ttft: { definition: 'zcode_native_first_token', value: 300 },
};
let directory: string;

function request(observations: unknown[], batchId?: string) {
  const digest = batchId ?? createHash('sha256').update(JSON.stringify(observations)).digest('hex');
  return new Request('http://localhost/api/dashboard/performance/ingest', {
    method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
    body: JSON.stringify({ batchId: digest, observations }),
  });
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'incept-performance-route-'));
  vi.stubEnv('INCEPT_PERFORMANCE_DATABASE_FILE', join(directory, 'performance.sqlite'));
  vi.stubEnv('INCEPT_PERFORMANCE_DEVICES', identity.deviceId);
  auth.mockReset();
  auth.mockResolvedValue(identity);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

it('checks device authorization, validates batch digest and makes replay idempotent', async () => {
  const first = await POST(request([sample]));
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ received: 1, changed: 1 });
  const replay = await POST(request([sample]));
  expect(await replay.json()).toMatchObject({ received: 1, changed: 0 });

  const badDigest = await POST(request([sample], 'b'.repeat(64)));
  expect(badDigest.status).toBe(400);
  const disallowed = await POST(request([{ ...sample, source: 'kimiCode', ttft: { definition: 'kimi_client_send_first_part', value: 400 } }]));
  expect(disallowed.status).toBe(403);
  const unexpected = await POST(request([{ ...sample, prompt: 'private' }]));
  expect(unexpected.status).toBe(400);
});

it('requires device opt-in and rechecks authorization before writing', async () => {
  vi.stubEnv('INCEPT_PERFORMANCE_DEVICES', 'another-device');
  const capability = await GET(new Request('http://localhost/api/dashboard/performance/ingest', {
    headers: { authorization: 'Bearer fixture' },
  }));
  expect(capability.status).toBe(403);
  vi.stubEnv('INCEPT_PERFORMANCE_DEVICES', identity.deviceId);
  auth.mockResolvedValueOnce(identity).mockResolvedValueOnce({ ...identity, allowedSources: [] });
  expect((await POST(request([sample]))).status).toBe(403);
});
