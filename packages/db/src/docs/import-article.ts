import { DocsPublicationEventType } from '../../generated/client/index.js';
import { prisma } from '../client';
import {
  assertLocaleSlugAvailable,
  buildLocaleWriteData,
  createDocsPublicationEvent,
  ensureCollection,
  findDocumentByKey,
  findExistingLocaleTarget,
  getSystemUserId,
  toDocumentAccessRole,
  toDocumentKind,
  toDocumentLayoutMode,
  toPublishedDate,
  type DocsDbClient,
  type DocsImportWriteSource,
} from './import-helpers';

export async function importDocsArticleDraft({
  source,
  replace,
  db,
}: {
  source: DocsImportWriteSource;
  replace: boolean;
  db?: DocsDbClient;
}) {
  if (source.meta.routeType === 'collectionArticle') {
    return upsertDocsCollectionArticle({ source, replace, db });
  }

  return upsertDocsSingleArticle({ source, replace, db });
}

export async function upsertDocsSingleArticle({
  source,
  replace,
  db,
}: {
  source: DocsImportWriteSource;
  replace: boolean;
  db?: DocsDbClient;
}): Promise<{ documentId: number; replaced: boolean }> {
  if (!db) {
    return prisma.$transaction((tx) => upsertDocsSingleArticle({ source, replace, db: tx }));
  }

  const systemUserId = await getSystemUserId(db);
  const existingDocumentByKey = source.meta.documentKey
    ? await findDocumentByKey(source.meta.documentKey, db)
    : null;
  const existingTarget = await findExistingLocaleTarget({
    locale: source.meta.locale,
    slug: source.meta.slug,
    db,
  });
  const targetDocumentId = existingDocumentByKey?.id ?? existingTarget?.documentId;
  const existingSameLocaleForKey = existingDocumentByKey?.locales.find(
    (localeRow) => localeRow.locale === source.meta.locale,
  );
  const isReplacingExistingLocale = Boolean(
    targetDocumentId &&
      replace &&
      (existingSameLocaleForKey || existingTarget?.documentId === targetDocumentId),
  );

  if (source.meta.documentKey && existingTarget && existingTarget.documentId !== targetDocumentId) {
    throw new Error(
      `The route ${source.meta.locale}/${source.meta.slug} is already used by another docs document.`,
    );
  }

  if (source.meta.documentKey && existingDocumentByKey) {
    if (existingSameLocaleForKey && !replace) {
      throw new Error(
        `A locale already exists for documentKey "${source.meta.documentKey}" and locale "${source.meta.locale}". Re-run with replace to overwrite it.`,
      );
    }

    await assertLocaleSlugAvailable({
      locale: source.meta.locale,
      slug: source.meta.slug,
      expectedDocumentId: existingDocumentByKey.id,
      db,
    });
  }

  if (!existingDocumentByKey && existingTarget && !replace) {
    throw new Error(
      `An article already exists for ${source.meta.locale}/${source.meta.slug}. Re-run with replace to overwrite it.`,
    );
  }

  const existingLocale = targetDocumentId
    ? await db.docsDocumentLocale.findUnique({
        where: {
          documentId_locale: {
            documentId: targetDocumentId,
            locale: source.meta.locale,
          },
        },
        select: { publishedAt: true },
      })
    : null;
  const localeWriteData = buildLocaleWriteData(
    source,
    existingLocale?.publishedAt ?? toPublishedDate(source.meta.publishedAt),
  );

  if (targetDocumentId) {
    const document = await db.docsDocument.update({
      where: { id: targetDocumentId },
      data: {
        documentKey: source.meta.documentKey,
        kind: toDocumentKind(source.meta.kind),
        layoutMode: toDocumentLayoutMode(source.meta.layoutMode),
        accessRole: toDocumentAccessRole(source.meta.accessRole),
        isListed: source.meta.isListed,
        createdById: systemUserId,
        locales: {
          deleteMany: {
            locale: source.meta.locale,
          },
          create: localeWriteData,
        },
      },
      select: {
        id: true,
      },
    });

    if (isReplacingExistingLocale) {
      await createDocsPublicationEvent({
        documentId: document.id,
        type: DocsPublicationEventType.replaced,
        source,
        db,
      });
    }

    return {
      documentId: document.id,
      replaced: true,
    };
  }

  const document = await db.docsDocument.create({
    data: {
      documentKey: source.meta.documentKey,
      kind: toDocumentKind(source.meta.kind),
      layoutMode: toDocumentLayoutMode(source.meta.layoutMode),
      accessRole: toDocumentAccessRole(source.meta.accessRole),
      isListed: source.meta.isListed,
      createdById: systemUserId,
      locales: {
        create: localeWriteData,
      },
    },
    select: {
      id: true,
    },
  });

  await createDocsPublicationEvent({
    documentId: document.id,
    type: DocsPublicationEventType.published,
    source,
    db,
  });

  return {
    documentId: document.id,
    replaced: false,
  };
}

