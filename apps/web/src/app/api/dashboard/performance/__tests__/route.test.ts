// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ingestPerformance } from '@incept/dashboard/performance';

const mocks = vi.hoisted(() => ({
  getCurrentViewer: vi.fn(),
  requireSyncOwner: vi.fn(),
  startLocalPerformanceCollection: vi.fn(() => false),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth', () => ({ getCurrentViewer: mocks.getCurrentViewer }));
vi.mock('@incept/db/agent', () => ({
  requireSyncOwner: mocks.requireSyncOwner,
  JobError: class JobError extends Error {
    constructor(readonly code: string, readonly status = 403) {
      super(code);
    }
  },
}));
vi.mock('@incept/dashboard/performance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@incept/dashboard/performance')>();
  return { ...actual, startLocalPerformanceCollection: mocks.startLocalPerformanceCollection };
});

import { GET } from '../route';

let dir: string;
const prevDb = process.env.INCEPT_PERFORMANCE_DATABASE_FILE;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'perf-owner-key-'));
  process.env.INCEPT_PERFORMANCE_DATABASE_FILE = join(dir, 'perf.sqlite');
  mocks.getCurrentViewer.mockReset();
  mocks.requireSyncOwner.mockReset();
  mocks.startLocalPerformanceCollection.mockReset().mockReturnValue(false);
});

afterEach(() => {
  if (prevDb === undefined) delete process.env.INCEPT_PERFORMANCE_DATABASE_FILE;
  else process.env.INCEPT_PERFORMANCE_DATABASE_FILE = prevDb;
  rmSync(dir, { recursive: true, force: true });
});

it('Bug 1: reads performance snapshots using the authenticated ownerAccountId instead of hardcoded "owner"', async () => {
  const realOwnerId = 'owner-uuid-1234';
  ingestPerformance(
    [
      {
        key: 'a'.repeat(64),
        source: 'kimiCode',
        atMs: Date.UTC(2026, 11, 2, 12, 0, 0),
        modelId: 'kimi-k2.5',
        modelName: 'kimi-k2.5',
        provider: 'kimi',
        attribution: 'attempt-start',
        clock: 'client-monotonic',
        outputScope: 'total-output',
        ttft: { definition: 'kimi_client_send_first_part', value: 420 },
        tps: { definition: 'kimi_send_to_decode_end_effective', value: 65 },
      },
    ],
    'device-1',
    realOwnerId,
    process.env.INCEPT_PERFORMANCE_DATABASE_FILE,
  );

  mocks.getCurrentViewer.mockResolvedValue({ role: 'owner', sessionId: 'sess-1' });
  mocks.requireSyncOwner.mockResolvedValue(realOwnerId);

  const response = await GET(new Request('http://localhost/api/dashboard/performance?from=2026-12-01&to=2026-12-03'));
  expect(response.status).toBe(200);
  expect(mocks.requireSyncOwner).toHaveBeenCalledWith('sess-1');
  expect(mocks.startLocalPerformanceCollection).toHaveBeenCalledWith(realOwnerId);
  const body = (await response.json()) as { revision: number; samples?: number };
  expect(body.revision).toBe(1);
});
