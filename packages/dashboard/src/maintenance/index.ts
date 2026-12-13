import { createHash } from 'node:crypto';
import {
  chmodSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { hash } from '../adapters/local/imports/identity';
import { managedInput, readBillingPublication } from '../adapters/runtime/billing-publication';
import type { SyncActor, SyncHeader, SyncRecord, SyncScope } from '../domain/sync';
import { capacityState, checkpointWal } from '../sync/capacity';
import { validateEvidence } from '../sync/evidence';
import {
  assertReviewAcceptanceAllowed,
  CompatibleSyncService,
  listReviewSummaries,
} from '../sync/ledger';
import { updateManagedBilling } from '../sync/managed-billing';
import { DEFAULT_CAPACITY } from '../sync/protocol';
import {
  makeManifest,
  requireSync,
  sequenceHash,
  SYNC_LIMITS,
  syncScopeId,
  validateHeader,
  validateRecords,
} from '../sync/wire';
import { exportReviewedBillingRules, loadBillingRules, type BillingRules } from '../usage/pricing';
import {
  atomicPricingFile,
  pricingReleaseRoot,
  publishPricingRules,
  readPricingPointer,
  readPricingRelease,
  rebuildPricingState,
  withPricingWriter,
} from '../usage/pricing-release';
import { runPricingDiscovery } from './pricing-discovery';
import { pricingProviderIds } from './pricing-sources';
import { auditAcceptedReviews, auditDigest, auditReport } from './review-audit';
import { buildBillingDetails, publishBillingCatalog } from './usage-billing-maintenance';
import { publishBillingRead, reviewBillingRead } from './usage-billing-publication';
import { backfillUsageIdentity } from './usage-identity-backfill';
import { resolveIdentityConflict } from './usage-identity-resolution';

const OWNER_CONFIRMATION = 'I_AM_THE_OWNER';

type Options = Record<string, string | boolean>;

class MaintenanceError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function parse(argv: string[]): { command: string; options: Options } {
  const [command, ...rest] = argv;
  if (!command) {
    throw new MaintenanceError('COMMAND_REQUIRED');
  }
  const options: Options = {};
  for (const item of rest) {
    if (!item.startsWith('--')) {
      throw new MaintenanceError('INVALID_ARGUMENT');
    }
    const raw = item.slice(2);
    const at = raw.indexOf('=');
    if (at < 0) {
      options[raw] = true;
      continue;
    }
    const key = raw.slice(0, at);
    if (!key) {
      throw new MaintenanceError('INVALID_ARGUMENT');
    }
    options[key] = raw.slice(at + 1);
  }
  return { command, options };
}

function required(options: Options, key: string): string {
  const value = options[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new MaintenanceError(`MISSING_${key.toUpperCase().replaceAll('-', '_')}`);
  }
  return value;
}

function owner(options: Options): Extract<SyncActor, { role: 'owner' }> {
  if (options['owner-confirm'] !== OWNER_CONFIRMATION) {
    throw new MaintenanceError('OWNER_CONFIRMATION_REQUIRED');
  }
  const reason = required(options, 'reason');
  if (reason.length > 2000) {
    throw new MaintenanceError('REASON_TOO_LONG');
  }
  return { role: 'owner', subject: 'owner-maintenance-cli', reason };
}

function absolute(options: Options, key: string): string {
  const value = required(options, key);
  if (!isAbsolute(value)) {
    throw new MaintenanceError('ABSOLUTE_PATH_REQUIRED');
  }
  return resolve(value);
}

function integrity(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
  if (String(row?.integrity_check ?? '') !== 'ok') {
    throw new MaintenanceError('SQLITE_INTEGRITY_FAILED');
  }
}

function databaseFingerprint(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    integrity(db);
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => String(row.name));
    const counts = Object.fromEntries(
      tables.map((table) => [
        table,
        Number(db.prepare(`SELECT COUNT(*) n FROM "${table.replaceAll('"', '""')}"`).get()!.n),
      ]),
    );
    return {
      schema: Number(db.prepare('PRAGMA user_version').get()!.user_version),
      tables: counts,
    };
  } finally {
    db.close();
  }
}

