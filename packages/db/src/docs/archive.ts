import { DocStatus } from '../../generated/client/index.js';
import { prisma } from '../client';
import type { DbDocsLocale } from './types';

export type DocsArchiveArticleLocaleResult = {
  documentId: number;
  locale: DbDocsLocale;
  slug: string;
  title: string;
  previousStatus: string;
  archived: boolean;
  alreadyArchived: boolean;
};

export type DocsRestoreArticleLocaleResult = {
  documentId: number;
  locale: DbDocsLocale;
  slug: string;
  title: string;
  previousStatus: string;
  restored: boolean;
  alreadyPublished: boolean;
};

export type DocsDeleteArticleLocaleResult = {
  documentId: number;
  locale: DbDocsLocale;
  slug: string;
  title: string;
  previousStatus: string;
  deleted: boolean;
  deletedParentDocument: boolean;
};

export async function findDocsArticleLocaleForArchive({
  locale,
  slug,
}: {
  locale: DbDocsLocale;
  slug: string;
}) {
  return prisma.docsDocumentLocale.findUnique({
    where: {
      locale_slug: {
        locale,
        slug,
      },
    },
    select: {
      id: true,
      documentId: true,
      locale: true,
      slug: true,
      title: true,
      status: true,
      updatedAt: true,
    },
  });
}

export async function archiveDocsArticleLocale({
  locale,
  slug,
}: {
  locale: DbDocsLocale;
  slug: string;
}): Promise<DocsArchiveArticleLocaleResult> {
  const existing = await findDocsArticleLocaleForArchive({ locale, slug });

  if (!existing) {
    throw new Error(`No docs article locale was found for ${locale}/${slug}.`);
  }

  if (existing.status === DocStatus.archived) {
    return {
      documentId: existing.documentId,
      locale: existing.locale as DbDocsLocale,
      slug: existing.slug,
      title: existing.title,
      previousStatus: existing.status,
      archived: true,
      alreadyArchived: true,
    };
  }

  const archived = await prisma.docsDocumentLocale.update({
    where: {
      id: existing.id,
    },
    data: {
      status: DocStatus.archived,
    },
    select: {
      documentId: true,
      locale: true,
      slug: true,
      title: true,
    },
  });

  return {
    documentId: archived.documentId,
    locale: archived.locale as DbDocsLocale,
    slug: archived.slug,
    title: archived.title,
    previousStatus: existing.status,
    archived: true,
    alreadyArchived: false,
  };
}

export async function restoreDocsArticleLocale({
  locale,
  slug,
}: {
  locale: DbDocsLocale;
  slug: string;
}): Promise<DocsRestoreArticleLocaleResult> {
  const existing = await prisma.docsDocumentLocale.findUnique({
    where: {
      locale_slug: {
        locale,
        slug,
      },
    },
    select: {
      id: true,
      documentId: true,
      locale: true,
      slug: true,
      title: true,
      status: true,
      publishedAt: true,
    },
  });

  if (!existing) {
    throw new Error(`No docs article locale was found for ${locale}/${slug}.`);
  }

  if (existing.status === DocStatus.published) {
    return {
      documentId: existing.documentId,
      locale: existing.locale as DbDocsLocale,
      slug: existing.slug,
      title: existing.title,
      previousStatus: existing.status,
      restored: true,
      alreadyPublished: true,
    };
  }

  const restored = await prisma.docsDocumentLocale.update({
    where: {
      id: existing.id,
    },
    data: {
      status: DocStatus.published,
      publishedAt: existing.publishedAt ?? new Date(),
    },
    select: {
      documentId: true,
      locale: true,
      slug: true,
      title: true,
    },
  });

  return {
    documentId: restored.documentId,
    locale: restored.locale as DbDocsLocale,
    slug: restored.slug,
    title: restored.title,
    previousStatus: existing.status,
    restored: true,
    alreadyPublished: false,
  };
}

export async function deleteDocsArticleLocale({
  locale,
  slug,
}: {
  locale: DbDocsLocale;
  slug: string;
}): Promise<DocsDeleteArticleLocaleResult> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.docsDocumentLocale.findUnique({
      where: {
        locale_slug: {
          locale,
          slug,
        },
      },
      select: {
        id: true,
        documentId: true,
        locale: true,
        slug: true,
        title: true,
        status: true,
        document: {
          select: {
            id: true,
            collectionItem: {
              select: {
                id: true,
              },
            },
          },
        },
      },
    });

    if (!existing) {
      throw new Error(`No docs article locale was found for ${locale}/${slug}.`);
    }

    await tx.docsDocumentLocale.delete({
      where: {
        id: existing.id,
      },
    });

    const remainingLocales = await tx.docsDocumentLocale.count({
      where: {
        documentId: existing.documentId,
      },
    });

    let deletedParentDocument = false;
    if (remainingLocales === 0) {
      await tx.docsImportConfirmation.deleteMany({
        where: {
          documentId: existing.documentId,
        },
      });
      await tx.docsDocument.delete({
        where: {
          id: existing.documentId,
        },
      });
      deletedParentDocument = true;
    } else if (existing.document.collectionItem) {
      await tx.docsCollectionItemLocale.deleteMany({
        where: {
          itemId: existing.document.collectionItem.id,
          locale,
        },
      });
    }

    return {
      documentId: existing.documentId,
      locale: existing.locale as DbDocsLocale,
      slug: existing.slug,
      title: existing.title,
      previousStatus: existing.status,
      deleted: true,
      deletedParentDocument,
    };
  });
}
