import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  revalidatePathMock,
  hasSameOriginMock,
  getCurrentViewerMock,
  listPendingDocsDraftsMock,
  discardPendingDocsDraftMock,
  writeSecurityAuditMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  hasSameOriginMock: vi.fn(),
  getCurrentViewerMock: vi.fn(),
  listPendingDocsDraftsMock: vi.fn(),
  discardPendingDocsDraftMock: vi.fn(),
  writeSecurityAuditMock: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock('@/server/auth', () => ({
  hasSameOrigin: hasSameOriginMock,
  getCurrentViewer: getCurrentViewerMock,
}));

vi.mock('@/server/settings/docs-drafts', () => ({
  isValidDocsDraftId: (value: string) => /^[a-f0-9-]{36}$/i.test(value),
  listPendingDocsDrafts: listPendingDocsDraftsMock,
  discardPendingDocsDraft: discardPendingDocsDraftMock,
}));

vi.mock('@incept/db/owner', () => ({
  writeSecurityAudit: writeSecurityAuditMock,
}));

import { GET } from '../route';
import { DELETE } from '../[draftId]/route';

const VALID_UUID = '11111111-2222-3333-4444-555555555555';

beforeEach(() => {
  vi.clearAllMocks();
  hasSameOriginMock.mockReturnValue(true);
  getCurrentViewerMock.mockResolvedValue({ role: 'owner', sessionId: 'sess-owner' });
  listPendingDocsDraftsMock.mockReturnValue([]);
  discardPendingDocsDraftMock.mockReturnValue(true);
  writeSecurityAuditMock.mockResolvedValue({ id: 'audit-1' });
});

describe('GET /api/internal/docs/drafts', () => {
  it('rejects non-owner viewers with 401', async () => {
    getCurrentViewerMock.mockResolvedValue({ role: 'guest' });
    const response = await GET();
    expect(response.status).toBe(401);
    expect(listPendingDocsDraftsMock).not.toHaveBeenCalled();
  });

  it('returns pending draft summaries for owner', async () => {
    const drafts = [
      {
        id: VALID_UUID,
        draftType: 'article',
        locale: 'zh',
        title: '草稿文章',
        slug: 'draft-demo',
        kind: 'article',
        routeType: 'singleArticle',
        articleCount: 1,
        errorCount: 0,
        warningCount: 0,
        replace: false,
        createdAt: '2026-12-13T00:00:00.000Z',
      },
    ];
    listPendingDocsDraftsMock.mockReturnValue(drafts);

    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, drafts });
  });
});

describe('DELETE /api/internal/docs/drafts/[draftId]', () => {
  function makeDeleteRequest(draftId: string) {
    return new Request(`http://localhost:3000/api/internal/docs/drafts/${draftId}`, {
      method: 'DELETE',
      headers: { origin: 'http://localhost:3000' },
    });
  }

  it('rejects cross-origin requests with 403', async () => {
    hasSameOriginMock.mockReturnValue(false);
    const response = await DELETE(makeDeleteRequest(VALID_UUID), {
      params: Promise.resolve({ draftId: VALID_UUID }),
    });
    expect(response.status).toBe(403);
  });

  it('rejects non-owner viewers with 401', async () => {
    getCurrentViewerMock.mockResolvedValue({ role: 'pro' });
    const response = await DELETE(makeDeleteRequest(VALID_UUID), {
      params: Promise.resolve({ draftId: VALID_UUID }),
    });
    expect(response.status).toBe(401);
  });

  it('rejects path traversal and non-UUID draft identifiers with 400', async () => {
    const response = await DELETE(makeDeleteRequest('../secret'), {
      params: Promise.resolve({ draftId: '../secret' }),
    });
    expect(response.status).toBe(400);
    expect(discardPendingDocsDraftMock).not.toHaveBeenCalled();
  });

  it('returns 404 when the draft does not exist', async () => {
    discardPendingDocsDraftMock.mockReturnValue(false);
    const response = await DELETE(makeDeleteRequest(VALID_UUID), {
      params: Promise.resolve({ draftId: VALID_UUID }),
    });
    expect(response.status).toBe(404);
    expect(writeSecurityAuditMock).not.toHaveBeenCalled();
  });

  it('discards a pending draft, records audit, and revalidates settings', async () => {
    const response = await DELETE(makeDeleteRequest(VALID_UUID), {
      params: Promise.resolve({ draftId: VALID_UUID }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, draftId: VALID_UUID });
    expect(discardPendingDocsDraftMock).toHaveBeenCalledWith(VALID_UUID);
    expect(writeSecurityAuditMock).toHaveBeenCalledWith(
      'docs.draft.discard',
      'success',
      VALID_UUID,
      'sess-owner',
    );
    expect(revalidatePathMock).toHaveBeenCalledWith('/zh/settings');
    expect(revalidatePathMock).toHaveBeenCalledWith('/en/settings');
  });
});
