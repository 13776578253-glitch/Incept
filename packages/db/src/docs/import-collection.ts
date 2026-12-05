import { prisma } from '../client';
import { upsertDocsCollectionArticle } from './import-article';
import {
  defaultDb,
  ensureCollection,
  findDocumentByKey,
  findExistingLocaleTarget,
  getSystemUserId,
  toDocumentAccessRole,
  toDocumentKind,
  toDocumentLayoutMode,
  type DocsCollectionBatchChange,
  type DocsCollectionImportNode,
  type DocsDbClient,
  type DocsImportWriteSource,
} from './import-helpers';

export async function upsertDocsCollectionFolder({
  source,
  nodeKey,
  parentNodeKey,
  label,
  position,
  db = defaultDb,
}: {
  source: DocsImportWriteSource;
  nodeKey: string;
  parentNodeKey?: string;
  label: string;
  position: number;
  db?: DocsDbClient;
}) {
  const systemUserId = await getSystemUserId(db);
  const collectionId = await ensureCollection({ source, systemUserId, db });
  const parent = parentNodeKey
    ? await db.docsCollectionItem.findFirst({
        where: { collectionId, nodeKey: parentNodeKey, type: 'folder' },
        select: { id: true },
      })
    : null;

  if (parentNodeKey && !parent) {
    throw new Error(`Collection parent folder "${parentNodeKey}" was not found.`);
  }

  const existingByKey = await db.docsCollectionItem.findFirst({
    where: { collectionId, nodeKey },
    select: {
      id: true,
      type: true,
      documentId: true,
      position: true,
      parentId: true,
      locales: {
        where: { locale: source.meta.locale },
        take: 1,
        select: { label: true },
      },
    },
  });

  const existingByPosition = existingByKey
    ? null
    : await db.docsCollectionItem.findFirst({
        where: {
          collectionId,
          parentId: parent?.id ?? null,
          position,
          type: 'folder',
          isActive: true,
        },
        select: {
          id: true,
          type: true,
          documentId: true,
          position: true,
          parentId: true,
          nodeKey: true,
          locales: {
            where: { locale: source.meta.locale },
            take: 1,
            select: { label: true },
          },
        },
      });
  const existing = existingByKey ?? existingByPosition;

  if (existing?.type === 'article' || existing?.documentId) {
    throw new Error(`Collection node "${nodeKey}" is already an article.`);
  }

  const item = existing
    ? await db.docsCollectionItem.update({
        where: { id: existing.id },
        data: {
          type: 'folder',
          nodeKey,
          position,
          parentId: parent?.id ?? null,
          isActive: true,
        },
        select: { id: true },
      })
    : await db.docsCollectionItem.create({
        data: {
          collectionId,
          type: 'folder',
          nodeKey,
          position,
          parentId: parent?.id ?? null,
          isActive: true,
        },
        select: { id: true },
      });

  const existingLocale = await db.docsCollectionItemLocale.findFirst({
    where: { itemId: item.id, locale: source.meta.locale },
    select: { id: true },
  });

  if (existingLocale) {
    await db.docsCollectionItemLocale.update({
      where: { id: existingLocale.id },
      data: { label },
    });
  } else {
    await db.docsCollectionItemLocale.create({
      data: {
        itemId: item.id,
        locale: source.meta.locale,
        label,
      },
    });
  }

  return {
    collectionId,
    itemId: item.id,
    status: !existing
      ? 'created'
      : existingByPosition && existingByPosition.nodeKey !== nodeKey
        ? 'renamed'
        : existing.position === position &&
            existing.parentId === (parent?.id ?? null) &&
            existing.locales[0]?.label === label
          ? 'unchanged'
          : 'updated',
  } satisfies {
    collectionId: number;
    itemId: number;
    status: DocsCollectionBatchChange['status'];
  };
}