export async function backupSqlite(sourcePath: string, outputPath: string) {
  if (resolve(sourcePath) === resolve(outputPath)) {
    throw new MaintenanceError('DISTINCT_BACKUP_PATH_REQUIRED');
  }
  if (!existsSync(sourcePath)) {
    throw new MaintenanceError('SOURCE_DATABASE_NOT_FOUND');
  }
  if (existsSync(outputPath)) {
    throw new MaintenanceError('OUTPUT_ALREADY_EXISTS');
  }

  mkdirSync(dirname(outputPath), { recursive: true, mode: 0o700 });
  const temporary = `${outputPath}.partial-${process.pid}`;
  rmSync(temporary, { force: true });

  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    integrity(source);
    await backup(source, temporary, { rate: 100 });
  } finally {
    source.close();
  }

  try {
    chmodSync(temporary, 0o600);
    renameSync(temporary, outputPath);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }

  const bytes = statSync(outputPath).size;
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(outputPath)) {
    digest.update(chunk);
  }
  const sha256 = digest.digest('hex');

  return {
    ok: true,
    source: basename(sourcePath),
    backup: basename(outputPath),
    bytes,
    sha256,
    fingerprint: databaseFingerprint(outputPath),
  };
}

function sliceSyncPages<T>(records: readonly T[]): Array<{ offset: number; page: T[] }> {
  const pages: Array<{ offset: number; page: T[] }> = [];
  let offset = 0;
  while (offset < records.length) {
    const page: T[] = [];
    let bytes = 2;
    while (offset + page.length < records.length && page.length < SYNC_LIMITS.pageRecords) {
      const record = records[offset + page.length];
      const size = Buffer.byteLength(JSON.stringify(record)) + (page.length ? 1 : 0);
      if (bytes + size > SYNC_LIMITS.pageBytes) {
        break;
      }
      page.push(record);
      bytes += size;
    }
    requireSync(page.length > 0, 'PAGE_BYTE_LIMIT');
    pages.push({ offset, page });
    offset += page.length;
  }
  return pages;
}

const PRICING_COMMANDS = new Set([
  'pricing-run',
  'pricing-bootstrap',
  'pricing-rebuild',
  'pricing-rollback',
  'pricing-publish',
  'pricing-policy',
]);

async function runPricingCommand(
  command: string,
  options: Options,
  env: NodeJS.ProcessEnv,
  syncPath: string | undefined,
) {
  const root = options.root === undefined ? pricingReleaseRoot(env) : absolute(options, 'root');
  const source = options.source === undefined ? syncPath : absolute(options, 'source');
  if (!root || !source || !isAbsolute(root) || !isAbsolute(source)) {
    throw new MaintenanceError('PRICING_NOT_CONFIGURED');
  }
  const now = options['as-of'] === undefined ? Date.now() : Date.parse(required(options, 'as-of'));
  if (!Number.isSafeInteger(now) || now <= 0) {
    throw new MaintenanceError('INVALID_PRICING_TIME');
  }

  return withPricingWriter(root, async () => {
    const algorithm = readFileSync(resolve(process.argv[1]));
    if (command === 'pricing-rebuild') {
      return rebuildPricingState(root, source, now, algorithm);
    }
    if (command === 'pricing-run') {
      return runPricingDiscovery({ root, source, algorithm, now });
    }

    const actor = owner(options);
    const approval = {
      kind: 'owner' as const,
      actor: actor.subject,
      evidence: actor.reason,
      at: new Date(now).toISOString(),
    };

    if (command === 'pricing-policy') {
      const file = resolve(root, 'policy.json');
      if (options.disable === true) {
        atomicPricingFile(
          file,
          JSON.stringify({
            actor: actor.subject,
            providers: [],
            expiresAt: approval.at,
            maxBackfillDays: 0,
          }),
        );
        return { enabled: false };
      }
      const maxBackfillDays = Number(required(options, 'max-backfill-days'));
      const expiresAt = required(options, 'expires-at');
      if (
        !Number.isSafeInteger(maxBackfillDays) ||
        maxBackfillDays < 0 ||
        maxBackfillDays > 365 ||
        !(Date.parse(expiresAt) > now)
      ) {
        throw new MaintenanceError('INVALID_PRICING_POLICY');
      }
      const rawProviders = options.providers;
      if (rawProviders === true) {
        throw new MaintenanceError('INVALID_PRICING_POLICY');
      }
      const providers =
        typeof rawProviders === 'string'
          ? [...new Set(rawProviders.split(',').map(item => item.trim()).filter(Boolean))]
          : [...pricingProviderIds];
      if (!providers.length || providers.some(id => !pricingProviderIds.includes(id))) {
        throw new MaintenanceError('INVALID_PRICING_POLICY');
      }
      atomicPricingFile(
        file,
        JSON.stringify({
          actor: actor.subject,
          providers,
          expiresAt,
          maxBackfillDays,
          evidence: actor.reason,
        }),
      );
      return {
        enabled: true,
        providers,
        ...(providers.length === 1 ? { provider: providers[0] } : {}),
        expiresAt,
        maxBackfillDays,
      };
    }

    let rules: BillingRules;
    let rollbackAlgorithm: string | undefined;

    if (command === 'pricing-bootstrap') {
      if (readPricingPointer(root)) {
        throw new MaintenanceError('PRICING_RELEASE_ALREADY_EXISTS');
      }
      const publication = await readBillingPublication(absolute(options, 'publication'));
      const catalog = new DatabaseSync(absolute(options, 'catalog-sidecar'), { readOnly: true });
      try {
        catalog.exec('PRAGMA query_only=ON; BEGIN');
        rules = exportReviewedBillingRules(catalog, publication.run);
        const snapshot = loadBillingRules(rules);
        if (
          snapshot.rates.version !== publication.catalog ||
          snapshot.mappingDigest !== publication.mappings
        ) {
          throw new MaintenanceError('BILLING_RULES_CHANGED');
        }
      } finally {
        catalog.close();
      }
    } else if (command === 'pricing-rollback') {
      const target = readPricingRelease(root, required(options, 'release'));
      rules = target.rules;
      rollbackAlgorithm = target.algorithm;
    } else {
      rules = JSON.parse(readFileSync(absolute(options, 'rules'), 'utf8')) as BillingRules;
    }

    return publishPricingRules({
      root,
      source,
      rules,
      approval,
      algorithm,
      now,
      preview: options.preview === true,
      reviewedDigest:
        typeof options['review-digest'] === 'string' ? options['review-digest'] : undefined,
      rollback: command === 'pricing-rollback',
      rollbackAlgorithm,
    });
  });
}

