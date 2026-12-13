import assert from 'node:assert/strict';
import { parseArgs, resolvePublishedRoute, runDocsImport } from './docs-import.mjs';

function makeDraft(overrides = {}) {
  return {
    id: '11111111-2222-3333-4444-555555555555',
    draftType: 'article',
    createdAt: '2026-12-13T00:00:00.000Z',
    sourceFilePath: '/tmp/demo.docs.md',
    replace: true,
    source: {
      meta: {
        locale: 'zh',
        routeType: 'singleArticle',
        kind: 'article',
        slug: 'demo-post',
        title: 'Demo post',
      },
      body: { sections: [] },
    },
    issues: [],
    media: { operations: [] },
    ...overrides,
  };
}

// 1. CLI arg parsing for --publish and --auto-publish
assert.equal(parseArgs(['--file', 'a.md', '--publish']).publish, true);
assert.equal(parseArgs(['--file', 'a.md', '--auto-publish']).publish, true);
assert.equal(parseArgs(['--help']).help, true);
assert.equal(
  resolvePublishedRoute(makeDraft({ source: { meta: { locale: 'en', routeType: 'singleArticle', kind: 'note', slug: 'quick' } } })),
  '/en/notes/quick',
);

// 2. Rejects combining --publish with --dry-run
{
  const errors = [];
  const res = await runDocsImport(['--file', 'a.md', '--publish', '--dry-run'], {
    log: () => {},
    errorLog: (msg) => errors.push(msg),
  });
  assert.equal(res.exitCode, 1);
  assert.match(errors.join('\n'), /Cannot combine --publish with --dry-run/);
}

// 3. Fail-closed when validation errorCount > 0 (does NOT publish or write draft)
{
  let confirmed = false;
  let wroteDraft = false;
  const errors = [];
  const draftWithErrors = makeDraft({
    issues: [{ level: 'error', code: 'MISSING_TITLE', message: 'Missing title' }],
  });

  const res = await runDocsImport(['--file', 'broken.docs.md', '--publish'], {
    log: () => {},
    errorLog: (msg) => errors.push(msg),
    importerModule: {
      createDocsImportDraft: async () => draftWithErrors,
      toDocsImportPreviewModel: () => ({ errorCount: 1, warningCount: 0 }),
      writeDocsImportDraft: () => {
        wroteDraft = true;
      },
      deleteDocsImportDraft: () => {},
    },
    docsDbModule: {
      confirmDocsImportDraft: async () => {
        confirmed = true;
        return { documentId: 99, redirectPath: '/zh/docs/demo-post?imported=1' };
      },
    },
  });

  assert.equal(res.exitCode, 1);
  assert.equal(res.published, false);
  assert.equal(confirmed, false);
  assert.equal(wroteDraft, false);
  assert.match(errors.join('\n'), /Auto-publish aborted/);
}

// 4. Publishes cleanly in single transaction with cli-auto-publish SecurityAudit and removes temporary draft
{
  const logs = [];
  const audits = [];
  let deletedDraftId = null;
  let importedArticle = false;
  const cleanDraft = makeDraft();

  const res = await runDocsImport(['--file', 'demo.docs.md', '--replace', '--publish'], {
    log: (msg) => logs.push(msg),
    errorLog: (msg) => {
      throw new Error(`Unexpected error log: ${msg}`);
    },
    importerModule: {
      createDocsImportDraft: async () => cleanDraft,
      toDocsImportPreviewModel: () => ({ errorCount: 0, warningCount: 0 }),
      writeDocsImportDraft: () => {
        throw new Error('Should not leave draft file on direct publish');
      },
      deleteDocsImportDraft: (id) => {
        deletedDraftId = id;
      },
    },
    docsDbModule: {
      confirmDocsImportDraft: async (draftId, write) => {
        const fakeDb = {
          securityAudit: {
            create: async ({ data }) => {
              audits.push(data);
              return { id: 'audit-1', ...data };
            },
          },
        };
        const written = await write(fakeDb);
        return { draftId, ...written };
      },
      importDocsArticleDraft: async ({ source, replace }) => {
        importedArticle = true;
        assert.equal(source.meta.slug, 'demo-post');
        assert.equal(replace, true);
        return { documentId: 42, replaced: true };
      },
    },
  });

  assert.equal(res.exitCode, 0);
  assert.equal(res.published, true);
  assert.equal(importedArticle, true);
  assert.equal(deletedDraftId, cleanDraft.id);
  assert.deepEqual(audits, [
    {
      action: 'docs.publish',
      result: 'success',
      actorId: 'cli-auto-publish',
      targetId: cleanDraft.id,
    },
  ]);
  assert.equal(res.summary.route, '/zh/docs/demo-post');
  assert.equal(res.summary.documentId, 42);
  assert.match(logs.join('\n'), /Published route: \/zh\/docs\/demo-post/);
}

// 5. Publishes collection directory batch cleanly with --auto-publish
{
  let importedCollection = false;
  const audits = [];
  const collectionDraft = makeDraft({
    draftType: 'collectionDirectory',
    source: {
      meta: {
        locale: 'zh',
        routeType: 'collectionArticle',
        kind: 'article',
        slug: 'chapter-1',
        collectionKey: 'patterns',
        collectionSlug: 'patterns',
        title: 'Chapter 1',
      },
      body: { sections: [] },
    },
    collectionSources: [{ meta: { slug: 'chapter-1' } }, { meta: { slug: 'chapter-2' } }],
    collectionTree: [],
    collectionNodes: [{ nodeKey: 'chapter-1' }],
  });

  const res = await runDocsImport(['--dir', '/tmp/patterns', '--auto-publish'], {
    log: () => {},
    errorLog: (msg) => {
      throw new Error(`Unexpected error log: ${msg}`);
    },
    importerModule: {
      createDocsCollectionDirectoryDraft: async () => collectionDraft,
      deleteDocsImportDraft: () => {},
    },
    docsDbModule: {
      confirmDocsImportDraft: async (draftId, write) => {
        const fakeDb = {
          securityAudit: {
            create: async ({ data }) => {
              audits.push(data);
              return { id: 'audit-2', ...data };
            },
          },
        };
        const written = await write(fakeDb);
        return { draftId, ...written };
      },
      importDocsCollectionDirectory: async ({ sources }) => {
        importedCollection = true;
        assert.equal(sources.length, 2);
        return { documentIds: [101, 102] };
      },
    },
  });

  assert.equal(res.exitCode, 0);
  assert.equal(res.published, true);
  assert.equal(importedCollection, true);
  assert.equal(res.summary.route, '/zh/docs/series/patterns/chapter-1');
  assert.equal(res.summary.articleCount, 2);
  assert.equal(audits[0].actorId, 'cli-auto-publish');
}

console.log('Docs import --publish checks passed');
