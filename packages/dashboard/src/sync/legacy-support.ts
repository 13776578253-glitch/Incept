import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { SyncActor, SyncHeader, SyncRecord } from '../domain/sync';
import type { ImportReceipt, TransferBundle, TransferEvent } from '../domain';
import { hash } from '../adapters/local/imports/identity';
import { canonicalTransferId } from '../adapters/local/imports/matching';
import { SyncError, requireSync, syncEnvelope, syncScopeId } from './wire';

export interface LegacyLedgerHost {
  readonly db: DatabaseSync;
  readonly path: string;
  transaction<T>(action: () => T): T;
  owner(actor: SyncActor): void;
  authorize(scope: SyncHeader['manifest']['scope'], actor: SyncActor): void;
  staged(device: string, batch: string): Generator<SyncRecord>;
  bump(): void;
  audit(operation: string, scope: string | null, reference: string, actor: SyncActor): void;
}

export const LEGACY_SUPPORT_SCHEMA = `
CREATE TABLE IF NOT EXISTS sync_legacy_quarantine(
  batch_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  scope_id TEXT NOT NULL,
  PRIMARY KEY(batch_id, position)
);
CREATE TABLE IF NOT EXISTS sync_adoption_decisions(
  id TEXT PRIMARY KEY,
  decision_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_provenance(
  scope_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_key TEXT NOT NULL,
  legacy_event_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  source_order INTEGER NOT NULL,
  PRIMARY KEY(scope_id, kind, target_key, legacy_event_id)
);
CREATE TABLE IF NOT EXISTS sync_adoption_grants(
  batch_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  scope_id TEXT NOT NULL,
  manifest_id TEXT NOT NULL,
  grant_json TEXT NOT NULL,
  PRIMARY KEY(batch_id, position, manifest_id)
);
`;

export function ensureLegacySupportTables(db: DatabaseSync): void {
  db.exec(LEGACY_SUPPORT_SCHEMA);
}

export function checkLegacyAdoptionBeforeVisible(db: DatabaseSync, header: SyncHeader): void {
  const scope = header.manifest.scope;
  const scopeId = syncScopeId(scope);
  const missing = db.prepare(`
    SELECT m.batch_id
    FROM sync_legacy_members m
    JOIN sync_legacy_batches b ON b.id = m.batch_id
    JOIN sync_observations o ON o.id = m.observation_id
    LEFT JOIN sync_adoptions a ON a.batch_id = m.batch_id AND a.position = m.position
    WHERE (json_extract(b.metadata_json, '$.device.id') = ? OR b.status = 'active')
      AND o.source = ?
      AND o.session_id = ?
      AND (a.scope_id IS NULL OR a.scope_id != ?)
      AND NOT EXISTS(
        SELECT 1 FROM sync_adoption_grants g
        WHERE g.batch_id = m.batch_id
          AND g.position = m.position
          AND g.manifest_id = ?
          AND g.scope_id = ?
      )
    LIMIT 1
  `).get(scope.deviceId, scope.source, scope.sessionId, scopeId, header.manifest.manifestHash, scopeId);
  requireSync(!missing, 'V1_ADOPTION_REVIEW_REQUIRED');
}

export function applyLegacyAdoptionOnVisible(host: LegacyLedgerHost, header: SyncHeader): boolean {
  const hasGrant = host.db
    .prepare('SELECT 1 FROM sync_adoption_grants WHERE manifest_id=? LIMIT 1')
    .get(header.manifest.manifestHash);
  if (!hasGrant) return false;

  host.db.prepare(`
    INSERT INTO sync_adoptions
    SELECT batch_id, position, scope_id, grant_json
    FROM sync_adoption_grants
    WHERE manifest_id = ?
    ON CONFLICT(batch_id, position) DO NOTHING
  `).run(header.manifest.manifestHash);

  host.db.prepare(`
    DELETE FROM sync_legacy_quarantine
    WHERE EXISTS(
      SELECT 1 FROM sync_adoption_grants g
      WHERE g.manifest_id = ?
        AND g.batch_id = sync_legacy_quarantine.batch_id
        AND g.position = sync_legacy_quarantine.position
    )
  `).run(header.manifest.manifestHash);

  rebuildLegacyProvenance(host);
  rebuildLegacyProjection(host);
  host.db.prepare('DELETE FROM sync_adoption_grants WHERE manifest_id=?').run(header.manifest.manifestHash);
  return true;
}