function runRebaseScopeCommand(syncPath: string, options: Options) {
  const actor = owner(options);
  const file = absolute(options, 'candidate');
  if (statSync(file).size > 64 * 1024 * 1024) {
    throw new MaintenanceError('CANDIDATE_LIMIT');
  }
  const candidate = JSON.parse(readFileSync(file, 'utf8')) as {
    header: SyncHeader;
    records: SyncRecord[];
  };
  if (
    !candidate.header ||
    !Array.isArray(candidate.records) ||
    candidate.records.length > SYNC_LIMITS.largeBatchRecords ||
    candidate.header.manifest.intent !== 'observe'
  ) {
    throw new MaintenanceError('INVALID_REBASE_CANDIDATE');
  }

  const device = required(options, 'device');
  const source = required(options, 'source');
  const sessionId = required(options, 'session');
  const candidateManifest = required(options, 'manifest');
  if (candidate.header.manifest.manifestHash !== candidateManifest) {
    throw new MaintenanceError('REBASE_MANIFEST_MISMATCH');
  }

  const service = new CompatibleSyncService(syncPath);
  try {
    const origin = service.db
      .prepare(
        "SELECT scope_json FROM sync_origins WHERE json_extract(scope_json,'$.deviceId')=? AND json_extract(scope_json,'$.source')=? AND json_extract(scope_json,'$.sessionId')=? AND json_extract(scope_json,'$.stream') IS ?",
      )
      .get(device, source, sessionId, candidate.header.manifest.scope.stream ?? null) as
      | { scope_json: string }
      | undefined;
    requireSync(origin, 'REBASE_SCOPE_NOT_FOUND');

    const scope = JSON.parse(String(origin!.scope_json)) as SyncScope;
    const id = syncScopeId(scope);
    const head = service.parent(id);
    requireSync(head, 'REBASE_HEAD_REQUIRED');

    if (required(options, 'expect-head') !== head!.manifestHash) {
      throw new MaintenanceError('REBASE_HEAD_CHANGED');
    }

    const candidateScope = candidate.header.manifest.scope;
    if (
      candidateScope.deviceId !== scope.deviceId ||
      candidateScope.source !== scope.source ||
      candidateScope.sessionId !== scope.sessionId ||
      candidateScope.stream !== scope.stream
    ) {
      throw new MaintenanceError('REBASE_SCOPE_MISMATCH');
    }
    if (
      candidate.records.length !== candidate.header.manifest.recordCount ||
      sequenceHash(candidate.records) !== candidate.header.manifest.sequenceHash
    ) {
      throw new MaintenanceError('REBASE_RECORD_MISMATCH');
    }

    const headHeader = JSON.parse(
      String(
        service.db
          .prepare('SELECT header_json FROM sync_manifests WHERE id=?')
          .get(head!.manifestHash)!.header_json,
      ),
    ) as SyncHeader;
    const { generationId: _generation, manifestHash: _manifest, ...body } =
      candidate.header.manifest;
    const ranges = body.ranges.map(({ previous: _previous, ...range }) => range);
    const basis = headHeader.basis;
    const mappings = headHeader.mappings;
    const manifest = makeManifest({
      ...body,
      scope,
      ranges,
      basisHash: hash(basis),
      mappingsHash: hash(mappings),
      epoch: head!.epoch + 1,
      parent: { generationId: head!.generationId, manifestHash: head!.manifestHash },
      intent: 'rebase',
    });
    const header = { batchId: candidate.header.batchId, basis, mappings, manifest };
    const stagedPages = sliceSyncPages(candidate.records);

    validateHeader(header);
    for (const chunk of stagedPages) {
      validateRecords(chunk.page, header);
    }

    const state = service.db
      .prepare('SELECT fenced FROM sync_scopes WHERE scope_id=?')
      .get(id) as { fenced: number } | undefined;
    const others = Number(
      service.db
        .prepare('SELECT TOTAL(token_total) n FROM sync_scopes WHERE scope_id!=?')
        .get(id)!.n,
    );
    const evidence = validateEvidence({
      manifest,
      records: candidate.records,
      current: service.current(id),
      parent: service.parent(id),
      fenced: Boolean(state?.fenced),
      otherScopeTokenTotal: others,
      beforeVisible: () => service.beforeVisible?.(header, actor),
    });

    const plan = {
      ok: true,
      dryRun: options.apply !== true,
      scopeId: id,
      oldHead: head!.manifestHash,
      newHead: manifest.manifestHash,
      newGeneration: manifest.generationId,
      records: candidate.records.length,
      tokenTotal: evidence.tokenTotal,
      commitment: ranges.map((range) => range.commitment ?? null),
    };

    if (options.apply !== true) {
      return plan;
    }

    service.begin(header, actor);
    for (const chunk of stagedPages) {
      service.stage(scope.deviceId, header.batchId, chunk.offset, chunk.page, actor);
    }
    const receipt = service.commit(scope.deviceId, header.batchId, actor);
    if (receipt.status !== 'committed') {
      throw new MaintenanceError(`REBASE_REVIEW_REQUIRED:${receipt.code}`);
    }
    service.audit('owner-repair-rebase', id, manifest.manifestHash, actor);

    return {
      ...plan,
      dryRun: false,
      receipt,
      revision: service.revision(),
    };
  } finally {
    service.close();
  }
}

