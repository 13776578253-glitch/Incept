// Node-only source adapter. Raw bytes exist ONLY in a protected, disposable local
// snapshot. The wire contract contains normalized usage and bounded digests.
import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { basename, dirname, join, relative } from 'node:path';
import { decodeHarnessZstd } from '../adapters/local/collectors/harness-zstd';
import { collectCommandCodeEvents } from '../adapters/local/collectors/commandcode';
import { COMMANDCODE_REQUEST_SUFFIX } from '../adapters/local/collectors/commandcode-requests';
import { reconcileIndependentUsage } from '../adapters/local/collectors/independent-usage';
import { collectAiusageAndRawAgentEvents } from '../adapters/local/collectors/agents';
import { kimiCodeEvidence, kimiCodeSessions } from '../adapters/local/collectors/kimi-code';
import { normalizeFile } from '../adapters/local/collectors/common';
import { isCodexAutoReviewModel } from '../adapters/local/collectors/codex-purpose';
import { hash, nativeEventId } from '../adapters/local/imports/identity';
import { canonicalTransferId } from '../adapters/local/imports/matching';
import type { UnitPricing } from '../adapters/local/types';
import { normalizeCodexRecords } from './codex-normalize';
import {
  SYNC_LIMITS,
  makeManifest,
  merkleRoot,
  sequenceHash,
  syncEnvelope,
  syncOriginId,
  validateHeader,
  validateRecords,
} from '../sync/wire';
import { qualifyRanges } from '../sync/evidence';
import {
  INDEPENDENT_REQUEST_STREAM,
  type IndependentRequestStream,
  type ReportedUsageBucket,
  type RequestUsageGap,
  type SyncHeader,
  type SyncManifest,
  type SyncRange,
  type SyncRecord,
  type SyncScope,
} from '../domain/sync';
import type { TransferEvent, TransferSource } from '../domain';

export type RangeProof = {
  range: SyncRange;
  parts?: { schema: string; rows: string[]; envelopes: string[] }[];
  recoveryAfterTimestampMs?: number;
};

export type Capture = {
  source: TransferSource;
  sessionId: string;
  stream?: IndependentRequestStream;
  reader: TransferSource | 'aiusage';
  records: SyncRecord[];
  proofs: RangeProof[];
  rates: SyncHeader['basis']['rates'];
  prefixes: Record<string, string>;
  codexArchivePredecessors?: Record<string, string>;
};

export type ParentCapture = {
  header: SyncHeader;
  proofs: RangeProof[];
};

export type SessionIsolation = {
  source: TransferSource;
  sessionId: string;
  reason: string;
  affectedRecords: number;
  unattributedTokens: number;
  stream?: IndependentRequestStream;
  models?: string[];
  firstAffectedAtMs?: number;
  lastAffectedAtMs?: number;
  lastConfirmedRevision?: number;
  blockedRecords?: number;
  blockedTokens?: number;
  recoveryAfterTimestampMs?: number;
  locatorHashes?: string[];
  coverage: 'session' | 'prefix';
};

export type RecoveryRange = {
  source: TransferSource;
  sessionId: string;
  afterTimestampMs: number;
};

export type CaptureOptions = {
  tolerantIncomplete?: boolean;
  recoveryRanges?: RecoveryRange[];
  autoReviewSessions?: string[];
  sessionIds?: string[];
  independentRequests?: boolean;
  independentRequestsAfterMs?: number;
  requestUsageGapAfterMs?: number;
  minObservedAtMs?: number;
};

export type CaptureResult = {
  captures: Capture[];
  issues: string[];
  isolations?: SessionIsolation[];
  requestUsageGaps?: RequestUsageGap[];
  reportedUsageBuckets?: ReportedUsageBucket[];
  observedIndependentRequests?: number;
};

type InventoryItem = {
  source: string;
  locator: string;
  sessionId?: string;
  journalIdentity?: string;
};

type SnapshotFile = {
  locator: string;
  path: string;
  source: string;
  identity: string;
  byteLength: number;
  root: string;
  bytes?: Buffer;
};

const SOURCE_ROOTS: Record<string, readonly string[]> = {
  codex: ['.codex/sessions', '.codex/archived_sessions'],
  commandcode: ['.commandcode/projects'],
  claudeCode: ['.claude/projects'],
  geminiCli: ['.gemini/tmp'],
  antigravity: ['antigravity', 'antigravity-cli', 'antigravity-ide'].map(name => `.gemini/${name}/conversations`),
  opencode: ['.local/share/opencode'],
  zcode: ['.zcode/cli/db'],
  deepseekHarness: ['.dsh/sessions'],
  aiusage: ['.aiusage'],
};

const USAGE_COUNTERS = new Set([
  'input_tokens',
  'output_tokens',
  'cached_input_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'reasoning_output_tokens',
  'reasoning_tokens',
  'total_tokens',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'cacheCreationTokens',
  'reasoningTokens',
  'costUsd',
  'input',
  'output',
  'cached',
  'thoughts',
  'reasoning',
  'read',
  'write',
  'total',
]);

const COLLECTOR_ERROR_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ['codex', /codex/i],
  ['geminiCli', /gemini/i],
  ['antigravity', /antigravity/i],
  ['claudeCode', /claude/i],
  ['opencode', /opencode/i],
  ['zcode', /zcode/i],
  ['deepseekHarness', /harness/i],
  ['kimiCode', /^kimiCode:/],
  ['aiusage', /indexed|aiusage/i],
];

const IDENTITY_DRIFT_SOURCES = new Set(['codex', 'claudeCode', 'geminiCli', 'deepseekHarness']);
const ZERO_DIGEST = '0'.repeat(64);

function encodeBinary(value: unknown): unknown {
  return value instanceof Uint8Array
    ? { blobHash: hash(Buffer.from(value).toString('base64')) }
    : value;
}

function quoteSqlIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function collectInventory(home: string, allowed: TransferSource[]): InventoryItem[] {
  const native = Object.entries(SOURCE_ROOTS)
    .filter(([source]) => source === 'aiusage' || allowed.includes(source as TransferSource))
    .flatMap(([source, dirs]) =>
      dirs.flatMap(dir => {
        const fullDir = join(home, dir);
        if (!existsSync(fullDir)) return [];
        return readdirSync(fullDir, { recursive: true, withFileTypes: true })
          .filter(entry => entry.isFile())
          .map(entry => ({
            source,
            locator: relative(home, join(entry.parentPath, entry.name)).replaceAll('\\', '/'),
          }));
      }),
    )
    .filter(item => {
      if (item.source === 'aiusage') return item.locator.endsWith('cache.db');
      if (item.source === 'antigravity') return item.locator.endsWith('.db');
      return /\.(jsonl|json|db|sqlite|jsonl\.zst|jsonl\.zstd)$/.test(item.locator);
    });

  const kimi = allowed.includes('kimiCode')
    ? kimiCodeSessions(home).flatMap(({ sessionId, state, wires }) => [
        { source: 'kimiCode', locator: relative(home, state).replaceAll('\\', '/'), sessionId },
        ...wires.map(({ path, agentId }) => ({
          source: 'kimiCode',
          locator: relative(home, path).replaceAll('\\', '/'),
          sessionId,
          journalIdentity: hash(['kimi-code-wire/1', sessionId, agentId]),
        })),
      ])
    : [];

  return [...native, ...kimi].sort((a, b) => a.locator.localeCompare(b.locator));
}

function zeroCounters(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      USAGE_COUNTERS.has(key) && typeof item === 'number'
        ? 0
        : typeof item === 'object'
          ? zeroCounters(item)
          : item,
    ]),
  );
}

function maskUsage(input: Record<string, unknown>, source: string): Record<string, unknown> {
  const row = structuredClone(input) as Record<string, unknown> & {
    payload?: { type?: string; info?: Record<string, unknown> };
    message?: { usage?: unknown };
  };

  if (source === 'codex' && row.payload?.type === 'token_count') {
    const info = row.payload.info;
    if (info?.total_token_usage) info.total_token_usage = zeroCounters(info.total_token_usage);
    if (info?.last_token_usage) info.last_token_usage = zeroCounters(info.last_token_usage);
  }
  if (source === 'commandcode' && row.usage) {
    row.usage = zeroCounters(row.usage);
  }
  if (source === 'claudeCode') {
    if (row.message?.usage) row.message.usage = zeroCounters(row.message.usage);
    if (typeof row.costUSD === 'number') row.costUSD = 0;
  }
  if (source === 'geminiCli' && row.tokens) {
    row.tokens = zeroCounters(row.tokens);
  }
  if (source === 'opencode' && typeof row.data === 'string') {
    const data = JSON.parse(row.data);
    const body = data.info ?? data;
    if (body.tokens) body.tokens = zeroCounters(body.tokens);
    if (typeof body.cost === 'number') body.cost = 0;
    row.data = JSON.stringify(data);
  }
  if (source === 'deepseekHarness' && row.data && typeof row.data === 'object') {
    const data = row.data as Record<string, unknown>;
    if (data.usage) data.usage = zeroCounters(data.usage);
  }
  if (source === 'zcode') {
    for (const key of Object.keys(row)) {
      if (key.endsWith('_tokens') && typeof row[key] === 'number') row[key] = 0;
    }
  }
  return row;
}

function readSqliteProofRows(
  path: string,
  scope?: { source: TransferSource; sessionId: string },
  reader?: string,
  mask = false,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
    if (scope?.source === 'antigravity') {
      try {
        const latest = db.prepare('SELECT status FROM steps ORDER BY idx DESC LIMIT 1').get() as
          | { status?: number }
          | undefined;
        if (latest?.status === 2) throw new Error('RUNNING_USAGE');
      } catch (error) {
        if (error instanceof Error && error.message === 'RUNNING_USAGE') throw error;
      }
    }

    db.exec('BEGIN');
    const tables = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all();

    return tables.map(table => {
      const name = String(table.name);
      const rows: string[] = [];
      const envelopes: string[] = [];

      for (const raw of db.prepare(`SELECT * FROM ${quoteSqlIdent(name)} ORDER BY rowid`).iterate()) {
        if (scope) {
          if (reader === 'aiusage') {
            const tool = String(raw.tool ?? '').toLowerCase();
            const mappedSource = tool === 'claude' ? 'claudeCode' : tool === 'gemini' ? 'geminiCli' : tool;
            if (name !== 'records' || String(raw.session_id) !== scope.sessionId || mappedSource !== scope.source) {
              continue;
            }
          } else if (scope.source === 'opencode' || scope.source === 'zcode') {
            const rowSession = name === 'session' ? String(raw.id) : String(raw.session_id);
            if (rowSession !== scope.sessionId) continue;
          }
        }
        if (scope?.source === 'zcode' && name === 'model_usage' && raw.status === 'running') {
          throw new Error('RUNNING_USAGE');
        }
        const row = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, encodeBinary(value)]));
        rows.push(hash(row));
        envelopes.push(hash(mask ? maskUsage(row, scope?.source ?? reader ?? '') : row));
      }
      return { schema: hash([name, table.sql]), rows, envelopes };
    });
  } finally {
    db.close();
  }
}

