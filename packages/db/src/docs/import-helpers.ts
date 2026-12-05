import {
  DocAccessRole,
  DocKind,
  DocLayoutMode,
  DocsPublicationEventType,
  DocStatus,
} from '../../generated/client/index.js';
import type { Prisma } from '../../generated/client/index.js';
import { prisma } from '../client';
import { calculateDocsReadingStats } from './reading-stats';
import type { DbDocsLocale, DbDocsSection } from './types';

export type DocsDbClient = Prisma.TransactionClient;
export const defaultDb = prisma as unknown as DocsDbClient;

export type DocsImportRouteType = 'singleArticle' | 'collectionArticle';

export type DocsImportWriteMeta = {
  documentKey?: string;
  locale: DbDocsLocale;
  routeType: DocsImportRouteType;
  kind: 'article' | 'reference' | 'note';
  layoutMode: 'sidebar' | 'contentOnly';
  accessRole: 'guest' | 'pro' | 'private';
  isListed: boolean;
  slug: string;
  title: string;
  summary: string;
  eyebrow?: string;
  seoTitle?: string;
  seoDescription?: string;
  publishedAt: string;
  collectionKey?: string;
  collectionSlug?: string;
  collectionTitle?: string;
  collectionSummary?: string;
  collectionEyebrow?: string;
  position?: number;
  collectionNodeKey?: string;
  collectionParentNodeKey?: string;
};

export type DocsImportWriteSource = {
  meta: DocsImportWriteMeta;
  body: {
    sections: DbDocsSection[];
  };
};

export type DocsCollectionBatchChange = {
  key: string;
  type: 'article' | 'folder';
  status: 'created' | 'updated' | 'unchanged' | 'renamed' | 'removed';
};

export type DocsCollectionImportNode = {
  nodeKey: string;
  type: 'folder' | 'article';
  parentNodeKey?: string;
  position: number;
  label: string;
  locale: DbDocsLocale;
};

export type DocsImportExistingTarget = {
  documentId: number;
  documentKey: string | null;
  slug: string;
  locale: DbDocsLocale;
};

export async function getSystemUserId(db: DocsDbClient = defaultDb) {
  const systemUser = await db.user.upsert({
    where: { username: 'system' },
    update: { role: 'content-system' },
    create: {
      username: 'system',
      role: 'content-system',
    },
  });

  return systemUser.id;
}

export async function findExistingLocaleTarget({
  locale,
  slug,
  db = defaultDb,
}: {
  locale: DbDocsLocale;
  slug: string;
  db?: DocsDbClient;
}): Promise<DocsImportExistingTarget | null> {
  const localeRow = await db.docsDocumentLocale.findUnique({
    where: {
      locale_slug: {
        locale,
        slug,
      },
    },
    select: {
      documentId: true,
      slug: true,
      locale: true,
      document: {
        select: {
          documentKey: true,
        },
      },
    },
  });

  if (!localeRow) {
    return null;
  }

  return {
    documentId: localeRow.documentId,
    documentKey: localeRow.document.documentKey,
    slug: localeRow.slug,
    locale: localeRow.locale as DbDocsLocale,
  };
}

export async function findDocumentByKey(documentKey: string, db: DocsDbClient = defaultDb) {
  return db.docsDocument.findUnique({
    where: {
      documentKey,
    },
    select: {
      id: true,
      documentKey: true,
      locales: {
        select: {
          locale: true,
          slug: true,
        },
      },
    },
  });
}

export async function assertLocaleSlugAvailable({
  locale,
  slug,
  expectedDocumentId,
  db = defaultDb,
}: {
  locale: DbDocsLocale;
  slug: string;
  expectedDocumentId?: number;
  db?: DocsDbClient;
}) {
  const existingLocale = await findExistingLocaleTarget({ locale, slug, db });

  if (existingLocale && existingLocale.documentId !== expectedDocumentId) {
    throw new Error(
      `The route ${locale}/${slug} is already used by another docs document.`,
    );
  }

  return existingLocale;
}

export function toDocumentKind(kind: DocsImportWriteMeta['kind']) {
  return kind === 'reference'
    ? DocKind.reference
    : kind === 'note'
      ? DocKind.note
      : DocKind.article;
}

export function toDocumentLayoutMode(layoutMode: DocsImportWriteMeta['layoutMode']) {
  return layoutMode === 'sidebar' ? DocLayoutMode.sidebar : DocLayoutMode.contentOnly;
}

export function toDocumentAccessRole(accessRole: DocsImportWriteMeta['accessRole']) {
  return accessRole === 'pro'
    ? DocAccessRole.pro
    : accessRole === 'private'
      ? DocAccessRole.private
      : DocAccessRole.guest;
}

