import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const currentFilePath = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

function loadDocsImportEnvironment() {
  const envFilePath = path.join(projectRoot, 'apps', 'web', '.env.local');

  try {
    process.loadEnvFile(envFilePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw error;
    }
  }
}

export function printUsage(log = console.log) {
  log('Usage: pnpm docs:import --file <path> | --dir <collection-directory> [--replace] [--dry-run] [--publish]');
  log('  --file          Import one standalone or collection article source.');
  log('  --dir           Import one complete collection directory batch.');
  log('  --replace       Allow updates to existing content when the batch is confirmed.');
  log('  --dry-run       Validate and preview without writing a draft, media, or database data.');
  log('  --publish       Validate and immediately publish in a single transaction if zero errors (alias: --auto-publish).');
  log('  --help, -h      Show this usage message.');
}

export function parseArgs(argv) {
  const args = {
    file: '',
    directory: '',
    replace: false,
    dryRun: false,
    publish: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index];

    if (current === '--help' || current === '-h') {
      args.help = true;
      continue;
    }

    if (current === '--file') {
      args.file = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    if (current === '--dir') {
      args.directory = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    if (current === '--replace') {
      args.replace = true;
      continue;
    }

    if (current === '--dry-run') {
      args.dryRun = true;
      continue;
    }

    if (current === '--publish' || current === '--auto-publish') {
      args.publish = true;
      continue;
    }
  }

  return args;
}

export function resolvePublishedRoute(draft) {
  const meta = draft.source.meta;
  if (meta.kind === 'note') {
    return `/${meta.locale}/notes/${meta.slug}`;
  }
  if (meta.routeType === 'collectionArticle') {
    return `/${meta.locale}/docs/series/${meta.collectionSlug}/${meta.slug}`;
  }
  return `/${meta.locale}/docs/${meta.slug}`;
}

async function publishDraftDirect({
  draft,
  docsDbModule,
  importerModule,
  log,
  errorLog,
}) {
  const errorCount = draft.issues.filter((issue) => issue.level === 'error').length;
  const warningCount = draft.issues.filter((issue) => issue.level === 'warning').length;

  if (errorCount > 0) {
    errorLog(
      `Auto-publish aborted: draft ${draft.id} has ${errorCount} validation error(s). Fix the source and re-run.`,
    );
    return {
      exitCode: 1,
      published: false,
      errorCount,
      warningCount,
    };
  }

  const liveRoute = resolvePublishedRoute(draft);
  const redirectPath = `${liveRoute}?imported=1`;
  const confirmation = await docsDbModule.confirmDocsImportDraft(draft.id, async (db) => {
    const result =
      draft.draftType === 'collectionDirectory'
        ? await docsDbModule.importDocsCollectionDirectory({
            sources: draft.collectionSources ?? [draft.source],
            nodes: draft.collectionNodes ?? [],
            replace: draft.replace,
            db,
          })
        : await docsDbModule.importDocsArticleDraft({
            source: draft.source,
            replace: draft.replace,
            db,
          });

    await db.securityAudit.create({
      data: {
        action: 'docs.publish',
        result: 'success',
        actorId: 'cli-auto-publish',
        targetId: draft.id,
      },
    });

    return {
      documentId: 'documentId' in result ? result.documentId : result.documentIds[0],
      redirectPath,
    };
  });

  if (typeof importerModule.deleteDocsImportDraft === 'function') {
    try {
      importerModule.deleteDocsImportDraft(draft.id, projectRoot);
    } catch {
      // Best-effort cleanup if a draft file existed.
    }
  }
  if (
    typeof importerModule.pruneDocsImportDrafts === 'function' &&
    typeof importerModule.getDocsImportDraftTargetKey === 'function'
  ) {
    try {
      importerModule.pruneDocsImportDrafts({
        startDir: projectRoot,
        targetKey: importerModule.getDocsImportDraftTargetKey(draft),
        excludeDraftId: draft.id,
      });
    } catch {
      // Best-effort cleanup of superseded or expired drafts.
    }
  }

  const articleCount =
    draft.draftType === 'collectionDirectory'
      ? (draft.collectionSources ?? [draft.source]).length
      : 1;
  const summary = {
    published: true,
    draftId: draft.id,
    documentId: confirmation.documentId,
    draftType: draft.draftType ?? 'article',
    route: liveRoute,
    replace: Boolean(draft.replace),
    articleCount,
    warnings: warningCount,
  };

  log(`- Published route: ${liveRoute}`);
  log(`- Summary: ${JSON.stringify(summary)}`);

  return {
    exitCode: 0,
    published: true,
    summary,
  };
}

export async function runDocsImport(argv, deps = {}) {
  const log = deps.log ?? console.log;
  const errorLog = deps.errorLog ?? console.error;
  const args = parseArgs(argv);

  if (args.help) {
    printUsage(log);
    return { exitCode: 0 };
  }

  if ((!args.file && !args.directory) || (args.file && args.directory)) {
    printUsage(log);
    return { exitCode: 1 };
  }

  if (args.publish && args.dryRun) {
    errorLog('Cannot combine --publish with --dry-run.');
    return { exitCode: 1 };
  }

  const importerModule =
    deps.importerModule ??
    (await import(
      pathToFileURL(
        path.join(projectRoot, 'apps/web/src/features/docs/importer/index.ts'),
      ).href,
    ));

  const loadDocsDbModule = async () =>
    deps.docsDbModule ??
    (await import(
      pathToFileURL(path.join(projectRoot, 'packages/db/src/docs/index.ts')).href,
    ));

  if (args.directory) {
    const draft = await importerModule.createDocsCollectionDirectoryDraft({
      directoryPath: args.directory,
      replace: args.replace,
      mediaMode: args.dryRun ? 'validate' : 'publish',
    });
    const collection = {
      directoryPath: draft.sourceFilePath,
      sources: draft.collectionSources ?? [],
      tree: draft.collectionTree ?? [],
      issues: draft.issues,
      mediaOperations: draft.media.operations,
    };

    log('');
    log('Docs collection directory scan');
    log(`- Directory: ${collection.directoryPath}`);
    log(`- Collection key: ${draft.source.meta.collectionKey ?? 'missing'}`);
    log(`- Locale: ${draft.source.meta.locale}`);
    log(`- Articles: ${collection.sources.length}`);
    printCollectionTree(collection.tree, 0, log);
    log(`- Errors: ${collection.issues.filter((issue) => issue.level === 'error').length}`);
    log(`- Warnings: ${collection.issues.filter((issue) => issue.level === 'warning').length}`);

    if (draft.collectionChanges?.length) {
      log('');
      log('Batch changes');
      for (const change of draft.collectionChanges) {
        log(`- ${change.status}: ${change.key} (${change.type})`);
      }
    }

    if (collection.mediaOperations.length > 0) {
      log('');
      log('Media operations');
      for (const operation of collection.mediaOperations) {
        log(`- ${operation.status}: ${operation.sourcePath}`);
        log(`  -> ${operation.targetUrl} (${operation.size} bytes)`);
      }
    }

    if (collection.issues.length > 0) {
      log('');
      log('Validation issues:');
      for (const issue of collection.issues) {
        log(`  - [${issue.level}] ${issue.code}: ${issue.message}${issue.path ? ` (${issue.path})` : ''}`);
      }
    }

    if (args.publish) {
      const docsDbModule = await loadDocsDbModule();
      return publishDraftDirect({
        draft,
        docsDbModule,
        importerModule,
        log,
        errorLog,
      });
    }

    if (!args.dryRun) {
      importerModule.writeDocsImportDraft(draft, projectRoot);
      log(`- Preview URL: http://localhost:3000/${draft.source.meta.locale}/docs/import-preview/${draft.id}`);
    }

    return { exitCode: 0 };
  }

  const draft = await importerModule.createDocsImportDraft({
    filePath: args.file,
    replace: args.replace,
    mediaMode: args.dryRun ? 'validate' : 'publish',
  });

  const preview = importerModule.toDocsImportPreviewModel(draft);
  const routePath = resolvePublishedRoute(draft);

  log('');
  log(args.publish ? 'Docs auto-publish validation' : 'Docs import draft created');
  log(`- Draft ID: ${draft.id}`);
  log(`- Source file: ${draft.sourceFilePath}`);
  log(`- Route type: ${draft.source.meta.routeType}`);
  log(`- Target route: ${routePath}`);
  log(`- Replace existing: ${draft.replace ? 'yes' : 'no'}`);
  log(`- Errors: ${preview.errorCount}`);
  log(`- Warnings: ${preview.warningCount}`);

  if (draft.media.operations.length > 0) {
    log('');
    log('Media operations');
    for (const operation of draft.media.operations) {
      log(`- ${operation.status}: ${operation.sourcePath}`);
      log(`  -> ${operation.targetUrl} (${operation.size} bytes)`);
    }
  }

  if (draft.issues.length > 0) {
    log('');
    log('Validation issues:');
    for (const issue of draft.issues) {
      log(
        `  - [${issue.level}] ${issue.code}: ${issue.message}${issue.path ? ` (${issue.path})` : ''}`,
      );
    }
  }

  if (args.publish) {
    const docsDbModule = await loadDocsDbModule();
    return publishDraftDirect({
      draft,
      docsDbModule,
      importerModule,
      log,
      errorLog,
    });
  }

  if (!args.dryRun) {
    importerModule.writeDocsImportDraft(draft, projectRoot);
    log(
      `- Preview URL: http://localhost:3000/${draft.source.meta.locale}/docs/import-preview/${draft.id}`,
    );
  } else {
    log('- Dry run: no draft file was written.');
  }

  return { exitCode: 0 };
}

function printCollectionTree(nodes, depth = 0, log = console.log) {
  for (const node of nodes) {
    const marker = node.type === 'folder' ? 'folder' : 'article';
    log(`${'  '.repeat(depth)}- ${String(node.sortOrder).padStart(2, '0')} ${node.name} (${marker})`);
    printCollectionTree(node.children, depth + 1, log);
  }
}

const isDirectExecution =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === currentFilePath;

if (isDirectExecution) {
  loadDocsImportEnvironment();
  runDocsImport(process.argv.slice(2))
    .then((result) => {
      if (result.exitCode !== 0) {
        process.exit(result.exitCode);
      }
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
