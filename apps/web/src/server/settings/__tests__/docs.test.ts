import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  viewer: vi.fn(),
  stats: vi.fn(),
  entries: vi.fn(),
  curationEntries: vi.fn(),
  pendingDrafts: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth', () => ({ getCurrentViewer: mocks.viewer }));
vi.mock('@incept/db/docs', () => ({
  getDocsLibraryStats: mocks.stats,
  listDocsLibraryEntries: mocks.entries,
  listDocsHomeCurationEntries: mocks.curationEntries,
}));
vi.mock('../docs-drafts', () => ({
  listPendingDocsDrafts: mocks.pendingDrafts,
}));
import { loadDocsSettings } from '../docs';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.stats.mockResolvedValue({
    totalArticles: 0,
    standaloneArticleCount: 0,
    collectionArticleCount: 0,
    collectionCount: 0,
    recentlyUpdatedCount: 0,
  });
  mocks.entries.mockResolvedValue([]);
  mocks.curationEntries.mockResolvedValue([]);
  mocks.pendingDrafts.mockReturnValue([]);
});

it.each(['guest', 'pro'])('does not query or serialize document management data for %s', async (role) => {
  mocks.viewer.mockResolvedValue({ role });
  expect(await loadDocsSettings()).toBeNull();
  expect(mocks.stats).not.toHaveBeenCalled();
  expect(mocks.entries).not.toHaveBeenCalled();
  expect(mocks.curationEntries).not.toHaveBeenCalled();
  expect(mocks.pendingDrafts).not.toHaveBeenCalled();
});

it('loads the publishing overview including archived/unlisted rows and pending drafts for Owner', async () => {
  mocks.viewer.mockResolvedValue({ role: 'owner' });
  mocks.entries.mockResolvedValue([
    {
      documentId: 2,
      locale: 'zh',
      title: '归档文档',
      summary: '摘要文本',
      status: 'archived',
      slug: 'archived-doc',
      routeType: 'singleArticle',
      kind: 'article',
      layoutMode: 'contentOnly',
      accessRole: 'private',
      isListed: false,
      finalRoute: '/zh/docs/archived-doc',
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
      updatedAt: new Date('2026-10-02T00:00:00.000Z'),
    },
  ]);
  mocks.pendingDrafts.mockReturnValue([
    {
      id: '11111111-2222-3333-4444-555555555555',
      draftType: 'article',
      locale: 'zh',
      title: '待审草稿',
      slug: 'pending-demo',
      kind: 'article',
      routeType: 'singleArticle',
      articleCount: 1,
      errorCount: 0,
      warningCount: 0,
      replace: false,
      createdAt: '2026-12-13T00:00:00.000Z',
    },
  ]);

  const result = await loadDocsSettings();
  expect(result).toMatchObject({
    stats: { totalArticles: 0 },
    entries: [{ slug: 'archived-doc', status: 'archived', summary: '摘要文本', isListed: false }],
    curationEntries: [],
    pendingDrafts: [{ slug: 'pending-demo' }],
  });
  expect(mocks.stats).toHaveBeenCalledTimes(1);
  expect(mocks.entries).toHaveBeenCalledWith({ includeArchived: true, includeUnlisted: true });
  expect(mocks.curationEntries).toHaveBeenCalledTimes(1);
  expect(mocks.pendingDrafts).toHaveBeenCalledTimes(1);
});