function buildFileProof(
  file: SnapshotFile,
  scope: { source: TransferSource; sessionId: string },
  reader: string,
): RangeProof {
  let parts: RangeProof['parts'];
  let root = file.root;
  let envelopeRoot: string;
  let anchor: string | undefined;
  const text = file.bytes?.toString('utf8');

  if (/\.(db|sqlite)$/.test(file.locator)) {
    parts = readSqliteProofRows(file.path, scope, reader, true);
    root = hash(parts.map(part => [part.schema, part.rows]));
    envelopeRoot = hash(parts.map(part => [part.schema, part.envelopes]));
  } else if (text && file.locator.endsWith('.json') && scope.source === 'geminiCli') {
    const obj = JSON.parse(text);
    const { messages, ...meta } = obj;
    if (!Array.isArray(messages)) throw new Error('UNSUPPORTED_EVIDENCE');
    if (
      messages.some(
        (row: { tokens?: unknown; timestamp?: string }) =>
          row.tokens && (!row.timestamp || !Number.isFinite(Date.parse(row.timestamp))),
      )
    ) {
      throw new Error('ESTIMATED_TIMESTAMP');
    }
    parts = [
      {
        schema: hash(meta),
        rows: messages.map(hash),
        envelopes: messages.map((row: Record<string, unknown>) => hash(maskUsage(row, scope.source))),
      },
    ];
    root = hash(parts.map(part => [part.schema, part.rows]));
    envelopeRoot = hash(parts.map(part => [part.schema, part.envelopes]));
    if (obj.sessionId === scope.sessionId) anchor = hash(scope.sessionId);
  } else if (
    text
    && (file.locator.endsWith('.jsonl') || file.locator.endsWith('.jsonl.zst') || file.locator.endsWith('.jsonl.zstd'))
  ) {
    const rows = text
      .split('\n')
      .filter(line => line.trim())
      .map(line => {
        try {
          return JSON.parse(line);
        } catch (error) {
          if (scope.source === 'deepseekHarness') return { unparsedLine: line };
          throw error;
        }
      });
    envelopeRoot = hash(rows.map(row => hash(maskUsage(row, scope.source))));

    const primaryCodexMetaId = scope.source === 'codex'
      ? rows.find(row => row.type === 'session_meta' && typeof row.payload?.id === 'string' && row.payload.id.trim())
          ?.payload?.id
      : undefined;

    const anchored = (scope.source === 'codex' && primaryCodexMetaId === scope.sessionId)
      || (scope.source === 'claudeCode'
        && rows.every(row => !row.sessionId || row.sessionId === scope.sessionId)
        && rows.some(row => row.sessionId === scope.sessionId))
      || (scope.source === 'deepseekHarness' && rows.some(row => row.type === 'session' && row.id === scope.sessionId))
      || (scope.source === 'kimiCode' && file.locator.split('/').at(-4) === scope.sessionId)
      || (scope.source === 'commandcode'
        && (`cc-${basename(file.locator, '.jsonl')}` === scope.sessionId
          || (file.locator.endsWith(COMMANDCODE_REQUEST_SUFFIX)
            && `cc-${basename(file.locator, COMMANDCODE_REQUEST_SUFFIX)}` === scope.sessionId
            && rows[0]?.sessionId === scope.sessionId)));

    if (anchored) anchor = hash(scope.sessionId);
  } else {
    throw new Error('UNSUPPORTED_EVIDENCE');
  }

  return {
    range: {
      locatorHash: hash(file.locator),
      identityHash: file.identity,
      root,
      envelopeRoot,
      byteLength: file.byteLength,
      kind: parts ? (reader === 'geminiCli' ? 'json' : 'sqlite') : 'jsonl',
      ...(anchor ? { sessionAnchorHash: anchor } : {}),
    },
    ...(parts ? { parts } : {}),
  };
}

function summarizeEvents(
  items: ReadonlyArray<{
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    reasoningTokens?: number;
    modelName?: string;
    timestampMs?: number;
  }>,
) {
  let tokens = 0;
  let first: number | undefined;
  let last: number | undefined;
  const models = new Set<string>();

  for (const item of items) {
    tokens += (item.inputTokens ?? 0)
      + (item.outputTokens ?? 0)
      + (item.cacheReadTokens ?? 0)
      + (item.cacheCreationTokens ?? 0)
      + (item.reasoningTokens ?? 0);
    if (typeof item.modelName === 'string' && item.modelName.trim()) {
      models.add(item.modelName.trim());
    }
    if (typeof item.timestampMs === 'number' && Number.isFinite(item.timestampMs)) {
      first = first === undefined ? item.timestampMs : Math.min(first, item.timestampMs);
      last = last === undefined ? item.timestampMs : Math.max(last, item.timestampMs);
    }
  }

  return {
    tokens,
    models: [...models].sort(),
    firstAffectedAtMs: first,
    lastAffectedAtMs: last,
  };
}

