import type { DatabaseSync } from 'node:sqlite';
import { hash, type SyncHeader, type SyncReceipt, type SyncScope } from '@incept/dashboard/sync/wire';
import { R5_IMAGE, verifyR5ImageIdentity } from './image-identity';

export const V4_BASELINE = {
  scopes: 359,
  receipts: 359,
  tokenTotal: 4_480_530_511,
  databaseFile: '/data/sync/v4.db',
  image: R5_IMAGE,
};

export type LineageSnapshot = {
  version: 1;
  service: { deviceId: string; endpoint: string; databaseFile: string; imageIdentity: unknown };
  dataRevision: number;
  tokenTotal: number;
  scopes: Array<{ scope: SyncScope; manifestHash: string; generationId: string; tokenTotal: number }>;
  receipts: SyncReceipt[];
};

type Identity = { deviceId: string; endpoint: string };
export type VerificationRequest = (path: string, method?: string, body?: unknown) => Promise<unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const isNonNegativeInt = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const isDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isValidScope = (value: unknown): value is SyncScope =>
  isObject(value)
  && ['deviceId', 'source', 'sessionId', 'originId'].every(key => typeof value[key] === 'string' && value[key] !== '');

function readLocalAnchorInventory(db: DatabaseSync) {
  const hasScopeAnchor = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scope_anchor'").get();
  if (hasScopeAnchor) {
    const lineageRows = db
      .prepare("SELECT scope, parent_json, receipt_json FROM scope_anchor WHERE kind='lineage' ORDER BY scope")
      .all();
    const unconfirmedHeads = Number(
      db.prepare("SELECT COUNT(*) n FROM scope_anchor WHERE kind='head'").get()!.n,
    );
    return { lineageRows, unconfirmedHeads };
  }

  const lineageRows = db.prepare('SELECT scope, parent_json, receipt_json FROM lineage ORDER BY scope').all();
  const unconfirmedHeads = Number(db.prepare('SELECT COUNT(*) n FROM heads').get()!.n);
  return { lineageRows, unconfirmedHeads };
}

