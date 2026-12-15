import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { ensureDocsImportDraftsDir, getDocsImportDraftsDir } from './paths';
import type { DocsImportDraft } from './types';

export const DOCS_IMPORT_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const SAFE_DRAFT_ID_RE = /^[a-f0-9-]{36}$/i;

// 管理文档导入草稿的存储，包括创建、读取、写入、去重清理和删除草稿文件
function getDraftPath(draftId: string, startDir = process.cwd()) {
  if (!SAFE_DRAFT_ID_RE.test(draftId)) throw new Error('Invalid draft identifier.');
  return path.join(getDocsImportDraftsDir(startDir), `${draftId}.json`);
}

export function getDocsImportDraftTargetKey(draft: DocsImportDraft | null | undefined): string | null {
  const meta = draft?.source?.meta;
  if (!draft || !meta || (meta.locale !== 'en' && meta.locale !== 'zh')) {
    return null;
  }

  const draftType = draft.draftType === 'collectionDirectory' ? 'collectionDirectory' : 'article';
  const rawSlug =
    draftType === 'collectionDirectory' ? (meta.collectionSlug ?? meta.slug) : meta.slug;
  const slug = typeof rawSlug === 'string' ? rawSlug.trim().toLowerCase() : '';
  if (!slug) {
    return null;
  }

  return `${draftType}:${meta.locale}:${slug}`;
}

export function isDocsImportDraftExpired(
  draft: DocsImportDraft,
  now = Date.now(),
  ttlMs = DOCS_IMPORT_DRAFT_TTL_MS,
): boolean {
  if (typeof draft.createdAt !== 'string' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    return false;
  }
  const createdMs = Date.parse(draft.createdAt);
  if (!Number.isFinite(createdMs)) {
    return false;
  }
  return now - createdMs > ttlMs;
}

export function pruneDocsImportDrafts(options?: {
  startDir?: string;
  targetKey?: string | null;
  excludeDraftId?: string;
  now?: number;
  ttlMs?: number;
}): number {
  const startDir = options?.startDir ?? process.cwd();
  const targetKey = options?.targetKey ?? null;
  const excludeDraftId = options?.excludeDraftId;
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? DOCS_IMPORT_DRAFT_TTL_MS;

  let draftsDir: string;
  try {
    draftsDir = getDocsImportDraftsDir(startDir);
  } catch {
    return 0;
  }

  if (!fs.existsSync(draftsDir)) {
    return 0;
  }

  let fileNames: string[];
  try {
    fileNames = fs.readdirSync(draftsDir);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const fileName of fileNames) {
    if (!fileName.endsWith('.json')) {
      continue;
    }

    const draftId = fileName.slice(0, -'.json'.length);
    if (!SAFE_DRAFT_ID_RE.test(draftId) || draftId === excludeDraftId) {
      continue;
    }

    try {
      const existing = readDocsImportDraft(draftId, startDir);
      if (!existing) {
        continue;
      }

      const matchesTarget = targetKey !== null && getDocsImportDraftTargetKey(existing) === targetKey;
      const expired = isDocsImportDraftExpired(existing, now, ttlMs);
      if (matchesTarget || expired) {
        deleteDocsImportDraft(draftId, startDir);
        removed += 1;
      }
    } catch {
      // Ignore unreadable or concurrently removed files cleanly.
    }
  }

  return removed;
}

export function writeDocsImportDraft(draft: DocsImportDraft, startDir = process.cwd()) {
  ensureDocsImportDraftsDir(startDir);
  const draftPath = getDraftPath(draft.id, startDir);
  const temporary = `${draftPath}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(draft, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, draftPath);
  } finally { fs.rmSync(temporary, { force: true }); }

  try {
    pruneDocsImportDrafts({
      startDir,
      targetKey: getDocsImportDraftTargetKey(draft),
      excludeDraftId: draft.id,
    });
  } catch {
    // Best-effort cleanup of superseded or expired drafts.
  }

  return draftPath;
}

export function readDocsImportDraft(draftId: string, startDir = process.cwd()) {
  const draftPath = getDraftPath(draftId, startDir);

  if (!fs.existsSync(draftPath)) {
    return null;
  }

  const raw = fs.readFileSync(draftPath, 'utf8');
  return JSON.parse(raw) as DocsImportDraft;
}

export function deleteDocsImportDraft(draftId: string, startDir = process.cwd()) {
  const draftPath = getDraftPath(draftId, startDir);

  if (fs.existsSync(draftPath)) {
    fs.unlinkSync(draftPath);
  }
}

export function clearAllDocsImportDrafts(startDir = process.cwd()): number {
  let draftsDir: string;
  try {
    draftsDir = getDocsImportDraftsDir(startDir);
  } catch {
    return 0;
  }

  if (!fs.existsSync(draftsDir)) {
    return 0;
  }

  let fileNames: string[];
  try {
    fileNames = fs.readdirSync(draftsDir);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const fileName of fileNames) {
    if (!fileName.endsWith('.json')) {
      continue;
    }

    const draftId = fileName.slice(0, -'.json'.length);
    if (!SAFE_DRAFT_ID_RE.test(draftId)) {
      continue;
    }

    try {
      const draftPath = getDraftPath(draftId, startDir);
      if (fs.existsSync(draftPath)) {
        fs.unlinkSync(draftPath);
        removed += 1;
      }
    } catch {
      // Ignore concurrently deleted files cleanly.
    }
  }

  return removed;
}
