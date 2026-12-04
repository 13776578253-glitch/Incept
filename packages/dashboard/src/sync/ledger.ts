import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import type {
  SyncActor,
  SyncHeader,
  SyncManifest,
  SyncReceipt,
  SyncRecord,
  SyncScope,
} from '../domain/sync';
import { TRANSFER_SOURCES } from '../domain';
import { contentHash, hash } from '../adapters/local/imports/identity';
import {
  SYNC_LIMITS,
  SyncError,
  requireSync,
  sequenceHash,
  syncEntityId,
  syncOriginId,
  syncScopeId,
  validateHeader,
  validateRecords,
  validateStream,
} from './wire';
import { validateEvidence } from './evidence';
import {
  adoptLegacyBatch,
  applyLegacyAdoptionOnVisible,
  checkLegacyAdoptionBeforeVisible,
  detectLegacyOverlap,
  ensureLegacySupportTables,
  guardExternalLegacy as runExternalLegacyGuard,
  listLegacyReviews,
  migrateV1Ledger,
  rebuildLegacyProjection,
  rebuildLegacyProvenance,
} from './legacy-support';

// Threshold below which commit() parses sync_stage_records once into memory to
// avoid 3x repeated JSON decoding while bounding memory for 100k+ record batches.
const IN_MEMORY_COMMIT_RECORD_LIMIT = 20_000;

export const SYNC_SCHEMA = `
CREATE TABLE IF NOT EXISTS sync_meta(id INTEGER PRIMARY KEY CHECK(id=1),schema_version INTEGER NOT NULL,data_revision INTEGER NOT NULL);
INSERT OR IGNORE INTO sync_meta VALUES(1,3,0);
CREATE TABLE IF NOT EXISTS sync_origins(origin_id TEXT PRIMARY KEY,scope_id TEXT NOT NULL UNIQUE,scope_json TEXT NOT NULL,label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_scopes(scope_id TEXT PRIMARY KEY,head_manifest TEXT,head_generation TEXT,visible_generation TEXT,fenced INTEGER NOT NULL DEFAULT 0,token_total INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sync_manifests(id TEXT PRIMARY KEY,scope_id TEXT NOT NULL,generation_id TEXT NOT NULL,header_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_generations(id TEXT PRIMARY KEY,scope_id TEXT NOT NULL,parent_id TEXT,manifest_id TEXT NOT NULL,basis_json TEXT NOT NULL,mappings_json TEXT NOT NULL,rolled INTEGER NOT NULL DEFAULT 0,token_total INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sync_generations_scope ON sync_generations(scope_id);
CREATE TABLE IF NOT EXISTS sync_observations(id TEXT PRIMARY KEY,record_json TEXT NOT NULL,timestamp_ms INTEGER NOT NULL,source TEXT NOT NULL,session_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_entities(id TEXT PRIMARY KEY,scope_id TEXT NOT NULL,native_key_hash TEXT);
CREATE TABLE IF NOT EXISTS sync_changes(generation_id TEXT NOT NULL,position INTEGER NOT NULL,observation_id TEXT,entity_id TEXT,PRIMARY KEY(generation_id,position));
CREATE TABLE IF NOT EXISTS sync_current(scope_id TEXT NOT NULL,position INTEGER NOT NULL,observation_id TEXT NOT NULL,entity_id TEXT NOT NULL,PRIMARY KEY(scope_id,position));
CREATE INDEX IF NOT EXISTS sync_current_observation ON sync_current(observation_id);
CREATE INDEX IF NOT EXISTS sync_observations_time ON sync_observations(timestamp_ms);
CREATE TABLE IF NOT EXISTS sync_receipts(device_id TEXT NOT NULL,batch_id TEXT NOT NULL,payload_hash TEXT NOT NULL,receipt_json TEXT NOT NULL,PRIMARY KEY(device_id,batch_id));
CREATE TABLE IF NOT EXISTS sync_receipt_clock(device_id TEXT NOT NULL,batch_id TEXT NOT NULL,committed_at INTEGER NOT NULL,PRIMARY KEY(device_id,batch_id));
CREATE INDEX IF NOT EXISTS sync_receipt_clock_latest ON sync_receipt_clock(device_id,committed_at);
CREATE TABLE IF NOT EXISTS sync_reviews(id INTEGER PRIMARY KEY,scope_id TEXT NOT NULL,manifest_id TEXT NOT NULL,code TEXT NOT NULL,header_json TEXT NOT NULL,created_at INTEGER NOT NULL,proposal_hash TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS sync_review_members(review_id INTEGER NOT NULL,position INTEGER NOT NULL,observation_id TEXT NOT NULL,PRIMARY KEY(review_id,position));
CREATE TABLE IF NOT EXISTS sync_review_resolutions(review_id INTEGER PRIMARY KEY,resolution_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_audit(id INTEGER PRIMARY KEY,operation TEXT NOT NULL,scope_id TEXT,reference TEXT NOT NULL,actor_json TEXT NOT NULL,data_revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sync_staging(device_id TEXT NOT NULL,batch_id TEXT NOT NULL,payload_hash TEXT NOT NULL,header_json TEXT NOT NULL,next_offset INTEGER NOT NULL DEFAULT 0,byte_count INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL,PRIMARY KEY(device_id,batch_id));
CREATE TABLE IF NOT EXISTS sync_stage_pages(device_id TEXT NOT NULL,batch_id TEXT NOT NULL,offset INTEGER NOT NULL,page_hash TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(device_id,batch_id,offset));
CREATE TABLE IF NOT EXISTS sync_stage_records(device_id TEXT NOT NULL,batch_id TEXT NOT NULL,position INTEGER NOT NULL,record_json TEXT NOT NULL,PRIMARY KEY(device_id,batch_id,position));
CREATE TABLE IF NOT EXISTS sync_legacy_batches(id TEXT PRIMARY KEY,source_order INTEGER NOT NULL,checksum TEXT NOT NULL,immutable_hash TEXT NOT NULL,status TEXT NOT NULL,receipt_json TEXT NOT NULL,metadata_json TEXT NOT NULL,mappings_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_legacy_members(batch_id TEXT NOT NULL,position INTEGER NOT NULL,observation_id TEXT NOT NULL,canonical_id TEXT NOT NULL,variant_hash TEXT NOT NULL,project TEXT NOT NULL,PRIMARY KEY(batch_id,position));
CREATE INDEX IF NOT EXISTS sync_legacy_members_identity ON sync_legacy_members(canonical_id);
CREATE INDEX IF NOT EXISTS sync_legacy_members_variant ON sync_legacy_members(variant_hash);
CREATE TABLE IF NOT EXISTS sync_legacy_prices(batch_id TEXT NOT NULL,model TEXT NOT NULL,price_json TEXT NOT NULL,PRIMARY KEY(batch_id,model));
CREATE TABLE IF NOT EXISTS sync_adoptions(batch_id TEXT NOT NULL,position INTEGER NOT NULL,scope_id TEXT NOT NULL,grant_json TEXT NOT NULL,PRIMARY KEY(batch_id,position));
CREATE INDEX IF NOT EXISTS sync_adoptions_scope ON sync_adoptions(scope_id,batch_id);
CREATE TABLE IF NOT EXISTS sync_legacy_projection(variant_hash TEXT PRIMARY KEY,batch_id TEXT NOT NULL,position INTEGER NOT NULL,observation_id TEXT NOT NULL,canonical_id TEXT NOT NULL,project TEXT NOT NULL,source_order INTEGER NOT NULL);
`;