export function listLegacyReviews(host: LegacyLedgerHost, actor: SyncActor) {
  host.owner(actor);
  return host.db.prepare(`
    SELECT q.batch_id, q.scope_id, COUNT(*) records, b.checksum
    FROM sync_legacy_quarantine q
    JOIN sync_legacy_batches b ON b.id = q.batch_id
    GROUP BY q.batch_id, q.scope_id
  `).all();
}

export function rebuildLegacyProvenance(host: LegacyLedgerHost): void {
  const rebuild = () => {
    host.db.exec(`
      DELETE FROM sync_provenance;
      INSERT INTO sync_provenance
      SELECT scope_id, kind, target_key, legacy_event_id, batch_id, source_order
      FROM (
        SELECT
          a.scope_id,
          json_extract(a.grant_json, '$.kind') kind,
          json_extract(a.grant_json, '$.key') target_key,
          json_extract(a.grant_json, '$.legacyEventId') legacy_event_id,
          a.batch_id,
          b.source_order,
          ROW_NUMBER() OVER (
            PARTITION BY
              a.scope_id,
              json_extract(a.grant_json, '$.kind'),
              json_extract(a.grant_json, '$.key'),
              json_extract(a.grant_json, '$.legacyEventId')
            ORDER BY b.source_order
          ) rank
        FROM sync_adoptions a
        JOIN sync_legacy_batches b ON b.id = a.batch_id
      )
      WHERE rank = 1;
    `);
  };
  if (host.db.isTransaction) rebuild();
  else host.transaction(rebuild);
}

export function rebuildLegacyProjection(host: LegacyLedgerHost): void {
  const rebuild = () => {
    host.db.exec(`
      DELETE FROM sync_legacy_projection;
      INSERT INTO sync_legacy_projection
      SELECT variant_hash, batch_id, position, observation_id, canonical_id, project, source_order
      FROM (
        SELECT
          m.*,
          b.source_order,
          ROW_NUMBER() OVER (PARTITION BY m.variant_hash ORDER BY b.source_order, m.position) rank
        FROM sync_legacy_members m
        JOIN sync_legacy_batches b ON b.id = m.batch_id
        LEFT JOIN sync_legacy_quarantine q ON q.batch_id = m.batch_id AND q.position = m.position
        WHERE b.status = 'active' AND q.batch_id IS NULL
      )
      WHERE rank = 1;
    `);
  };
  if (host.db.isTransaction) rebuild();
  else host.transaction(rebuild);
}

export function detectLegacyOverlap(
  db: DatabaseSync,
  legacyPath: string | undefined,
  source: string,
  session: string,
): { overlap: boolean; migrated: boolean; devices: string[] } {
  const devices = new Set<string>();
  let overlap = false;
  let migrated = true;

  const internalRows = db.prepare(`
    SELECT DISTINCT b.id, b.checksum, json_extract(b.metadata_json, '$.device.id') device_id
    FROM sync_legacy_members m
    JOIN sync_observations o ON o.id = m.observation_id
    JOIN sync_legacy_batches b ON b.id = m.batch_id
    WHERE o.source = ? AND o.session_id = ?
  `).all(source, session);

  for (const row of internalRows) {
    overlap = true;
    devices.add(String(row.device_id ?? ''));
    const current = db.prepare('SELECT checksum FROM sync_legacy_batches WHERE id=?').get(row.id);
    if (!current || current.checksum !== row.checksum) migrated = false;
  }

  if (legacyPath && existsSync(legacyPath)) {
    const externalDb = new DatabaseSync(legacyPath, { readOnly: true });
    try {
      const externalRows = externalDb.prepare(`
        SELECT DISTINCT
          b.id,
          b.checksum,
          json_extract(b.payload, '$.bundle.device.id') device_id
        FROM batches b, json_each(b.payload, '$.bundle.events') e
        WHERE json_extract(e.value, '$.source') = ?
          AND json_extract(e.value, '$.sessionId') = ?
      `).all(source, session);

      for (const row of externalRows) {
        overlap = true;
        devices.add(String(row.device_id ?? ''));
        const current = db.prepare('SELECT checksum FROM sync_legacy_batches WHERE id=?').get(row.id);
        if (!current || current.checksum !== row.checksum) migrated = false;
      }
    } finally {
      externalDb.close();
    }
  }

  return { overlap, migrated, devices: [...devices] };
}