// A snapshot must be exported read-only from the selected service's mounted DB.
export async function verifyLineage(
  db: DatabaseSync,
  raw: unknown,
  identity: Identity,
  request?: VerificationRequest,
) {
  const errors: string[] = [];
  const mismatches: Array<{ scope: string; code: string }> = [];
  let checked = 0;
  let ok = 0;

  const result = () => ({
    passed: errors.length === 0 && mismatches.length === 0,
    onlineVerified: !!request && errors.length === 0 && mismatches.length === 0,
    mode: request ? 'online' : 'snapshot-only',
    checked,
    ok,
    errors,
    mismatches,
    expected: V4_BASELINE,
  });

  if (
    !isObject(raw)
    || raw.version !== 1
    || !isObject(raw.service)
    || !Array.isArray(raw.scopes)
    || !Array.isArray(raw.receipts)
    || !isNonNegativeInt(raw.dataRevision)
  ) {
    errors.push('INVALID_REMOTE_SNAPSHOT');
    return result();
  }

  const snapshot = raw as unknown as LineageSnapshot;
  if (
    snapshot.service.deviceId !== identity.deviceId
    || snapshot.service.endpoint !== identity.endpoint
    || snapshot.service.databaseFile !== V4_BASELINE.databaseFile
  ) {
    errors.push('SERVICE_IDENTITY_MISMATCH');
  }

  const image = verifyR5ImageIdentity(snapshot.service.imageIdentity);
  errors.push(...image.errors);

  if (snapshot.scopes.length !== V4_BASELINE.scopes) errors.push('REMOTE_SCOPE_COUNT_MISMATCH');
  if (snapshot.receipts.length !== V4_BASELINE.receipts) errors.push('REMOTE_RECEIPT_COUNT_MISMATCH');
  if (snapshot.tokenTotal !== V4_BASELINE.tokenTotal) errors.push('REMOTE_TOKEN_TOTAL_MISMATCH');

  const scopes = new Map<string, LineageSnapshot['scopes'][number]>();
  const receipts = new Map<string, SyncReceipt>();
  let tokens = 0;

  for (const row of snapshot.scopes) {
    if (
      !isObject(row)
      || !isValidScope(row.scope)
      || !isDigest(row.manifestHash)
      || !isDigest(row.generationId)
      || !isNonNegativeInt(row.tokenTotal)
    ) {
      errors.push('INVALID_REMOTE_SCOPE');
      continue;
    }
    const key = hash([row.scope.source, row.scope.sessionId]);
    if (scopes.has(key)) errors.push('DUPLICATE_REMOTE_SCOPE');
    if (row.scope.deviceId !== identity.deviceId) errors.push('REMOTE_DEVICE_MISMATCH');
    scopes.set(key, row);
    tokens += row.tokenTotal;
  }

  if (!isNonNegativeInt(tokens) || tokens !== V4_BASELINE.tokenTotal || tokens !== snapshot.tokenTotal) {
    errors.push('SCOPE_TOKEN_TOTAL_MISMATCH');
  }

  for (const receipt of snapshot.receipts) {
    if (
      !isObject(receipt)
      || typeof receipt.batchId !== 'string'
      || !receipt.batchId
      || receipt.status !== 'committed'
      || !isDigest(receipt.manifestHash)
      || !isDigest(receipt.generationId)
      || !isDigest(receipt.payloadHash)
      || !isNonNegativeInt(receipt.dataRevision)
      || receipt.dataRevision > snapshot.dataRevision
    ) {
      errors.push('INVALID_REMOTE_RECEIPT');
      continue;
    }
    if (receipts.has(receipt.batchId)) errors.push('DUPLICATE_REMOTE_RECEIPT');
    receipts.set(receipt.batchId, receipt);
  }

  const { lineageRows, unconfirmedHeads } = readLocalAnchorInventory(db);
  if (lineageRows.length !== V4_BASELINE.scopes) errors.push('LOCAL_SCOPE_COUNT_MISMATCH');
  if (Number(db.prepare('SELECT COUNT(*) n FROM receipts').get()!.n) !== V4_BASELINE.receipts) {
    errors.push('LOCAL_RECEIPT_COUNT_MISMATCH');
  }
  if (unconfirmedHeads) errors.push('LOCAL_UNCONFIRMED_HEADS');
  if (Number(db.prepare('SELECT COUNT(*) n FROM outbox').get()!.n)) errors.push('LOCAL_OUTBOX_NOT_EMPTY');

  // Fail before making requests to an unverified service or on incomplete inventory.
  if (errors.length) return result();

  if (request) {
    try {
      const agent = await request('/agent');
      const allowed = isObject(agent) && Array.isArray(agent.allowedSources) ? agent.allowedSources : [];
      if (
        !isObject(agent)
        || agent.deviceId !== identity.deviceId
        || [...scopes.values()].some(row => !allowed.includes(row.scope.source))
      ) {
        errors.push('REMOTE_AGENT_IDENTITY_MISMATCH');
      }
    } catch {
      errors.push('REMOTE_IDENTITY_REQUEST_FAILED');
    }
    if (errors.length) return result();
  }

  const seen = new Set<string>();
  const usedReceipts = new Set<string>();

  for (const row of lineageRows) {
    const key = String(row.scope);
    checked++;
    try {
      const parent = JSON.parse(String(row.parent_json)) as { header: SyncHeader };
      const header = parent.header;
      const manifest = header.manifest;
      const localReceipt = JSON.parse(String(row.receipt_json));
      const remote = scopes.get(key);
      const receipt = receipts.get(header.batchId);
      const stored = db.prepare('SELECT json FROM receipts WHERE batch=?').get(header.batchId);

      const validLocal = key === hash([manifest.scope.source, manifest.scope.sessionId])
        && !seen.has(key)
        && !!remote
        && hash(remote.scope) === hash(manifest.scope)
        && remote.manifestHash === manifest.manifestHash
        && remote.generationId === manifest.generationId
        && !!receipt
        && receipt.payloadHash === hash(header)
        && receipt.manifestHash === manifest.manifestHash
        && receipt.generationId === manifest.generationId
        && hash(localReceipt) === hash(receipt)
        && !!stored
        && hash(JSON.parse(String(stored.json))) === hash(receipt)
        && !usedReceipts.has(header.batchId);

      if (!validLocal) {
        mismatches.push({ scope: key, code: 'LINEAGE_RECEIPT_MISMATCH' });
        continue;
      }

      seen.add(key);
      usedReceipts.add(header.batchId);

      if (request) {
        try {
          const { source, sessionId, stream } = manifest.scope;
          const resolved = await request('/scopes/resolve', 'POST', {
            source,
            sessionId,
            ...(stream ? { stream } : {}),
          });
          const confirmed = await request(`/batches/${header.batchId}`);
          if (!isObject(confirmed) || confirmed.dataRevision !== snapshot.dataRevision) {
            mismatches.push({ scope: key, code: 'REMOTE_REVISION_CHANGED' });
            continue;
          }
          if (
            !isObject(resolved)
            || hash(resolved.scope) !== hash(manifest.scope)
            || resolved.headManifest !== manifest.manifestHash
            || hash(confirmed.receipt) !== hash(receipt)
          ) {
            mismatches.push({ scope: key, code: 'REMOTE_LINEAGE_RECEIPT_MISMATCH' });
            continue;
          }
        } catch {
          mismatches.push({ scope: key, code: 'REMOTE_REQUEST_FAILED' });
          continue;
        }
      }

      ok++;
    } catch {
      mismatches.push({ scope: key, code: 'INVALID_LOCAL_LINEAGE' });
    }
  }

  if (seen.size !== scopes.size || usedReceipts.size !== receipts.size) {
    errors.push('INVENTORY_NOT_RECONCILED');
  }
  return result();
}
