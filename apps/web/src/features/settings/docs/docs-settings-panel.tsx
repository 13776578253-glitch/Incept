'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { DocsHomeCurationPanel } from './components/docs-home-curation-panel';
import { DocsLibraryStats } from './components/docs-library-stats';
import {
  DocsLibraryTable,
  type DocsLifecycleChangePayload,
} from './components/docs-library-table';
import { DocsPendingDraftsPanel } from './components/docs-pending-drafts-panel';
import type {
  DocsHomeCurationEntryModel,
  DocsLibraryEntryModel,
  DocsLibraryPageModel,
  DocsLibraryStatsModel,
  DocsPendingDraftModel,
} from './types';

export type DocsMetadataUpdatePayload =
  | {
      targetType: 'document';
      documentId: number;
      locale: 'en' | 'zh';
      title: string;
      summary?: string | null;
      accessRole: 'guest' | 'pro' | 'private';
      isListed?: boolean;
      updatedAt: string;
    }
  | {
      targetType: 'collection';
      collectionId: number;
      locale: 'en' | 'zh';
      title: string;
      accessRole: 'guest' | 'pro' | 'private';
      updatedDocumentIds: number[];
      updatedAt: string;
    };

function adjustStatsForVisibilityDelta(
  current: DocsLibraryStatsModel,
  entry: DocsLibraryEntryModel,
  delta: -1 | 1,
): DocsLibraryStatsModel {
  const isStandalone = entry.routeType === 'singleArticle';
  return {
    ...current,
    totalArticles: Math.max(0, current.totalArticles + delta),
    standaloneArticleCount: isStandalone
      ? Math.max(0, current.standaloneArticleCount + delta)
      : current.standaloneArticleCount,
    collectionArticleCount: !isStandalone
      ? Math.max(0, current.collectionArticleCount + delta)
      : current.collectionArticleCount,
  };
}