// Guard the real v1 store at COMMIT, including v1 imports that arrived after admission.
// No migration, loader switch, or fabricated Owner actor is performed here.
export function guardExternalLegacy(
  host: Pick<LegacyLedgerHost, 'db' | 'staged'>,
  legacyPath: string | undefined,
  header: SyncHeader,
  stagedRecords?: readonly SyncRecord[],
): void {
  const { source, sessionId, deviceId } = header.manifest.scope;
  let weak = header.manifest.reader === 'aiusage';
  if (source !== 'codex') {
    const sourceRecords = stagedRecords ?? host.staged(deviceId, header.batchId);
    for (const record of sourceRecords) {
      if (!record.nativeKey) {
        weak = true;
        break;
      }
    }
  }

  const prior = host.db.prepare(`
    SELECT DISTINCT
      json_extract(b.metadata_json, '$.device.id') device,
      o.session_id session
    FROM sync_legacy_members m
    JOIN sync_observations o ON o.id = m.observation_id
    JOIN sync_legacy_batches b ON b.id = m.batch_id
    WHERE o.source = ? ${weak ? '' : 'AND o.session_id = ?'}
  `).all(...(weak ? [source] : [source, sessionId]));

  if (prior.some(row => row.device !== deviceId || row.session !== sessionId)) {
    throw new SyncError('V1_ADOPTION_REVIEW_REQUIRED');
  }

  if (!legacyPath || !existsSync(legacyPath)) return;

  const externalDb = new DatabaseSync(legacyPath, { readOnly: true });
  try {
    const rows = externalDb.prepare(`
      SELECT DISTINCT
        b.id,
        b.checksum,
        json_extract(b.payload, '$.bundle.device.id') device,
        json_extract(e.value, '$.sessionId') session
      FROM batches b, json_each(b.payload, '$.bundle.events') e
      WHERE json_extract(e.value, '$.source') = ? ${weak ? '' : "AND json_extract(e.value, '$.sessionId') = ?"}
    `).all(...(weak ? [source] : [source, sessionId]));

    for (const row of rows) {
      const migrated = host.db
        .prepare('SELECT checksum FROM sync_legacy_batches WHERE id=?')
        .get(row.id as string);
      if (
        row.device !== deviceId
        || row.session !== sessionId
        || !migrated
        || migrated.checksum !== row.checksum
      ) {
        throw new SyncError('V1_ADOPTION_REVIEW_REQUIRED');
      }
    }
  } finally {
    externalDb.close();
  }
}

