import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getCurrentViewerMock, buildOpsStatusResponseMock } = vi.hoisted(() => ({
  getCurrentViewerMock: vi.fn(),
  buildOpsStatusResponseMock: vi.fn(),
}));

vi.mock('@/server/auth', () => ({
  getCurrentViewer: getCurrentViewerMock,
}));

vi.mock('@/server/auth/dev-owner', () => ({
  readDevAutoOwnerToken: () => null,
}));

vi.mock('@/server/operations/status', () => ({
  buildOpsStatusResponse: buildOpsStatusResponseMock,
}));

import { GET } from '../route';

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentViewerMock.mockResolvedValue({ role: 'guest' });
});

describe('GET /api/operations/status', () => {
  it('rejects invalid view parameter with 400', async () => {
    const res = await GET(new Request('http://localhost:3003/api/operations/status?view=invalid'));
    expect(res.status).toBe(400);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('forwards viewer role and view with no-store and Vary Cookie headers', async () => {
    getCurrentViewerMock.mockResolvedValue({ role: 'pro' });
    buildOpsStatusResponseMock.mockResolvedValue({
      view: 'popover',
      tier: 'pro',
      overallStatus: 'healthy',
      uptimeSeconds: 1200,
      checkedAt: '2026-11-29T04:00:00.000Z',
    });

    const res = await GET(new Request('http://localhost:3003/api/operations/status?view=popover'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Vary')).toBe('Cookie');
    expect(buildOpsStatusResponseMock).toHaveBeenCalledWith({ role: 'pro', view: 'popover' });
  });
});