const ADMISSION_SCHEMA = `
CREATE TABLE IF NOT EXISTS sync_admissions(
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sync_admissions_device ON sync_admissions(device_id, created_at);
CREATE TABLE IF NOT EXISTS sync_admission_reviews(
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  code TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;

// Review acceptance stays frozen until explicit opt-in or test activation.
let acceptedReviewCodes = new Set<string>();

export function assertReviewAcceptanceAllowed(code: string): void {
  requireSync(acceptedReviewCodes.has(code), 'REVIEW_ACCEPTANCE_FROZEN');
}

export function __testOnlyAllowReviewAcceptance(codes: string[]): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('TEST_ONLY');
  acceptedReviewCodes = new Set(codes);
}

export type ReviewSummary = {
  id: number | string;
  source: string;
  sessionSummary: string;
  code: string;
  createdAt: string;
  oldDataRetained: boolean;
  nextStep: 'OWNER_MAINTENANCE_REVIEW';
};

export function listReviewSummaries(db: DatabaseSync, limit = 100): ReviewSummary[] {
  const capped = Math.max(1, Math.min(500, Math.trunc(limit)));
  const reviews: ReviewSummary[] = db.prepare(`
    SELECT r.id, r.code, r.created_at, r.header_json, s.visible_generation
    FROM sync_reviews r
    LEFT JOIN sync_scopes s ON s.scope_id = r.scope_id
    LEFT JOIN sync_review_resolutions done ON done.review_id = r.id
    WHERE done.review_id IS NULL
    ORDER BY r.id DESC
    LIMIT ?
  `).all(capped).map(row => {
    const scope = JSON.parse(String(row.header_json)) as { manifest: { scope: SyncScope } };
    const legacy = db.prepare(`
      SELECT 1 FROM sync_legacy_members m
      JOIN sync_observations o ON o.id = m.observation_id
      JOIN sync_legacy_batches b ON b.id = m.batch_id
      WHERE json_extract(b.metadata_json, '$.device.id') = ?
        AND o.source = ?
        AND o.session_id = ?
      LIMIT 1
    `).get(scope.manifest.scope.deviceId, scope.manifest.scope.source, scope.manifest.scope.sessionId);

    return {
      id: Number(row.id),
      source: scope.manifest.scope.source,
      sessionSummary: hash([scope.manifest.scope.source, scope.manifest.scope.sessionId]).slice(0, 12),
      code: String(row.code),
      createdAt: new Date(Number(row.created_at)).toISOString(),
      oldDataRetained: !!row.visible_generation || !!legacy,
      nextStep: 'OWNER_MAINTENANCE_REVIEW',
    };
  });

  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_admission_reviews'").get()) {
    const admissionRows = db.prepare(`
      SELECT r.* FROM sync_admission_reviews r
      WHERE NOT EXISTS(
        SELECT 1 FROM sync_origins o
        JOIN sync_scopes s ON s.scope_id = o.scope_id
        WHERE json_extract(o.scope_json, '$.deviceId') = r.device_id
          AND json_extract(o.scope_json, '$.source') = r.source
          AND json_extract(o.scope_json, '$.sessionId') = r.session_id
          AND s.visible_generation IS NOT NULL
      )
      ORDER BY created_at DESC
      LIMIT ?
    `).all(capped);

    for (const row of admissionRows) {
      const sessionSummary = hash([row.source, row.session_id]).slice(0, 12);
      if (!reviews.some(item => item.source === row.source && item.sessionSummary === sessionSummary)) {
        reviews.push({
          id: 'admission:' + String(row.id).slice(0, 12),
          source: String(row.source),
          sessionSummary,
          code: String(row.code),
          createdAt: new Date(Number(row.created_at)).toISOString(),
          oldDataRetained: true,
          nextStep: 'OWNER_MAINTENANCE_REVIEW',
        });
      }
    }
  }

  return reviews.slice(0, capped);
}

export function originId(source: string, sessionId: string): string {
  return hash(['incept-origin/1', source, sessionId]);
}

type StoredScope = {
  head_manifest: string | null;
  head_generation: string | null;
  visible_generation: string | null;
  fenced: number;
};

export type SyncLedgerOptions = {
  busyTimeoutMs?: number;
  busyRetries?: number;
  legacySupport?: boolean;
  externalLegacyPath?: string;
};

export type CommitOptions = {
  fault?: 'after-observations' | 'after-visible' | 'before-receipt';
  onStage?: () => void;
  externalLegacyPath?: string;
};

export class SyncLedger {
  readonly db: DatabaseSync;
  private readonly busyRetries: number;
  private readonly legacySupport: boolean;
  private readonly externalLegacyPath?: string;
  busyRetryCount = 0;

  // Optional extension hooks kept for legacy tests that inject guards directly.
  beforeVisible?: (header: SyncHeader, actor: SyncActor) => void;
  onVisible?: (header: SyncHeader, actor: SyncActor) => boolean | void;

  constructor(readonly path: string, options: SyncLedgerOptions = {}) {
    requireSync(isAbsolute(path), 'EXPLICIT_ABSOLUTE_STORE_PATH_REQUIRED');
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);

    const existing = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map(row => String(row.name));
    if (existing.length && !existing.includes('sync_meta')) {
      this.db.close();
      throw new SyncError('NOT_A_SYNC_DATABASE');
    }

    this.busyRetries = options.busyRetries ?? 3;
    requireSync(Number.isSafeInteger(this.busyRetries) && this.busyRetries >= 0 && this.busyRetries <= 10, 'INVALID_BUSY_LIMIT');

    const timeout = options.busyTimeoutMs ?? 25;
    requireSync(Number.isSafeInteger(timeout) && timeout >= 0 && timeout <= 1000, 'INVALID_BUSY_LIMIT');

    this.legacySupport = options.legacySupport ?? false;
    this.externalLegacyPath = options.externalLegacyPath;

    this.db.exec(
      `PRAGMA busy_timeout=${timeout}; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; `
      + 'PRAGMA cache_size=-32768; PRAGMA mmap_size=0; PRAGMA temp_store=FILE;',
    );
    this.db.exec(SYNC_SCHEMA);
    this.ensureSchemaVersion();

    if (this.legacySupport) {
      ensureLegacySupportTables(this.db);
    }
  }

  private ensureSchemaVersion(): void {
    const version = Number(this.db.prepare('SELECT schema_version FROM sync_meta WHERE id=1').get()!.schema_version);
    requireSync(version === 2 || version === 3, 'SCHEMA_VERSION_MISMATCH');

    const duplicate = (table: string) =>
      this.db
        .prepare(`SELECT scope_id, manifest_id, COUNT(*) n FROM ${table} GROUP BY scope_id, manifest_id HAVING n > 1 LIMIT 1`)
        .get();
    requireSync(!duplicate('sync_generations') && !duplicate('sync_reviews'), 'SYNC_SCHEMA_DUPLICATE_REVIEW_REQUIRED');

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS sync_generations_scope_manifest ON sync_generations(scope_id, manifest_id);
      CREATE UNIQUE INDEX IF NOT EXISTS sync_reviews_scope_manifest ON sync_reviews(scope_id, manifest_id);
    `);

    if (version === 2) {
      this.db.prepare('UPDATE sync_meta SET schema_version=3 WHERE id=1').run();
    }
  }

  close(): void {
    this.db.close();
  }

  revision(): number {
    return Number(this.db.prepare('SELECT data_revision FROM sync_meta WHERE id=1').get()!.data_revision);
  }

  audit(operation: string, scope: string | null, reference: string, actor: SyncActor): void {
    this.db
      .prepare('INSERT INTO sync_audit(operation,scope_id,reference,actor_json,data_revision) VALUES(?,?,?,?,?)')
      .run(operation, scope, reference, JSON.stringify(actor), this.revision());
  }

  bump(): void {
    this.db.exec('UPDATE sync_meta SET data_revision=data_revision+1 WHERE id=1');
  }

  transaction<T>(action: () => T): T {
    for (let attempt = 0; ; attempt++) {
      let began = false;
      try {
        this.db.exec('BEGIN IMMEDIATE');
        began = true;
        const result = action();
        this.db.exec('COMMIT');
        return result;
      } catch (error) {
        if (began) this.db.exec('ROLLBACK');
        const busy = /database is locked|database is busy|SQLITE_BUSY/i.test((error as Error).message);
        if (!busy) throw error;
        if (attempt >= this.busyRetries) throw new SyncError('SQLITE_BUSY_EXHAUSTED');
        this.busyRetryCount++;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * (attempt + 1));
      }
    }
  }

  owner(actor: SyncActor): void {
    requireSync(
      actor.role === 'owner'
        && typeof actor.subject === 'string'
        && actor.subject.trim().length > 0
        && actor.subject.length <= 200
        && typeof actor.reason === 'string'
        && actor.reason.trim().length > 0
        && actor.reason.length <= 2000,
      'EXPLICIT_OWNER_REQUIRED',
    );
  }

  authorize(scope: SyncScope, actor: SyncActor): void {
    requireSync(
      actor.role === 'owner' || (actor.role === 'device' && actor.deviceId === scope.deviceId),
      'DEVICE_MISMATCH',
    );
    if (actor.role === 'owner') this.owner(actor);
    const binding = this.db
      .prepare('SELECT scope_json FROM sync_origins WHERE origin_id=? AND scope_id=?')
      .get(scope.originId, syncScopeId(scope));
    requireSync(binding && hash(JSON.parse(String(binding.scope_json))) === hash(scope), 'SCOPE_MISMATCH');
  }

  private guardIndependentUsage(header: SyncHeader, stagedRecords?: readonly SyncRecord[]): void {
    const { scope } = header.manifest;
    if (scope.source !== 'codex' && scope.source !== 'commandcode') return;

    const scopeId = syncScopeId(scope);
    const others = this.db.prepare(`
      SELECT o.record_json
      FROM sync_origins r
      JOIN sync_current c ON c.scope_id = r.scope_id
      JOIN sync_observations o ON o.id = c.observation_id
      WHERE json_extract(r.scope_json, '$.source') = ?
        AND json_extract(r.scope_json, '$.sessionId') = ?
        AND r.scope_id <> ?
        AND (? OR json_extract(r.scope_json, '$.stream') IS NOT NULL)
    `);

    const ids = new Set<string>();
    const content = new Set<string>();
    for (const row of others.iterate(scope.source, scope.sessionId, scopeId, scope.stream ? 1 : 0)) {
      const record = JSON.parse(String(row.record_json)) as SyncRecord;
      ids.add(record.event.eventId);
      content.add(contentHash(record.event));
    }
    if (!ids.size) return;

    const incoming = stagedRecords ?? this.staged(scope.deviceId, header.batchId);
    for (const record of incoming) {
      requireSync(
        !ids.has(record.event.eventId) && !content.has(contentHash(record.event)),
        'REQUEST_COVERAGE_AMBIGUOUS',
      );
    }
  }

  register(scope: SyncScope, label: string, actor: SyncActor): void {
    this.owner(actor);
    requireSync(label.length > 0 && label.length <= 128, 'INVALID_LABEL');
    this.transaction(() => {
      const id = syncScopeId(scope);
      const prior = this.db
        .prepare('SELECT scope_json FROM sync_origins WHERE origin_id=? OR scope_id=?')
        .all(scope.originId, id);
      requireSync(
        prior.every(row => hash(JSON.parse(String(row.scope_json))) === hash(scope)),
        'ORIGIN_OWNERSHIP_CONFLICT',
      );
      if (!prior.length) {
        this.db.prepare('INSERT INTO sync_origins VALUES(?,?,?,?)').run(scope.originId, id, JSON.stringify(scope), label);
        this.db.prepare('INSERT INTO sync_scopes(scope_id) VALUES(?)').run(id);
        this.audit('register', id, scope.originId, actor);
      }
    });
  }

  resolveScope(
    input: Pick<SyncScope, 'source' | 'sessionId' | 'stream'>,
    actor: SyncActor,
    legacyPath?: string,
    now = Date.now(),
  ) {
    requireSync(actor.role === 'device', 'DEVICE_MISMATCH');
    requireSync(
      TRANSFER_SOURCES.includes(input.source)
        && typeof input.sessionId === 'string'
        && input.sessionId.trim().length > 0
        && input.sessionId.length <= 512
        && !/[\x00-\x1f]/.test(input.sessionId),
      'INVALID_SCOPE',
    );
    validateStream(input);
    this.db.exec(ADMISSION_SCHEMA);

    return this.transaction(() => {
      if (input.stream) {
        const ordinary = this.db.prepare(`
          SELECT DISTINCT json_extract(scope_json, '$.deviceId') device
          FROM sync_origins
          WHERE json_extract(scope_json, '$.source') = ?
            AND json_extract(scope_json, '$.sessionId') = ?
            AND json_extract(scope_json, '$.stream') IS NULL
        `).all(input.source, input.sessionId);
        requireSync(
          !ordinary.length || ordinary.some(row => row.device === actor.deviceId),
          'ORIGIN_OWNERSHIP_CONFLICT',
        );
      }

      const rows = this.db.prepare(`
        SELECT o.scope_json, s.head_manifest, s.fenced
        FROM sync_origins o
        JOIN sync_scopes s ON s.scope_id = o.scope_id
        WHERE json_extract(o.scope_json, '$.source') = ?
          AND json_extract(o.scope_json, '$.sessionId') = ?
          AND json_extract(o.scope_json, '$.stream') IS ?
      `).all(input.source, input.sessionId, input.stream ?? null);

      const matches = rows.filter(row => JSON.parse(String(row.scope_json)).deviceId === actor.deviceId);
      // An existing claim by another device requires one explicit Owner binding.
      requireSync(rows.length === 0 || matches.length > 0, 'ORIGIN_OWNERSHIP_CONFLICT');

      const prior = matches[0];
      requireSync(!prior?.fenced, 'ROLLED_BACK_LINEAGE');

      const scope: SyncScope = prior
        ? JSON.parse(String(prior.scope_json))
        : {
            deviceId: actor.deviceId,
            source: input.source,
            sessionId: input.sessionId,
            ...(input.stream ? { stream: input.stream } : {}),
            originId: syncOriginId(input),
          };

      const head = prior?.head_manifest
        ? this.db.prepare('SELECT header_json FROM sync_manifests WHERE id=?').get(String(prior.head_manifest))
        : undefined;
      const headHeader = head ? JSON.parse(String(head.header_json)) : null;

      const admissionId = hash(['admission/1', scope]);
      const saved = this.db.prepare('SELECT receipt_json FROM sync_admissions WHERE id=?').get(admissionId);
      if (saved) {
        return {
          ...JSON.parse(String(saved.receipt_json)),
          headManifest: prior?.head_manifest ?? null,
          head: headHeader,
        };
      }

      const overlap = detectLegacyOverlap(this.db, legacyPath, input.source, input.sessionId);
      if (overlap.overlap && !prior?.head_manifest) {
        const inserted = this.db
          .prepare('INSERT OR IGNORE INTO sync_admission_reviews VALUES(?,?,?,?,?,?)')
          .run(admissionId, actor.deviceId, input.source, input.sessionId, 'V1_ADOPTION_REVIEW_REQUIRED', now);
        if (inserted.changes) {
          this.audit('device-scope-review', syncScopeId(scope), admissionId, actor);
        }
        return { scope, status: 'review-required' as const, code: 'V1_ADOPTION_REVIEW_REQUIRED' };
      }

      const minute = this.db
        .prepare('SELECT COUNT(*) n FROM sync_admissions WHERE device_id=? AND created_at>?')
        .get(actor.deviceId, now - 60_000)!;
      const day = this.db
        .prepare('SELECT COUNT(*) n FROM sync_admissions WHERE device_id=? AND source=? AND created_at>?')
        .get(actor.deviceId, input.source, now - 86_400_000)!;
      const total = this.db
        .prepare('SELECT COUNT(*) n FROM sync_admissions WHERE device_id=?')
        .get(actor.deviceId)!;

      requireSync(
        Number(minute.n) < 20 && Number(day.n) < 1000 && Number(total.n) < 20_000,
        'ADMISSION_RATE_LIMIT',
      );

      if (!prior) {
        this.db
          .prepare('INSERT INTO sync_origins VALUES(?,?,?,?)')
          .run(scope.originId, syncScopeId(scope), JSON.stringify(scope), 'Auto-enrolled session');
        this.db.prepare('INSERT INTO sync_scopes(scope_id) VALUES(?)').run(syncScopeId(scope));
      }

      const receipt = { scope, status: 'registered' as const, admissionId };
      this.db
        .prepare('INSERT INTO sync_admissions VALUES(?,?,?,?,?,?)')
        .run(admissionId, actor.deviceId, scope.source, scope.sessionId, JSON.stringify(receipt), now);
      this.audit('device-scope-admit', syncScopeId(scope), admissionId, actor);
      return { ...receipt, headManifest: prior?.head_manifest ?? null, head: headHeader };
    });
  }

  receipt(device: string, batch: string): SyncReceipt | undefined {
    const row = this.db
      .prepare('SELECT receipt_json FROM sync_receipts WHERE device_id=? AND batch_id=?')
      .get(device, batch);
    return row ? (JSON.parse(String(row.receipt_json)) as SyncReceipt) : undefined;
  }

  begin(input: unknown, actor: SyncActor, now = Date.now()) {
    const header = validateHeader(input);
    const device = header.manifest.scope.deviceId;
    const payload = hash(header);
    this.authorize(header.manifest.scope, actor);

    return this.transaction(() => {
      const receipt = this.receipt(device, header.batchId);
      if (receipt) {
        requireSync(receipt.payloadHash === payload, 'BATCH_PAYLOAD_MISMATCH');
        return { nextOffset: header.manifest.recordCount, receipt };
      }

      const existing = this.db
        .prepare('SELECT payload_hash, next_offset, expires_at FROM sync_staging WHERE device_id=? AND batch_id=?')
        .get(device, header.batchId);
      if (existing) {
        requireSync(existing.payload_hash === payload, 'BATCH_PAYLOAD_MISMATCH');
        requireSync(Number(existing.expires_at) > now, 'STAGING_EXPIRED');
        return { nextOffset: Number(existing.next_offset) };
      }

      this.db
        .prepare('INSERT INTO sync_staging(device_id,batch_id,payload_hash,header_json,expires_at) VALUES(?,?,?,?,?)')
        .run(device, header.batchId, payload, JSON.stringify(header), now + SYNC_LIMITS.ttlMs);
      return { nextOffset: 0 };
    });
  }

  stage(device: string, batch: string, offset: number, input: unknown, actor: SyncActor, now = Date.now()): number {
    return this.transaction(() => {
      const state = this.db
        .prepare('SELECT * FROM sync_staging WHERE device_id=? AND batch_id=?')
        .get(device, batch);
      requireSync(state, 'STAGING_NOT_FOUND');

      const header = JSON.parse(String(state.header_json)) as SyncHeader;
      this.authorize(header.manifest.scope, actor);
      requireSync(Number(state.expires_at) > now, 'STAGING_EXPIRED');

      const records = validateRecords(input, header);
      requireSync(records.length > 0, 'EMPTY_PAGE');
      requireSync(Number.isSafeInteger(offset) && offset >= 0, 'INVALID_OFFSET');

      const pageHash = sequenceHash(records);
      const prior = this.db
        .prepare('SELECT page_hash, count FROM sync_stage_pages WHERE device_id=? AND batch_id=? AND offset=?')
        .get(device, batch, offset);
      if (prior) {
        requireSync(prior.page_hash === pageHash && Number(prior.count) === records.length, 'PAGE_PAYLOAD_MISMATCH');
        return Number(state.next_offset);
      }

      requireSync(
        offset === Number(state.next_offset) && offset + records.length <= header.manifest.recordCount,
        'PAGE_ORDER_MISMATCH',
      );

      const bytes = Buffer.byteLength(JSON.stringify(records));
      requireSync(Number(state.byte_count) + bytes <= SYNC_LIMITS.stagedBytes, 'STAGING_BYTE_LIMIT');

      const insert = this.db.prepare('INSERT INTO sync_stage_records VALUES(?,?,?,?)');
      records.forEach((record, index) => insert.run(device, batch, offset + index, JSON.stringify(record)));

      this.db
        .prepare('INSERT INTO sync_stage_pages VALUES(?,?,?,?,?)')
        .run(device, batch, offset, pageHash, records.length);
      this.db
        .prepare('UPDATE sync_staging SET next_offset=?, byte_count=byte_count+? WHERE device_id=? AND batch_id=?')
        .run(offset + records.length, bytes, device, batch);

      return offset + records.length;
    });
  }

  *staged(device: string, batch: string): Generator<SyncRecord> {
    const query = this.db.prepare(
      'SELECT record_json FROM sync_stage_records WHERE device_id=? AND batch_id=? ORDER BY position',
    );
    for (const row of query.iterate(device, batch)) {
      yield JSON.parse(String(row.record_json)) as SyncRecord;
    }
  }

  *current(scope: string): Generator<SyncRecord> {
    const query = this.db.prepare(`
      SELECT o.record_json
      FROM sync_current c
      JOIN sync_observations o ON o.id = c.observation_id
      WHERE c.scope_id = ?
      ORDER BY c.position
    `);
    for (const row of query.iterate(scope)) {
      yield JSON.parse(String(row.record_json)) as SyncRecord;
    }
  }

  parent(scope: string): SyncManifest | undefined {
    const row = this.db.prepare(`
      SELECT m.header_json
      FROM sync_scopes s
      JOIN sync_manifests m ON m.id = s.head_manifest
      WHERE s.scope_id = ?
    `).get(scope);
    return row ? (JSON.parse(String(row.header_json)) as SyncHeader).manifest : undefined;
  }

  private writeVisibleRecords(
    scopeId: string,
    manifest: SyncManifest,
    records: Iterable<SyncRecord>,
    rawJsons?: readonly string[],
  ): void {
    // Load existing scope positions in one ordered scan instead of N point queries.
    const existingByPosition = new Map<number, string>();
    const existingQuery = this.db.prepare(
      'SELECT position, observation_id FROM sync_current WHERE scope_id=? ORDER BY position',
    );
    for (const row of existingQuery.iterate(scopeId)) {
      existingByPosition.set(Number(row.position), String(row.observation_id));
    }

    const putObservation = this.db.prepare('INSERT OR IGNORE INTO sync_observations VALUES(?,?,?,?,?)');
    const putEntity = this.db.prepare('INSERT OR IGNORE INTO sync_entities VALUES(?,?,?)');
    const putDelta = this.db.prepare('INSERT INTO sync_changes VALUES(?,?,?,?)');
    const upsertCurrent = this.db.prepare(`
      INSERT INTO sync_current VALUES(?,?,?,?)
      ON CONFLICT(scope_id, position) DO UPDATE SET
        observation_id = excluded.observation_id,
        entity_id = excluded.entity_id
    `);

    let position = 0;
    for (const record of records) {
      const observationId = hash(record);
      if (existingByPosition.get(position) !== observationId) {
        const serialized = rawJsons?.[position] ?? JSON.stringify(record);
        putObservation.run(
          observationId,
          serialized,
          record.event.timestampMs,
          record.event.source,
          record.event.sessionId,
        );
        const entity = syncEntityId(manifest.scope, record);
        putEntity.run(entity, scopeId, record.nativeKey?.keyHash ?? null);
        putDelta.run(manifest.generationId, position, observationId, entity);
        upsertCurrent.run(scopeId, position, observationId, entity);
      }
      position++;
    }

    for (const existingPos of existingByPosition.keys()) {
      if (existingPos >= position) {
        putDelta.run(manifest.generationId, existingPos, null, null);
      }
    }
    this.db.prepare('DELETE FROM sync_current WHERE scope_id=? AND position>=?').run(scopeId, position);
  }

  private recordOrReuseReview(
    scopeId: string,
    device: string,
    batch: string,
    header: SyncHeader,
    initialCode: string,
    actor: SyncActor,
    stagedRecords?: readonly SyncRecord[],
    stagedRaw?: readonly string[],
  ): string {
    const { manifest } = header;
    let code = initialCode;
    const proposal = hash([scopeId, manifest.parent, manifest.sequenceHash, manifest.basisHash, manifest.mappingsHash, code]);

    const existingReview = (
      this.db.prepare('SELECT id, code FROM sync_reviews WHERE scope_id=? AND manifest_id=?').get(scopeId, manifest.manifestHash)
      ?? this.db.prepare('SELECT id, code FROM sync_reviews WHERE proposal_hash=?').get(proposal)
    ) as { id: number; code: string } | undefined;

    let reviewId: number;
    if (existingReview) {
      reviewId = Number(existingReview.id);
      code = String(existingReview.code);
    } else {
      const review = this.db
        .prepare('INSERT INTO sync_reviews(scope_id,manifest_id,code,header_json,created_at,proposal_hash) VALUES(?,?,?,?,?,?)')
        .run(scopeId, manifest.manifestHash, code, JSON.stringify(header), Date.now(), proposal);
      reviewId = Number(review.lastInsertRowid);

      const putObservation = this.db.prepare('INSERT OR IGNORE INTO sync_observations VALUES(?,?,?,?,?)');
      const putMembership = this.db.prepare('INSERT INTO sync_review_members VALUES(?,?,?)');
      const sourceRecords = stagedRecords ?? this.staged(device, batch);
      let position = 0;
      for (const record of sourceRecords) {
        const key = hash(record);
        const serialized = stagedRaw?.[position] ?? JSON.stringify(record);
        putObservation.run(key, serialized, record.event.timestampMs, record.event.source, record.event.sessionId);
        putMembership.run(reviewId, position++, key);
      }
    }

    this.audit('review-receipt-link/1', scopeId, JSON.stringify({ device, batch, reviewId }), actor);
    return code;
  }

  commit(device: string, batch: string, actor: SyncActor, options: CommitOptions = {}): SyncReceipt {
    return this.transaction(() => {
      const oldReceipt = this.receipt(device, batch);
      if (oldReceipt) {
        const origin = this.db
          .prepare('SELECT scope_json FROM sync_origins WHERE scope_id=(SELECT scope_id FROM sync_manifests WHERE id=?)')
          .get(oldReceipt.manifestHash);
        if (origin) this.authorize(JSON.parse(String(origin.scope_json)), actor);
        else requireSync(actor.role === 'owner' || actor.deviceId === device, 'DEVICE_MISMATCH');
        return oldReceipt;
      }

      const stage = this.db
        .prepare('SELECT * FROM sync_staging WHERE device_id=? AND batch_id=?')
        .get(device, batch);
      requireSync(stage, 'STAGING_NOT_FOUND');

      const header = JSON.parse(String(stage.header_json)) as SyncHeader;
      const manifest = header.manifest;
      const scopeId = syncScopeId(manifest.scope);
      this.authorize(manifest.scope, actor);
      requireSync(Number(stage.expires_at) > Date.now(), 'STAGING_EXPIRED');
      requireSync(Number(stage.next_offset) === manifest.recordCount, 'INCOMPLETE_STAGING');

      // Single-pass decode for normal batches; stream for huge batches to cap RSS.
      let cachedRecords: SyncRecord[] | undefined;
      let cachedRaw: string[] | undefined;
      if (manifest.recordCount <= IN_MEMORY_COMMIT_RECORD_LIMIT) {
        cachedRecords = [];
        cachedRaw = [];
        const stageQuery = this.db.prepare(
          'SELECT record_json FROM sync_stage_records WHERE device_id=? AND batch_id=? ORDER BY position',
        );
        for (const row of stageQuery.iterate(device, batch)) {
          const raw = String(row.record_json);
          cachedRaw.push(raw);
          cachedRecords.push(JSON.parse(raw) as SyncRecord);
        }
      }

      requireSync(
        sequenceHash(cachedRecords ?? this.staged(device, batch)) === manifest.sequenceHash,
        'SEQUENCE_HASH_MISMATCH',
      );

      const state = this.db.prepare('SELECT * FROM sync_scopes WHERE scope_id=?').get(scopeId) as StoredScope;
      const parent = this.parent(scopeId);
      const externalLegacyPath = options.externalLegacyPath ?? this.externalLegacyPath;

      let code = '';
      let changed = false;
      let tokenTotal = 0;

      try {
        if (manifest.intent !== 'observe') this.owner(actor);
        if (parent) {
          requireSync(
            manifest.parent?.manifestHash === parent.manifestHash
              && manifest.parent.generationId === parent.generationId,
            'PARENT_MISMATCH',
          );
        }
        const others = Number(
          this.db.prepare('SELECT TOTAL(token_total) n FROM sync_scopes WHERE scope_id!=?').get(scopeId)!.n,
        );
        const evidence = validateEvidence({
          manifest,
          records: cachedRecords ?? this.staged(device, batch),
          current: this.current(scopeId),
          parent,
          fenced: !!state.fenced,
          otherScopeTokenTotal: others,
          beforeVisible: () => {
            this.guardIndependentUsage(header, cachedRecords);
            if (this.legacySupport) {
              checkLegacyAdoptionBeforeVisible(this.db, header);
            }
            if (externalLegacyPath !== undefined) {
              runExternalLegacyGuard(this, externalLegacyPath, header, cachedRecords);
            }
            this.beforeVisible?.(header, actor);
          },
        });
        tokenTotal = evidence.tokenTotal;
        changed = evidence.changed;
      } catch (error) {
        if (!(error instanceof SyncError)) throw error;
        code = error.code;
      }

      this.db
        .prepare('INSERT OR IGNORE INTO sync_manifests VALUES(?,?,?,?)')
        .run(manifest.manifestHash, scopeId, manifest.generationId, JSON.stringify(header));

      if (!code) {
        this.db
          .prepare('INSERT INTO sync_generations(id,scope_id,parent_id,manifest_id,basis_json,mappings_json,token_total) VALUES(?,?,?,?,?,?,?)')
          .run(
            manifest.generationId,
            scopeId,
            state.visible_generation,
            manifest.manifestHash,
            JSON.stringify(header.basis),
            JSON.stringify(header.mappings),
            tokenTotal,
          );

        if (this.legacySupport && applyLegacyAdoptionOnVisible(this, header)) {
          changed = true;
        }
        if (this.onVisible?.(header, actor) === true) {
          changed = true;
        }

        if (changed) {
          this.writeVisibleRecords(scopeId, manifest, cachedRecords ?? this.staged(device, batch), cachedRaw);
          this.bump();
        }

        if (options.fault === 'after-observations') throw new SyncError('INJECTED_FAILURE');
        this.db
          .prepare('UPDATE sync_scopes SET head_manifest=?, head_generation=?, visible_generation=?, fenced=0, token_total=? WHERE scope_id=?')
          .run(manifest.manifestHash, manifest.generationId, manifest.generationId, tokenTotal, scopeId);
        options.onStage?.();
        if (options.fault === 'after-visible') throw new SyncError('INJECTED_FAILURE');
      } else {
        code = this.recordOrReuseReview(scopeId, device, batch, header, code, actor, cachedRecords, cachedRaw);
      }

      const receipt: SyncReceipt = {
        batchId: batch,
        payloadHash: String(stage.payload_hash),
        generationId: manifest.generationId,
        manifestHash: manifest.manifestHash,
        dataRevision: this.revision(),
        status: code ? 'review-required' : 'committed',
        outcome: code ? 'conflict' : !changed ? 'unchanged' : parent ? 'updated' : 'inserted',
        code: code || (!parent || manifest.intent === 'rebase'
          ? 'baseline-observed'
          : !changed
            ? 'unchanged'
            : 'since-enrollment'),
      };

      this.audit(code ? 'review' : manifest.intent, scopeId, manifest.manifestHash, actor);
      if (options.fault === 'before-receipt') throw new SyncError('INJECTED_FAILURE');

      this.db
        .prepare('INSERT INTO sync_receipts VALUES(?,?,?,?)')
        .run(device, batch, stage.payload_hash, JSON.stringify(receipt));
      if (receipt.status === 'committed') {
        this.db.prepare('INSERT INTO sync_receipt_clock VALUES(?,?,?)').run(device, batch, Date.now());
      }

      // Review proposals keep immutable normalized members; TTL applies only to transport staging.
      this.clearStage(device, batch);
      return receipt;
    });
  }

  ingest(
    header: SyncHeader,
    records: SyncRecord[],
    actor: SyncActor,
    options: CommitOptions = {},
  ): SyncReceipt {
    requireSync(
      records.length === header.manifest.recordCount && sequenceHash(records) === header.manifest.sequenceHash,
      'SEQUENCE_HASH_MISMATCH',
    );
    const begun = this.begin(header, actor);
    if (begun.receipt) return begun.receipt;

    let offset = begun.nextOffset;
    while (offset < records.length) {
      const page: SyncRecord[] = [];
      let bytes = 2;
      while (offset + page.length < records.length && page.length < SYNC_LIMITS.pageRecords) {
        const record = records[offset + page.length];
        const size = Buffer.byteLength(JSON.stringify(record)) + (page.length ? 1 : 0);
        if (bytes + size > SYNC_LIMITS.pageBytes) break;
        page.push(record);
        bytes += size;
      }
      requireSync(page.length, 'PAGE_BYTE_LIMIT');
      this.stage(header.manifest.scope.deviceId, header.batchId, offset, page, actor);
      offset += page.length;
    }

    return this.commit(header.manifest.scope.deviceId, header.batchId, actor, options);
  }

  clearStage(device: string, batch: string): void {
    for (const table of ['sync_stage_records', 'sync_stage_pages', 'sync_staging']) {
      this.db.prepare(`DELETE FROM ${table} WHERE device_id=? AND batch_id=?`).run(device, batch);
    }
  }

  cleanup(now = Date.now()): number {
    return this.transaction(() => {
      const expired = this.db
        .prepare('SELECT device_id, batch_id FROM sync_staging WHERE expires_at<=?')
        .all(now);
      for (const row of expired) {
        this.clearStage(String(row.device_id), String(row.batch_id));
      }

      const orphans = this.db.prepare(`
        SELECT DISTINCT device_id, batch_id FROM sync_stage_pages p
        WHERE NOT EXISTS (SELECT 1 FROM sync_staging s WHERE s.device_id=p.device_id AND s.batch_id=p.batch_id)
        UNION
        SELECT DISTINCT device_id, batch_id FROM sync_stage_records r
        WHERE NOT EXISTS (SELECT 1 FROM sync_staging s WHERE s.device_id=r.device_id AND s.batch_id=r.batch_id)
      `).all();
      for (const row of orphans) {
        this.clearStage(String(row.device_id), String(row.batch_id));
      }

      return expired.length + orphans.length;
    });
  }

  reviews(actor: SyncActor) {
    this.owner(actor);
    return this.db.prepare(`
      SELECT r.id, r.scope_id, r.manifest_id, r.code, r.created_at, x.resolution_json
      FROM sync_reviews r
      LEFT JOIN sync_review_resolutions x ON x.review_id = r.id
      ORDER BY r.id
    `).all();
  }

  reviewSummaries(actor: SyncActor, limit = 100): ReviewSummary[] {
    this.owner(actor);
    return listReviewSummaries(this.db, limit);
  }

  reviewPage(reviewId: number, offset: number, limit: number, actor: SyncActor) {
    this.owner(actor);
    requireSync(
      Number.isSafeInteger(offset)
        && offset >= 0
        && Number.isSafeInteger(limit)
        && limit > 0
        && limit <= SYNC_LIMITS.pageRecords,
      'INVALID_READ_PAGE',
    );

    const review = this.db.prepare('SELECT header_json, code FROM sync_reviews WHERE id=?').get(reviewId);
    requireSync(review, 'REVIEW_NOT_FOUND');

    const records: SyncRecord[] = [];
    let bytes = 2;
    const query = this.db.prepare(`
      SELECT o.record_json
      FROM sync_review_members m
      JOIN sync_observations o ON o.id = m.observation_id
      WHERE m.review_id = ? AND m.position >= ?
      ORDER BY m.position
      LIMIT ?
    `);

    for (const row of query.iterate(reviewId, offset, limit)) {
      const value = String(row.record_json);
      const size = Buffer.byteLength(value) + (records.length ? 1 : 0);
      if (bytes + size > SYNC_LIMITS.pageBytes) break;
      records.push(JSON.parse(value) as SyncRecord);
      bytes += size;
    }

    return {
      header: JSON.parse(String(review.header_json)) as SyncHeader,
      code: String(review.code),
      records,
      nextOffset: offset + records.length,
    };
  }

  resolveReview(reviewId: number, actor: SyncActor, committedSuccessor?: string): void {
    this.owner(actor);
    this.transaction(() => {
      const review = this.db
        .prepare('SELECT scope_id, header_json FROM sync_reviews WHERE id=?')
        .get(reviewId) as { scope_id: string; header_json: string } | undefined;
      requireSync(review, 'REVIEW_NOT_FOUND');

      if (committedSuccessor) {
        const reviewHeader = JSON.parse(review.header_json) as SyncHeader;
        const parentManifestHash = reviewHeader.manifest.parent?.manifestHash;
        requireSync(committedSuccessor !== parentManifestHash, 'COMMITTED_SUCCESSOR_REQUIRED');
        requireSync(
          this.db
            .prepare('SELECT 1 FROM sync_scopes WHERE scope_id=? AND head_manifest=?')
            .get(review.scope_id, committedSuccessor),
          'COMMITTED_SUCCESSOR_REQUIRED',
        );
      }

      if (this.db.prepare('SELECT 1 FROM sync_review_resolutions WHERE review_id=?').get(reviewId)) return;

      this.db
        .prepare('INSERT INTO sync_review_resolutions VALUES(?,?)')
        .run(
          reviewId,
          JSON.stringify({
            actor,
            disposition: committedSuccessor ? 'accepted-successor' : 'dismissed',
            committedSuccessor,
          }),
        );
      this.bump();
      this.audit('review-resolved', String(review.scope_id), String(reviewId), actor);
    });
  }

  acceptReview(reviewId: number, actor: SyncActor): {
    ok: boolean;
    id: number;
    disposition: string;
    committedSuccessor: string;
    revision: number;
    receipt: SyncReceipt;
  } {
    this.owner(actor);
    return this.transaction(() => {
      const review = this.db.prepare('SELECT * FROM sync_reviews WHERE id=?').get(reviewId);
      requireSync(review, 'REVIEW_NOT_FOUND');
      assertReviewAcceptanceAllowed(String(review.code));
      requireSync(
        !this.db.prepare('SELECT 1 FROM sync_review_resolutions WHERE review_id=?').get(reviewId),
        'REVIEW_ALREADY_RESOLVED',
      );

      const header = JSON.parse(String(review.header_json)) as SyncHeader;
      const manifest = header.manifest;
      const scopeId = syncScopeId(manifest.scope);
      requireSync(String(review.scope_id) === scopeId, 'REVIEW_SCOPE_MISMATCH');
      requireSync(String(review.manifest_id) === manifest.manifestHash, 'REVIEW_MANIFEST_MISMATCH');

      const state = this.db.prepare('SELECT * FROM sync_scopes WHERE scope_id=?').get(scopeId) as StoredScope;
      requireSync(state, 'SCOPE_NOT_FOUND');
      requireSync(!state.fenced, 'ROLLED_BACK_LINEAGE');
      requireSync(
        manifest.parent
          ? manifest.parent.manifestHash === state.head_manifest
            && manifest.parent.generationId === state.head_generation
          : state.head_manifest === null,
        'REVIEW_OUT_OF_ORDER',
      );

      const rows = this.db.prepare(`
        SELECT m.position, m.observation_id, o.record_json
        FROM sync_review_members m
        JOIN sync_observations o ON o.id = m.observation_id
        WHERE m.review_id = ?
        ORDER BY m.position
      `).all(reviewId) as { position: number; observation_id: string; record_json: string }[];

      requireSync(rows.length === manifest.recordCount, 'RECORD_COUNT_MISMATCH');
      requireSync(rows.every((row, index) => Number(row.position) === index), 'REVIEW_MEMBERS_NOT_CONTIGUOUS');

      const rawJsons = rows.map(row => String(row.record_json));
      const records = rawJsons.map(raw => JSON.parse(raw) as SyncRecord);
      requireSync(sequenceHash(records) === manifest.sequenceHash, 'SEQUENCE_HASH_MISMATCH');

      const parent = this.parent(scopeId);
      const others = Number(
        this.db.prepare('SELECT TOTAL(token_total) n FROM sync_scopes WHERE scope_id!=?').get(scopeId)!.n,
      );
      const evidence = validateEvidence({
        manifest,
        records,
        current: this.current(scopeId),
        parent,
        fenced: false,
        otherScopeTokenTotal: others,
        beforeVisible: () => {
          if (this.legacySupport) {
            checkLegacyAdoptionBeforeVisible(this.db, header);
          }
          this.beforeVisible?.(header, actor);
        },
      });

      const collision = this.db
        .prepare('SELECT id, manifest_id FROM sync_generations WHERE id=? OR (scope_id=? AND manifest_id=?) LIMIT 1')
        .get(manifest.generationId, scopeId, manifest.manifestHash);
      if (collision) throw new SyncError('GENERATION_COLLISION');

      const priorManifest = this.db
        .prepare('SELECT header_json FROM sync_manifests WHERE id=?')
        .get(manifest.manifestHash);
      requireSync(
        !priorManifest || hash(JSON.parse(String(priorManifest.header_json))) === hash(header),
        'MANIFEST_COLLISION',
      );

      this.db
        .prepare('INSERT OR IGNORE INTO sync_manifests VALUES(?,?,?,?)')
        .run(manifest.manifestHash, scopeId, manifest.generationId, JSON.stringify(header));
      this.db
        .prepare('INSERT INTO sync_generations(id,scope_id,parent_id,manifest_id,basis_json,mappings_json,token_total) VALUES(?,?,?,?,?,?,?)')
        .run(
          manifest.generationId,
          scopeId,
          state.visible_generation,
          manifest.manifestHash,
          JSON.stringify(header.basis),
          JSON.stringify(header.mappings),
          evidence.tokenTotal,
        );

      let visibleChanged = evidence.changed;
      if (this.legacySupport && applyLegacyAdoptionOnVisible(this, header)) {
        visibleChanged = true;
      }
      if (this.onVisible?.(header, actor) === true) {
        visibleChanged = true;
      }

      if (visibleChanged) {
        this.writeVisibleRecords(scopeId, manifest, records, rawJsons);
      }

      this.bump();
      this.db
        .prepare('UPDATE sync_scopes SET head_manifest=?, head_generation=?, visible_generation=?, fenced=0, token_total=? WHERE scope_id=?')
        .run(manifest.manifestHash, manifest.generationId, manifest.generationId, evidence.tokenTotal, scopeId);

      const payload = hash(header);
      const receipt: SyncReceipt = {
        batchId: header.batchId,
        payloadHash: payload,
        generationId: manifest.generationId,
        manifestHash: manifest.manifestHash,
        dataRevision: this.revision(),
        status: 'committed',
        outcome: 'updated',
        code: 'owner-reviewed',
      };

      const priorReceipt = this.receipt(manifest.scope.deviceId, header.batchId);
      if (priorReceipt) {
        requireSync(priorReceipt.payloadHash === payload, 'RECEIPT_PAYLOAD_MISMATCH');
        requireSync(
          priorReceipt.status === 'review-required' || priorReceipt.status === 'committed',
          'RECEIPT_CONFLICT',
        );
        requireSync(priorReceipt.manifestHash === manifest.manifestHash, 'RECEIPT_CONFLICT');
        this.db
          .prepare('UPDATE sync_receipts SET receipt_json=? WHERE device_id=? AND batch_id=? AND payload_hash=?')
          .run(JSON.stringify(receipt), manifest.scope.deviceId, header.batchId, payload);
      } else {
        this.db
          .prepare('INSERT INTO sync_receipts VALUES(?,?,?,?)')
          .run(manifest.scope.deviceId, header.batchId, payload, JSON.stringify(receipt));
      }

      this.db
        .prepare('INSERT OR IGNORE INTO sync_receipt_clock VALUES(?,?,?)')
        .run(manifest.scope.deviceId, header.batchId, Date.now());
      this.db
        .prepare('INSERT INTO sync_review_resolutions VALUES(?,?)')
        .run(
          reviewId,
          JSON.stringify({ actor, disposition: 'accepted-successor', committedSuccessor: manifest.manifestHash }),
        );
      this.audit('review-accepted', scopeId, manifest.manifestHash, actor);

      return {
        ok: true,
        id: reviewId,
        disposition: 'accepted-successor',
        committedSuccessor: manifest.manifestHash,
        revision: this.revision(),
        receipt,
      };
    });
  }

  currentPage(scope: SyncScope, offset: number, limit: number, actor: SyncActor, expectedRevision?: number) {
    this.authorize(scope, actor);
    requireSync(
      Number.isSafeInteger(offset)
        && offset >= 0
        && Number.isSafeInteger(limit)
        && limit > 0
        && limit <= SYNC_LIMITS.pageRecords,
      'INVALID_READ_PAGE',
    );

    this.db.exec('BEGIN');
    let committed = false;
    try {
      const dataRevision = this.revision();
      requireSync(expectedRevision === undefined || expectedRevision === dataRevision, 'READ_REVISION_CHANGED');

      const records: SyncRecord[] = [];
      let bytes = 2;
      const query = this.db.prepare(`
        SELECT o.record_json
        FROM sync_current c
        JOIN sync_observations o ON o.id = c.observation_id
        WHERE c.scope_id = ? AND c.position >= ?
        ORDER BY c.position
        LIMIT ?
      `);

      for (const row of query.iterate(syncScopeId(scope), offset, limit)) {
        const value = String(row.record_json);
        const size = Buffer.byteLength(value) + (records.length ? 1 : 0);
        if (bytes + size > SYNC_LIMITS.pageBytes) break;
        records.push(JSON.parse(value) as SyncRecord);
        bytes += size;
      }

      this.db.exec('COMMIT');
      committed = true;
      return { records, nextOffset: offset + records.length, dataRevision };
    } finally {
      if (!committed) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Preserve the original error if SQLite already rolled back.
        }
      }
    }
  }

  protected rebuildScope(scope: string, generation: string | null): void {
    this.db.prepare('DELETE FROM sync_current WHERE scope_id=?').run(scope);
    if (generation) {
      this.db.prepare(`
        WITH RECURSIVE chain(id, depth) AS (
          SELECT ?, 0
          UNION ALL
          SELECT g.parent_id, c.depth + 1
          FROM sync_generations g
          JOIN chain c ON g.id = c.id
          WHERE g.parent_id IS NOT NULL
        ),
        ranked AS (
          SELECT
            d.position,
            d.observation_id,
            d.entity_id,
            ROW_NUMBER() OVER (PARTITION BY d.position ORDER BY c.depth) rank
          FROM sync_changes d
          JOIN chain c ON c.id = d.generation_id
        )
        INSERT INTO sync_current
        SELECT ?, position, observation_id, entity_id
        FROM ranked
        WHERE rank = 1 AND observation_id IS NOT NULL
      `).run(generation, scope);
    }

    const total = generation
      ? this.db.prepare('SELECT token_total FROM sync_generations WHERE id=?').get(generation)!.token_total
      : 0;
    this.db.prepare('UPDATE sync_scopes SET token_total=? WHERE scope_id=?').run(total, scope);
  }

  rollback(generation: string, actor: SyncActor): void {
    this.owner(actor);
    this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM sync_generations WHERE id=?').get(generation);
      requireSync(row, 'GENERATION_NOT_FOUND');
      if (Number(row.rolled)) return;

      const scope = String(row.scope_id);
      const visible = this.db.prepare('SELECT visible_generation FROM sync_scopes WHERE scope_id=?').get(scope)!;
      this.db.prepare('UPDATE sync_generations SET rolled=1 WHERE id=?').run(generation);

      if (visible.visible_generation === generation) {
        let selected = row.parent_id;
        while (selected) {
          const candidate = this.db
            .prepare('SELECT parent_id, rolled FROM sync_generations WHERE id=?')
            .get(selected)!;
          if (!Number(candidate.rolled)) break;
          selected = candidate.parent_id;
        }
        this.rebuildScope(scope, selected ? String(selected) : null);
        const tokens = selected
          ? this.db.prepare('SELECT token_total FROM sync_generations WHERE id=?').get(selected)!.token_total
          : 0;
        this.db
          .prepare('UPDATE sync_scopes SET visible_generation=?, fenced=1, token_total=? WHERE scope_id=?')
          .run(selected, tokens, scope);
        this.bump();
      }

      this.audit('rollback', scope, generation, actor);
    });
  }

  rebuild(actor: SyncActor): void {
    this.owner(actor);
    this.transaction(() => {
      for (const row of this.db.prepare('SELECT scope_id, visible_generation FROM sync_scopes').all()) {
        this.rebuildScope(String(row.scope_id), row.visible_generation ? String(row.visible_generation) : null);
      }
      if (this.legacySupport) {
        rebuildLegacyProjection(this);
        rebuildLegacyProvenance(this);
      }
    });
  }

  // Legacy V1 compatibility methods (delegated to legacy-support.ts; retired in Wave 2.3).
  legacyReviews(actor: SyncActor) {
    return listLegacyReviews(this, actor);
  }

  rebuildProvenance(): void {
    rebuildLegacyProvenance(this);
  }

  rebuildLegacyProjection(): void {
    rebuildLegacyProjection(this);
  }

  migrateV1(sourcePath: string, actor: SyncActor, stopAfter = Infinity): number {
    return migrateV1Ledger(this, sourcePath, actor, stopAfter);
  }

  adopt(header: SyncHeader, batchId: string, actor: SyncActor, mode: 'exact' | 'owner-reviewed' = 'exact'): void {
    adoptLegacyBatch(this, header, batchId, actor, mode);
  }
}

// Compatibility aliases so existing callers/tests migrate smoothly without class hierarchy bloat.
export const SyncStore = SyncLedger;
export type SyncStore = SyncLedger;
export const SyncService = SyncLedger;
export type SyncService = SyncLedger;

export class CompatibleSyncService extends SyncLedger {
  constructor(path: string, options: Omit<SyncLedgerOptions, 'legacySupport'> = {}) {
    super(path, { ...options, legacySupport: true });
  }
}

export function resolveScope(
  ledger: SyncLedger,
  input: Pick<SyncScope, 'source' | 'sessionId' | 'stream'>,
  actor: SyncActor,
  legacyPath?: string,
  now = Date.now(),
) {
  return ledger.resolveScope(input, actor, legacyPath, now);
}

export function guardExternalLegacy(
  ledger: SyncLedger,
  legacyPath: string | undefined,
  header: SyncHeader,
): void {
  runExternalLegacyGuard(ledger, legacyPath, header);
}