function attachRangeTransitions(
  capture: Capture,
  scope: SyncScope,
  parent: ParentCapture | undefined,
  readCurrentPrefix?: (locatorHash: string, length: number) => string | undefined,
): RangeProof[] {
  const proofs = capture.proofs.map(proof => structuredClone(proof));

  for (const proof of proofs) {
    const next = proof.range;
    const old = parent?.proofs.find(item => item.range.locatorHash === next.locatorHash);
    if (next.commitment?.kind === 'stable-key-set') continue;

    if (!old) {
      const predecessor = scope.source === 'codex' && capture.reader === 'codex' && next.kind === 'jsonl'
        ? capture.codexArchivePredecessors?.[next.locatorHash]
        : undefined;
      const archived = predecessor
        ? parent?.proofs.find(item => item.range.locatorHash === predecessor)?.range
        : undefined;
      // Codex archives retain the old range only when the decoded file is byte-for-byte identical.
      if (
        archived?.kind === 'jsonl'
        && archived.root === next.root
        && archived.byteLength === next.byteLength
        && next.sessionAnchorHash
        && next.sessionAnchorHash === archived.sessionAnchorHash
      ) {
        next.previous = {
          locatorHash: archived.locatorHash,
          root: archived.root,
          retainedRoot: archived.root,
          retainedBytes: archived.byteLength,
          change: 'rotation',
        };
      }
      continue;
    }

    if (old.range.root !== next.root || old.range.identityHash !== next.identityHash) {
      let retained = false;
      if (proof.parts && old.parts) {
        retained = old.parts.every(
          (part, index) =>
            part.schema === proof.parts![index]?.schema
            && part.rows.every((rowHash, rowIndex) => rowHash === proof.parts![index].rows[rowIndex]),
        );
      } else {
        const prefix = readCurrentPrefix?.(next.locatorHash, old.range.byteLength)
          ?? capture.prefixes[`${next.locatorHash}:${old.range.byteLength}`];
        retained = prefix === old.range.root;
      }

      const samePathIdentityDrift = old.range.identityHash !== next.identityHash
        && retained
        && next.kind !== 'sqlite'
        && next.byteLength >= old.range.byteLength
        && IDENTITY_DRIFT_SOURCES.has(scope.source)
        && !!next.sessionAnchorHash
        && next.sessionAnchorHash === old.range.sessionAnchorHash;

      next.previous = {
        locatorHash: old.range.locatorHash,
        root: old.range.root,
        retainedRoot: retained ? old.range.root : hash('PREFIX_NOT_RETAINED'),
        retainedBytes: old.range.byteLength,
        change: samePathIdentityDrift
          ? 'rotation'
          : retained
            ? 'append'
            : next.envelopeRoot === old.range.envelopeRoot
                && capture.reader !== 'aiusage'
                && scope.source !== 'antigravity'
              ? 'usage-revision'
              : 'append',
      };
    }
  }

  return proofs;
}

function validateCaptureProtocol(capture: Capture, parent: ParentCapture | undefined): void {
  const scope: SyncScope = parent?.header.manifest.scope ?? {
    deviceId: '00000000-0000-4000-8000-000000000000',
    source: capture.source,
    sessionId: capture.sessionId,
    ...(capture.stream ? { stream: capture.stream } : {}),
    originId: syncOriginId(capture),
  };
  const proofs = attachRangeTransitions(capture, scope, parent);
  const ranges = proofs.map(proof => proof.range);
  const root = hash(ranges.map(range => [range.locatorHash, range.root]));
  const basis = parent?.header.basis ?? {
    rates: capture.rates,
    aliases: {},
    schedule: 'commandcode-peak-v1' as const,
  };
  const mappings = parent?.header.mappings ?? {};
  const manifest: SyncManifest = makeManifest({
    version: 2,
    scope,
    reader: capture.reader,
    collectorVersion: 'incept-collector/1',
    epoch: parent?.header.manifest.epoch ?? 0,
    parent: parent
      ? { generationId: parent.header.manifest.generationId, manifestHash: parent.header.manifest.manifestHash }
      : null,
    read: {
      status: 'complete',
      inventoryHash: hash(ranges.map(range => range.locatorHash).sort()),
      beforeRoot: root,
      afterRoot: root,
      snapshotRoot: root,
    },
    ranges,
    recordCount: capture.records.length,
    sequenceHash: ZERO_DIGEST,
    basisHash: hash(basis),
    mappingsHash: hash(mappings),
    intent: 'observe',
  });
  const header: SyncHeader = {
    batchId: '00000000-0000-4000-8000-000000000000',
    basis,
    mappings,
    manifest,
  };
  validateHeader(header);
  for (let offset = 0; offset < capture.records.length; offset += SYNC_LIMITS.pageRecords) {
    validateRecords(capture.records.slice(offset, offset + SYNC_LIMITS.pageRecords), header);
  }
  if (capture.stream || (capture.source === 'codex' && capture.reader === 'codex')) {
    qualifyRanges(parent?.header.manifest, manifest);
  }
}

