import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  DOCS_IMPORT_DRAFT_TTL_MS,
  getDocsImportDraftTargetKey,
  pruneDocsImportDrafts,
  readDocsImportDraft,
  writeDocsImportDraft,
} from '@/features/docs/importer/draft-store';
import type { DocsImportDraft } from '@/features/docs/importer/types';
import {
  discardAllPendingDocsDrafts,
  listPendingDocsDrafts,
} from '@/server/settings/docs-drafts';

const tempDirs: string[] = [];

function createTempDraftRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'incept-docs-drafts-'));
  tempDirs.push(dir);
  process.env.INCEPT_DOCS_DRAFTS_DIR = dir;
  return dir;
}

function makeDraft(overrides: {
  id: string;
  slug?: string;
  collectionSlug?: string;
  locale?: 'en' | 'zh';
  draftType?: 'article' | 'collectionDirectory';
  createdAt?: string;
}): DocsImportDraft {
  const locale = overrides.locale ?? 'zh';
  const draftType = overrides.draftType ?? 'article';
  const slug = overrides.slug ?? 'sample-doc';
  const collectionSlug = overrides.collectionSlug;

  return {
    id: overrides.id,
    createdAt: overrides.createdAt ?? new Date().toISOString(),
    sourcePath: `/tmp/${slug}.docs`,
    draftType,
    replace: true,
    issues: [],
    source: {
      raw: '# Hello',
      body: 'Hello',
      meta: {
        title: `Title ${slug}`,
        slug,
        locale,
        kind: 'article',
        summary: 'Summary',
        accessRole: 'private',
        routeType: collectionSlug ? 'collectionArticle' : 'singleArticle',
        collectionSlug,
        collectionTitle: collectionSlug ? `Series ${collectionSlug}` : undefined,
        category: 'Engineering',
        tags: [],
        publishedAt: '2026-12-01',
        updatedAt: '2026-12-01',
        order: 1,
        isListed: true,
        isCurated: false,
      },
      blocks: [],
    },
  } as unknown as DocsImportDraft;
}

afterEach(() => {
  delete process.env.INCEPT_DOCS_DRAFTS_DIR;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('docs import draft anti-accumulation', () => {
  it('replaces older drafts for the same draftType + slug + locale while preserving other locales/slugs', () => {
    const dir = createTempDraftRoot();
    const nowIso = new Date().toISOString();

    const oldZh = makeDraft({
      id: '11111111-1111-1111-1111-111111111111',
      slug: 'nlp-notes',
      locale: 'zh',
      createdAt: nowIso,
    });
    const enSameSlug = makeDraft({
      id: '22222222-2222-2222-2222-222222222222',
      slug: 'nlp-notes',
      locale: 'en',
      createdAt: nowIso,
    });
    const otherZh = makeDraft({
      id: '33333333-3333-3333-3333-333333333333',
      slug: 'other-doc',
      locale: 'zh',
      createdAt: nowIso,
    });
    const newZh = makeDraft({
      id: '44444444-4444-4444-4444-444444444444',
      slug: 'nlp-notes',
      locale: 'zh',
      createdAt: nowIso,
    });

    writeDocsImportDraft(oldZh, dir);
    writeDocsImportDraft(enSameSlug, dir);
    writeDocsImportDraft(otherZh, dir);
    writeDocsImportDraft(newZh, dir);

    expect(readDocsImportDraft(oldZh.id, dir)).toBeNull();
    expect(readDocsImportDraft(newZh.id, dir)?.id).toBe(newZh.id);
    expect(readDocsImportDraft(enSameSlug.id, dir)?.id).toBe(enSameSlug.id);
    expect(readDocsImportDraft(otherZh.id, dir)?.id).toBe(otherZh.id);
  });

  it('auto-expires drafts older than 7 days when listing and supports bulk discard', () => {
    const dir = createTempDraftRoot();
    const now = Date.parse('2026-12-14T12:00:00Z');
    const expiredAt = new Date(now - DOCS_IMPORT_DRAFT_TTL_MS - 60_000).toISOString();
    const freshAt = new Date(now - 3_600_000).toISOString();

    const expiredDraft = makeDraft({
      id: '55555555-5555-5555-5555-555555555555',
      slug: 'old-draft',
      locale: 'zh',
      createdAt: expiredAt,
    });
    const freshDraft1 = makeDraft({
      id: '66666666-6666-6666-6666-666666666666',
      slug: 'fresh-one',
      locale: 'zh',
      createdAt: freshAt,
    });
    const freshDraft2 = makeDraft({
      id: '77777777-7777-7777-7777-777777777777',
      slug: 'fresh-two',
      locale: 'en',
      createdAt: freshAt,
    });

    // Write directly to simulate pre-existing expired file on disk
    fs.writeFileSync(path.join(dir, `${expiredDraft.id}.json`), JSON.stringify(expiredDraft));
    fs.writeFileSync(path.join(dir, `${freshDraft1.id}.json`), JSON.stringify(freshDraft1));
    fs.writeFileSync(path.join(dir, `${freshDraft2.id}.json`), JSON.stringify(freshDraft2));

    const pending = listPendingDocsDrafts(dir, { now });
    expect(pending.map((item) => item.id).sort()).toEqual([freshDraft1.id, freshDraft2.id]);
    expect(readDocsImportDraft(expiredDraft.id, dir)).toBeNull();

    const removed = discardAllPendingDocsDrafts(dir);
    expect(removed).toBe(2);
    expect(listPendingDocsDrafts(dir, { now })).toEqual([]);
  });

  it('prunes superseded collection drafts sharing collectionSlug + locale on confirm', () => {
    const dir = createTempDraftRoot();
    const now = Date.parse('2026-12-14T12:00:00Z');
    const freshAt = new Date(now - 60_000).toISOString();

    const earlier = makeDraft({
      id: '88888888-8888-8888-8888-888888888888',
      draftType: 'collectionDirectory',
      collectionSlug: 'nlp-text-classification',
      slug: 'chapter-1',
      locale: 'zh',
      createdAt: freshAt,
    });
    const confirmed = makeDraft({
      id: '99999999-9999-9999-9999-999999999999',
      draftType: 'collectionDirectory',
      collectionSlug: 'nlp-text-classification',
      slug: 'chapter-1',
      locale: 'zh',
      createdAt: freshAt,
    });

    fs.writeFileSync(path.join(dir, `${earlier.id}.json`), JSON.stringify(earlier));
    fs.writeFileSync(path.join(dir, `${confirmed.id}.json`), JSON.stringify(confirmed));

    const pruned = pruneDocsImportDrafts({
      startDir: dir,
      targetKey: getDocsImportDraftTargetKey(confirmed),
      excludeDraftId: confirmed.id,
      now,
    });
    expect(pruned).toBe(1);
    expect(readDocsImportDraft(earlier.id, dir)).toBeNull();
    expect(readDocsImportDraft(confirmed.id, dir)?.id).toBe(confirmed.id);
  });
});