export function DocsSettingsPanel({ page }: { page: DocsLibraryPageModel }) {
  const locale = useLocale();
  const isZh = locale === 'zh';
  const [stats, setStats] = useState<DocsLibraryStatsModel>(page.stats);
  const [entries, setEntries] = useState<DocsLibraryEntryModel[]>(page.entries);
  const [pendingDrafts, setPendingDrafts] = useState<DocsPendingDraftModel[]>(
    page.pendingDrafts ?? [],
  );
  const [curationEntries, setCurationEntries] = useState<DocsHomeCurationEntryModel[]>(
    page.curationEntries ?? [],
  );

  function handleMetadataUpdated(update: DocsMetadataUpdatePayload) {
    if (update.targetType === 'document') {
      const affectedPublished = entries.filter(
        (item) =>
          item.documentId === update.documentId && (item.status ?? 'published') === 'published',
      );
      if (update.isListed !== undefined) {
        for (const item of affectedPublished) {
          const wasListed = item.isListed ?? true;
          if (wasListed !== update.isListed) {
            setStats((current) =>
              adjustStatsForVisibilityDelta(current, item, update.isListed ? 1 : -1),
            );
          }
        }
      }

      setEntries((current) =>
        current.map((item) => {
          if (item.documentId !== update.documentId) {
            return item;
          }
          return {
            ...item,
            accessRole: update.accessRole,
            ...(update.isListed !== undefined ? { isListed: update.isListed } : {}),
            ...(item.locale === update.locale
              ? {
                  title: update.title,
                  ...(update.summary !== undefined ? { summary: update.summary } : {}),
                  updatedAt: update.updatedAt,
                }
              : {}),
          };
        }),
      );
      setCurationEntries((current) =>
        current.map((item) => {
          if (item.entryType !== 'singleArticle' || item.targetId !== update.documentId) {
            return item;
          }
          const primaryLocale = item.locales[0] ?? 'zh';
          return {
            ...item,
            accessRole: update.accessRole,
            ...(primaryLocale === update.locale ? { title: update.title } : {}),
          };
        }),
      );
      return;
    }

    const updatedDocSet = new Set(update.updatedDocumentIds);
    setCurationEntries((current) =>
      current.map((item) => {
        if (item.entryType !== 'collection' || item.targetId !== update.collectionId) {
          return item;
        }
        const primaryLocale = item.locales[0] ?? 'zh';
        return {
          ...item,
          accessRole: update.accessRole,
          ...(primaryLocale === update.locale ? { title: update.title } : {}),
        };
      }),
    );
    setEntries((current) =>
      current.map((item) => {
        const isInCollection = item.collectionId === update.collectionId;
        const shouldUpdateTitle = isInCollection && item.locale === update.locale;
        const shouldUpdateRole = updatedDocSet.has(item.documentId);
        if (!shouldUpdateTitle && !shouldUpdateRole) {
          return item;
        }
        return {
          ...item,
          ...(shouldUpdateTitle ? { collectionTitle: update.title } : {}),
          ...(shouldUpdateRole ? { accessRole: update.accessRole } : {}),
        };
      }),
    );
  }

  function handleLifecycleChanged(change: DocsLifecycleChangePayload) {
    const target = entries.find(
      (item) => item.locale === change.locale && item.slug === change.slug,
    );

    if (target && (target.isListed ?? true)) {
      const wasPublished = (target.status ?? 'published') === 'published';
      if ((change.action === 'archive' || change.action === 'delete') && wasPublished) {
        setStats((current) => adjustStatsForVisibilityDelta(current, target, -1));
      } else if (change.action === 'restore' && !wasPublished) {
        setStats((current) => adjustStatsForVisibilityDelta(current, target, 1));
      }
    }

    if (change.action === 'delete') {
      const nextEntries = entries.filter(
        (item) => !(item.locale === change.locale && item.slug === change.slug),
      );
      setEntries(nextEntries);
      const stillHasPublishedLocale = nextEntries.some(
        (item) =>
          item.documentId === change.documentId && (item.status ?? 'published') === 'published',
      );
      if (!stillHasPublishedLocale) {
        setCurationEntries((current) =>
          current.filter(
            (item) => !(item.entryType === 'singleArticle' && item.targetId === change.documentId),
          ),
        );
      }
      return;
    }

    const nextStatus = change.action === 'archive' ? 'archived' : 'published';
    setEntries((current) =>
      current.map((item) =>
        item.locale === change.locale && item.slug === change.slug
          ? { ...item, status: nextStatus }
          : item,
      ),
    );
  }

  return (
    <section id="docs" className="min-w-0 max-w-[760px] space-y-6">
      <header className="space-y-1">
        <h2 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.025em] text-[var(--color-text)]">
          {isZh ? '文档管理' : 'Docs & Articles'}
        </h2>
        <p className="text-[length:var(--text-sm)] leading-relaxed text-[var(--color-text-muted)] tabular-nums">
          {isZh
            ? `共 ${stats.totalArticles} 篇已发布文档 · 概览分布、路由检索与访问权限`
            : `${stats.totalArticles} published ${stats.totalArticles === 1 ? 'article' : 'articles'} · Overview, routes, and access control`}
        </p>
      </header>
      <DocsLibraryStats stats={stats} />
      <DocsPendingDraftsPanel
        drafts={pendingDrafts}
        onDiscarded={(draftId) =>
          setPendingDrafts((current) => current.filter((item) => item.id !== draftId))
        }
      />
      <DocsHomeCurationPanel
        initialEntries={curationEntries}
        entriesOverride={curationEntries}
        onCuratedChanged={(entryType, targetId, isCurated) => {
          setCurationEntries((current) =>
            current.map((item) =>
              item.entryType === entryType && item.targetId === targetId
                ? { ...item, isCurated }
                : item,
            ),
          );
        }}
        onMetadataUpdated={handleMetadataUpdated}
      />
      <DocsLibraryTable
        entries={entries}
        onMetadataUpdated={handleMetadataUpdated}
        onLifecycleChanged={handleLifecycleChanged}
      />
    </section>
  );
}
