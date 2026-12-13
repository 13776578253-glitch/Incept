import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  revalidatePathMock,
  hasSameOriginMock,
  getCurrentViewerMock,
  archiveDocsArticleLocaleMock,
  restoreDocsArticleLocaleMock,
  deleteDocsArticleLocaleMock,
  writeSecurityAuditMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  hasSameOriginMock: vi.fn(),
  getCurrentViewerMock: vi.fn(),
  archiveDocsArticleLocaleMock: vi.fn(),
  restoreDocsArticleLocaleMock: vi.fn(),
  deleteDocsArticleLocaleMock: vi.fn(),
  writeSecurityAuditMock: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock('@/server/auth', () => ({
  hasSameOrigin: hasSameOriginMock,
  getCurrentViewer: getCurrentViewerMock,
}));

vi.mock('@incept/db/docs', () => ({
  archiveDocsArticleLocale: archiveDocsArticleLocaleMock,
  restoreDocsArticleLocale: restoreDocsArticleLocaleMock,
  deleteDocsArticleLocale: deleteDocsArticleLocaleMock,
}));

vi.mock('@incept/db/owner', () => ({
  writeSecurityAudit: writeSecurityAuditMock,
}));

import { POST } from '../route';

function makePostRequest(body: unknown) {
  return new Request('http://localhost:3000/api/internal/docs/lifecycle', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  hasSameOriginMock.mockReturnValue(true);
  getCurrentViewerMock.mockResolvedValue({ role: 'owner', sessionId: 'sess-1' });
  writeSecurityAuditMock.mockResolvedValue({ id: 'audit-1' });
});

describe('POST /api/internal/docs/lifecycle', () => {
  it('rejects cross-origin requests with 403', async () => {
    hasSameOriginMock.mockReturnValue(false);
    const response = await POST(makePostRequest({ action: 'archive', locale: 'zh', slug: 'demo' }));
    expect(response.status).toBe(403);
  });

  it('rejects non-owner viewers with 401', async () => {
    getCurrentViewerMock.mockResolvedValue({ role: 'pro' });
    const response = await POST(makePostRequest({ action: 'archive', locale: 'zh', slug: 'demo' }));
    expect(response.status).toBe(401);
  });

  it('rejects invalid action, locale, or slug with 400', async () => {
    expect(
      (await POST(makePostRequest({ action: 'purge', locale: 'zh', slug: 'demo' }))).status,
    ).toBe(400);
    expect(
      (await POST(makePostRequest({ action: 'archive', locale: 'fr', slug: 'demo' }))).status,
    ).toBe(400);
    expect(
      (await POST(makePostRequest({ action: 'archive', locale: 'zh', slug: '   ' }))).status,
    ).toBe(400);
  });

  it('returns 404 when the target article locale does not exist', async () => {
    archiveDocsArticleLocaleMock.mockRejectedValue(
      new Error('No docs article locale was found for zh/missing.'),
    );
    const response = await POST(makePostRequest({ action: 'archive', locale: 'zh', slug: 'missing' }));
    expect(response.status).toBe(404);
    expect(writeSecurityAuditMock).not.toHaveBeenCalled();
  });

  it('archives an article locale, records security audit, and revalidates paths', async () => {
    const result = {
      documentId: 12,
      locale: 'zh',
      slug: 'design-patterns',
      title: '设计模式',
      previousStatus: 'published',
      archived: true,
      alreadyArchived: false,
    };
    archiveDocsArticleLocaleMock.mockResolvedValue(result);

    const response = await POST(
      makePostRequest({ action: 'archive', locale: 'zh', slug: 'design-patterns' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, action: 'archive', result });
    expect(archiveDocsArticleLocaleMock).toHaveBeenCalledWith({
      locale: 'zh',
      slug: 'design-patterns',
    });
    expect(writeSecurityAuditMock).toHaveBeenCalledWith(
      'docs.archive',
      'success',
      'zh/design-patterns',
      'sess-1',
    );
    expect(revalidatePathMock).toHaveBeenCalledWith('/zh/docs', 'layout');
    expect(revalidatePathMock).toHaveBeenCalledWith('/en/docs', 'layout');
    expect(revalidatePathMock).toHaveBeenCalledWith('/zh/settings');
    expect(revalidatePathMock).toHaveBeenCalledWith('/en/settings');
  });

  it('restores an archived article locale and records audit', async () => {
    const result = {
      documentId: 12,
      locale: 'zh',
      slug: 'design-patterns',
      title: '设计模式',
      previousStatus: 'archived',
      restored: true,
      alreadyPublished: false,
    };
    restoreDocsArticleLocaleMock.mockResolvedValue(result);

    const response = await POST(
      makePostRequest({ action: 'restore', locale: 'zh', slug: 'design-patterns' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, action: 'restore', result });
    expect(writeSecurityAuditMock).toHaveBeenCalledWith(
      'docs.restore',
      'success',
      'zh/design-patterns',
      'sess-1',
    );
  });

  it('permanently deletes an article locale and records audit', async () => {
    const result = {
      documentId: 12,
      locale: 'en',
      slug: 'old-note',
      title: 'Old note',
      previousStatus: 'archived',
      deleted: true,
      deletedParentDocument: true,
    };
    deleteDocsArticleLocaleMock.mockResolvedValue(result);

    const response = await POST(
      makePostRequest({ action: 'delete', locale: 'en', slug: 'old-note' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, action: 'delete', result });
    expect(writeSecurityAuditMock).toHaveBeenCalledWith(
      'docs.delete',
      'success',
      'en/old-note',
      'sess-1',
    );
  });
});
