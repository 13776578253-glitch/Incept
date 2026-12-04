import { DatabaseSync } from 'node:sqlite';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  SYNC_LIMITS,
  hash,
  validateHeader,
  type SyncReceipt,
  type SyncRecord,
  type SyncScope,
} from '@incept/dashboard/sync/wire';
import type { ParentCapture, RecoveryRange, SessionIsolation, buildCandidate } from '@incept/dashboard/capture';

export type Candidate = ReturnType<typeof buildCandidate>;

export type HistoricalSealDecision = {
  deviceId: string;
  manifestHash: string;
  generationId: string;
  receipt: SyncReceipt;
  reason: string;
  owner: { subject: string; decisionId: string };
  disposition?: 'sealed' | 'isolated';
};

export type HistoricalSeal = HistoricalSealDecision & {
  scope: string;
  source: ParentCapture['header']['manifest']['scope']['source'];
  sessionId: string;
  parentHash: string;
  proofHash: string;
  signature: string;
};

export type SupersededScope = {
  source: ParentCapture['header']['manifest']['scope']['source'];
  sessionId: string;
  coveredBySessionId: string;
  reason: string;
};

export type C1MigrationSummary = {
  migrated: boolean;
  backupPath: string | null;
  anchors: number;
  receipts: number;
  historicalSeals: number;
  sessionIsolations: number;
  purgedSupersededRecords: number;
  contentDigest?: string;
};

export type AgentStateOptions = {
  readOnly?: boolean;
  allowMigration?: boolean;
};

const MAX_CANDIDATE_BYTES = 128 * 1024 ** 2;
const MAX_OUTBOX_BYTES = 256 * 1024 ** 2;
const ACTIVE_OUTBOX_STATES = "('pending','review','held','quarantined','lineage')";