export function migrateV1Ledger(
  host: LegacyLedgerHost,
  sourcePath: string,
  actor: SyncActor,
  stopAfter = Infinity,
): number {
  host.owner(actor);
  requireSync(isAbsolute(sourcePath) && sourcePath !== host.path, 'EXPLICIT_V1_COPY_REQUIRED');

  const source = new DatabaseSync(sourcePath, { readOnly: true });
  let processed = 0;

  try {
    // One original batch at a time, preserving its order and checksum.
    for (const row of source.prepare('SELECT rowid original_order, * FROM batches ORDER BY rowid').iterate()) {
      const raw = JSON.parse(String(row.payload)) as {
        bundle: TransferBundle;
        mappings: Record<string, string | null>;
      };
      const receipt = JSON.parse(String(row.receipt)) as ImportReceipt;
      const immutable = hash([raw.bundle, raw.mappings]);
      const old = host.db
        .prepare('SELECT immutable_hash, source_order, status, receipt_json FROM sync_legacy_batches WHERE id=?')
        .get(row.id);

      if (old) {
        requireSync(
          old.immutable_hash === immutable && Number(old.source_order) === Number(row.original_order),
          'LEGACY_SOURCE_CHANGED',
        );
        const oldReceipt = JSON.parse(String(old.receipt_json));
        requireSync(
          hash({ ...oldReceipt, status: undefined, rolledBackAt: undefined })
            === hash({ ...receipt, status: undefined, rolledBackAt: undefined }),
          'LEGACY_RECEIPT_CHANGED',
        );
        requireSync(old.status !== 'rolled_back' || receipt.status === 'rolled_back', 'LEGACY_ROLLBACK_FENCE');

        if (old.status !== receipt.status) {
          host.transaction(() => {
            host.db
              .prepare('UPDATE sync_legacy_batches SET status=?, receipt_json=? WHERE id=?')
              .run(receipt.status, JSON.stringify(receipt), row.id);
            rebuildLegacyProjection(host);
            host.bump();
            host.audit('legacy-status', null, String(row.id), actor);
          });
        }
        continue;
      }

      host.transaction(() => {
        const { events, prices, ...metadata } = raw.bundle;
        host.db
          .prepare('INSERT INTO sync_legacy_batches VALUES(?,?,?,?,?,?,?,?)')
          .run(
            row.id,
            row.original_order,
            raw.bundle.checksum,
            immutable,
            receipt.status,
            JSON.stringify(receipt),
            JSON.stringify(metadata),
            JSON.stringify(raw.mappings),
          );

        const putPrice = host.db.prepare('INSERT INTO sync_legacy_prices VALUES(?,?,?)');
        for (const [model, value] of Object.entries(prices)) {
          putPrice.run(row.id, model, JSON.stringify(value));
        }

        const putObservation = host.db.prepare('INSERT OR IGNORE INTO sync_observations VALUES(?,?,?,?,?)');
        const putMember = host.db.prepare('INSERT INTO sync_legacy_members VALUES(?,?,?,?,?,?)');
        const putProjection = host.db.prepare(`
          INSERT INTO sync_legacy_projection VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(variant_hash) DO UPDATE SET
            batch_id = excluded.batch_id,
            position = excluded.position,
            observation_id = excluded.observation_id,
            canonical_id = excluded.canonical_id,
            project = excluded.project,
            source_order = excluded.source_order
          WHERE excluded.source_order < sync_legacy_projection.source_order
             OR (excluded.source_order = sync_legacy_projection.source_order
                 AND excluded.position < sync_legacy_projection.position)
        `);

        const activeScopes = host.db.prepare(`
          SELECT o.scope_id, o.scope_json
          FROM sync_origins o
          JOIN sync_scopes s ON s.scope_id = o.scope_id
          WHERE s.visible_generation IS NOT NULL
        `).all();

        for (const [position, event] of events.entries()) {
          const record: SyncRecord = { event, envelopeHash: '' };
          record.envelopeHash = syncEnvelope(record);
          const observationId = hash(record);
          const project = raw.mappings[event.projectKey] || `external:${raw.bundle.device.id}:${event.projectKey}`;
          const variant = hash([event, project, raw.bundle.device.id, raw.bundle.device.label]);
          const canonical = canonicalTransferId(event);

          putObservation.run(observationId, JSON.stringify(record), event.timestampMs, event.source, event.sessionId);
          putMember.run(row.id, position, observationId, canonical, variant, project);

          const collision = activeScopes.find(binding => {
            const scope = JSON.parse(String(binding.scope_json));
            return scope.deviceId === raw.bundle.device.id
              && scope.source === event.source
              && scope.sessionId === event.sessionId;
          });

          if (collision) {
            host.db.prepare('INSERT INTO sync_legacy_quarantine VALUES(?,?,?)').run(row.id, position, collision.scope_id);
            host.audit('legacy-overlap-review', String(collision.scope_id), JSON.stringify([row.id, position]), actor);
          } else if (receipt.status === 'active') {
            putProjection.run(variant, row.id, position, observationId, canonical, project, row.original_order);
          }
        }

        host.bump();
        host.audit('legacy-migrate', null, String(row.id), actor);
      });

      if (++processed >= stopAfter) break;
    }
  } finally {
    source.close();
  }

  return processed;
}

