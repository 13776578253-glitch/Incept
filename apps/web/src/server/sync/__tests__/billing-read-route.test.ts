// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(), viewer: vi.fn(), requireOwner: vi.fn(), discovery: vi.fn(), approve: vi.fn(),
  recent: vi.fn(), audit: vi.fn(), finish: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@incept/dashboard/adapters/billing', () => ({
  readPublishedBilling: mocks.read,
  pricingReleaseRoot: () => process.env.INCEPT_BILLING_PRICING_ROOT,
  readPricingDiscovery: mocks.discovery,
  approvePricingCandidate: mocks.approve,
  withPricingWriter: async (_root: string, execute: () => unknown) => execute(),
}));
vi.mock('@incept/db/agent', () => ({ requireSyncOwner: mocks.requireOwner, JobError: class extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
} }));
vi.mock('@/server/auth', () => ({ getCurrentViewer: mocks.viewer }));
vi.mock('@/server/auth/viewer', () => ({ getCurrentViewer: mocks.viewer }));
vi.mock('@incept/db/owner', () => ({
  OwnerAuthError: class extends Error { constructor(readonly status: number, readonly code: string) { super(code); } },
  requireRecentOwnerSession: mocks.recent, writeSecurityAudit: mocks.audit, finishSecurityAudit: mocks.finish,
}));

import { GET } from '@/app/api/dashboard/billing/route';
import { GET as readPricing, POST as confirmPricing } from '@/app/api/dashboard/billing/pricing/route';
import { JobError } from '@incept/db/agent';
import { OwnerAuthError } from '@incept/db/owner';

const request = (range = '30d') => new Request('https://fixture.invalid/api/dashboard/billing?range=' + range);
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('INCEPT_BILLING_READ_MODE', 'owner');
  vi.stubEnv('INCEPT_BILLING_PUBLICATION_FILE', '/fixture/publication.json');
  vi.stubEnv('INCEPT_SYNC_DATABASE_FILE', '/fixture/ledger.db');
  vi.stubEnv('INCEPT_BILLING_PRICING_ROOT', '/fixture/pricing');
  mocks.viewer.mockResolvedValue({ role: 'owner', sessionId: 'owner-fixture' });
  mocks.audit.mockResolvedValue({ id: 'audit-id' });
  mocks.finish.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

it('keeps the pilot disabled by default and rejects other roles before reading', async () => {
  vi.stubEnv('INCEPT_BILLING_READ_MODE', '');
  expect((await GET(request())).status).toBe(404);
  expect(mocks.viewer).not.toHaveBeenCalled();
  vi.stubEnv('INCEPT_BILLING_READ_MODE', 'owner');
  for (const role of ['pro', 'guest']) {
    mocks.viewer.mockResolvedValue({ role });
    expect((await GET(request())).status).toBe(403);
  }
  expect(mocks.read).not.toHaveBeenCalled();
});

it('serves the approved window only to Owner and keeps currency groups separate', async () => {
  const data = { range: '14d', estimatedCostUsd: '0.01', tokens: 4, estimatedTokens: 1,
    unpricedTokens: 2, excludedTokens: 1, recordedUnknownCurrency: 2 };
  mocks.read.mockResolvedValue(data);
  const response = await GET(request('14d'));
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual(data);
  expect(mocks.requireOwner).toHaveBeenCalledWith('owner-fixture');
  expect(mocks.read).toHaveBeenCalledWith('14d', '/fixture/ledger.db', '/fixture/publication.json');
});

it('returns an explicit error for invalid windows and unavailable publications', async () => {
  expect((await GET(request('2d'))).status).toBe(400);
  expect(mocks.read).not.toHaveBeenCalled();
  mocks.read.mockRejectedValue(Error('BILLING_PUBLICATION_STALE'));
  expect((await GET(request())).status).toBe(503);
});

it('rejects a revoked Owner session before reading the publication', async () => {
  mocks.requireOwner.mockRejectedValue(new JobError('FORBIDDEN', 403));
  expect((await GET(request())).status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
});

it('limits discovery reads to active Owner sessions and serves local candidates without caching', async () => {
  mocks.viewer.mockResolvedValueOnce({ role: 'pro' });
  expect((await readPricing()).status).toBe(403);
  mocks.requireOwner.mockRejectedValueOnce(new JobError('FORBIDDEN', 403));
  expect((await readPricing()).status).toBe(403);
  expect(mocks.discovery).not.toHaveBeenCalled();
  mocks.discovery.mockReturnValue({ candidates: [] });
  const response = await readPricing();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ candidates: [] });
});

it('requires a same-origin and recently verified Owner before recording a version-bound decision', async () => {
  const decision = { id: 'candidate-id', effectiveFrom: 1792886400000 };
  const submit = (origin: string, body: object = decision) => new Request('https://fixture.invalid/api/dashboard/billing/pricing', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  expect((await confirmPricing(submit('https://foreign.invalid'))).status).toBe(403);
  mocks.recent.mockRejectedValueOnce(new OwnerAuthError(428, 'reauthentication_required'));
  expect((await confirmPricing(submit('https://fixture.invalid'))).status).toBe(428);
  expect((await confirmPricing(submit('https://fixture.invalid', { url: 'https://foreign.invalid' }))).status).toBe(400);
  expect(mocks.approve).not.toHaveBeenCalled();

  mocks.requireOwner.mockResolvedValue('verified-owner');
  mocks.approve.mockImplementationOnce(() => { throw Error('PRICING_CANDIDATE_CHANGED'); });
  expect((await confirmPricing(submit('https://fixture.invalid'))).status).toBe(409);
  mocks.approve.mockReturnValueOnce({ status: 'queued' });
  expect((await confirmPricing(submit('https://fixture.invalid'))).status).toBe(202);
  expect(mocks.approve).toHaveBeenLastCalledWith('/fixture/pricing', decision.id, decision.effectiveFrom, 'verified-owner');
  expect(mocks.finish).toHaveBeenLastCalledWith('audit-id', 'success');
});