export async function upsertDocsCollectionArticle({
  source,
  replace,
  db,
}: {
  source: DocsImportWriteSource;
  replace: boolean;
  db?: DocsDbClient;
}): Promise<{ documentId: number; collectionId: number; replaced: boolean }> {
  if (!db) {
    return prisma.$transaction((tx) => upsertDocsCollectionArticle({ source, replace, db: tx }));
  }

  const position = source.meta.position;

  if (typeof position !== 'number') {
    throw new Error('Collection article imports require a numeric position.');
  }

  const systemUserId = await getSystemUserId(db);
  const collectionId = await ensureCollection({
    source,
    systemUserId,
    db,
  });
  const collectionNodeKey =
    source.meta.collectionNodeKey ?? `article-${source.meta.documentKey ?? source.meta.slug}`;
  const parentNode = source.meta.collectionParentNodeKey
    ? await db.docsCollectionItem.findFirst({
        where: {
          collectionId,
          nodeKey: source.meta.collectionParentNodeKey,
          type: 'folder',
        },
        select: { id: true },
      })
    : null;

  if (source.meta.collectionParentNodeKey && !parentNode) {
    throw new Error(
      `Collection parent node "${source.meta.collectionParentNodeKey}" was not found.`,
    );
  }

  const existingDocumentByKey = source.meta.documentKey
    ? await findDocumentByKey(source.meta.documentKey, db)
    : null;

  const conflictingPosition = await db.docsCollectionItem.findFirst({
    where: { collectionId, parentId: parentNode?.id ?? null, position, isActive: true },
    select: {
      documentId: true,
    },
  });

  const existingTarget = await findExistingLocaleTarget({
    locale: source.meta.locale,
    slug: source.meta.slug,
    db,
  });
  const targetDocumentId = existingDocumentByKey?.id ?? existingTarget?.documentId;
  const existingSameLocaleForKey = existingDocumentByKey?.locales.find(
    (localeRow) => localeRow.locale === source.meta.locale,
  );
  const isReplacingExistingLocale = Boolean(
    targetDocumentId &&
      replace &&
      (existingSameLocaleForKey || existingTarget?.documentId === targetDocumentId),
  );
  const hasAnotherLocaleForDocumentKey = Boolean(
    source.meta.documentKey &&
      existingDocumentByKey?.locales.some((localeRow) => localeRow.locale !== source.meta.locale),
  );

  const existingCollectionItem = targetDocumentId
    ? await db.docsCollectionItem.findUnique({
        where: { documentId: targetDocumentId },
        select: {
          collectionId: true,
          position: true,
        },
      })
    : null;

  if (source.meta.documentKey && existingTarget && existingTarget.documentId !== targetDocumentId) {
    throw new Error(
      `The route ${source.meta.locale}/${source.meta.slug} is already used by another docs document.`,
    );
  }

  if (source.meta.documentKey && existingDocumentByKey) {
    if (existingSameLocaleForKey && !replace) {
      throw new Error(
        `A locale already exists for documentKey "${source.meta.documentKey}" and locale "${source.meta.locale}". Re-run with replace to overwrite it.`,
      );
    }

    await assertLocaleSlugAvailable({
      locale: source.meta.locale,
      slug: source.meta.slug,
      expectedDocumentId: existingDocumentByKey.id,
      db,
    });
  }

  if (conflictingPosition && conflictingPosition.documentId !== targetDocumentId) {
    throw new Error(
      `The collection position ${position} is already used by another article in "${source.meta.collectionSlug}".`,
    );
  }

  if (existingCollectionItem && existingCollectionItem.collectionId !== collectionId) {
    throw new Error(
      `Document "${source.meta.documentKey ?? source.meta.slug}" already belongs to another collection.`,
    );
  }

  if (
    hasAnotherLocaleForDocumentKey &&
    existingCollectionItem &&
    existingCollectionItem.position !== position
  ) {
    throw new Error(
      `All locale variants of documentKey "${source.meta.documentKey}" must use collection position ${existingCollectionItem.position}.`,
    );
  }

  const existingLocale = targetDocumentId
    ? await db.docsDocumentLocale.findUnique({
        where: {
          documentId_locale: {
            documentId: targetDocumentId,
            locale: source.meta.locale,
          },
        },
        select: { publishedAt: true },
      })
    : null;
  const localeWriteData = buildLocaleWriteData(
    source,
    existingLocale?.publishedAt ?? toPublishedDate(source.meta.publishedAt),
  );

  let documentId: number;

  if (targetDocumentId) {
    const localeAlreadyExists = source.meta.documentKey
      ? Boolean(existingSameLocaleForKey)
      : Boolean(existingTarget);

    if (localeAlreadyExists && !replace) {
      throw new Error(
        source.meta.documentKey
          ? `A locale already exists for documentKey "${source.meta.documentKey}" and locale "${source.meta.locale}". Re-run with replace to overwrite it.`
          : `An article already exists for ${source.meta.locale}/${source.meta.slug}. Re-run with replace to overwrite it.`,
      );
    }

    const updated = await db.docsDocument.update({
      where: { id: targetDocumentId },
      data: {
        documentKey: source.meta.documentKey,
        kind: toDocumentKind(source.meta.kind),
        layoutMode: toDocumentLayoutMode(source.meta.layoutMode),
        accessRole: toDocumentAccessRole(source.meta.accessRole),
        isListed: source.meta.isListed,
        createdById: systemUserId,
        locales: {
          deleteMany: {
            locale: source.meta.locale,
          },
          create: localeWriteData,
        },
      },
      select: {
        id: true,
      },
    });

    documentId = updated.id;
  } else {
    const created = await db.docsDocument.create({
      data: {
        documentKey: source.meta.documentKey,
        kind: toDocumentKind(source.meta.kind),
        layoutMode: toDocumentLayoutMode(source.meta.layoutMode),
        accessRole: toDocumentAccessRole(source.meta.accessRole),
        isListed: source.meta.isListed,
        createdById: systemUserId,
        locales: {
          create: localeWriteData,
        },
      },
      select: {
        id: true,
      },
    });

    documentId = created.id;
  }

  await db.docsCollectionItem.upsert({
    where: {
      documentId,
    },
    update: {
      collectionId,
      type: 'article',
      nodeKey: collectionNodeKey,
      parentId: parentNode?.id ?? null,
      position,
      isActive: true,
    },
    create: {
      collectionId,
      documentId,
      type: 'article',
      nodeKey: collectionNodeKey,
      parentId: parentNode?.id ?? null,
      position,
      isActive: true,
    },
  });

  if (!targetDocumentId) {
    await createDocsPublicationEvent({
      documentId,
      type: DocsPublicationEventType.published,
      source,
      db,
    });
  } else if (isReplacingExistingLocale) {
    await createDocsPublicationEvent({
      documentId,
      type: DocsPublicationEventType.replaced,
      source,
      db,
    });
  }

  return {
    documentId,
    collectionId,
    replaced: Boolean(existingTarget),
  };
}
