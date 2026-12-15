import 'server-only';
import fs from 'node:fs';
import {
  clearAllDocsImportDrafts,
  deleteDocsImportDraft,
  DOCS_IMPORT_DRAFT_TTL_MS,
  isDocsImportDraftExpired,
  readDocsImportDraft,
} from '@/features/docs/importer/draft-store';
import { getDocsImportDraftsDir } from '@/features/docs/importer/paths';
import type { DocsImportDraft } from '@/features/docs/importer/types';
import type { DocsPendingDraftModel } from '@/features/settings/docs/types';

const SAFE_DRAFT_ID_RE = /^[a-f0-9-]{36}$/i;

export function isValidDocsDraftId(draftId: string): boolean {
  return SAFE_DRAFT_ID_RE.test(draftId);
}

function summarizeDocsDraft(draft: DocsImportDraft): DocsPendingDraftModel | null {
  if (!draft || typeof draft.id !== 'string' || !isValidDocsDraftId(draft.id)) {
    return null;
  }

  const meta = draft.source?.meta;
  if (!meta || (meta.locale !== 'en' && meta.locale !== 'zh')) {
    return null;
  }

  const draftType = draft.draftType === 'collectionDirectory' ? 'collectionDirectory' : 'article';
  const issues = Array.isArray(draft.issues) ? draft.issues : [];
  const errorCount = issues.filter((issue) => issue.level === 'error').length;
  const warningCount = issues.filter((issue) => issue.level === 'warning').length;
  const articleCount =
    draftType === 'collectionDirectory' && Array.isArray(draft.collectionSources)
      ? draft.collectionSources.length
      : 1;

  return {
    id: draft.id,
    draftType,
    locale: meta.locale,
    title:
      draftType === 'collectionDirectory'
        ? (meta.collectionTitle ?? meta.title ?? meta.slug)
        : (meta.title ?? meta.slug),
    slug: draftType === 'collectionDirectory' ? (meta.collectionSlug ?? meta.slug) : meta.slug,
    kind: meta.kind ?? 'article',
    routeType: meta.routeType === 'collectionArticle' ? 'collectionArticle' : 'singleArticle',
    collectionTitle: meta.collectionTitle,
    articleCount,
    errorCount,
    warningCount,
    replace: Boolean(draft.replace),
    createdAt: typeof draft.createdAt === 'string' ? draft.createdAt : new Date(0).toISOString(),
  };
}

export function listPendingDocsDrafts(
  startDir = process.cwd(),
  options?: { now?: number; ttlMs?: number },
): DocsPendingDraftModel[] {
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? DOCS_IMPORT_DRAFT_TTL_MS;
  let draftsDir: string;
  try {
    draftsDir = getDocsImportDraftsDir(startDir);
  } catch {
    return [];
  }

  if (!fs.existsSync(draftsDir)) {
    return [];
  }

  let fileNames: string[];
  try {
    fileNames = fs.readdirSync(draftsDir);
  } catch {
    return [];
  }

  const summaries: DocsPendingDraftModel[] = [];
  for (const fileName of fileNames) {
    if (!fileName.endsWith('.json')) {
      continue;
    }

    const draftId = fileName.slice(0, -'.json'.length);
    if (!isValidDocsDraftId(draftId)) {
      continue;
    }

    try {
      const draft = readDocsImportDraft(draftId, startDir);
      if (!draft) {
        continue;
      }
      if (isDocsImportDraftExpired(draft, now, ttlMs)) {
        try {
          deleteDocsImportDraft(draftId, startDir);
        } catch {
          // Best-effort cleanup of expired draft.
        }
        continue;
      }
      const summary = summarizeDocsDraft(draft);
      if (summary) {
        summaries.push(summary);
      }
    } catch {
      // Ignore corrupt or partially written draft files cleanly.
    }
  }

  return summaries.sort(
    (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
  );
}

export function discardPendingDocsDraft(draftId: string, startDir = process.cwd()): boolean {
  if (!isValidDocsDraftId(draftId)) {
    return false;
  }

  const existing = readDocsImportDraft(draftId, startDir);
  if (!existing) {
    return false;
  }

  deleteDocsImportDraft(draftId, startDir);
  return true;
}

export function discardAllPendingDocsDrafts(startDir = process.cwd()): number {
  return clearAllDocsImportDrafts(startDir);
}