// Caller supplies a private disposable snapshot directory and cleans it even on worker termination.
export async function captureHome(
  home: string,
  snapshot: string,
  allowed: TransferSource[],
  parents: ParentCapture[] = [],
  options: CaptureOptions = {},
): Promise<CaptureResult> {
  mkdirSync(snapshot, { recursive: true, mode: 0o700 });

  const files: SnapshotFile[] = [];
  const issues: string[] = [];
  const failed = new Set<string>();
  const isolations: SessionIsolation[] = [];
  let bytes = 0;
  let snapshotBytes = 0;

  const list = collectInventory(home, allowed).filter(
    item => !options.sessionIds?.length
      || item.source !== 'antigravity'
      || options.sessionIds.includes(basename(item.locator, '.db')),
  );
  const inventoryLocators = new Set(list.map(item => item.locator));

  for (const item of list) {
    if (item.source !== 'aiusage' && !allowed.includes(item.source as TransferSource)) continue;
    try {
      const input = join(home, item.locator);
      const stat = lstatSync(input);
      const isDatabase = /\.(db|sqlite)$/.test(input);
      if (
        stat.isSymbolicLink()
        || stat.size > 256 * 1024 ** 2
        || (snapshotBytes += stat.size) > 4 * 1024 ** 3
        || (!isDatabase && (bytes += stat.size) > 1024 * 1024 ** 2)
      ) {
        throw new Error('CAPTURE_LIMIT');
      }

      const path = join(snapshot, item.locator);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

      let data: Buffer | undefined;
      let root: string;
      let filePath = path;

      if (isDatabase) {
        const db = new DatabaseSync(input, { readOnly: true });
        try {
          db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
          await backup(db, path);
        } finally {
          db.close();
        }
        root = hash(readSqliteProofRows(path));
        const after = lstatSync(input);
        if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) {
          throw new Error('CHANGED_DURING_READ');
        }
      } else {
        if (item.source === 'deepseekHarness' && input.endsWith('.zstd')) {
          const compressed = readFileSync(input);
          const decoded = decodeHarnessZstd(compressed);
          data = Buffer.from(decoded.text);
          filePath = path.replace(/\.zstd$/, '');
          writeFileSync(filePath, data, { mode: 0o600 });
          root = hash(data.toString('base64'));
          if (!compressed.equals(readFileSync(input))) throw new Error('CHANGED_DURING_READ');
          if (decoded.error) {
            isolations.push({
              source: 'deepseekHarness',
              sessionId: `unidentified-file:${hash(item.locator)}`,
              reason: 'UNREADABLE_COMPRESSED_SUFFIX',
              affectedRecords: 0,
              unattributedTokens: 0,
              coverage: 'prefix',
              locatorHashes: [hash(item.locator)],
            });
            issues.push('deepseekHarness:INTERVAL_ISOLATED');
          }
        } else if (input.endsWith('.jsonl.zst')) {
          const compressed = readFileSync(input);
          data = zstdDecompressSync(compressed, { maxOutputLength: 256 * 1024 ** 2 });
          filePath = path.replace(/\.zst$/, '');
          writeFileSync(filePath, data, { mode: 0o600 });
          root = hash(data.toString('base64'));
        } else {
          if (input.endsWith('.zst')) throw new Error('COMPRESSED_ARCHIVE_REVIEW');
          const raw = readFileSync(input);
          data = item.source === 'kimiCode' && input.endsWith('wire.jsonl') ? kimiCodeEvidence(raw) : raw;
          root = hash(data.toString('base64'));
          writeFileSync(path, data, { mode: 0o600 });
          if (!raw.equals(readFileSync(input))) throw new Error('CHANGED_DURING_READ');
        }

        if (filePath.endsWith('.jsonl')) {
          if (!['codex', 'deepseekHarness', 'claudeCode'].includes(item.source)) {
            data.toString('utf8').split('\n').filter(line => line.trim()).forEach(line => JSON.parse(line));
          }
        } else {
          JSON.parse(data.toString('utf8'));
        }
      }

      files.push({
        ...item,
        path: filePath,
        identity: item.journalIdentity ?? hash([String(stat.dev), String(stat.ino), stat.birthtimeMs]),
        byteLength: data?.length ?? stat.size,
        root,
        bytes: data,
      });
    } catch (error) {
      if (process.env.INCEPT_CAPTURE_DEBUG) {
        console.error('CAPTURE_FILE_FAILED', item.locator, String(error));
      }
      rmSync(join(snapshot, item.locator), { force: true });
      if (item.source === 'aiusage') {
        failed.add(item.source);
        continue;
      }
      const locatorHash = hash(item.locator);
      const related = parents.filter(
        parent =>
          parent.header.manifest.scope.source === item.source
          && parent.proofs.some(proof => proof.range.locatorHash === locatorHash),
      );
      const targets = related.length
        ? related.map(parent => parent.header.manifest.scope.sessionId)
        : [item.sessionId ?? `unidentified-file:${locatorHash}`];
      for (const sessionId of targets) {
        isolations.push({
          source: item.source as TransferSource,
          sessionId,
          reason: 'SOURCE_FILE_UNREADABLE',
          affectedRecords: 0,
          unattributedTokens: 0,
          coverage: 'session',
          locatorHashes: [locatorHash],
        });
      }
      issues.push(`${item.source}:SESSION_ISOLATED`);
    }
  }

  // Server is the sole pricing authority; clients never read local pricing files.
  const emptyPricing = new Map<string, UnitPricing>();
  const cc = collectCommandCodeEvents(snapshot, emptyPricing);
  const agents = collectAiusageAndRawAgentEvents(snapshot, emptyPricing, {
    autoReviewSessions: options.autoReviewSessions,
  });
  const commandFiles = new Set(cc.events.flatMap(row => (row.sourceFile ? [normalizeFile(row.sourceFile)] : [])));

  for (const diagnostic of agents.sessionIntegrity) {
    if (!allowed.includes(diagnostic.source)) continue;
    const { sourceFiles, ...detail } = diagnostic;
    const normalizedPaths = sourceFiles.map(normalizeFile);
    isolations.push({
      ...detail,
      coverage: 'session',
      locatorHashes: files
        .filter(file => normalizedPaths.includes(normalizeFile(file.path)))
        .map(file => hash(file.locator)),
    });
    issues.push(`${diagnostic.source}:SESSION_ISOLATED`);
  }

  for (const diagnostic of agents.sessionReadIssues) {
    if (!allowed.includes(diagnostic.source)) continue;
    const paths = new Set(diagnostic.sourceFiles.map(normalizeFile));
    const locatorHashes = files
      .filter(file => paths.has(normalizeFile(file.path)))
      .map(file => hash(file.locator));
    const knownSessions = parents
      .filter(
        parent =>
          parent.header.manifest.scope.source === diagnostic.source
          && parent.proofs.some(proof => locatorHashes.includes(proof.range.locatorHash)),
      )
      .map(parent => parent.header.manifest.scope.sessionId);

    for (const sessionId of new Set([...diagnostic.sessionIds, ...knownSessions])) {
      isolations.push({
        source: diagnostic.source,
        sessionId,
        reason: diagnostic.reason,
        affectedRecords: 0,
        unattributedTokens: 0,
        coverage: 'session',
        locatorHashes,
      });
    }
    issues.push(`${diagnostic.source}:SESSION_ISOLATED`);
  }

  for (const diagnostic of agents.harnessDiagnostics) {
    isolations.push({
      source: 'deepseekHarness',
      sessionId: diagnostic.sessionId ?? `unidentified-file:${hash(diagnostic.sourceFile)}`,
      reason: diagnostic.reason,
      affectedRecords: diagnostic.affectedRecords,
      unattributedTokens: 0,
      coverage: 'prefix',
      locatorHashes: files
        .filter(file => normalizeFile(file.path) === normalizeFile(diagnostic.sourceFile))
        .map(file => hash(file.locator)),
    });
    issues.push('deepseekHarness:INTERVAL_ISOLATED');
  }

  if (cc.errors.length) failed.add('commandcode');
  for (const error of agents.errors) {
    if (process.env.INCEPT_CAPTURE_DEBUG) {
      console.error('COLLECTOR_FAILED', error);
    }
    const source = COLLECTOR_ERROR_PATTERNS.find(([, pattern]) => pattern.test(error))?.[0];
    if (source && allowed.includes(source as TransferSource)) {
      if (options.tolerantIncomplete) {
        issues.push(`${source}:INCOMPLETE_DATA`);
        if (/session openings/i.test(error)) issues.push(`${source}:UNKNOWN_OPENING`);
      } else {
        failed.add(source);
      }
      issues.push(`${source}:COLLECTOR_INCOMPLETE`);
    } else if (!source) {
      issues.push('sources:COLLECTOR_INCOMPLETE');
      for (const item of allowed) failed.add(item);
    }
  }

  const independent = reconcileIndependentUsage(
    [...cc.independentUsage, ...agents.independentUsage].filter(row => allowed.includes(row.source)),
    { gapAfterMs: options.requestUsageGapAfterMs },
  );

  const rows = [
    ...cc.events,
    ...agents.events.filter(
      row => row.sourceId !== 'commandcode' || !row.sourceFile || !commandFiles.has(normalizeFile(row.sourceFile)),
    ),
    ...(options.independentRequests
      ? independent.events.filter(row => row.timestampMs >= (options.independentRequestsAfterMs ?? 0))
      : []),
  ];

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!allowed.includes(row.sourceId as TransferSource)) continue;
    const key = JSON.stringify([row.sourceId, row.sessionId, row.requestKind ?? null]);
    const listForKey = groups.get(key) ?? [];
    listForKey.push(row);
    groups.set(key, listForKey);
  }

  const captures: Capture[] = [];
  const minObservedAtMs =
    typeof options.minObservedAtMs === 'number' && Number.isFinite(options.minObservedAtMs)
      ? options.minObservedAtMs
      : undefined;

  for (let group of groups.values()) {
    const source = group[0].sourceId as TransferSource;
    const sessionId = group[0].sessionId;
    const reader = group.some(row => agents.fallbackEvents.includes(row)) ? 'aiusage' : source;
    const stream = group[0].requestKind ? INDEPENDENT_REQUEST_STREAM : undefined;

    const sameScope = (parent: ParentCapture) =>
      parent.header.manifest.scope.source === source
      && parent.header.manifest.scope.sessionId === sessionId
      && parent.header.manifest.scope.stream === stream;

    const parent = parents.find(sameScope);
    const groupMeta = summarizeEvents(group);

    // Secondary-device onboarding cutoff: skip brand-new historical sessions strictly before --since.
    if (
      !parent
      && minObservedAtMs !== undefined
      && groupMeta.lastAffectedAtMs !== undefined
      && groupMeta.lastAffectedAtMs < minObservedAtMs
    ) {
      continue;
    }

    let recoveryAfterTimestampMs: number | undefined;
    if (failed.has(source) || (reader === 'aiusage' && failed.has('aiusage'))) {
      issues.push(`${source}:COLLECTOR_INCOMPLETE`);
      continue;
    }

    const quarantined = isolations.filter(
      item =>
        item.source === source
        && (!item.stream || item.stream === stream)
        && !(source === 'deepseekHarness' && item.coverage === 'prefix')
        && (item.sessionId === sessionId
          || item.locatorHashes?.some(locator =>
            files.some(
              file =>
                hash(file.locator) === locator
                && group.some(row => row.sourceFile && normalizeFile(row.sourceFile) === normalizeFile(file.path)),
            ),
          )),
    );

    if (quarantined.length || group.some(row => row.historyIncomplete)) {
      if (!quarantined.length) {
        isolations.push({
          source,
          sessionId,
          reason: 'HISTORY_INCOMPLETE',
          affectedRecords: group.length,
          unattributedTokens: groupMeta.tokens,
          models: groupMeta.models,
          firstAffectedAtMs: groupMeta.firstAffectedAtMs,
          lastAffectedAtMs: groupMeta.lastAffectedAtMs,
          coverage: 'session',
        });
        issues.push(`${source}:SESSION_ISOLATED`);
        continue;
      }

      for (const item of quarantined) {
        if (!item.models?.length && groupMeta.models.length) item.models = groupMeta.models;
        if (!item.unattributedTokens && groupMeta.tokens > 0) item.unattributedTokens = groupMeta.tokens;
        if (!item.affectedRecords && group.length > 0) item.affectedRecords = group.length;
        if (item.firstAffectedAtMs === undefined && groupMeta.firstAffectedAtMs !== undefined) {
          item.firstAffectedAtMs = groupMeta.firstAffectedAtMs;
        }
        if (item.lastAffectedAtMs === undefined && groupMeta.lastAffectedAtMs !== undefined) {
          item.lastAffectedAtMs = groupMeta.lastAffectedAtMs;
        }
      }

      const recovery = options.recoveryRanges?.find(item => item.source === source && item.sessionId === sessionId);
      const openingOnly = quarantined.every(
        item =>
          (item.reason === 'OPENING_PREFIX_MISSING' || item.reason === 'OPENING_USAGE_UNCERTAIN')
          && item.recoveryAfterTimestampMs !== undefined,
      );
      const anchor = Math.max(...quarantined.map(item => item.recoveryAfterTimestampMs ?? Infinity));
      // Range recovery must be explicitly pinned; never reinterpret an accepted full-session baseline.
      const parentRecovery = recovery
        && parent
        && parent.proofs.length > 0
        && parent.proofs.every(proof => proof.recoveryAfterTimestampMs === recovery.afterTimestampMs);

      if (
        stream
        || !recovery
        || !openingOnly
        || !Number.isSafeInteger(recovery.afterTimestampMs)
        || recovery.afterTimestampMs < anchor
        || (parent && !parentRecovery)
      ) {
        continue;
      }

      const suffix = group.filter(
        row =>
          row.timestampMs > recovery.afterTimestampMs
          && row.usageInterval?.kind === 'cumulative-delta'
          && row.usageInterval.afterTimestampMs >= recovery.afterTimestampMs,
      );
      if (!suffix.length) continue;

      group = suffix;
      recoveryAfterTimestampMs = recovery.afterTimestampMs;
      for (const item of quarantined) item.coverage = 'prefix';
    }

    let candidateRecords: SyncRecord[] | undefined;
    try {
      const independentReview = source === 'codex' && reader === 'codex' && group.every(row => isCodexAutoReviewModel(row.modelName));
      if (group.some(row => isCodexAutoReviewModel(row.modelName)) && !independentReview) {
        throw new Error('MIXED_USAGE_BASIS');
      }

      const referenced = new Set(
        group
          .flatMap(row =>
            source === 'deepseekHarness'
              ? (row.sourceFile ? [row.sourceFile] : [])
              : [...(row.sourceFiles ?? []), ...(row.sourceFile ? [row.sourceFile] : [])],
          )
          .map(normalizeFile),
      );
      const selected = files.filter(file =>
        reader === 'aiusage'
          ? file.source === 'aiusage'
          : file.source === source && referenced.has(normalizeFile(file.path)),
      );
      if (!selected.length) throw new Error('MISSING_ORIGIN');

      const commandHasIds = stream
        || source !== 'commandcode'
        || selected.every(file =>
          file.bytes!.toString('utf8').split('\n').filter(line => line.trim()).every(line => !!JSON.parse(line).id),
        );

      const points = source === 'codex' && reader === 'codex' && !stream
        ? selected
            .flatMap(file => file.bytes!.toString('utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line)))
            .filter(row => row.payload?.type === 'token_count' && group.some(item => item.timestampMs === Date.parse(row.timestamp)))
        : [];

      const usable = group.filter(
        raw =>
          (raw.inputTokens ?? 0)
            + (raw.outputTokens ?? 0)
            + (raw.cacheReadTokens ?? 0)
            + (raw.cacheCreationTokens ?? 0)
            + (raw.reasoningTokens ?? 0)
          > 0,
      );
      if (usable.length !== group.length) issues.push(`${source}:EMPTY_USAGE_SKIPPED`);
      if (!usable.length) continue;

      const mapped = usable
        .sort((a, b) => a.timestampMs - b.timestampMs)
        .map((raw): SyncRecord => {
          const event: TransferEvent = {
            eventId: nativeEventId(raw),
            source,
            sessionId,
            timestampMs: raw.timestampMs,
            modelName: raw.modelName,
            projectKey: `${raw.projectKey}:${hash(raw.workspacePath ?? raw.projectKey).slice(0, 16)}`,
            projectName: raw.projectName,
            ...(raw.workspacePath ? { workspacePath: raw.workspacePath } : {}),
            ...(raw.sessionTitle ? { sessionTitle: raw.sessionTitle } : {}),
            inputTokens: raw.inputTokens,
            outputTokens: raw.outputTokens,
            cacheReadTokens: raw.cacheReadTokens,
            cacheCreationTokens: raw.cacheCreationTokens,
            reasoningTokens: raw.reasoningTokens,
            ...(raw.costSource === 'recorded' && source !== 'codex' ? { recordedCost: raw.nominalCost ?? raw.cost } : {}),
          };
          event.eventId = canonicalTransferId(event);

          const record: SyncRecord = { event, envelopeHash: '' };
          record.envelopeHash = syncEnvelope(record);

          if (raw.requestKind) {
            record.requestKind = raw.requestKind;
            record.nativeKey = { source, keyHash: hash(event.eventId) };
          } else if (source === 'codex' && reader === 'codex') {
            record.pointKey = hash([sessionId, event.timestampMs]);
            if (independentReview) return record;

            const matchingPoints = points.filter(
              point => Date.parse(point.timestamp) === event.timestampMs && point.payload?.info?.total_token_usage,
            );
            const unique = new Map(matchingPoints.map(point => [hash(point.payload.info.total_token_usage), point]));
            if (unique.size === 0) throw new Error('CODEX_CUMULATIVE_EVIDENCE_MISSING');
            if (unique.size !== 1) throw new Error('AMBIGUOUS_RECORD');

            const total = unique.values().next().value?.payload.info.total_token_usage;
            if (!total) throw new Error('CODEX_CUMULATIVE_EVIDENCE_MISSING');
            record.cumulative = {
              input: total.input_tokens ?? 0,
              cache: total.cached_input_tokens ?? 0,
              output: total.output_tokens ?? 0,
              reasoning: total.reasoning_output_tokens ?? 0,
            };
          } else if (reader !== 'aiusage' && raw.eventId && commandHasIds) {
            record.nativeKey = { source, keyHash: hash(raw.eventId) };
          }

          return record;
        });

      const counters = points.map(point => ({
        timestampMs: Date.parse(point.timestamp),
        total: point.payload?.info?.total_token_usage,
        last: point.payload?.info?.last_token_usage,
      }));
      const normalized = source === 'codex' && reader === 'codex' && !stream
        ? normalizeCodexRecords(mapped, independentReview ? [] : counters)
        : mapped;
      candidateRecords = normalized;

      if (normalized.length > SYNC_LIMITS.records || new Set(normalized.map(row => row.event.eventId)).size !== normalized.length) {
        throw new Error('AMBIGUOUS_RECORD');
      }

      const prefixes: Record<string, string> = {};
      for (const existingParent of parents.filter(sameScope)) {
        for (const oldProof of existingParent.proofs) {
          const file = selected.find(item => hash(item.locator) === oldProof.range.locatorHash);
          if (file?.bytes && file.bytes.length >= oldProof.range.byteLength) {
            prefixes[`${oldProof.range.locatorHash}:${oldProof.range.byteLength}`] = hash(
              file.bytes.subarray(0, oldProof.range.byteLength).toString('base64'),
            );
          }
        }
      }

      const keysByLocator = new Map<string, string[]>();
      if (source === 'antigravity') {
        for (const raw of group) {
          if (!raw.eventId) continue;
          const key = hash(raw.eventId);
          for (const sourceFile of [...(raw.sourceFiles ?? []), ...(raw.sourceFile ? [raw.sourceFile] : [])]) {
            const file = selected.find(
              item =>
                normalizeFile(sourceFile) === normalizeFile(item.path)
                || normalizeFile(sourceFile).endsWith(`/${normalizeFile(item.locator)}`),
            );
            if (!file) continue;
            const locator = hash(file.locator);
            const keys = keysByLocator.get(locator) ?? [];
            if (!keys.includes(key)) keys.push(key);
            keysByLocator.set(locator, keys);
          }
        }
      }

      const codexArchivePredecessors: Record<string, string> = {};
      const proofs = selected.map(file => {
        const proof = buildFileProof(file, { source, sessionId }, reader);
        if (source === 'codex' && reader === 'codex' && file.locator.endsWith('.jsonl.zst')) {
          const plainLocator = file.locator.slice(0, -'.zst'.length);
          if (!inventoryLocators.has(plainLocator)) {
            codexArchivePredecessors[proof.range.locatorHash] = hash(plainLocator);
          }
        }
        if (source === 'antigravity' && proof.parts) {
          const keys = keysByLocator.get(hash(file.locator)) ?? [];
          proof.range.commitment = {
            version: 1,
            kind: 'stable-key-set',
            keyRoot: hash(keys.slice().sort()),
            count: keys.length,
            schemaHash: hash(proof.parts.map(part => part.schema).sort()),
          };
        }
        return {
          ...proof,
          ...(recoveryAfterTimestampMs !== undefined ? { recoveryAfterTimestampMs } : {}),
        };
      });

      const capture: Capture = {
        source,
        sessionId,
        ...(stream ? { stream } : {}),
        reader,
        records: normalized,
        proofs,
        rates: {},
        prefixes,
        codexArchivePredecessors,
      };

      validateCaptureProtocol(capture, parent);
      captures.push(capture);
    } catch (error) {
      if (error instanceof Error && error.message === 'RUNNING_USAGE') continue;
      if (process.env.INCEPT_CAPTURE_DEBUG) {
        console.error('CAPTURE_GROUP_FAILED', source, sessionId, error instanceof Error ? error.stack : String(error));
      }
      const reason = error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message)
        ? error.message
        : 'SOURCE_REVIEW_REQUIRED';
      const affected = summarizeEvents(candidateRecords?.map(record => record.event) ?? group);
      isolations.push({
        source,
        sessionId,
        ...(stream ? { stream } : {}),
        reason,
        affectedRecords: candidateRecords?.length ?? group.length,
        unattributedTokens: affected.tokens,
        models: affected.models,
        firstAffectedAtMs: affected.firstAffectedAtMs,
        lastAffectedAtMs: affected.lastAffectedAtMs,
        coverage: 'session',
      });
      issues.push(`${source}:SESSION_ISOLATED`);
    }
  }

  return {
    captures,
    issues: [...new Set(issues)],
    isolations,
    requestUsageGaps: independent.gaps,
    reportedUsageBuckets: independent.reportedBuckets,
    observedIndependentRequests: independent.events.length,
  };
}