export async function previewDocsCollectionDirectory({
  sources,
  nodes,
  replace,
}: {
  sources: DocsImportWriteSource[];
  nodes: DocsCollectionImportNode[];
  replace: boolean;
}): Promise<DocsCollectionBatchChange[]> {
  const firstSource = sources[0];

  if (!firstSource?.meta.collectionKey) {
    return [
      ...nodes.map((node) => ({
        key: node.nodeKey,
        type: node.type,
        status: 'created' as const,
      })),
      ...sources.map((source) => ({
        key: source.meta.documentKey ?? source.meta.slug,
        type: 'article' as const,
        status: 'created' as const,
      })),
    ];
  }

  const collection = await prisma.docsCollection.findUnique({
    where: { collectionKey: firstSource.meta.collectionKey },
    select: {
      id: true,
      items: {
        where: { isActive: true },
        select: {
          id: true,
          nodeKey: true,
          type: true,
          parentId: true,
          position: true,
          locales: {
            where: { locale: firstSource.meta.locale },
            take: 1,
            select: { label: true },
          },
          document: {
            select: {
              id: true,
              documentKey: true,
              kind: true,
              layoutMode: true,
              accessRole: true,
              isListed: true,
              locales: {
                where: { locale: firstSource.meta.locale },
                take: 1,
                select: {
                  slug: true,
                  title: true,
                  summary: true,
                  eyebrow: true,
                  publishedAt: true,
                  bodyJson: true,
                  seoTitle: true,
                  seoDescription: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!collection) {
    return [
      ...nodes.map((node) => ({
        key: node.nodeKey,
        type: node.type,
        status: 'created' as const,
      })),
      ...sources.map((source) => ({
        key: source.meta.documentKey ?? source.meta.slug,
        type: 'article' as const,
        status: 'created' as const,
      })),
    ];
  }

  const byNodeKey = new Map(collection.items.map((item) => [item.nodeKey, item]));
  const byDocumentKey = new Map(
    collection.items
      .filter((item) => item.document?.documentKey)
      .map((item) => [item.document?.documentKey as string, item]),
  );
  const consumed = new Set<number>();
  const changes: DocsCollectionBatchChange[] = [];

  for (const node of nodes) {
    const parentId = node.parentNodeKey ? byNodeKey.get(node.parentNodeKey)?.id ?? null : null;
    const current =
      byNodeKey.get(node.nodeKey) ??
      collection.items.find(
        (item) =>
          item.type === node.type && item.parentId === parentId && item.position === node.position,
      );

    if (!current) {
      changes.push({ key: node.nodeKey, type: node.type, status: 'created' });
      continue;
    }

    consumed.add(current.id);
    if (node.type === 'folder') {
      const currentLabel = current.locales[0]?.label;
      changes.push({
        key: node.nodeKey,
        type: node.type,
        status:
          current.nodeKey !== node.nodeKey
            ? 'renamed'
            : currentLabel === node.label &&
                current.parentId === parentId &&
                current.position === node.position
              ? 'unchanged'
              : 'updated',
      });
      continue;
    }

    const source = sources.find((candidate) => candidate.meta.collectionNodeKey === node.nodeKey);
    const document = source?.meta.documentKey
      ? byDocumentKey.get(source.meta.documentKey)?.document
      : current.document;
    if (!source || !document?.locales[0]) {
      changes.push({ key: node.nodeKey, type: node.type, status: 'updated' });
      continue;
    }

    const locale = document.locales[0];
    const unchanged =
      document.documentKey === (source.meta.documentKey ?? null) &&
      document.kind === toDocumentKind(source.meta.kind) &&
      document.layoutMode === toDocumentLayoutMode(source.meta.layoutMode) &&
      document.accessRole === toDocumentAccessRole(source.meta.accessRole) &&
      document.isListed === source.meta.isListed &&
      locale.slug === source.meta.slug &&
      locale.title === source.meta.title &&
      locale.summary === source.meta.summary &&
      locale.eyebrow === (source.meta.eyebrow ?? null) &&
      locale.seoTitle === (source.meta.seoTitle ?? null) &&
      locale.seoDescription === (source.meta.seoDescription ?? null) &&
      JSON.stringify(locale.bodyJson) === JSON.stringify(source.body) &&
      current.parentId === parentId &&
      current.position === source.meta.position;

    changes.push({
      key: source.meta.documentKey ?? source.meta.slug,
      type: 'article',
      status: unchanged ? 'unchanged' : 'updated',
    });
  }

  if (replace) {
    for (const item of collection.items) {
      if (!consumed.has(item.id)) {
        changes.push({
          key: item.nodeKey,
          type: item.type,
          status: 'removed',
        });
      }
    }
  }

  return changes;
}

export async function importDocsCollectionDirectory({
  sources,
  nodes,
  replace,
  db,
}: {
  sources: DocsImportWriteSource[];
  nodes: DocsCollectionImportNode[];
  replace: boolean;
  db?: DocsDbClient;
}) {
  if (
    sources.length === 0 ||
    sources.some((source) => source.meta.routeType !== 'collectionArticle')
  ) {
    throw new Error('Collection directory imports require at least one collectionArticle source.');
  }

  const write = async (tx: DocsDbClient) => {
    const firstSource = sources[0];
    const systemUserId = await getSystemUserId(tx);
    const collectionId = await ensureCollection({
      source: firstSource,
      systemUserId,
      db: tx,
    });
    const changes: DocsCollectionBatchChange[] = [];
    const removedChanges: DocsCollectionBatchChange[] = [];
    const documentIds: number[] = [];

    const desiredNodeKeys = new Set(nodes.map((node) => node.nodeKey));
    const nodesByKey = new Map(nodes.map((node) => [node.nodeKey, node]));
    const activeItems = await tx.docsCollectionItem.findMany({
      where: { collectionId, isActive: true },
      select: { id: true, nodeKey: true, parentId: true, position: true, type: true },
    });

    if (replace) {
      // TODO: nodeKey is shared across locales, so a single-locale --replace that shrinks the tree also deactivates nodes the other locale still needs; scope this removal per locale before acceptance.
      // Deactivate removed items before upserting folders and articles so promoted or reparented nodes can reuse their positions.
      const removedItems = activeItems.filter((item) => !desiredNodeKeys.has(item.nodeKey));
      if (removedItems.length > 0) {
        await tx.docsCollectionItem.updateMany({
          where: { id: { in: removedItems.map((item) => item.id) } },
          data: { isActive: false },
        });
        for (const item of removedItems) {
          removedChanges.push({ key: item.nodeKey, type: item.type, status: 'removed' });
        }
      }
    }

    const idToNodeKey = new Map(activeItems.map((item) => [item.id, item.nodeKey]));
    const reorderedIds = activeItems
      .filter((item) => {
        const target = nodesByKey.get(item.nodeKey);
        if (!target) {
          return false;
        }
        const currentParentKey = item.parentId ? idToNodeKey.get(item.parentId) : undefined;
        return item.position !== target.position || currentParentKey !== target.parentNodeKey;
      })
      .map((item) => item.id);
    if (reorderedIds.length > 0) {
      await tx.docsCollectionItem.updateMany({
        where: { id: { in: reorderedIds } },
        data: { position: 0 },
      });
    }

    for (const folder of nodes.filter((node) => node.type === 'folder')) {
      const result = await upsertDocsCollectionFolder({
        source: sources.find((candidate) => candidate.meta.locale === folder.locale) ?? firstSource,
        nodeKey: folder.nodeKey,
        parentNodeKey: folder.parentNodeKey,
        label: folder.label,
        position: folder.position,
        db: tx,
      });
      changes.push({ key: folder.nodeKey, type: 'folder', status: result.status });
    }

    for (const source of sources) {
      const parentNode = source.meta.collectionParentNodeKey
        ? await tx.docsCollectionItem.findFirst({
            where: {
              collectionId,
              nodeKey: source.meta.collectionParentNodeKey,
              type: 'folder',
              isActive: true,
            },
            select: { id: true },
          })
        : null;
      const existingDocument = source.meta.documentKey
        ? await findDocumentByKey(source.meta.documentKey, tx)
        : await findExistingLocaleTarget({
            locale: source.meta.locale,
            slug: source.meta.slug,
            db: tx,
          });
      const existingDocumentId = existingDocument
        ? 'id' in existingDocument
          ? existingDocument.id
          : existingDocument.documentId
        : undefined;
      const existingItem = existingDocumentId
        ? await tx.docsCollectionItem.findUnique({
            where: { documentId: existingDocumentId },
            select: {
              collectionId: true,
              nodeKey: true,
              parentId: true,
              position: true,
              isActive: true,
            },
          })
        : null;
      const localeRow = existingDocumentId
        ? await tx.docsDocumentLocale.findUnique({
            where: {
              documentId_locale: {
                documentId: existingDocumentId,
                locale: source.meta.locale,
              },
            },
            select: {
              title: true,
              summary: true,
              eyebrow: true,
              slug: true,
              publishedAt: true,
              bodyJson: true,
              seoTitle: true,
              seoDescription: true,
            },
          })
        : null;
      const existingDocumentDetails = existingDocumentId
        ? await tx.docsDocument.findUnique({
            where: { id: existingDocumentId },
            select: {
              documentKey: true,
              kind: true,
              layoutMode: true,
              accessRole: true,
              isListed: true,
            },
          })
        : null;
      const unchanged = Boolean(
        existingDocumentDetails &&
          localeRow &&
          existingItem?.collectionId === collectionId &&
          existingItem.isActive &&
          existingItem.nodeKey ===
            (source.meta.collectionNodeKey ??
              `article-${source.meta.documentKey ?? source.meta.slug}`) &&
          existingItem.parentId === (parentNode?.id ?? null) &&
          existingItem.position === source.meta.position &&
          existingDocumentDetails.documentKey === (source.meta.documentKey ?? null) &&
          existingDocumentDetails.kind === toDocumentKind(source.meta.kind) &&
          existingDocumentDetails.layoutMode === toDocumentLayoutMode(source.meta.layoutMode) &&
          existingDocumentDetails.accessRole === toDocumentAccessRole(source.meta.accessRole) &&
          existingDocumentDetails.isListed === source.meta.isListed &&
          localeRow.slug === source.meta.slug &&
          localeRow.title === source.meta.title &&
          localeRow.summary === source.meta.summary &&
          localeRow.eyebrow === (source.meta.eyebrow ?? null) &&
          localeRow.seoTitle === (source.meta.seoTitle ?? null) &&
          localeRow.seoDescription === (source.meta.seoDescription ?? null) &&
          JSON.stringify(localeRow.bodyJson) === JSON.stringify(source.body),
      );

      if (unchanged) {
        documentIds.push(existingDocumentId as number);
        changes.push({
          key: source.meta.documentKey ?? source.meta.slug,
          type: 'article',
          status: 'unchanged',
        });
        continue;
      }

      const result = await upsertDocsCollectionArticle({ source, replace, db: tx });
      documentIds.push(result.documentId);
      changes.push({
        key: source.meta.documentKey ?? source.meta.slug,
        type: 'article',
        status: result.replaced ? 'updated' : 'created',
      });
    }

    changes.push(...removedChanges);

    return {
      collectionId,
      documentIds,
      count: documentIds.length,
      changes,
    };
  };

  return db ? write(db) : prisma.$transaction(write, { timeout: 30_000 });
}