export const C1_STATE_SCHEMA = `
PRAGMA journal_mode=WAL;
PRAGMA synchronous=FULL;
PRAGMA busy_timeout=1000;
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scope_anchor(
  scope TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('lineage', 'head')),
  parent_json TEXT NOT NULL,
  signature TEXT NOT NULL,
  receipt_json TEXT,
  token_total INTEGER
);
CREATE TABLE IF NOT EXISTS outbox(
  serial INTEGER PRIMARY KEY,
  batch TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  header_json TEXT NOT NULL,
  proof_json TEXT NOT NULL,
  signature TEXT NOT NULL,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  admitted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS outbox_scope ON outbox(scope, serial);
CREATE TABLE IF NOT EXISTS records(
  batch TEXT NOT NULL,
  position INTEGER NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY(batch, position)
);
CREATE TABLE IF NOT EXISTS receipts(
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  batch TEXT NOT NULL UNIQUE,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS commands(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS remote_jobs(
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  cursor INTEGER,
  result_json TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS session_isolations(
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  session_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  occurrences INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS historical_seals(
  scope TEXT PRIMARY KEY,
  seal_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export function scopeKey(source: string, sessionId: string, stream?: SyncScope['stream']): string {
  return hash(stream ? [source, sessionId, stream] : [source, sessionId]);
}

export function localScopeKey(scope: Pick<SyncScope, 'source' | 'sessionId' | 'stream'>): string {
  return scopeKey(scope.source, scope.sessionId, scope.stream);
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

function receiptsHasSeqColumn(db: DatabaseSync): boolean {
  const columns = db.prepare('PRAGMA table_info(receipts)').all() as Array<{ name: string }>;
  return columns.some(col => col.name === 'seq');
}

function needsC1Migration(dbPath: string): boolean {
  if (!existsSync(dbPath)) return false;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const hasOldLineage = tableExists(db, 'lineage') || tableExists(db, 'heads') || tableExists(db, 'lineage_tokens');
    const hasNewAnchor = tableExists(db, 'scope_anchor');
    const hasReceipts = tableExists(db, 'receipts');
    if (hasOldLineage && !hasNewAnchor) return true;
    if (hasReceipts && !receiptsHasSeqColumn(db)) return true;
    return false;
  } finally {
    db.close();
  }
}

/**
 * Atomically migrates a legacy pre-C1 state.db into C1 schema at targetPath.
 * Preserves 100% of anchors, receipts (mapping old rowid -> explicit seq),
 * historical_seals, session_isolations, remote_jobs, commands, and meta while
 * purging leftover records from terminal 'superseded' outbox batches.
 */
function digestRows(rows: Iterable<unknown[]>): string {
  const hasher = createHash('sha256');
  for (const row of rows) {
    hasher.update(JSON.stringify(row));
    hasher.update('\n');
  }
  return hasher.digest('hex');
}

function computeC1ContentDigest(db: DatabaseSync): string {
  const sections = {
    meta: digestRows(
      (db.prepare('SELECT key, value FROM meta ORDER BY key').all() as Array<Record<string, unknown>>)
        .map(r => [r.key, r.value]),
    ),
    scopeAnchor: digestRows(
      (db.prepare('SELECT scope, kind, parent_json, signature, receipt_json, token_total FROM scope_anchor ORDER BY scope').all() as Array<Record<string, unknown>>)
        .map(r => [r.scope, r.kind, r.parent_json, r.signature, r.receipt_json ?? null, r.token_total ?? null]),
    ),
    outbox: digestRows(
      (db.prepare('SELECT serial, batch, scope, header_json, proof_json, signature, state, attempts, next_retry, error, admitted FROM outbox ORDER BY serial').all() as Array<Record<string, unknown>>)
        .map(r => [r.serial, r.batch, r.scope, r.header_json, r.proof_json, r.signature, r.state, r.attempts, r.next_retry, r.error ?? null, r.admitted]),
    ),
    records: digestRows(
      (db.prepare('SELECT batch, position, json FROM records ORDER BY batch, position').all() as Array<Record<string, unknown>>)
        .map(r => [r.batch, r.position, r.json]),
    ),
    receipts: digestRows(
      (db.prepare('SELECT seq, batch, json FROM receipts ORDER BY seq').all() as Array<Record<string, unknown>>)
        .map(r => [r.seq, r.batch, r.json]),
    ),
    commands: digestRows(
      (db.prepare('SELECT id, kind, state, at FROM commands ORDER BY id').all() as Array<Record<string, unknown>>)
        .map(r => [r.id, r.kind, r.state, r.at]),
    ),
    remoteJobs: digestRows(
      (db.prepare('SELECT id, expires_at, state, cursor, result_json, attempts, next_retry FROM remote_jobs ORDER BY id').all() as Array<Record<string, unknown>>)
        .map(r => [r.id, r.expires_at, r.state, r.cursor ?? null, r.result_json ?? null, r.attempts, r.next_retry]),
    ),
    isolations: digestRows(
      (db.prepare('SELECT id, source, session_id, reason, detail_json, first_seen, last_seen, occurrences, active FROM session_isolations ORDER BY id').all() as Array<Record<string, unknown>>)
        .map(r => [r.id, r.source, r.session_id, r.reason, r.detail_json, r.first_seen, r.last_seen, r.occurrences, r.active]),
    ),
    seals: digestRows(
      (db.prepare('SELECT scope, seal_json, created_at FROM historical_seals ORDER BY scope').all() as Array<Record<string, unknown>>)
        .map(r => [r.scope, r.seal_json, r.created_at]),
    ),
  };
  return createHash('sha256').update(JSON.stringify(sections)).digest('hex');
}

function computeSourceExpectedDigest(src: DatabaseSync): string {
  const has = (name: string) => tableExists(src, name);
  const tokenMap = new Map<string, number>();
  if (has('lineage_tokens')) {
    for (const row of src.prepare('SELECT scope, token_total FROM lineage_tokens').iterate()) {
      tokenMap.set(String(row.scope), Number(row.token_total));
    }
  }
  const anchors = new Map<string, unknown[]>();
  if (has('lineage')) {
    for (const row of src.prepare('SELECT scope, parent_json, signature, receipt_json FROM lineage').iterate()) {
      const scope = String(row.scope);
      anchors.set(scope, [scope, 'lineage', row.parent_json, row.signature, row.receipt_json ?? null, tokenMap.has(scope) ? tokenMap.get(scope)! : null]);
    }
  }
  if (has('heads')) {
    for (const row of src.prepare('SELECT scope, parent_json, signature FROM heads').iterate()) {
      const scope = String(row.scope);
      if (!anchors.has(scope)) {
        anchors.set(scope, [scope, 'head', row.parent_json, row.signature, null, null]);
      }
    }
  }
  const supersededBatches = new Set<string>();
  const outboxRows: unknown[][] = [];
  if (has('outbox')) {
    for (const r of src.prepare('SELECT serial, batch, scope, header_json, proof_json, signature, state, attempts, next_retry, error, admitted FROM outbox ORDER BY serial').iterate()) {
      if (String(r.state) === 'superseded') supersededBatches.add(String(r.batch));
      outboxRows.push([r.serial, r.batch, r.scope, r.header_json, r.proof_json, r.signature, r.state, r.attempts, r.next_retry, r.error ?? null, r.admitted]);
    }
  }
  const recordRows: unknown[][] = [];
  if (has('records')) {
    for (const r of src.prepare('SELECT batch, position, json FROM records ORDER BY batch, position').iterate()) {
      if (!supersededBatches.has(String(r.batch))) {
        recordRows.push([r.batch, r.position, r.json]);
      }
    }
  }
  const receiptRows: unknown[][] = [];
  if (has('receipts')) {
    const q = receiptsHasSeqColumn(src)
      ? 'SELECT seq, batch, json FROM receipts ORDER BY seq'
      : 'SELECT rowid AS seq, batch, json FROM receipts ORDER BY rowid';
    for (const r of src.prepare(q).iterate()) {
      receiptRows.push([r.seq, r.batch, r.json]);
    }
  }
  const sections = {
    meta: digestRows(
      has('meta')
        ? (src.prepare('SELECT key, value FROM meta ORDER BY key').all() as Array<Record<string, unknown>>).map(r => [r.key, r.value])
        : [],
    ),
    scopeAnchor: digestRows([...anchors.keys()].sort().map(key => anchors.get(key)!)),
    outbox: digestRows(outboxRows),
    records: digestRows(recordRows),
    receipts: digestRows(receiptRows),
    commands: digestRows(
      has('commands')
        ? (src.prepare('SELECT id, kind, state, at FROM commands ORDER BY id').all() as Array<Record<string, unknown>>).map(r => [r.id, r.kind, r.state, r.at])
        : [],
    ),
    remoteJobs: digestRows(
      has('remote_jobs')
        ? (src.prepare('SELECT id, expires_at, state, cursor, result_json, attempts, next_retry FROM remote_jobs ORDER BY id').all() as Array<Record<string, unknown>>)
            .map(r => [r.id, r.expires_at, r.state, r.cursor ?? null, r.result_json ?? null, r.attempts, r.next_retry])
        : [],
    ),
    isolations: digestRows(
      has('session_isolations')
        ? (src.prepare('SELECT id, source, session_id, reason, detail_json, first_seen, last_seen, occurrences, active FROM session_isolations ORDER BY id').all() as Array<Record<string, unknown>>)
            .map(r => [r.id, r.source, r.session_id, r.reason, r.detail_json, r.first_seen, r.last_seen, r.occurrences, r.active])
        : [],
    ),
    seals: digestRows(
      has('historical_seals')
        ? (src.prepare('SELECT scope, seal_json, created_at FROM historical_seals ORDER BY scope').all() as Array<Record<string, unknown>>)
            .map(r => [r.scope, r.seal_json, r.created_at])
        : [],
    ),
  };
  return createHash('sha256').update(JSON.stringify(sections)).digest('hex');
}

export function migrateStateDbToC1(sourcePath: string, targetPath: string): Omit<C1MigrationSummary, 'backupPath'> {
  const src = new DatabaseSync(sourcePath, { readOnly: true });
  const dst = new DatabaseSync(targetPath);

  try {
    src.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
    dst.exec(C1_STATE_SCHEMA);
    dst.exec('BEGIN IMMEDIATE');

    const hasMeta = tableExists(src, 'meta');
    const hasLineage = tableExists(src, 'lineage');
    const hasHeads = tableExists(src, 'heads');
    const hasLineageTokens = tableExists(src, 'lineage_tokens');
    const hasOutbox = tableExists(src, 'outbox');
    const hasRecords = tableExists(src, 'records');
    const hasReceipts = tableExists(src, 'receipts');
    const hasCommands = tableExists(src, 'commands');
    const hasRemoteJobs = tableExists(src, 'remote_jobs');
    const hasIsolations = tableExists(src, 'session_isolations');
    const hasSeals = tableExists(src, 'historical_seals');

    let expectedMeta = 0;
    if (hasMeta) {
      const insertMeta = dst.prepare('INSERT INTO meta(key, value) VALUES(?, ?)');
      for (const row of src.prepare('SELECT key, value FROM meta').iterate()) {
        insertMeta.run(row.key, row.value);
        expectedMeta++;
      }
    }

    const tokenMap = new Map<string, number>();
    if (hasLineageTokens) {
      for (const row of src.prepare('SELECT scope, token_total FROM lineage_tokens').iterate()) {
        tokenMap.set(String(row.scope), Number(row.token_total));
      }
    }

    const expectedAnchorScopes = new Set<string>();
    const putAnchor = dst.prepare(
      'INSERT INTO scope_anchor(scope, kind, parent_json, signature, receipt_json, token_total) VALUES(?, ?, ?, ?, ?, ?)',
    );
    if (hasLineage) {
      for (const row of src.prepare('SELECT scope, parent_json, signature, receipt_json FROM lineage').iterate()) {
        const scope = String(row.scope);
        expectedAnchorScopes.add(scope);
        putAnchor.run(
          scope,
          'lineage',
          row.parent_json,
          row.signature,
          row.receipt_json,
          tokenMap.has(scope) ? tokenMap.get(scope)! : null,
        );
      }
    }
    if (hasHeads) {
      const putHead = dst.prepare(
        'INSERT OR IGNORE INTO scope_anchor(scope, kind, parent_json, signature, receipt_json, token_total) VALUES(?, ?, ?, ?, NULL, NULL)',
      );
      for (const row of src.prepare('SELECT scope, parent_json, signature FROM heads').iterate()) {
        const scope = String(row.scope);
        expectedAnchorScopes.add(scope);
        putHead.run(scope, 'head', row.parent_json, row.signature);
      }
    }

    let expectedOutbox = 0;
    const supersededBatches = new Set<string>();
    if (hasOutbox) {
      const insertOutbox = dst.prepare(
        'INSERT INTO outbox(serial, batch, scope, header_json, proof_json, signature, state, attempts, next_retry, error, admitted) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      );
      for (const row of src.prepare('SELECT * FROM outbox ORDER BY serial').iterate()) {
        insertOutbox.run(
          row.serial,
          row.batch,
          row.scope,
          row.header_json,
          row.proof_json,
          row.signature,
          row.state,
          row.attempts,
          row.next_retry,
          row.error,
          row.admitted,
        );
        if (String(row.state) === 'superseded') {
          supersededBatches.add(String(row.batch));
        }
        expectedOutbox++;
      }
    }

    let purgedSupersededRecords = 0;
    if (hasRecords) {
      const insertRecord = dst.prepare('INSERT INTO records(batch, position, json) VALUES(?, ?, ?)');
      for (const row of src.prepare('SELECT batch, position, json FROM records').iterate()) {
        if (supersededBatches.has(String(row.batch))) {
          purgedSupersededRecords++;
          continue;
        }
        insertRecord.run(row.batch, row.position, row.json);
      }
    }

    let expectedReceipts = 0;
    if (hasReceipts) {
      const hasSeq = receiptsHasSeqColumn(src);
      const query = hasSeq
        ? 'SELECT seq, batch, json FROM receipts ORDER BY seq'
        : 'SELECT rowid AS seq, batch, json FROM receipts ORDER BY rowid';
      const insertReceipt = dst.prepare('INSERT INTO receipts(seq, batch, json) VALUES(?, ?, ?)');
      for (const row of src.prepare(query).iterate()) {
        insertReceipt.run(row.seq, row.batch, row.json);
        expectedReceipts++;
      }
    }

    if (hasCommands) {
      const insertCmd = dst.prepare('INSERT INTO commands(id, kind, state, at) VALUES(?, ?, ?, ?)');
      for (const row of src.prepare('SELECT id, kind, state, at FROM commands').iterate()) {
        insertCmd.run(row.id, row.kind, row.state, row.at);
      }
    }

    let expectedJobs = 0;
    if (hasRemoteJobs) {
      const insertJob = dst.prepare(
        'INSERT INTO remote_jobs(id, expires_at, state, cursor, result_json, attempts, next_retry) VALUES(?,?,?,?,?,?,?)',
      );
      for (const row of src.prepare('SELECT * FROM remote_jobs').iterate()) {
        insertJob.run(row.id, row.expires_at, row.state, row.cursor, row.result_json, row.attempts, row.next_retry);
        expectedJobs++;
      }
    }

    let expectedIsolations = 0;
    if (hasIsolations) {
      const insertIso = dst.prepare(
        'INSERT INTO session_isolations(id, source, session_id, reason, detail_json, first_seen, last_seen, occurrences, active) VALUES(?,?,?,?,?,?,?,?,?)',
      );
      for (const row of src.prepare('SELECT * FROM session_isolations').iterate()) {
        insertIso.run(
          row.id,
          row.source,
          row.session_id,
          row.reason,
          row.detail_json,
          row.first_seen,
          row.last_seen,
          row.occurrences,
          row.active,
        );
        expectedIsolations++;
      }
    }

    let expectedSeals = 0;
    if (hasSeals) {
      const insertSeal = dst.prepare('INSERT INTO historical_seals(scope, seal_json, created_at) VALUES(?, ?, ?)');
      for (const row of src.prepare('SELECT scope, seal_json, created_at FROM historical_seals').iterate()) {
        insertSeal.run(row.scope, row.seal_json, row.created_at);
        expectedSeals++;
      }
    }

    dst.exec('COMMIT');

    // Strict count + content-level SHA-256 parity verification before finalizing.
    const countOf = (table: string) => Number(dst.prepare(`SELECT COUNT(*) n FROM ${table}`).get()!.n);
    const integrity = dst.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
    const expectedDigest = computeSourceExpectedDigest(src);
    const actualDigest = computeC1ContentDigest(dst);
    if (
      integrity?.quick_check !== 'ok'
      || countOf('meta') !== expectedMeta
      || countOf('scope_anchor') !== expectedAnchorScopes.size
      || countOf('outbox') !== expectedOutbox
      || countOf('receipts') !== expectedReceipts
      || countOf('remote_jobs') !== expectedJobs
      || countOf('session_isolations') !== expectedIsolations
      || countOf('historical_seals') !== expectedSeals
      || actualDigest !== expectedDigest
    ) {
      throw new Error('C1_MIGRATION_VERIFICATION_FAILED');
    }

    // Flush WAL and switch target to rollback journal so the migrated temp DB is a single self-contained file.
    dst.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');

    return {
      migrated: true,
      anchors: expectedAnchorScopes.size,
      receipts: expectedReceipts,
      historicalSeals: expectedSeals,
      sessionIsolations: expectedIsolations,
      purgedSupersededRecords,
      contentDigest: actualDigest,
    };
  } catch (error) {
    if (dst.isTransaction) {
      try {
        dst.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure during cleanup.
      }
    }
    throw error;
  } finally {
    src.close();
    dst.close();
  }
}

export function ensureC1MigratedInPlace(
  directory: string,
  dbPath: string,
  hooks?: { rename?: typeof renameSync },
): C1MigrationSummary {
  if (!needsC1Migration(dbPath)) {
    return {
      migrated: false,
      backupPath: null,
      anchors: 0,
      receipts: 0,
      historicalSeals: 0,
      sessionIsolations: 0,
      purgedSupersededRecords: 0,
    };
  }

  const lockFile = `${dbPath}.c1.lock`;
  let lockFd: number;
  try {
    lockFd = openSync(lockFile, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('C1_MIGRATION_IN_PROGRESS');
    }
    throw error;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = join(directory, `state.db.pre-c1-${stamp}.bak`);
  const tempPath = join(directory, `state.db.c1-${randomUUID()}.tmp`);
  const doRename = hooks?.rename ?? renameSync;

  try {
    // Re-check inside exclusive lock in case another process just completed migration.
    if (!needsC1Migration(dbPath)) {
      return {
        migrated: false,
        backupPath: null,
        anchors: 0,
        receipts: 0,
        historicalSeals: 0,
        sessionIsolations: 0,
        purgedSupersededRecords: 0,
      };
    }

    // Step 1: Acquire exclusive SQLite access (fails fast if an old daemon holds state.db),
    // checkpoint all WAL frames into state.db, and take a verified self-contained backup.
    const backupSrc = new DatabaseSync(dbPath);
    try {
      try {
        backupSrc.exec('PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;');
      } catch {
        throw new Error('C1_MIGRATION_BUSY_STOP_AGENT');
      }
      backupSrc.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      backupSrc.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
    } finally {
      backupSrc.close();
    }

    const verifyBackup = new DatabaseSync(backupPath, { readOnly: true });
    try {
      const check = verifyBackup.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
      if (check?.quick_check !== 'ok') {
        throw new Error('C1_MIGRATION_BACKUP_CORRUPT');
      }
    } finally {
      verifyBackup.close();
    }

    // Step 2: Migrate from the verified backup into a self-contained tempPath and verify content digest parity.
    let summary: Omit<C1MigrationSummary, 'backupPath'>;
    try {
      summary = migrateStateDbToC1(backupPath, tempPath);
    } catch (error) {
      rmSync(tempPath, { force: true });
      rmSync(`${tempPath}-wal`, { force: true });
      rmSync(`${tempPath}-shm`, { force: true });
      throw error;
    }

    // Step 3: Atomically swap migrated DB into place BEFORE clearing pre-C1 sidecars.
    // If rename fails (e.g. Windows file handle lock), original state.db + WAL + backup remain intact.
    try {
      doRename(tempPath, dbPath);
    } catch (error) {
      rmSync(tempPath, { force: true });
      rmSync(`${tempPath}-wal`, { force: true });
      rmSync(`${tempPath}-shm`, { force: true });
      throw error;
    }

    rmSync(`${dbPath}-wal`, { force: true });
    rmSync(`${dbPath}-shm`, { force: true });
    rmSync(`${tempPath}-wal`, { force: true });
    rmSync(`${tempPath}-shm`, { force: true });

    return { ...summary, backupPath };
  } finally {
    closeSync(lockFd);
    rmSync(lockFile, { force: true });
  }
}

export class AgentState {
  readonly db: DatabaseSync;
  readonly migration: C1MigrationSummary;
  readonly readOnly: boolean;

  constructor(readonly directory: string, options: AgentStateOptions = {}) {
    this.readOnly = options.readOnly === true;
    const dbPath = join(directory, 'state.db');

    if (this.readOnly) {
      this.migration = {
        migrated: false,
        backupPath: null,
        anchors: 0,
        receipts: 0,
        historicalSeals: 0,
        sessionIsolations: 0,
        purgedSupersededRecords: 0,
      };
      this.db = new DatabaseSync(dbPath, { readOnly: true });
      this.db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=500;');
      return;
    }

    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const allowMigration = options.allowMigration !== false;
    this.migration = allowMigration
      ? ensureC1MigratedInPlace(directory, dbPath)
      : {
          migrated: false,
          backupPath: null,
          anchors: 0,
          receipts: 0,
          historicalSeals: 0,
          sessionIsolations: 0,
          purgedSupersededRecords: 0,
        };
    this.db = new DatabaseSync(dbPath);
    if (allowMigration || !needsC1Migration(dbPath)) {
      this.db.exec(C1_STATE_SCHEMA);
    } else {
      // Non-migrating control commands (pause/resume/sync-now/stop) preserve pre-C1 schema while an old daemon runs.
      this.db.exec(`
        PRAGMA busy_timeout=1000;
        CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
      `);
    }
  }

  close(): void {
    this.db.close();
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value));
  }

  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key=?').get(key);
    return row ? (JSON.parse(String(row.value)) as T) : undefined;
  }

  sessionIsolations() {
    return this.db
      .prepare('SELECT * FROM session_isolations ORDER BY source, session_id, reason')
      .all()
      .map(row => ({
        ...(JSON.parse(String(row.detail_json)) as SessionIsolation),
        id: String(row.id),
        firstSeen: String(row.first_seen),
        lastSeen: String(row.last_seen),
        occurrences: Number(row.occurrences),
        active: row.active === 1,
      }));
  }

  observeSessionIsolations(
    source: string,
    items: SessionIsolation[],
    healthySessions: string[],
    options?: { fullScan?: boolean; independentRequests?: boolean },
  ): number {
    return this.tx(() => {
      const now = new Date().toISOString();
      let added = 0;

      for (const session of healthySessions) {
        if (!items.some(item => item.sessionId === session && !item.stream)) {
          this.db
            .prepare("UPDATE session_isolations SET active=0 WHERE source=? AND session_id=? AND json_extract(detail_json,'$.stream') IS NULL")
            .run(source, session);
        }
      }

      // One notification per issue identity. Changed counters do not create another alarm.
      const unique = new Map(
        items.map(item => [hash([item.source, item.sessionId, item.reason, ...(item.stream ? [item.stream] : [])]), item]),
      );
      const activeIdsBySession = new Map<string, Set<string>>();

      for (const [id, item] of unique) {
        const session = JSON.stringify([item.sessionId, item.stream ?? null]);
        const ids = activeIdsBySession.get(session) ?? new Set<string>();
        ids.add(id);
        activeIdsBySession.set(session, ids);

        const previous = this.db.prepare('SELECT active FROM session_isolations WHERE id=?').get(id);
        if (!previous) added++;

        this.db.prepare(`
          INSERT INTO session_isolations VALUES(?,?,?,?,?,?,?,1,1)
          ON CONFLICT(id) DO UPDATE SET
            detail_json = excluded.detail_json,
            last_seen = excluded.last_seen,
            occurrences = occurrences + 1,
            active = 1
        `).run(id, item.source, item.sessionId, item.reason, JSON.stringify(item), now, now);
      }

      for (const [session, ids] of activeIdsBySession) {
        const [sessionId, stream] = JSON.parse(session) as [string, string | null];
        const existing = this.db
          .prepare("SELECT id FROM session_isolations WHERE source=? AND session_id=? AND active=1 AND json_extract(detail_json,'$.stream') IS ?")
          .all(source, sessionId, stream) as Array<{ id: string }>;
        for (const row of existing) {
          if (!ids.has(String(row.id))) {
            this.db.prepare('UPDATE session_isolations SET active=0 WHERE id=?').run(row.id);
          }
        }
      }

      if (options?.fullScan) {
        const currentIds = new Set(unique.keys());
        const existing = this.db
          .prepare(
            "SELECT id FROM session_isolations WHERE source=? AND active=1 AND reason<>'MISSING_ORIGIN_RETAINED' AND (? OR json_extract(detail_json,'$.stream') IS NULL)",
          )
          .all(source, options.independentRequests ? 1 : 0) as Array<{ id: string }>;
        for (const row of existing) {
          if (!currentIds.has(String(row.id))) {
            this.db.prepare('UPDATE session_isolations SET active=0 WHERE id=?').run(row.id);
          }
        }
      }

      return added;
    });
  }

  recoveryRanges(): RecoveryRange[] {
    return this.get<RecoveryRange[]>('recoveryRanges') ?? [];
  }

  supersededScopes(): SupersededScope[] {
    return this.get<SupersededScope[]>('supersededScopes') ?? [];
  }

  confirmedTokenTotal(scope: string): number | undefined {
    const row = this.db
      .prepare("SELECT token_total FROM scope_anchor WHERE scope=? AND kind='lineage' AND token_total IS NOT NULL")
      .get(scope);
    return row ? Number(row.token_total) : undefined;
  }

  historicalPolicies(): HistoricalSeal[] {
    return this.db
      .prepare('SELECT seal_json FROM historical_seals ORDER BY scope')
      .all()
      .map(row => JSON.parse(String(row.seal_json)) as HistoricalSeal);
  }

  private historicalEvidence(scope: string) {
    const row = this.db
      .prepare('SELECT kind, parent_json, signature, receipt_json FROM scope_anchor WHERE scope=?')
      .get(scope);
    if (!row) throw new Error('HISTORICAL_CONFIRMED_HEAD_REQUIRED');
    if (String(row.kind) !== 'lineage') throw new Error('HISTORICAL_SCOPE_HAS_UNRESOLVED_WORK');
    if (this.db.prepare("SELECT 1 FROM outbox WHERE scope=? AND state IN ('pending','review','held')").get(scope)) {
      throw new Error('HISTORICAL_SCOPE_HAS_UNRESOLVED_WORK');
    }

    const parent = JSON.parse(String(row.parent_json)) as ParentCapture;
    const header = validateHeader(parent.header);
    const manifest = header.manifest;
    const receipt = JSON.parse(String(row.receipt_json)) as SyncReceipt;
    const stored = this.db.prepare('SELECT json FROM receipts WHERE batch=?').get(receipt.batchId);

    const valid = localScopeKey(manifest.scope) === scope
      && Array.isArray(parent.proofs)
      && hash(parent.proofs.map(proof => proof.range)) === hash(manifest.ranges)
      && receipt.status === 'committed'
      && receipt.batchId === header.batchId
      && receipt.payloadHash === hash(header)
      && receipt.manifestHash === manifest.manifestHash
      && receipt.generationId === manifest.generationId
      && Number.isSafeInteger(receipt.dataRevision)
      && receipt.dataRevision >= 0
      && !!stored
      && hash(JSON.parse(String(stored.json))) === hash(receipt);

    if (!valid) throw new Error('HISTORICAL_EVIDENCE_MISMATCH');
    return { parent, receipt, signature: String(row.signature) };
  }

  sealHistorical(scope: string, decision: HistoricalSealDecision): HistoricalSeal {
    return this.tx(() => {
      const validText = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
      if (decision.disposition !== undefined && decision.disposition !== 'sealed' && decision.disposition !== 'isolated') {
        throw new Error('HISTORICAL_DISPOSITION_INVALID');
      }
      if (!validText(decision.reason) || !validText(decision.owner?.subject) || !validText(decision.owner?.decisionId)) {
        throw new Error('HISTORICAL_OWNER_DECISION_REQUIRED');
      }

      const evidence = this.historicalEvidence(scope);
      const manifest = evidence.parent.header.manifest;
      if (
        decision.deviceId !== manifest.scope.deviceId
        || decision.manifestHash !== manifest.manifestHash
        || decision.generationId !== manifest.generationId
        || hash(decision.receipt) !== hash(evidence.receipt)
      ) {
        throw new Error('HISTORICAL_EVIDENCE_MISMATCH');
      }

      const seal: HistoricalSeal = {
        ...decision,
        scope,
        source: manifest.scope.source,
        sessionId: manifest.scope.sessionId,
        parentHash: hash(evidence.parent),
        proofHash: hash(evidence.parent.proofs),
        signature: evidence.signature,
      };

      const previous = this.db.prepare('SELECT seal_json FROM historical_seals WHERE scope=?').get(scope);
      if (previous) {
        const parsed = JSON.parse(String(previous.seal_json)) as HistoricalSeal;
        if (hash(parsed) !== hash(seal)) throw new Error('HISTORICAL_SEAL_CONFLICT');
        return parsed;
      }

      this.db
        .prepare('INSERT INTO historical_seals VALUES(?,?,?)')
        .run(scope, JSON.stringify(seal), new Date().toISOString());
      return seal;
    });
  }

  isHistoricalPolicyCurrent(parent: ParentCapture, deviceId: string): boolean {
    const manifest = parent.header.manifest;
    const key = localScopeKey(manifest.scope);
    const row = this.db.prepare('SELECT seal_json FROM historical_seals WHERE scope=?').get(key);
    if (!row) return false;
    try {
      const seal = JSON.parse(String(row.seal_json)) as HistoricalSeal;
      const evidence = this.historicalEvidence(key);
      return (
        ['sealed', 'isolated'].includes(seal.disposition ?? 'sealed')
        && seal.scope === key
        && seal.deviceId === deviceId
        && manifest.scope.deviceId === deviceId
        && seal.source === manifest.scope.source
        && seal.sessionId === manifest.scope.sessionId
        && seal.manifestHash === manifest.manifestHash
        && seal.generationId === manifest.generationId
        && seal.parentHash === hash(parent)
        && seal.parentHash === hash(evidence.parent)
        && seal.proofHash === hash(evidence.parent.proofs)
        && seal.signature === evidence.signature
        && hash(seal.receipt) === hash(evidence.receipt)
      );
    } catch {
      return false;
    }
  }

  parents(): ParentCapture[] {
    const all = new Map<string, ParentCapture>();
    for (const row of this.db.prepare('SELECT scope, parent_json FROM scope_anchor').all()) {
      all.set(String(row.scope), JSON.parse(String(row.parent_json)) as ParentCapture);
    }
    for (const row of this.db
      .prepare(`SELECT scope, header_json, proof_json FROM outbox WHERE state IN ${ACTIVE_OUTBOX_STATES} ORDER BY serial`)
      .all()) {
      all.set(String(row.scope), {
        header: JSON.parse(String(row.header_json)),
        proofs: JSON.parse(String(row.proof_json)),
      });
    }
    return [...all.values()];
  }

  tail(scope: string): { parent: ParentCapture; signature: string } | undefined {
    const row = this.db
      .prepare(`SELECT header_json, proof_json, signature FROM outbox WHERE scope=? AND state IN ${ACTIVE_OUTBOX_STATES} ORDER BY serial DESC LIMIT 1`)
      .get(scope);
    if (row) {
      return {
        parent: {
          header: JSON.parse(String(row.header_json)),
          proofs: JSON.parse(String(row.proof_json)),
        },
        signature: String(row.signature),
      };
    }
    const anchor = this.db.prepare('SELECT parent_json, signature FROM scope_anchor WHERE scope=?').get(scope);
    return anchor
      ? { parent: JSON.parse(String(anchor.parent_json)) as ParentCapture, signature: String(anchor.signature) }
      : undefined;
  }

  blocked(scope: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM outbox WHERE scope=? AND state IN ('review','held','quarantined','lineage') LIMIT 1")
      .get(scope);
  }

  hasActiveOutbox(): boolean {
    return !!this.db.prepare(`SELECT 1 FROM outbox WHERE state IN ${ACTIVE_OUTBOX_STATES} LIMIT 1`).get();
  }

  reviewBatches(): string[] {
    return this.db
      .prepare("SELECT batch FROM outbox WHERE state='review' ORDER BY serial")
      .all()
      .map(row => String(row.batch));
  }

  reviewCount(): number {
    return Number(this.db.prepare("SELECT COUNT(*) n FROM outbox WHERE state='review'").get()!.n);
  }

  heldCount(): number {
    return Number(this.db.prepare("SELECT COUNT(*) n FROM outbox WHERE state='held'").get()!.n);
  }

  batchTokens(batch: string): number {
    return Number(
      this.db.prepare(`
        SELECT COALESCE(SUM(
          json_extract(json, '$.event.inputTokens')
          + json_extract(json, '$.event.outputTokens')
          + json_extract(json, '$.event.cacheReadTokens')
          + json_extract(json, '$.event.cacheCreationTokens')
          + json_extract(json, '$.event.reasoningTokens')
        ), 0) n
        FROM records WHERE batch=?
      `).get(batch)!.n,
    );
  }

  private serializeAndCheckCapacity(candidate: Candidate, exclude?: string[]): string[] {
    const serialized = candidate.records.map(record => JSON.stringify(record));
    const size = serialized.reduce((total, text) => total + Buffer.byteLength(text), 0);
    const usedRow = exclude?.length
      ? this.db
          .prepare(`SELECT COALESCE(SUM(length(CAST(json AS BLOB))), 0) bytes FROM records WHERE batch NOT IN (${exclude.map(() => '?').join(',')})`)
          .get(...exclude)
      : this.db.prepare('SELECT COALESCE(SUM(length(CAST(json AS BLOB))), 0) bytes FROM records').get();

    if (size > MAX_CANDIDATE_BYTES || size + Number(usedRow!.bytes) > MAX_OUTBOX_BYTES) {
      throw new Error('OUTBOX_CAPACITY');
    }
    return serialized;
  }

  private put(candidate: Candidate, signature: string, state: 'pending' | 'held', serialized?: string[]): void {
    const scope = localScopeKey(candidate.header.manifest.scope);
    if (candidate.records.length > SYNC_LIMITS.largeBatchRecords) {
      throw new Error('CANDIDATE_RECORD_LIMIT');
    }
    const policy = this.db.prepare('SELECT seal_json FROM historical_seals WHERE scope=?').get(scope);
    if (policy) {
      const disposition = JSON.parse(String(policy.seal_json)).disposition;
      throw new Error(disposition === 'isolated' ? 'HISTORICAL_CONTINUATION_UNVERIFIED' : 'HISTORICAL_SCOPE_SEALED');
    }

    const encodedRecords = serialized ?? this.serializeAndCheckCapacity(candidate);
    this.db
      .prepare('INSERT INTO outbox(batch, scope, header_json, proof_json, signature, state) VALUES(?,?,?,?,?,?)')
      .run(
        candidate.header.batchId,
        scope,
        JSON.stringify(candidate.header),
        JSON.stringify(candidate.proofs),
        signature,
        state,
      );

    const insert = this.db.prepare('INSERT INTO records VALUES(?,?,?)');
    for (let i = 0; i < encodedRecords.length; i++) {
      insert.run(candidate.header.batchId, i, encodedRecords[i]);
    }
  }

  enqueue(candidate: Candidate, signature: string): void {
    this.tx(() => {
      this.put(candidate, signature, 'pending');
    });
  }

  hold(candidate: Candidate, signature: string): void {
    this.tx(() => {
      const scope = localScopeKey(candidate.header.manifest.scope);
      const current = this.db
        .prepare("SELECT batch, signature FROM outbox WHERE scope=? AND state='held' ORDER BY serial DESC LIMIT 1")
        .get(scope);
      if (current && String(current.signature) === signature) return;

      const serialized = this.serializeAndCheckCapacity(candidate, current ? [String(current.batch)] : undefined);
      if (current) {
        this.db.prepare("UPDATE outbox SET state='superseded' WHERE batch=?").run(current.batch);
        this.db.prepare('DELETE FROM records WHERE batch=?').run(current.batch);
      }
      this.put(candidate, signature, 'held', serialized);
    });
  }

  supersedeBatch(batch: string, reason: string): void {
    this.tx(() => {
      this.db.prepare("UPDATE outbox SET state='superseded', error=?, next_retry=0 WHERE batch=?").run(reason, batch);
      this.db.prepare('DELETE FROM records WHERE batch=?').run(batch);
    });
  }

  resumeWith(scope: string, candidate: Candidate, signature: string, head?: ParentCapture): number {
    return this.tx(() => {
      const rows = this.db
        .prepare("SELECT batch FROM outbox WHERE scope=? AND state IN ('review','held','lineage')")
        .all(scope);
      const batches = rows.map(row => String(row.batch));
      const serialized = this.serializeAndCheckCapacity(candidate, batches);

      for (const row of rows) {
        this.db.prepare("UPDATE outbox SET state='superseded', next_retry=0 WHERE batch=?").run(row.batch);
        this.db.prepare('DELETE FROM records WHERE batch=?').run(row.batch);
      }

      if (head) {
        // Atomically update the local anchor even if an older lineage exists, so
        // subsequent ACK matches the server head instead of throwing LOCAL_PARENT_MISMATCH.
        const existing = this.db
          .prepare('SELECT kind, parent_json FROM scope_anchor WHERE scope=?')
          .get(scope) as { kind: string; parent_json: string } | undefined;
        const existingManifest = existing
          ? (JSON.parse(existing.parent_json) as ParentCapture).header.manifest
          : undefined;
        const headManifest = head.header.manifest;
        const alreadyMatchingConfirmed = existing?.kind === 'lineage'
          && existingManifest?.manifestHash === headManifest.manifestHash
          && existingManifest?.generationId === headManifest.generationId;

        if (!alreadyMatchingConfirmed) {
          this.db.prepare(`
            INSERT INTO scope_anchor(scope, kind, parent_json, signature, receipt_json, token_total)
            VALUES(?, 'head', ?, ?, NULL, NULL)
            ON CONFLICT(scope) DO UPDATE SET
              kind = 'head',
              parent_json = excluded.parent_json,
              signature = excluded.signature,
              receipt_json = NULL,
              token_total = NULL
          `).run(scope, JSON.stringify(head), hash(headManifest.manifestHash));
        }
      }

      this.put(candidate, signature, 'pending', serialized);
      return rows.length;
    });
  }

  reconcileWith(scope: string, head: ParentCapture, signature: string): number {
    return this.tx(() => {
      const rows = this.db
        .prepare("SELECT batch FROM outbox WHERE scope=? AND state IN ('pending','review','held','lineage')")
        .all(scope);
      for (const row of rows) {
        this.db
          .prepare("UPDATE outbox SET state='superseded', error='OWNER_REBASE_RECONCILED', next_retry=0 WHERE batch=?")
          .run(row.batch);
        this.db.prepare('DELETE FROM records WHERE batch=?').run(row.batch);
      }
      this.db.prepare(`
        INSERT INTO scope_anchor(scope, kind, parent_json, signature, receipt_json, token_total)
        VALUES(?, 'head', ?, ?, NULL, NULL)
        ON CONFLICT(scope) DO UPDATE SET
          kind = 'head',
          parent_json = excluded.parent_json,
          signature = excluded.signature,
          receipt_json = NULL,
          token_total = NULL
      `).run(scope, JSON.stringify(head), signature);
      this.db
        .prepare("UPDATE session_isolations SET active=0 WHERE source=? AND session_id=? AND json_extract(detail_json,'$.stream') IS ?")
        .run(
          head.header.manifest.scope.source,
          head.header.manifest.scope.sessionId,
          head.header.manifest.scope.stream ?? null,
        );
      return rows.length;
    });
  }

  reconcileHeadLag(scope: string, keepBatch: string, head: ParentCapture, signature: string): number {
    return this.tx(() => {
      const rows = this.db
        .prepare("SELECT batch FROM outbox WHERE scope=? AND state IN ('pending','lineage','held') AND batch<>?")
        .all(scope, keepBatch);
      for (const row of rows) {
        this.db
          .prepare("UPDATE outbox SET state='superseded', error='SAFE_HEAD_LAG_RECONCILED', next_retry=0 WHERE batch=?")
          .run(row.batch);
        this.db.prepare('DELETE FROM records WHERE batch=?').run(row.batch);
      }
      this.db
        .prepare("UPDATE outbox SET state='pending', error=NULL, next_retry=0 WHERE batch=?")
        .run(keepBatch);
      this.db.prepare(`
        INSERT INTO scope_anchor(scope, kind, parent_json, signature, receipt_json, token_total)
        VALUES(?, 'head', ?, ?, NULL, NULL)
        ON CONFLICT(scope) DO UPDATE SET
          kind = 'head',
          parent_json = excluded.parent_json,
          signature = excluded.signature,
          receipt_json = NULL,
          token_total = NULL
      `).run(scope, JSON.stringify(head), signature);
      return rows.length;
    });
  }

  pending() {
    return this.db.prepare(`
      SELECT o.* FROM outbox o
      WHERE state = 'pending'
        AND next_retry <= ?
        AND NOT EXISTS(
          SELECT 1 FROM outbox p
          WHERE p.scope = o.scope
            AND p.serial < o.serial
            AND p.state IN ${ACTIVE_OUTBOX_STATES}
        )
      ORDER BY serial
    `).all(Date.now());
  }

  renewExpired(batch: string, newBatch: string): void {
    this.tx(() => {
      const row = this.db.prepare("SELECT header_json FROM outbox WHERE batch=? AND state='pending'").get(batch);
      if (!row) throw new Error('OUTBOX_MISSING');
      const header = JSON.parse(String(row.header_json));
      header.batchId = newBatch;
      this.db.prepare('UPDATE records SET batch=? WHERE batch=?').run(newBatch, batch);
      this.db
        .prepare('UPDATE outbox SET batch=?, header_json=?, next_retry=0 WHERE batch=?')
        .run(newBatch, JSON.stringify(header), batch);
    });
  }

  pageJson(batch: string, offset: number): { body: string; count: number } {
    const parts: string[] = [];
    let bytes = 2;
    for (const row of this.db
      .prepare('SELECT json FROM records WHERE batch=? AND position>=? ORDER BY position LIMIT 500')
      .iterate(batch, offset)) {
      const text = String(row.json);
      const size = Buffer.byteLength(text) + (parts.length ? 1 : 0);
      if (bytes + size > SYNC_LIMITS.pageBytes) break;
      bytes += size;
      parts.push(text);
    }
    if (!parts.length) throw new Error('EMPTY_PAGE');
    return { body: `{"records":[${parts.join(',')}]}`, count: parts.length };
  }

  page(batch: string, offset: number): SyncRecord[] {
    const page: SyncRecord[] = [];
    let bytes = 2;
    for (const row of this.db
      .prepare('SELECT json FROM records WHERE batch=? AND position>=? ORDER BY position LIMIT 500')
      .iterate(batch, offset)) {
      const text = String(row.json);
      const size = Buffer.byteLength(text) + (page.length ? 1 : 0);
      if (bytes + size > SYNC_LIMITS.pageBytes) break;
      bytes += size;
      page.push(JSON.parse(text) as SyncRecord);
    }
    if (!page.length) throw new Error('EMPTY_PAGE');
    return page;
  }

  acknowledge(batch: string, receipt: SyncReceipt): void {
    const tokenTotal = this.batchTokens(batch);
    this.tx(() => {
      const row = this.db.prepare('SELECT * FROM outbox WHERE batch=?').get(batch);
      if (!row) throw new Error('OUTBOX_MISSING');
      const header = JSON.parse(String(row.header_json));
      const validReceipt = receipt.status === 'committed'
        && receipt.batchId === batch
        && receipt.payloadHash === hash(header)
        && receipt.generationId === header.manifest.generationId
        && receipt.manifestHash === header.manifest.manifestHash
        && Number.isSafeInteger(receipt.dataRevision)
        && receipt.dataRevision >= 0;
      if (!validReceipt) throw new Error('RECEIPT_MISMATCH');

      const current = this.db
        .prepare('SELECT parent_json FROM scope_anchor WHERE scope=?')
        .get(row.scope as string);
      const old = current ? (JSON.parse(String(current.parent_json)) as ParentCapture).header.manifest : undefined;

      const parentMismatch = (header.manifest.parent
        && (header.manifest.parent.manifestHash !== old?.manifestHash
          || header.manifest.parent.generationId !== old?.generationId))
        || (!header.manifest.parent && old);
      if (parentMismatch) throw new Error('LOCAL_PARENT_MISMATCH');

      this.db.prepare(`
        INSERT INTO scope_anchor(scope, kind, parent_json, signature, receipt_json, token_total)
        VALUES(?, 'lineage', ?, ?, ?, ?)
        ON CONFLICT(scope) DO UPDATE SET
          kind = 'lineage',
          parent_json = excluded.parent_json,
          signature = excluded.signature,
          receipt_json = excluded.receipt_json,
          token_total = excluded.token_total
      `).run(
        row.scope,
        JSON.stringify({ header, proofs: JSON.parse(String(row.proof_json)) }),
        row.signature,
        JSON.stringify(receipt),
        tokenTotal,
      );

      this.db.prepare('INSERT OR IGNORE INTO receipts(batch, json) VALUES(?, ?)').run(batch, JSON.stringify(receipt));
      this.db.prepare('DELETE FROM records WHERE batch=?').run(batch);
      this.db.prepare('DELETE FROM outbox WHERE batch=?').run(batch);

      // Supersede older batches for this scope AND purge their records to prevent DB bloat.
      const superseded = this.db
        .prepare('SELECT batch FROM outbox WHERE scope=? AND serial<?')
        .all(row.scope, row.serial) as Array<{ batch: string }>;
      for (const oldBatch of superseded) {
        this.db.prepare('DELETE FROM records WHERE batch=?').run(oldBatch.batch);
      }
      this.db.prepare("UPDATE outbox SET state='superseded' WHERE scope=? AND serial<?").run(row.scope, row.serial);

      this.set('lastSuccessfulSyncAt', new Date().toISOString());
      this.set('dataRevision', receipt.dataRevision);
    });
  }

  markReviewRequired(batch: string, receipt: SyncReceipt, code = receipt.code): void {
    this.tx(() => {
      const row = this.db.prepare('SELECT header_json FROM outbox WHERE batch=?').get(batch);
      if (!row) throw new Error('OUTBOX_MISSING');
      const header = JSON.parse(String(row.header_json));
      const validReviewReceipt = receipt.status === 'review-required'
        && receipt.batchId === batch
        && receipt.payloadHash === hash(header)
        && receipt.generationId === header.manifest.generationId
        && receipt.manifestHash === header.manifest.manifestHash;
      if (!validReviewReceipt) throw new Error('REVIEW_RECEIPT_MISMATCH');

      this.db
        .prepare("UPDATE outbox SET state='review', error=?, attempts=attempts+1, next_retry=0 WHERE batch=?")
        .run(code, batch);
      this.set('lastErrorCode', code);
      this.set('lastErrorAt', new Date().toISOString());
    });
  }

  markAdmissionReview(batch: string, code: string): void {
    this.tx(() => {
      const row = this.db.prepare('SELECT 1 FROM outbox WHERE batch=?').get(batch);
      if (!row) throw new Error('OUTBOX_MISSING');
      this.db
        .prepare("UPDATE outbox SET state='review', error=?, attempts=attempts+1, next_retry=0 WHERE batch=?")
        .run(code, batch);
      this.set('lastErrorCode', code);
      this.set('lastErrorAt', new Date().toISOString());
    });
  }

  quarantine(batch: string, code: string): void {
    this.tx(() => {
      this.db
        .prepare("UPDATE outbox SET state='quarantined', error=?, attempts=attempts+1, next_retry=0 WHERE batch=?")
        .run(code, batch);
      this.set('lastErrorCode', code);
      this.set('lastErrorAt', new Date().toISOString());
    });
  }

  markLineageRecovery(batch: string, code: string): void {
    this.tx(() => {
      this.db
        .prepare("UPDATE outbox SET state='lineage', error=?, attempts=attempts+1, next_retry=0 WHERE batch=?")
        .run(code, batch);
      this.set('lastErrorCode', code);
      this.set('lastErrorAt', new Date().toISOString());
    });
  }

  fail(batch: string, code: string, retryMs = 1000): void {
    this.tx(() => {
      this.db
        .prepare("UPDATE outbox SET attempts=attempts+1, next_retry=?, error=?, state='pending' WHERE batch=?")
        .run(Date.now() + retryMs, code, batch);
      this.set('lastErrorCode', code);
      this.set('lastErrorAt', new Date().toISOString());
    });
  }

  status() {
    const hasOutbox = tableExists(this.db, 'outbox');
    const hasScopeAnchor = tableExists(this.db, 'scope_anchor');
    const hasLegacyLineage = !hasScopeAnchor && tableExists(this.db, 'lineage');
    const hasReceipts = tableExists(this.db, 'receipts');
    const hasSeals = tableExists(this.db, 'historical_seals');
    const hasIsolations = tableExists(this.db, 'session_isolations');
    return {
      outbox: hasOutbox ? this.db.prepare('SELECT state, COUNT(*) count FROM outbox GROUP BY state').all() : [],
      confirmedScopes: hasScopeAnchor
        ? Number(this.db.prepare("SELECT COUNT(*) n FROM scope_anchor WHERE kind='lineage'").get()!.n)
        : hasLegacyLineage
          ? Number(this.db.prepare('SELECT COUNT(*) n FROM lineage').get()!.n)
          : 0,
      receiptCount: hasReceipts ? Number(this.db.prepare('SELECT COUNT(*) n FROM receipts').get()!.n) : 0,
      historicalSealedScopes: hasSeals
        ? Number(
            this.db
              .prepare("SELECT COUNT(*) n FROM historical_seals WHERE COALESCE(json_extract(seal_json,'$.disposition'),'sealed')='sealed'")
              .get()!.n,
          )
        : 0,
      historicalHeldScopes: hasSeals
        ? Number(
            this.db
              .prepare("SELECT COUNT(*) n FROM historical_seals WHERE json_extract(seal_json,'$.disposition')='isolated'")
              .get()!.n,
          )
        : 0,
      quarantineActive: hasIsolations
        ? Number(this.db.prepare('SELECT COUNT(*) n FROM session_isolations WHERE active=1').get()!.n)
        : 0,
      lastCollectionReport: this.get('lastCollectionReport'),
      performanceStatus: this.get('performanceStatus'),
      lastCollectedAt: this.get('lastCollectedAt'),
      lastReportAt: this.get('lastReportAt'),
      lastSuccessfulSyncAt: this.get('lastSuccessfulSyncAt'),
      dataRevision: this.get('dataRevision'),
      lastErrorCode: this.get('lastErrorCode'),
      lastErrorAt: this.get('lastErrorAt'),
      lastErrorDetail: this.get('lastErrorDetail'),
      lastHeadLagRecovery: this.get('lastHeadLagRecovery'),
      issues: this.get('issues'),
      heartbeat: this.get('heartbeat'),
      remoteOnline: this.get('remoteOnline'),
      lastRemoteJob: this.get('lastRemoteJob'),
      remoteError: this.get('remoteError'),
    };
  }
}