export function buildCandidate(
  capture: Capture,
  scope: SyncScope,
  parent: ParentCapture | undefined,
  batchId: string,
  readCurrentPrefix?: (locatorHash: string, length: number) => string | undefined,
) {
  if (capture.stream !== scope.stream) throw new Error('SCOPE_MISMATCH');

  const proofs = attachRangeTransitions(capture, scope, parent, readCurrentPrefix);
  const ranges = proofs.map(proof => proof.range);
  const root = hash(ranges.map(range => [range.locatorHash, range.root]));
  const basis = parent?.header.basis ?? {
    rates: capture.rates,
    aliases: {},
    schedule: 'commandcode-peak-v1' as const,
  };
  const mappings = parent?.header.mappings ?? {};

  const header: SyncHeader = {
    batchId,
    basis,
    mappings,
    manifest: makeManifest({
      version: 2,
      scope,
      reader: capture.reader,
      collectorVersion: 'incept-collector/1',
      epoch: parent?.header.manifest.epoch ?? 0,
      parent: parent
        ? { generationId: parent.header.manifest.generationId, manifestHash: parent.header.manifest.manifestHash }
        : null,
      read: {
        status: 'complete',
        inventoryHash: hash(ranges.map(range => range.locatorHash).sort()),
        beforeRoot: root,
        afterRoot: root,
        snapshotRoot: root,
      },
      ranges,
      recordCount: capture.records.length,
      sequenceHash: sequenceHash(capture.records),
      merkleRoot: merkleRoot(capture.records),
      basisHash: hash(basis),
      mappingsHash: hash(mappings),
      intent: 'observe',
    }),
  };

  validateHeader(header);
  for (let offset = 0; offset < capture.records.length; offset += SYNC_LIMITS.pageRecords) {
    validateRecords(capture.records.slice(offset, offset + SYNC_LIMITS.pageRecords), header);
  }

  return { header, records: capture.records, proofs };
}
