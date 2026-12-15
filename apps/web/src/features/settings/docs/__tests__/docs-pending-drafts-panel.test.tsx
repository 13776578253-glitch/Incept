import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocsPendingDraftsPanel } from '../components/docs-pending-drafts-panel';
import type { DocsPendingDraftModel } from '../types';

vi.mock('next-intl', () => ({
  useLocale: () => 'zh',
}));

vi.mock('@/components/layouts/navigation-link', () => ({
  NavigationLink: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const sampleDrafts: DocsPendingDraftModel[] = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    draftType: 'collectionDirectory',
    locale: 'zh',
    title: 'NLP 文本分类系统学习笔记',
    slug: 'nlp-text-classification',
    kind: 'article',
    routeType: 'collectionArticle',
    articleCount: 7,
    errorCount: 0,
    warningCount: 0,
    replace: true,
    createdAt: '2026-12-14T03:00:00Z',
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    draftType: 'article',
    locale: 'en',
    title: 'Design Patterns Overview',
    slug: 'design-patterns-overview',
    kind: 'article',
    routeType: 'singleArticle',
    articleCount: 1,
    errorCount: 0,
    warningCount: 0,
    replace: false,
    createdAt: '2026-12-14T02:00:00Z',
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DocsPendingDraftsPanel', () => {
  it('requires two-step confirmation for discard-all and invokes DELETE /api/internal/docs/drafts', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, discardedCount: 2 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const onDiscarded = vi.fn();
    const onDiscardedAll = vi.fn();

    render(
      <DocsPendingDraftsPanel
        drafts={sampleDrafts}
        onDiscarded={onDiscarded}
        onDiscardedAll={onDiscardedAll}
      />,
    );

    const clearButton = screen.getByRole('button', { name: '全部废弃' });
    fireEvent.click(clearButton);

    const confirmButton = screen.getByRole('button', { name: '确认清空' });
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();

    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/internal/docs/drafts', { method: 'DELETE' });
      expect(onDiscardedAll).toHaveBeenCalledTimes(1);
    });
    expect(onDiscarded).not.toHaveBeenCalled();
  });
});