export function adoptLegacyBatch(
  host: LegacyLedgerHost,
  header: SyncHeader,
  batchId: string,
  actor: SyncActor,
  mode: 'exact' | 'owner-reviewed' = 'exact',
): void {
  host.owner(actor);
  requireSync(mode === 'exact' || mode === 'owner-reviewed', 'INVALID_ADOPTION_MODE');
  host.authorize(header.manifest.scope, actor);

  host.transaction(() => {
    const batch = host.db.prepare('SELECT * FROM sync_legacy_batches WHERE id=?').get(batchId);
    requireSync(batch, 'LEGACY_BATCH_NOT_FOUND');

    const metadata = JSON.parse(String(batch.metadata_json)) as Omit<TransferBundle, 'events' | 'prices'>;
    const scope = header.manifest.scope;
    requireSync(metadata.device.id === scope.deviceId, 'ADOPTION_DEVICE_MISMATCH');

    const rows = host.db.prepare(`
      SELECT m.position, m.observation_id, a.scope_id adopted, o.record_json
      FROM sync_legacy_members m
      JOIN sync_observations o ON o.id = m.observation_id
      LEFT JOIN sync_adoptions a ON a.batch_id = m.batch_id AND a.position = m.position
      WHERE m.batch_id = ? AND o.source = ? AND o.session_id = ?
      ORDER BY m.position
    `).all(batchId, scope.source, scope.sessionId);

    requireSync(rows.length, 'ADOPTION_SCOPE_MISMATCH');
    const scopeId = syncScopeId(scope);
    for (const row of rows) {
      requireSync(!row.adopted || row.adopted === scopeId, 'ADOPTION_OWNERSHIP_CONFLICT');
    }

    const staged = host.db
      .prepare('SELECT next_offset, payload_hash FROM sync_staging WHERE device_id=? AND batch_id=?')
      .get(scope.deviceId, header.batchId);
    requireSync(
      staged && Number(staged.next_offset) === header.manifest.recordCount && staged.payload_hash === hash(header),
      'COMPLETE_STAGING_REQUIRED',
    );

    const contentKey = (event: TransferEvent) => hash({ ...event, eventId: undefined });
    const stagedRecords = [...host.staged(scope.deviceId, header.batchId)];

    if (mode === 'exact') {
      const nextKeys = stagedRecords.map(row => contentKey(row.event));
      const uniqueNext = new Set(nextKeys);
      const oldKeys = rows.map(row => contentKey((JSON.parse(String(row.record_json)) as SyncRecord).event));
      requireSync(
        oldKeys.length === nextKeys.length
          && new Set(oldKeys).size === oldKeys.length
          && uniqueNext.size === nextKeys.length
          && oldKeys.every(key => uniqueNext.has(key)),
        'ADOPTION_REVIEW_REQUIRED',
      );

      const mappings = JSON.parse(String(batch.mappings_json)) as Record<string, string | null>;
      const rates = new Map(
        host.db
          .prepare('SELECT model, price_json FROM sync_legacy_prices WHERE batch_id=?')
          .all(batchId)
          .map(row => [String(row.model), JSON.parse(String(row.price_json))]),
      );
      requireSync(!Object.keys(header.basis.aliases).length, 'PRICING_REVIEW_REQUIRED');

      for (const row of rows) {
        const event = (JSON.parse(String(row.record_json)) as SyncRecord).event;
        requireSync((mappings[event.projectKey] || null) === (header.mappings[event.projectKey] || null), 'MAPPING_REVIEW_REQUIRED');
        requireSync(hash(rates.get(event.modelName)) === hash(header.basis.rates[event.modelName]), 'PRICING_REVIEW_REQUIRED');
      }
    }

    const putGrant = host.db.prepare(
      'INSERT INTO sync_adoption_grants VALUES(?,?,?,?,?) ON CONFLICT(batch_id,position,manifest_id) DO NOTHING',
    );
    const decision = { mode, actor, checksum: batch.checksum, manifestHash: header.manifest.manifestHash };
    const decisionId = hash(decision);
    host.db.prepare('INSERT OR IGNORE INTO sync_adoption_decisions VALUES(?,?)').run(decisionId, JSON.stringify(decision));

    const targets = new Map<string, SyncRecord[]>();
    for (const record of stagedRecords) {
      const key = contentKey(record.event);
      const list = targets.get(key) ?? [];
      list.push(record);
      targets.set(key, list);
    }

    for (const row of rows) {
      const event = (JSON.parse(String(row.record_json)) as SyncRecord).event;
      const matched = targets.get(contentKey(event));
      const target = matched?.length === 1 ? matched[0] : undefined;
      const kind = target?.nativeKey ? 'native' : target?.pointKey ? 'point' : target ? 'retained' : 'session';
      const key = target?.nativeKey?.keyHash ?? target?.pointKey ?? (target ? hash(target) : scopeId);
      putGrant.run(
        batchId,
        row.position,
        scopeId,
        header.manifest.manifestHash,
        JSON.stringify({ decisionId, kind, key, legacyEventId: event.eventId }),
      );
    }

    host.audit('adoption-grant', scopeId, batchId, actor);
  });
}
