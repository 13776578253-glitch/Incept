import { useLocale, useTranslations } from 'next-intl';
import type { DocsLibraryStatsModel } from '../types';

type DocsLibraryStatsProps = {
  stats: DocsLibraryStatsModel;
};

type StatItemProps = {
  label: string;
  value: number;
  description: string;
};

function StatItem({
  label,
  value,
  description,
}: StatItemProps) {
  return (
    <article className="min-w-0 sm:px-3.5 sm:first:pl-0 sm:last:pr-0">
      <p className="truncate text-[length:var(--text-2xs)] font-medium text-[var(--color-text-muted)]">
        {label}
      </p>
      <p className="mt-1 text-[length:var(--text-xl)] font-semibold leading-none tracking-tight text-[var(--color-text)] tabular-nums">
        {value}
      </p>
      <p title={description} className="mt-1 line-clamp-2 text-[length:var(--text-2xs)] leading-4 text-[var(--color-text-soft)]">
        {description}
      </p>
    </article>
  );
}

export function DocsLibraryStats({
  stats,
}: DocsLibraryStatsProps) {
  const t = useTranslations('docs.library.stats');
  const locale = useLocale();
  const isZh = locale === 'zh';
  const total = Math.max(stats.totalArticles, 0);
  const standaloneCount = Math.max(stats.standaloneArticleCount, 0);
  const seriesCount = Math.max(stats.collectionArticleCount, 0);
  const recentCount = Math.max(stats.recentlyUpdatedCount, 0);
  const toPercent = (count: number) => (total > 0 ? Math.round((count / total) * 100) : 0);

  const standalonePercent = toPercent(standaloneCount);
  const seriesPercent = toPercent(seriesCount);
  const recentPercent = toPercent(recentCount);
  const standaloneWidth = total > 0 ? Math.min(100, (standaloneCount / total) * 100) : 0;
  const seriesWidth = total > 0 ? Math.min(100 - standaloneWidth, (seriesCount / total) * 100) : 0;

  const standaloneLabel = isZh ? '独立' : 'Standalone';
  const seriesLabel = isZh ? '合集' : 'Series';
  const recentLabel = isZh ? '近期更新' : 'Updated';
  const distributionAriaLabel = isZh
    ? `已发布内容占比：${standaloneLabel} ${standalonePercent}%，${seriesLabel} ${seriesPercent}%，${recentLabel} ${recentPercent}%`
    : `Published distribution: ${standaloneLabel} ${standalonePercent}%, ${seriesLabel} ${seriesPercent}%, ${recentLabel} ${recentPercent}%`;

  return (
    <section id="docs-overview" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
          {isZh ? '全库概览' : 'Overview'}
        </h3>
        <span className="text-[length:var(--text-xs)] text-[var(--color-text-soft)]">
          {isZh ? '文档与合集分布统计' : 'Published content & collection distribution'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-y-4 border-y border-[var(--color-border-faint)] py-3.5 sm:grid-cols-5 sm:gap-y-0 sm:divide-x sm:divide-[var(--color-border-faint)]">
        <StatItem
          label={t('total.label')}
          value={stats.totalArticles}
          description={t('total.description')}
        />
        <StatItem
          label={t('standalone.label')}
          value={stats.standaloneArticleCount}
          description={t('standalone.description')}
        />
        <StatItem
          label={t('collectionArticles.label')}
          value={stats.collectionArticleCount}
          description={t('collectionArticles.description')}
        />
        <StatItem
          label={t('collections.label')}
          value={stats.collectionCount}
          description={t('collections.description')}
        />
        <StatItem
          label={t('recentlyUpdated.label')}
          value={stats.recentlyUpdatedCount}
          description={t('recentlyUpdated.description')}
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]">
            {isZh ? '已发布内容占比' : 'Published distribution'}
          </span>
          <span className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--color-text-soft)]">
            {isZh
              ? `共 ${stats.totalArticles} 篇 · ${stats.collectionCount} 个合集`
              : `${stats.totalArticles} total · ${stats.collectionCount} collections`}
          </span>
        </div>

        <div
          role="img"
          aria-label={distributionAriaLabel}
          className="flex h-2 w-full gap-1 overflow-hidden rounded-full bg-[var(--color-row-bg)]"
        >
          {standaloneWidth > 0 ? (
            <span
              data-distribution-segment="standalone"
              className="h-full rounded-full bg-[var(--color-accent)] transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${standaloneWidth}%` }}
            />
          ) : null}
          {seriesWidth > 0 ? (
            <span
              data-distribution-segment="series"
              className="h-full rounded-full bg-[color-mix(in_oklab,var(--color-accent)_32%,var(--color-row-bg))] transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${seriesWidth}%` }}
            />
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[length:var(--text-xs)]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-[2px] bg-[var(--color-accent)]"
              />
              <span>{standaloneLabel}</span>
              <span className="font-mono tabular-nums text-[var(--color-text)]">
                {standalonePercent}%
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-[2px] bg-[color-mix(in_oklab,var(--color-accent)_32%,var(--color-row-bg))]"
              />
              <span>{seriesLabel}</span>
              <span className="font-mono tabular-nums text-[var(--color-text)]">
                {seriesPercent}%
              </span>
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 text-[var(--color-text-soft)]">
            <span>{recentLabel}</span>
            <span className="font-mono tabular-nums text-[var(--color-text-muted)]">
              {recentPercent}%
            </span>
          </span>
        </div>
      </div>
    </section>
  );
}
