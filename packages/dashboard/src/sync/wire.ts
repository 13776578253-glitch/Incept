import { createHash } from 'node:crypto';
import {
  INDEPENDENT_REQUEST_STREAM,
  type SyncBasis,
  type SyncHeader,
  type SyncManifest,
  type SyncRange,
  type SyncRecord,
  type SyncScope,
} from '../domain/sync';
import { TRANSFER_SOURCES } from '../domain';
import { hash, stableJson } from '../adapters/local/imports/identity';
import { validateBundle } from '../adapters/local/imports/validation';

export const SYNC_LIMITS = {
  pageRecords: 500,
  pageBytes: 512 * 1024,
  records: 250_000,
  largeBatchRecords: 100_000,
  headerBytes: 128 * 1024,
  stagedBytes: 128 * 1024 * 1024,
  ttlMs: 24 * 60 * 60_000,
} as const;

const READER_RANGE_KINDS: Record<string, readonly string[]> = {
  codex: ['jsonl', 'compressed'],
  commandcode: ['jsonl', 'json'],
  claudeCode: ['jsonl'],
  geminiCli: ['json'],
  antigravity: ['sqlite'],
  opencode: ['sqlite'],
  zcode: ['sqlite'],
  deepseekHarness: ['jsonl'],
  kimiCode: ['jsonl'],
  aiusage: ['sqlite'],
};

const POISON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export class SyncError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export function requireSync(condition: unknown, code: string): asserts condition {
  if (!condition) {
    throw new SyncError(code);
  }
}

type ScopeIdentity = Pick<SyncScope, 'source' | 'sessionId' | 'stream'>;

function streamParts(scope: ScopeIdentity): string[] {
  return scope.stream ? [scope.stream] : [];
}

export function syncScopeId(scope: SyncScope): string {
  return hash([
    'sync-scope/2',
    scope.deviceId,
    scope.source,
    scope.sessionId,
    ...streamParts(scope),
  ]);
}

export function syncOriginId(scope: ScopeIdentity): string {
  return hash(['incept-origin/1', scope.source, scope.sessionId, ...streamParts(scope)]);
}

export function validateStream(scope: ScopeIdentity): void {
  requireSync(
    scope.stream === undefined
      || (scope.stream === INDEPENDENT_REQUEST_STREAM
        && (scope.source === 'codex' || scope.source === 'commandcode')),
    'INVALID_USAGE_STREAM',
  );
}

export function syncEntityId(scope: SyncScope, record?: SyncRecord): string {
  const key = (scope.source !== 'codex' || scope.stream) && record?.nativeKey
    ? record.nativeKey
    : 'session';
  return hash(['sync-entity/2', syncScopeId(scope), key]);
}

export function syncEnvelope(record: SyncRecord): string {
  return hash({
    ...record.event,
    eventId: undefined,
    sessionTitle: undefined,
    inputTokens: undefined,
    outputTokens: undefined,
    cacheReadTokens: undefined,
    cacheCreationTokens: undefined,
    reasoningTokens: undefined,
    recordedCost: undefined,
  });
}

export function sequenceHash(records: Iterable<SyncRecord>): string {
  const digest = createHash('sha256');
  digest.update('[');
  let first = true;
  for (const record of records) {
    if (!first) digest.update(',');
    digest.update(stableJson(record));
    first = false;
  }
  return digest.update(']').digest('hex');
}

export function merkleRoot(records: Iterable<SyncRecord>): string {
  let level = [...records].map(record => hash(record));
  if (!level.length) return hash([]);
  while (level.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < level.length; index += 2) {
      next.push(hash([level[index], level[index + 1] ?? level[index]]));
    }
    level = next;
  }
  return level[0];
}

export function usageKeyRoot(records: Iterable<SyncRecord>): { keyRoot: string; count: number } {
  const keys: string[] = [];
  for (const record of records) {
    if (record.nativeKey) keys.push(record.nativeKey.keyHash);
  }
  keys.sort();
  return { keyRoot: hash(keys), count: keys.length };
}

