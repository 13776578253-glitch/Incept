import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocsLibraryStats } from '../components/docs-library-stats';

const mocks = vi.hoisted(() => ({ locale: 'zh' as 'zh' | 'en' }));

vi.mock('next-intl', () => ({
  useLocale: () => mocks.locale,
  useTranslations: () => (key: string) => key,
}));

describe('DocsLibraryStats', () => {
  beforeEach(() => {
    mocks.locale = 'zh';
  });

  afterEach(() => {
    cleanup();
  });

  it('renders a slim monochrome proportional distribution bar and aligned legend in zh', () => {
    const { container } = render(
      <DocsLibraryStats
        stats={{
          totalArticles: 10,
          standaloneArticleCount: 4,
          collectionArticleCount: 6,
          collectionCount: 2,
          recentlyUpdatedCount: 3,
        }}
      />,
    );

    expect(screen.getByText('已发布内容占比')).toBeInTheDocument();
    expect(screen.getByText('共 10 篇 · 2 个合集')).toBeInTheDocument();

    const bar = screen.getByRole('img', {
      name: '已发布内容占比：独立 40%，合集 60%，近期更新 30%',
    });
    expect(bar).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();

    const standaloneSlice = container.querySelector('[data-distribution-segment="standalone"]');
    const seriesSlice = container.querySelector('[data-distribution-segment="series"]');
    expect(standaloneSlice).toHaveStyle({ width: '40%' });
    expect(seriesSlice).toHaveStyle({ width: '60%' });

    expect(screen.getByText('独立')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByText('合集')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByText('近期更新')).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
  });

  it('renders English copy and handles zero published articles cleanly', () => {
    mocks.locale = 'en';
    const { container } = render(
      <DocsLibraryStats
        stats={{
          totalArticles: 0,
          standaloneArticleCount: 0,
          collectionArticleCount: 0,
          collectionCount: 0,
          recentlyUpdatedCount: 0,
        }}
      />,
    );

    expect(screen.getByText('Published distribution')).toBeInTheDocument();
    expect(screen.getByText('0 total · 0 collections')).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Published distribution: Standalone 0%, Series 0%, Updated 0%',
      }),
    ).toBeInTheDocument();
    expect(container.querySelector('[data-distribution-segment="standalone"]')).toBeNull();
    expect(container.querySelector('[data-distribution-segment="series"]')).toBeNull();
  });
});