export async function runMaintenance(
  argv = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
) {
  const { command, options } = parse(argv);
  const syncPath = env.INCEPT_SYNC_DATABASE_FILE;

  if (PRICING_COMMANDS.has(command)) {
    return runPricingCommand(command, options, env, syncPath);
  }

  if (command === 'backup') {
    return backupSqlite(absolute(options, 'source'), absolute(options, 'output'));
  }

  if (command === 'backfill-usage-identity') {
    const limit = options.limit === undefined ? 1000 : Number(required(options, 'limit'));
    return backfillUsageIdentity(absolute(options, 'source'), absolute(options, 'output'), limit);
  }

  if (command === 'publish-usage-rates') {
    return publishBillingCatalog(absolute(options, 'sidecar'), absolute(options, 'catalog'));
  }

  if (command === 'build-usage-billing') {
    return buildBillingDetails(
      absolute(options, 'source'),
      absolute(options, 'sidecar'),
      absolute(options, 'baseline'),
      required(options, 'run'),
      options['channel-mappings'] === undefined
        ? undefined
        : absolute(options, 'channel-mappings'),
    );
  }

  if (command === 'refresh-managed-billing') {
    const source = absolute(options, 'source');
    const publication = await readBillingPublication(absolute(options, 'publication'));
    return updateManagedBilling(
      managedInput(source, publication, {
        state: absolute(options, 'state'),
        catalogPath: absolute(options, 'catalog-sidecar'),
        mappingsPath:
          options['channel-mappings'] === undefined
            ? undefined
            : absolute(options, 'channel-mappings'),
      }),
    );
  }

  if (command === 'resolve-usage-identity-conflict') {
    const actor = owner(options);
    return resolveIdentityConflict(
      absolute(options, 'sidecar'),
      absolute(options, 'decision'),
      actor.subject,
      actor.reason,
    );
  }

  if (command === 'review-usage-billing-read') {
    return reviewBillingRead(
      absolute(options, 'sidecar'),
      required(options, 'run'),
      absolute(options, 'report'),
    );
  }

  if (command === 'publish-usage-billing-read') {
    const actor = { ...owner(options), subject: required(options, 'actor') };
    if (actor.subject.length > 200) {
      throw new MaintenanceError('ACTOR_TOO_LONG');
    }
    return publishBillingRead(
      absolute(options, 'sidecar'),
      required(options, 'run'),
      absolute(options, 'approval'),
      absolute(options, 'output'),
      actor,
    );
  }

  if (command === 'audit-accepted-reviews') {
    const source = absolute(options, 'source');
    const id = options.id === undefined ? undefined : Number(options.id);
    if (id !== undefined && (!Number.isSafeInteger(id) || id < 1)) {
      throw new MaintenanceError('INVALID_REVIEW_ID');
    }
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
      integrity(db);
      const rows = auditAcceptedReviews(db, {
        id,
        includeDismissed: options['include-dismissed'] === true,
      });
      const report = auditReport(rows);
      const result = { ...report, digest: auditDigest(rows) };
      if (options.report) {
        writeFileSync(absolute(options, 'report'), JSON.stringify(result, null, 2), {
          flag: 'wx',
          mode: 0o600,
        });
      }
      return result;
    } finally {
      db.close();
    }
  }

  if (!syncPath || !isAbsolute(syncPath)) {
    throw new MaintenanceError('SYNC_DATABASE_NOT_CONFIGURED');
  }

  if (command === 'status') {
    const db = new DatabaseSync(syncPath, { readOnly: true });
    try {
      return {
        ok: true,
        ...capacityState(syncPath, db, DEFAULT_CAPACITY),
        revision: Number(db.prepare('SELECT data_revision FROM sync_meta').get()!.data_revision),
        receipts: Number(db.prepare('SELECT COUNT(*) n FROM sync_receipts').get()!.n),
        reviews: listReviewSummaries(db).length,
      };
    } finally {
      db.close();
    }
  }

  if (command === 'reviews') {
    const actor = owner(options);
    const service = new CompatibleSyncService(syncPath);
    try {
      service.owner(actor);
      return { ok: true, reviews: listReviewSummaries(service.db) };
    } finally {
      service.close();
    }
  }

  if (command === 'rebase-scope') {
    return runRebaseScopeCommand(syncPath, options);
  }

  if (command === 'review') {
    const actor = owner(options);
    const service = new CompatibleSyncService(syncPath);
    const id = Number(required(options, 'id'));
    try {
      if (!Number.isSafeInteger(id) || id < 1) {
        throw new MaintenanceError('INVALID_REVIEW_ID');
      }
      const page = service.reviewPage(id, 0, 500, actor);
      const totalRecords = Number(page.header.manifest.recordCount);
      return {
        ok: true,
        id,
        source: page.header.manifest.scope.source,
        sessionSummary: hash([
          page.header.manifest.scope.source,
          page.header.manifest.scope.sessionId,
        ]).slice(0, 12),
        code: page.code,
        recordCount: totalRecords,
        pageCount: page.records.length,
        hasMore: page.nextOffset < totalRecords,
      };
    } finally {
      service.close();
    }
  }

  if (command === 'resolve-review') {
    const actor = owner(options);
    const service = new CompatibleSyncService(syncPath);
    const id = Number(required(options, 'id'));
    const successor = typeof options.successor === 'string' ? options.successor : undefined;
    const accept = options.accept === true || options['accept-proposal'] === true;
    try {
      if (accept) {
        const page = service.reviewPage(id, 0, 1, actor);
        try {
          assertReviewAcceptanceAllowed(page.code);
        } catch {
          throw new MaintenanceError(`REVIEW_ACCEPTANCE_FROZEN:${page.code}`);
        }
        const res = service.acceptReview(id, actor);
        return {
          ok: true,
          id,
          disposition: 'accepted-successor',
          committedSuccessor: res.committedSuccessor,
          revision: service.revision(),
        };
      }
      service.resolveReview(id, actor, successor);
      return {
        ok: true,
        id,
        disposition: successor ? 'accepted-successor' : 'dismissed',
        committedSuccessor: successor,
        revision: service.revision(),
      };
    } finally {
      service.close();
    }
  }

  if (command === 'maintain') {
    const actor = owner(options);
    const service = new CompatibleSyncService(syncPath);
    try {
      service.owner(actor);
      const checkpoint = checkpointWal(service.db);
      return { ok: true, checkpoint, revision: service.revision() };
    } finally {
      service.close();
    }
  }

  if (command === 'rollback') {
    const actor = owner(options);
    const service = new CompatibleSyncService(syncPath);
    const generation = required(options, 'generation');
    try {
      service.rollback(generation, actor);
      return { ok: true, generation, revision: service.revision() };
    } finally {
      service.close();
    }
  }

  throw new MaintenanceError('UNKNOWN_COMMAND');
}