export function toPublishedDate(publishedAt: string) {
  const parsed = new Date(publishedAt);

  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid publishedAt value: "${publishedAt}"`);
  }

  return parsed;
}

export function buildSidebarJson(meta: DocsImportWriteMeta) {
  if (meta.layoutMode !== 'sidebar' || meta.routeType !== 'singleArticle') {
    return { groups: [] };
  }

  return {
    groups: [
      {
        id: `article-${meta.slug}`,
        label: meta.title,
        defaultOpen: true,
        items: [],
      },
    ],
  };
}

export function buildLocaleWriteData(
  source: DocsImportWriteSource,
  publishedAt = toPublishedDate(source.meta.publishedAt),
) {
  return {
    locale: source.meta.locale,
    slug: source.meta.slug,
    eyebrow: source.meta.eyebrow ?? null,
    title: source.meta.title,
    summary: source.meta.summary,
    status: DocStatus.published,
    publishedAt,
    bodyJson: source.body,
    sidebarJson: buildSidebarJson(source.meta),
    seoTitle: source.meta.seoTitle ?? null,
    seoDescription: source.meta.seoDescription ?? null,
  };
}

export async function createDocsPublicationEvent({
  documentId,
  type,
  source,
  db = defaultDb,
}: {
  documentId: number;
  type: DocsPublicationEventType;
  source: DocsImportWriteSource;
  db?: DocsDbClient;
}) {
  const readingStats = calculateDocsReadingStats({
    title: source.meta.title,
    summary: source.meta.summary,
    body: source.body,
  });

  await db.docsPublicationEvent.create({
    data: {
      documentId,
      type,
      locale: source.meta.locale,
      occurredAt:
        type === DocsPublicationEventType.published
          ? toPublishedDate(source.meta.publishedAt)
          : new Date(),
      writingUnits: readingStats.writingUnits,
    },
  });
}

const collectionImportSelect = {
  id: true,
  collectionKey: true,
  accessRole: true,
  items: {
    where: { isActive: true },
    select: {
      document: {
        select: {
          accessRole: true,
        },
      },
    },
  },
} as const;

export async function findCollectionByKey(collectionKey: string, db: DocsDbClient = defaultDb) {
  return db.docsCollection.findUnique({
    where: { collectionKey },
    select: collectionImportSelect,
  });
}

export async function findCollectionByLocaleSlug({
  locale,
  slug,
  db = defaultDb,
}: {
  locale: DbDocsLocale;
  slug: string;
  db?: DocsDbClient;
}) {
  const localeRow = await db.docsCollectionLocale.findUnique({
    where: {
      locale_slug: {
        locale,
        slug,
      },
    },
    select: {
      collection: {
        select: collectionImportSelect,
      },
    },
  });

  return localeRow?.collection ?? null;
}

function assertCollectionAccessRole({
  collection,
  source,
}: {
  collection: Awaited<ReturnType<typeof findCollectionByKey>>;
  source: DocsImportWriteSource;
}) {
  if (!collection) {
    return;
  }

  const requiredAccessRole = toDocumentAccessRole(source.meta.accessRole);

  if (
    collection.accessRole !== requiredAccessRole ||
    collection.items.some(
      (item) => item.document && item.document.accessRole !== requiredAccessRole,
    )
  ) {
    throw new Error(
      `All articles in collection "${source.meta.collectionSlug}" must use accessRole "${source.meta.accessRole}".`,
    );
  }
}

export async function ensureCollection({
  source,
  systemUserId,
  db = defaultDb,
}: {
  source: DocsImportWriteSource;
  systemUserId: number;
  db?: DocsDbClient;
}) {
  const collectionSlug = source.meta.collectionSlug;
  const collectionTitle = source.meta.collectionTitle;
  const collectionKey = source.meta.collectionKey;
  const publishedAt = toPublishedDate(source.meta.publishedAt);

  if (!collectionSlug || !collectionTitle) {
    throw new Error('Collection articles require collectionSlug and collectionTitle.');
  }

  const localeCollection = await findCollectionByLocaleSlug({
    locale: source.meta.locale,
    slug: collectionSlug,
    db,
  });
  const keyedCollection = collectionKey ? await findCollectionByKey(collectionKey, db) : null;

  let collection = keyedCollection ?? localeCollection;

  if (
    collectionKey &&
    keyedCollection &&
    localeCollection &&
    keyedCollection.id !== localeCollection.id
  ) {
    throw new Error(
      `The collection route ${source.meta.locale}/${collectionSlug} is already used by another collection.`,
    );
  }

  if (collectionKey && !keyedCollection && localeCollection?.collectionKey) {
    throw new Error(
      `The collection route ${source.meta.locale}/${collectionSlug} is already linked to collectionKey "${localeCollection.collectionKey}".`,
    );
  }

  if (!collectionKey && localeCollection?.collectionKey) {
    throw new Error(
      `Collection "${collectionSlug}" requires its existing collectionKey "${localeCollection.collectionKey}".`,
    );
  }

  if (collectionKey && collection && !collection.collectionKey) {
    collection = await db.docsCollection.update({
      where: { id: collection.id },
      data: { collectionKey },
      select: collectionImportSelect,
    });
  }

  if (!collection) {
    collection = await db.docsCollection.create({
      data: {
        collectionKey,
        accessRole: toDocumentAccessRole(source.meta.accessRole),
        createdById: systemUserId,
      },
      select: collectionImportSelect,
    });
  }

  assertCollectionAccessRole({ collection, source });

  const existingCollectionLocale = await db.docsCollectionLocale.findUnique({
    where: {
      collectionId_locale: {
        collectionId: collection.id,
        locale: source.meta.locale,
      },
    },
    select: { publishedAt: true },
  });

  await db.docsCollection.update({
    where: { id: collection.id },
    data: {
      accessRole: toDocumentAccessRole(source.meta.accessRole),
      createdById: systemUserId,
      locales: {
        upsert: {
          where: {
            collectionId_locale: {
              collectionId: collection.id,
              locale: source.meta.locale,
            },
          },
          update: {
            slug: collectionSlug,
            eyebrow: source.meta.collectionEyebrow ?? null,
            title: collectionTitle,
            summary: source.meta.collectionSummary ?? null,
            status: DocStatus.published,
            // A collection's homepage position represents its first publication,
            // not the most recent article replacement within the collection.
            publishedAt: existingCollectionLocale?.publishedAt ?? publishedAt,
          },
          create: {
            locale: source.meta.locale,
            slug: collectionSlug,
            eyebrow: source.meta.collectionEyebrow ?? null,
            title: collectionTitle,
            summary: source.meta.collectionSummary ?? null,
            status: DocStatus.published,
            publishedAt,
          },
        },
      },
    },
  });

  return collection.id;
}
