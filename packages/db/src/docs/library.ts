import type { DocStatus } from '../../generated/client/index.js';
import { prisma } from '../client';
import type {
  DbDocsLibraryEntryRecord,
  DbDocsLibraryStatsRecord,
  DbDocsLocale,
} from './types';

export type DbDocsLibraryManagementEntryRecord = DbDocsLibraryEntryRecord & {
  status: DocStatus;
  summary: string | null;
  isListed: boolean;
};

function buildFinalRoute({
  locale,
  slug,
  routeType,
  collectionSlug,
}: {
  locale: DbDocsLocale;
  slug: string;
  routeType: DbDocsLibraryEntryRecord['routeType'];
  collectionSlug?: string;
}) {
  if (routeType === 'collectionArticle') {
    return `/${locale}/docs/series/${collectionSlug ?? 'unknown-collection'}/${slug}`;
  }

  return `/${locale}/docs/${slug}`;
}

function getPublishedCollectionLocaleRow({
  locale,
  rows,
}: {
  locale: DbDocsLocale;
  rows: Array<{
    locale: string;
    slug: string;
    title: string;
  }>;
}) {
  return rows.find((row) => row.locale === locale) ?? rows[0];
}

// Query docs library entries for the Owner workspace overview (optionally including archived/unlisted rows)
export async function listDocsLibraryEntries({
  locale,
  includeArchived = false,
  includeUnlisted = false,
}: {
  locale?: DbDocsLocale;
  includeArchived?: boolean;
  includeUnlisted?: boolean;
} = {}): Promise<DbDocsLibraryManagementEntryRecord[]> {
  const rows = await prisma.docsDocumentLocale.findMany({
    where: {
      status: includeArchived ? { in: ['published', 'archived'] } : 'published',
      ...(includeUnlisted
        ? {}
        : {
            document: {
              isListed: true,
            },
          }),
      ...(locale ? { locale } : {}),
    },
    orderBy: {
      updatedAt: 'desc',
    },
    select: {
      documentId: true,
      locale: true,
      slug: true,
      title: true,
      summary: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      document: {
        select: {
          kind: true,
          layoutMode: true,
          accessRole: true,
          isListed: true,
          collectionItem: {
            select: {
              position: true,
              collection: {
                select: {
                  id: true,
                  locales: {
                    where: {
                      status: 'published',
                    },
                    select: {
                      locale: true,
                      slug: true,
                      title: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  return rows.map((row) => {
    const collectionItem = row.document.collectionItem;
    const routeType = collectionItem
      ? 'collectionArticle'
      : 'singleArticle';
    const collectionLocaleRow = collectionItem
      ? getPublishedCollectionLocaleRow({
          locale: row.locale as DbDocsLocale,
          rows: collectionItem.collection.locales,
        })
      : undefined;

    return {
      documentId: row.documentId,
      locale: row.locale as DbDocsLocale,
      title: row.title,
      summary: row.summary,
      status: row.status,
      slug: row.slug,
      routeType,
      kind: row.document.kind,
      layoutMode: row.document.layoutMode,
      accessRole: row.document.accessRole,
      isListed: row.document.isListed,
      collectionId: collectionItem?.collection.id,
      collectionSlug: collectionLocaleRow?.slug,
      collectionTitle: collectionLocaleRow?.title,
      position: collectionItem?.position,
      finalRoute: buildFinalRoute({
        locale: row.locale as DbDocsLocale,
        slug: row.slug,
        routeType,
        collectionSlug: collectionLocaleRow?.slug,
      }),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

// Query the statistics required for the top of the docs library overview page
// tip: @param locale 可选的 locale 过滤条件，如果提供则只统计该 locale 下的文档
export async function getDocsLibraryStats({
  locale,
}: {
  locale?: DbDocsLocale;
} = {}): Promise<DbDocsLibraryStatsRecord> {
  const updatedSince = new Date();
  updatedSince.setDate(updatedSince.getDate() - 30);

  const localeWhere = locale ? { locale } : {};

  const [
    totalArticles,
    standaloneArticleCount,
    collectionArticleCount,
    collectionCount,
    recentlyUpdatedCount,
  ] = await Promise.all([
    prisma.docsDocumentLocale.count({
      where: {
        status: 'published',
        document: {
          isListed: true,
        },
        ...localeWhere,
      },
    }),
    prisma.docsDocumentLocale.count({
      where: {
        status: 'published',
        ...localeWhere,
        document: {
          isListed: true,
          collectionItem: {
            is: null,
          },
        },
      },
    }),
    prisma.docsDocumentLocale.count({
      where: {
        status: 'published',
        ...localeWhere,
        document: {
          isListed: true,
          collectionItem: {
            isNot: null,
          },
        },
      },
    }),
    prisma.docsCollection.count({
      where: {
        locales: {
          some: {
            status: 'published',
            ...(locale ? { locale } : {}),
          },
        },
      },
    }),
    prisma.docsDocumentLocale.count({
      where: {
        status: 'published',
        document: {
          isListed: true,
        },
        ...localeWhere,
        updatedAt: {
          gte: updatedSince,
        },
      },
    }),
  ]);

  return {
    totalArticles,
    standaloneArticleCount,
    collectionArticleCount,
    collectionCount,
    recentlyUpdatedCount,
  };
}
