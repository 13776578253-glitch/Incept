import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getCurrentViewerMock,
  hasSameOriginMock,
  collectOpsOverviewMock,
  readQuotaResetsMock,
  createQuotaResetMock,
  updateQuotaResetMock,
  deleteQuotaResetMock,
} = vi.hoisted(() => ({
  getCurrentViewerMock: vi.fn(),
  hasSameOriginMock: vi.fn(),
  collectOpsOverviewMock: vi.fn(),
  readQuotaResetsMock: vi.fn(),
  createQuotaResetMock: vi.fn(),
  updateQuotaResetMock: vi.fn(),
  deleteQuotaResetMock: vi.fn(),
}));

vi.mock('@/server/auth', () => ({
  getCurrentViewer: getCurrentViewerMock,
  hasSameOrigin: hasSameOriginMock,
}));

vi.mock('@/server/operations/overview', () => ({
  collectOpsOverview: collectOpsOverviewMock,
}));

vi.mock('@/server/operations/quota-resets', async () => {
  class QuotaResetValidationError extends Error {
    constructor(
      readonly code: string,
      readonly status = 400,
    ) {
      super(code);
    }
  }
  return {
    QuotaResetValidationError,
    readQuotaResets: readQuotaResetsMock,
    createQuotaReset: createQuotaResetMock,
    updateQuotaReset: updateQuotaResetMock,
    deleteQuotaReset: deleteQuotaResetMock,
  };
});

import { GET as getOverview } from '../overview/route';
import { GET as getQuotaResets, POST as postQuotaReset } from '../quota-resets/route';
import { DELETE as deleteQuotaResetRoute, PATCH as patchQuotaReset } from '../quota-resets/[id]/route';

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentViewerMock.mockResolvedValue({ role: 'owner', sessionId: 'sess-1' });
  hasSameOriginMock.mockReturnValue(true);
});

describe('operations API routes', () => {
  it('blocks non-owner access to overview and quota-resets GET', async () => {
    getCurrentViewerMock.mockResolvedValue({ role: 'pro' });
    const overviewRes = await getOverview();
    expect(overviewRes.status).toBe(403);
    expect(overviewRes.headers.get('Cache-Control')).toBe('no-store');

    const quotaRes = await getQuotaResets();
    expect(quotaRes.status).toBe(403);
  });

  it('returns overview payload for owner', async () => {
    collectOpsOverviewMock.mockResolvedValue({ overallStatus: 'healthy', alerts: [] });
    const res = await getOverview();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ overallStatus: 'healthy', alerts: [] });
  });

  it('rejects cross-origin POST/PATCH/DELETE with 403', async () => {
    hasSameOriginMock.mockReturnValue(false);

    const postRes = await postQuotaReset(
      new Request('http://localhost:3003/api/internal/operations/quota-resets', {
        method: 'POST',
        body: JSON.stringify({ provider: 'Codex' }),
      }),
    );
    expect(postRes.status).toBe(403);

    const patchRes = await patchQuotaReset(
      new Request('http://localhost:3003/api/internal/operations/quota-resets/abc', {
        method: 'PATCH',
        body: JSON.stringify({ note: 'x' }),
      }),
      { params: Promise.resolve({ id: 'abc' }) },
    );
    expect(patchRes.status).toBe(403);

    const delRes = await deleteQuotaResetRoute(
      new Request('http://localhost:3003/api/internal/operations/quota-resets/abc', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: 'abc' }) },
    );
    expect(delRes.status).toBe(403);
  });

  it('creates, updates, and deletes quota reset records for owner', async () => {
    createQuotaResetMock.mockResolvedValue({
      record: { id: 'rec-1', provider: 'Claude Code' },
      store: { version: 1, updatedAt: '2026-11-28T12:00:00.000Z', records: [{ id: 'rec-1', provider: 'Claude Code' }] },
    });

    const created = await postQuotaReset(
      new Request('http://localhost:3003/api/internal/operations/quota-resets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3003' },
        body: JSON.stringify({
          provider: 'Claude Code',
          cycle: 'rolling_5h',
          kind: 'reset',
          resetAt: '2026-11-28T12:00:00.000Z',
        }),
      }),
    );
    expect(created.status).toBe(201);

    updateQuotaResetMock.mockResolvedValue({
      record: { id: 'rec-1', provider: 'Claude Code', note: 'edited' },
      store: { version: 1, updatedAt: '2026-11-28T12:05:00.000Z', records: [] },
    });
    const patched = await patchQuotaReset(
      new Request('http://localhost:3003/api/internal/operations/quota-resets/rec-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3003' },
        body: JSON.stringify({ note: 'edited' }),
      }),
      { params: Promise.resolve({ id: 'rec-1' }) },
    );
    expect(patched.status).toBe(200);

    deleteQuotaResetMock.mockResolvedValue({
      deletedId: 'rec-1',
      store: { version: 1, updatedAt: '2026-11-28T12:10:00.000Z', records: [] },
    });
    const deleted = await deleteQuotaResetRoute(
      new Request('http://localhost:3003/api/internal/operations/quota-resets/rec-1', {
        method: 'DELETE',
        headers: { origin: 'http://localhost:3003' },
      }),
      { params: Promise.resolve({ id: 'rec-1' }) },
    );
    expect(deleted.status).toBe(200);
  });
});