export function makeManifest(body: Omit<SyncManifest, 'generationId' | 'manifestHash'>): SyncManifest {
  const { generationId: oldGeneration, manifestHash: oldHash, ...clean } = body as SyncManifest;
  void oldGeneration;
  void oldHash;
  const generationId = hash([
    'generation/2',
    syncScopeId(clean.scope),
    clean.epoch,
    clean.parent?.manifestHash ?? null,
    clean.sequenceHash,
    clean.basisHash,
    clean.mappingsHash,
  ]);
  return { ...clean, generationId, manifestHash: hash({ ...clean, generationId }) };
}

function assertObjectFields(value: unknown, names: readonly string[]): asserts value is Record<string, unknown> {
  requireSync(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_OBJECT');
  requireSync(Object.keys(value).every(key => names.includes(key)), 'UNEXPECTED_FIELD');
}

function assertText(value: unknown, max = 512): asserts value is string {
  requireSync(
    typeof value === 'string'
      && value.trim().length > 0
      && value.length <= max
      && !/[\x00-\x1f]/.test(value),
    'INVALID_TEXT',
  );
}

function assertDigest(value: unknown): asserts value is string {
  requireSync(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'INVALID_DIGEST');
}

function assertCount(value: unknown, max = 1e12): asserts value is number {
  requireSync(Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max, 'INVALID_COUNT');
}

function validateRange(range: unknown, reader: string): SyncRange {
  assertObjectFields(range, [
    'locatorHash',
    'identityHash',
    'root',
    'envelopeRoot',
    'byteLength',
    'kind',
    'sessionAnchorHash',
    'commitment',
    'previous',
  ]);
  for (const key of ['locatorHash', 'identityHash', 'root', 'envelopeRoot']) {
    assertDigest(range[key]);
  }
  assertCount(range.byteLength);
  requireSync(['jsonl', 'json', 'sqlite', 'compressed'].includes(String(range.kind)), 'INVALID_RANGE_KIND');
  // Compression is a recognizable unsupported evidence declaration. Keep its
  // review path available; qualifyRanges never admits it automatically.
  requireSync(
    range.kind === 'compressed' || (READER_RANGE_KINDS[reader]?.includes(String(range.kind)) ?? false),
    'SOURCE_FORMAT_MISMATCH',
  );
  if (range.sessionAnchorHash !== undefined) {
    assertDigest(range.sessionAnchorHash);
  }
  if (range.commitment !== undefined) {
    assertObjectFields(range.commitment, ['version', 'kind', 'keyRoot', 'count', 'schemaHash']);
    requireSync(
      range.commitment.version === 1 && range.commitment.kind === 'stable-key-set',
      'UNSUPPORTED_EVIDENCE',
    );
    assertDigest(range.commitment.keyRoot);
    assertCount(range.commitment.count, SYNC_LIMITS.records);
    assertDigest(range.commitment.schemaHash);
  }
  if (range.previous !== undefined) {
    assertObjectFields(range.previous, ['locatorHash', 'root', 'retainedRoot', 'retainedBytes', 'change']);
    for (const key of ['locatorHash', 'root', 'retainedRoot']) {
      assertDigest(range.previous[key]);
    }
    assertCount(range.previous.retainedBytes);
    requireSync(['append', 'usage-revision', 'rotation'].includes(String(range.previous.change)), 'INVALID_CHANGE');
  }
  return range as unknown as SyncRange;
}

function validateBasisAndMappings(rawBasis: unknown, rawMappings: unknown): {
  basis: SyncBasis;
  mappings: Record<string, string | null>;
} {
  assertObjectFields(rawBasis, ['rates', 'aliases', 'schedule']);
  requireSync(rawBasis.schedule === 'commandcode-peak-v1', 'UNKNOWN_SCHEDULE');

  const basis = rawBasis as unknown as SyncBasis;
  assertObjectFields(basis.aliases, Object.keys(basis.aliases ?? {}));
  assertObjectFields(basis.rates, Object.keys(basis.rates ?? {}));

  for (const [model, price] of Object.entries(basis.rates)) {
    assertText(model, 200);
    requireSync(!POISON_KEYS.has(model), 'INVALID_RATE');
    assertObjectFields(price, [
      'inputPerMillion',
      'outputPerMillion',
      'cacheReadPerMillion',
      'cacheWritePerMillion',
    ]);
    requireSync(price.inputPerMillion !== undefined && price.outputPerMillion !== undefined, 'INVALID_RATE');
    for (const rate of Object.values(price)) {
      requireSync(typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= 1e6, 'INVALID_RATE');
    }
  }

  for (const [key, alias] of Object.entries(basis.aliases)) {
    assertText(key, 200);
    assertText(alias, 200);
    requireSync(!POISON_KEYS.has(key), 'INVALID_ALIAS');
  }

  assertObjectFields(rawMappings, Object.keys((rawMappings as Record<string, unknown>) ?? {}));
  for (const [key, target] of Object.entries(rawMappings as Record<string, unknown>)) {
    assertText(key);
    if (target !== null) assertText(target);
    requireSync(!POISON_KEYS.has(key), 'INVALID_MAPPING');
  }

  return { basis, mappings: rawMappings as Record<string, string | null> };
}

export function validateHeader(value: unknown): SyncHeader {
  requireSync(Buffer.byteLength(JSON.stringify(value)) <= SYNC_LIMITS.headerBytes, 'HEADER_TOO_LARGE');
  assertObjectFields(value, ['batchId', 'manifest', 'basis', 'mappings']);
  assertText(value.batchId, 128);

  const manifest = value.manifest;
  assertObjectFields(manifest, [
    'version',
    'scope',
    'reader',
    'collectorVersion',
    'epoch',
    'parent',
    'read',
    'ranges',
    'recordCount',
    'sequenceHash',
    'basisHash',
    'mappingsHash',
    'merkleRoot',
    'generationId',
    'manifestHash',
    'intent',
  ]);
  requireSync(manifest.version === 2 && manifest.collectorVersion === 'incept-collector/1', 'UNSUPPORTED_VERSION');

  assertObjectFields(manifest.scope, ['deviceId', 'source', 'sessionId', 'originId', 'stream']);
  for (const key of ['deviceId', 'source', 'sessionId', 'originId']) {
    assertText(manifest.scope[key]);
  }
  requireSync(TRANSFER_SOURCES.includes(manifest.scope.source as never), 'UNKNOWN_SOURCE');
  requireSync(manifest.reader === manifest.scope.source || manifest.reader === 'aiusage', 'UNKNOWN_READER');

  const scope = manifest.scope as unknown as SyncScope;
  validateStream(scope);
  if (scope.stream) {
    requireSync(manifest.reader === scope.source && scope.originId === syncOriginId(scope), 'INVALID_USAGE_STREAM');
  }

  assertCount(manifest.epoch, 1e6);
  assertCount(manifest.recordCount, SYNC_LIMITS.records);
  for (const key of ['sequenceHash', 'basisHash', 'mappingsHash', 'generationId', 'manifestHash']) {
    assertDigest(manifest[key]);
  }
  if (manifest.merkleRoot !== undefined) {
    assertDigest(manifest.merkleRoot);
  }
  requireSync(['observe', 'rebase', 'reprice'].includes(String(manifest.intent)), 'INVALID_INTENT');

  if (manifest.parent !== null) {
    assertObjectFields(manifest.parent, ['generationId', 'manifestHash']);
    assertDigest(manifest.parent.generationId);
    assertDigest(manifest.parent.manifestHash);
  }

  assertObjectFields(manifest.read, ['status', 'inventoryHash', 'beforeRoot', 'afterRoot', 'snapshotRoot']);
  requireSync(['complete', 'partial', 'unavailable', 'failed'].includes(String(manifest.read.status)), 'INVALID_READ_STATUS');
  for (const key of ['inventoryHash', 'beforeRoot', 'afterRoot', 'snapshotRoot']) {
    assertDigest(manifest.read[key]);
  }

  requireSync(Array.isArray(manifest.ranges) && manifest.ranges.length > 0 && manifest.ranges.length <= 128, 'INVALID_RANGES');
  const validatedRanges = manifest.ranges.map(range => validateRange(range, String(manifest.reader)));
  requireSync(new Set(validatedRanges.map(row => row.locatorHash)).size === validatedRanges.length, 'DUPLICATE_RANGE');

  if (scope.stream) {
    requireSync(
      validatedRanges.every(
        range => range.kind === 'jsonl'
          && range.sessionAnchorHash === hash(scope.sessionId)
          && !range.commitment,
      ),
      'UNSUPPORTED_EVIDENCE',
    );
  }

  const { basis, mappings } = validateBasisAndMappings(value.basis, value.mappings);
  const result = value as unknown as SyncHeader;
  requireSync(hash(basis) === manifest.basisHash && hash(mappings) === manifest.mappingsHash, 'BASIS_HASH_MISMATCH');

  const { generationId, manifestHash, ...body } = result.manifest;
  requireSync(hash(makeManifest(body)) === hash(result.manifest) && generationId && manifestHash, 'MANIFEST_HASH_MISMATCH');
  return result;
}

export function validateRecords(input: unknown, header: SyncHeader): SyncRecord[] {
  requireSync(Array.isArray(input) && input.length <= SYNC_LIMITS.pageRecords, 'PAGE_RECORD_LIMIT');
  requireSync(Buffer.byteLength(JSON.stringify(input)) <= SYNC_LIMITS.pageBytes, 'PAGE_BYTE_LIMIT');

  const records = input as SyncRecord[];
  const independent = header.manifest.scope.stream === INDEPENDENT_REQUEST_STREAM;

  for (const record of records) {
    assertObjectFields(record, ['event', 'envelopeHash', 'nativeKey', 'pointKey', 'cumulative', 'requestKind']);
    assertDigest(record.envelopeHash);
    requireSync(
      record.event?.source === header.manifest.scope.source
        && record.event?.sessionId === header.manifest.scope.sessionId,
      'SCOPE_MISMATCH',
    );
    requireSync(syncEnvelope(record) === record.envelopeHash, 'ENVELOPE_HASH_MISMATCH');

    if (record.nativeKey !== undefined) {
      assertObjectFields(record.nativeKey, ['source', 'keyHash']);
      requireSync(
        record.nativeKey.source === record.event.source
          && (record.event.source !== 'codex' || independent)
          && header.manifest.reader !== 'aiusage',
        'INVALID_NATIVE_KEY',
      );
      assertDigest(record.nativeKey.keyHash);
    }

    if (independent) {
      const expectedKind = record.event.source === 'codex' ? 'context-compaction' : 'subagent';
      requireSync(
        record.nativeKey
          && record.nativeKey.keyHash === hash(record.event.eventId)
          && !record.pointKey
          && !record.cumulative
          && record.requestKind === expectedKind
          && typeof record.event.modelName === 'string'
          && !/^unknown$/i.test(record.event.modelName.trim()),
        'INVALID_REQUEST_USAGE',
      );
      assertDigest(record.event.eventId);
    } else {
      requireSync(record.requestKind === undefined, 'INVALID_REQUEST_USAGE');
    }

    if (record.pointKey !== undefined) {
      assertDigest(record.pointKey);
    }

    if (record.cumulative !== undefined) {
      assertObjectFields(record.cumulative, ['input', 'cache', 'output', 'reasoning']);
      for (const key of ['input', 'cache', 'output', 'reasoning'] as const) {
        assertCount(record.cumulative[key]);
      }
      requireSync(
        record.event.source === 'codex' && header.manifest.reader === 'codex' && record.pointKey,
        'INVALID_CUMULATIVE_SOURCE',
      );
    }
  }

  if (records.length) {
    const payload = {
      format: 'incept-token-transfer',
      version: 1,
      exportId: '00000000-0000-4000-8000-000000000001',
      device: {
        id: '00000000-0000-4000-8000-000000000001',
        label: 'validated',
        platform: 'node',
      },
      exportedAt: new Date().toISOString(),
      events: records.map(row => row.event),
      prices: header.basis.rates,
      warnings: [],
    };
    validateBundle({ ...payload, checksum: hash(payload) });
  }

  return records;
}
