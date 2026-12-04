import type { SyncManifest, SyncRange, SyncRecord } from '../domain/sync';
import { hash } from '../adapters/local/imports/identity';
import {
  SyncError,
  merkleRoot,
  requireSync,
  syncEnvelope,
  usageKeyRoot,
} from './wire';

type SyncCountersState = NonNullable<SyncRecord['cumulative']>;

const ROTATABLE_IDENTITY_SOURCES = new Set(['codex', 'claudeCode', 'geminiCli', 'deepseekHarness']);
const APPENDABLE_RANGE_SOURCES = new Set(['codex', 'claudeCode', 'geminiCli', 'deepseekHarness', 'kimiCode']);

export type EvidenceValidation = {
  tokenTotal: number;
  changed: boolean;
};

export type EvidenceInput = {
  manifest: SyncManifest;
  records: Iterable<SyncRecord>;
  current: Iterable<SyncRecord>;
  parent: SyncManifest | undefined;
  fenced: boolean;
  otherScopeTokenTotal: number;
  beforeVisible?: () => void;
};

function isStableCommitment(range: SyncRange): boolean {
  return range.commitment?.kind === 'stable-key-set';
}

function verifyStableCommitment(source: string, oldRange: SyncRange, nextRange: SyncRange): void {
  requireSync(source === 'antigravity', 'UNSUPPORTED_EVIDENCE');
  requireSync(oldRange.commitment && nextRange.commitment, 'UNSUPPORTED_EVIDENCE');
  requireSync(oldRange.commitment.schemaHash === nextRange.commitment.schemaHash, 'SOURCE_REVISION_UNVERIFIED');
  requireSync(nextRange.commitment.count >= oldRange.commitment.count, 'PREFIX_LOST');
}

function verifyRangeTransitionProof(
  next: SyncManifest,
  oldRange: SyncRange,
  currentRange: SyncRange,
  proof: NonNullable<SyncRange['previous']>,
): void {
  if (proof.change === 'rotation') {
    requireSync(
      currentRange.sessionAnchorHash
        && currentRange.sessionAnchorHash === oldRange.sessionAnchorHash
        && proof.retainedRoot === oldRange.root
        && proof.retainedBytes === oldRange.byteLength
        && (currentRange.kind !== 'jsonl' || currentRange.byteLength >= oldRange.byteLength)
        && (currentRange.identityHash === oldRange.identityHash
          || ROTATABLE_IDENTITY_SOURCES.has(next.scope.source)),
      'ROTATION_UNVERIFIED',
    );
    return;
  }

  if (proof.change === 'append') {
    requireSync(
      proof.retainedRoot === oldRange.root
        && proof.retainedBytes === oldRange.byteLength
        && (currentRange.kind !== 'jsonl' || currentRange.byteLength >= oldRange.byteLength),
      'PREFIX_LOST',
    );
    return;
  }

  requireSync(
    currentRange.envelopeRoot === oldRange.envelopeRoot
      && next.scope.source !== 'antigravity'
      && next.reader !== 'aiusage',
    'SOURCE_REVISION_UNVERIFIED',
  );
}

export function qualifyRanges(parent: SyncManifest | undefined, next: SyncManifest): void {
  requireSync(
    next.read.status === 'complete'
      && next.read.beforeRoot === next.read.afterRoot
      && next.read.beforeRoot === next.read.snapshotRoot,
    'INCOMPLETE_READ',
  );
  requireSync(
    next.read.inventoryHash === hash(next.ranges.map(row => row.locatorHash).sort()),
    'INVENTORY_HASH_MISMATCH',
  );
  requireSync(
    next.read.snapshotRoot === hash(next.ranges.map(row => [row.locatorHash, row.root])),
    'SNAPSHOT_ROOT_MISMATCH',
  );
  requireSync(next.ranges.every(row => row.kind !== 'compressed'), 'UNSUPPORTED_EVIDENCE');

  if (!parent) {
    requireSync(next.parent === null, 'PARENT_MISMATCH');
    requireSync(next.ranges.every(range => !range.previous), 'ROTATION_UNVERIFIED');
    requireSync(next.recordCount > 0 || next.intent === 'rebase', 'EMPTY_BASELINE_SCOPE_UNVERIFIED');
    return;
  }

  requireSync(
    hash(next.scope) === hash(parent.scope)
      && next.reader === parent.reader
      && next.collectorVersion === parent.collectorVersion,
    'SCOPE_MISMATCH',
  );
  requireSync(
    next.parent?.generationId === parent.generationId
      && next.parent.manifestHash === parent.manifestHash,
    'PARENT_MISMATCH',
  );

  const stableScope = next.ranges.some(isStableCommitment) || parent.ranges.some(isStableCommitment);
  if (!stableScope) {
    requireSync(next.recordCount >= parent.recordCount, 'PREFIX_LOST');
  }

  for (const range of next.ranges) {
    if (isStableCommitment(range) || !range.previous) continue;
    const proof = range.previous;
    const oldRange = parent.ranges.find(row => row.locatorHash === proof.locatorHash);
    requireSync(oldRange && oldRange.root === proof.root, 'ROTATION_UNVERIFIED');
    requireSync(oldRange.kind === range.kind, 'UNSUPPORTED_EVIDENCE');
    if (proof.change !== 'rotation') {
      requireSync(
        range.locatorHash === oldRange.locatorHash && range.identityHash === oldRange.identityHash,
        'ROTATION_UNVERIFIED',
      );
    }
    verifyRangeTransitionProof(next, oldRange, range, proof);
  }

  for (const oldRange of parent.ranges) {
    const current = next.ranges.find(
      row => row.locatorHash === oldRange.locatorHash || row.previous?.locatorHash === oldRange.locatorHash,
    );
    requireSync(current, 'ROTATION_UNVERIFIED');
    requireSync(current.kind === oldRange.kind, 'UNSUPPORTED_EVIDENCE');

    if (isStableCommitment(oldRange) || isStableCommitment(current)) {
      verifyStableCommitment(next.scope.source, oldRange, current);
      continue;
    }

    const verifiedSamePathRotation = current.locatorHash === oldRange.locatorHash
      && current.identityHash !== oldRange.identityHash
      && oldRange.kind !== 'sqlite'
      && current.previous?.change === 'rotation'
      && current.previous.locatorHash === oldRange.locatorHash
      && current.previous.root === oldRange.root
      && current.previous.retainedRoot === oldRange.root
      && current.previous.retainedBytes === oldRange.byteLength
      && (current.kind !== 'jsonl' || current.byteLength >= oldRange.byteLength)
      && !!current.sessionAnchorHash
      && current.sessionAnchorHash === oldRange.sessionAnchorHash
      && ROTATABLE_IDENTITY_SOURCES.has(next.scope.source);

    if (current.locatorHash === oldRange.locatorHash && current.identityHash !== oldRange.identityHash && !verifiedSamePathRotation) {
      throw new SyncError(oldRange.kind === 'sqlite' ? 'DB_REPLACED_UNVERIFIED' : 'ROTATION_UNVERIFIED');
    }

    if (
      current.root === oldRange.root
      && current.identityHash === oldRange.identityHash
      && current.locatorHash === oldRange.locatorHash
    ) {
      continue;
    }

    const proof = current.previous;
    requireSync(proof?.root === oldRange.root, 'PREFIX_LOST');
    verifyRangeTransitionProof(next, oldRange, current, proof);
  }

  const addedRanges = next.ranges.filter(
    row => !parent.ranges.some(old => old.locatorHash === row.locatorHash) && !row.previous,
  );
  for (const added of addedRanges) {
    requireSync(
      !parent.ranges.some(old => old.root === added.root)
        && added.sessionAnchorHash === hash(next.scope.sessionId)
        && APPENDABLE_RANGE_SOURCES.has(next.scope.source),
      'ROTATION_UNVERIFIED',
    );
  }
}

function accumulateTokens(total: number, record: SyncRecord): number {
  const next = total
    + record.event.inputTokens
    + record.event.outputTokens
    + record.event.cacheReadTokens
    + record.event.cacheCreationTokens
    + record.event.reasoningTokens;
  requireSync(Number.isSafeInteger(next), 'TOKEN_TOTAL_OVERFLOW');
  return next;
}

function qualifyKeyedRecords(
  parent: Iterable<SyncRecord>,
  next: Iterable<SyncRecord>,
  manifest: SyncManifest,
): number {
  const native = new Map<string, SyncRecord>();
  const weak = new Map<string, number>();
  const eventIds = new Set<string>();
  const anchors = new Set<string>();

  for (const row of parent) {
    if (row.nativeKey) {
      native.set(row.nativeKey.keyHash, row);
    } else {
      const key = hash(row);
      weak.set(key, (weak.get(key) ?? 0) + 1);
    }
  }

  let count = 0;
  let totalTokens = 0;
  const relocated = (manifest.scope.source === 'commandcode' || manifest.scope.source === 'geminiCli')
    && manifest.ranges.some(range => range.previous?.change === 'rotation');

  const unchangedUsage = (record: SyncRecord) =>
    hash({ ...record.event, projectKey: undefined, projectName: undefined, workspacePath: undefined });

  for (const row of next) {
    totalTokens = accumulateTokens(totalTokens, row);
    count++;
    requireSync(!eventIds.has(row.event.eventId), 'AMBIGUOUS_RECORD');
    eventIds.add(row.event.eventId);

    if (row.nativeKey) {
      requireSync(!anchors.has(row.nativeKey.keyHash), 'AMBIGUOUS_NATIVE_KEY');
      anchors.add(row.nativeKey.keyHash);

      const old = native.get(row.nativeKey.keyHash);
      if (old) {
        if (manifest.scope.stream) {
          requireSync(hash(old) === hash(row), 'REQUEST_EVIDENCE_CONFLICT');
        }
        requireSync(
          old.envelopeHash === row.envelopeHash
            || syncEnvelope(old) === syncEnvelope(row)
            || (relocated && unchangedUsage(old) === unchangedUsage(row)),
          'REVISION_ENVELOPE_CHANGED',
        );
        if (manifest.scope.source === 'antigravity') {
          requireSync(hash(old) === hash(row), 'SOURCE_REVISION_UNVERIFIED');
        }
        native.delete(row.nativeKey.keyHash);
      }
    } else {
      const key = hash(row);
      const remaining = weak.get(key) ?? 0;
      if (remaining) weak.set(key, remaining - 1);
    }
  }

  requireSync(native.size === 0, 'NATIVE_ANCHOR_CHANGED');
  requireSync([...weak.values()].every(remaining => remaining === 0), 'WEAK_REVISION_REVIEW_REQUIRED');
  requireSync(count === manifest.recordCount, 'RECORD_COUNT_MISMATCH');
  return totalTokens;
}

function qualifyCodexSequence(
  parent: Iterable<SyncRecord>,
  next: Iterable<SyncRecord>,
  manifest: SyncManifest,
): number {
  const oldIter = parent[Symbol.iterator]();
  const nextIter = next[Symbol.iterator]();
  const nativeKeys = new Set<string>();
  const eventIds = new Set<string>();

  let previous: SyncCountersState | undefined;
  let lastTimestamp = -Infinity;
  let count = 0;
  let totalTokens = 0;

  let current = nextIter.next();
  let prior = oldIter.next();

  while (!current.done) {
    const record = current.value;
    count++;
    totalTokens = accumulateTokens(totalTokens, record);
    requireSync(!eventIds.has(record.event.eventId), 'AMBIGUOUS_RECORD');
    eventIds.add(record.event.eventId);

    if (record.nativeKey) {
      requireSync(!nativeKeys.has(record.nativeKey.keyHash), 'AMBIGUOUS_NATIVE_KEY');
      nativeKeys.add(record.nativeKey.keyHash);
    }

    if (!prior.done) {
      requireSync(
        record.pointKey === prior.value.pointKey && record.envelopeHash === prior.value.envelopeHash,
        'REVISION_ENVELOPE_CHANGED',
      );
      if (hash(record) !== hash(prior.value)) {
        requireSync(
          manifest.ranges.every(range => range.sessionAnchorHash === hash(manifest.scope.sessionId)),
          'NATIVE_ANCHOR_CHANGED',
        );
      }
      prior = oldIter.next();
    }

    const total = record.cumulative;
    requireSync(total && record.pointKey && record.event.timestampMs > lastTimestamp, 'CODEX_COUNTER_INVALID');
    requireSync(total.cache <= total.input && total.reasoning <= total.output, 'CODEX_COUNTER_INVALID');
    for (const key of ['input', 'cache', 'output', 'reasoning'] as const) {
      requireSync(total[key] >= (previous?.[key] ?? 0), 'CODEX_COUNTER_INVALID');
    }

    const delta = {
      input: total.input - (previous?.input ?? 0),
      cache: total.cache - (previous?.cache ?? 0),
      output: total.output - (previous?.output ?? 0),
      reasoning: total.reasoning - (previous?.reasoning ?? 0),
    };
    requireSync(
      record.event.inputTokens === delta.input - delta.cache
        && record.event.cacheReadTokens === delta.cache
        && record.event.outputTokens === delta.output - delta.reasoning
        && record.event.reasoningTokens === delta.reasoning
        && record.event.cacheCreationTokens === 0,
      'CODEX_COUNTER_INVALID',
    );

    previous = total;
    lastTimestamp = record.event.timestampMs;
    current = nextIter.next();
  }

  requireSync(prior.done, 'PREFIX_LOST');
  requireSync(count === manifest.recordCount, 'RECORD_COUNT_MISMATCH');
  return totalTokens;
}

export function qualifyRecords(
  parent: Iterable<SyncRecord>,
  next: Iterable<SyncRecord>,
  manifest: SyncManifest,
): number {
  if (manifest.scope.source !== 'codex' || manifest.reader !== 'codex' || manifest.scope.stream) {
    return qualifyKeyedRecords(parent, next, manifest);
  }
  return qualifyCodexSequence(parent, next, manifest);
}

// Read-only evidence validation. The caller owns the transaction and performs
// every ledger write only after this returns successfully.
export function validateEvidence(input: EvidenceInput): EvidenceValidation {
  const { manifest, parent } = input;
  const records = Array.isArray(input.records) ? input.records : [...input.records];
  const current = Array.isArray(input.current) ? input.current : [...input.current];

  if (manifest.merkleRoot !== undefined) {
    requireSync(manifest.merkleRoot === merkleRoot(records), 'MERKLE_ROOT_MISMATCH');
  }

  const stable = manifest.ranges.filter(range => range.commitment);
  if (stable.length) {
    requireSync(manifest.ranges.length === 1, 'UNSUPPORTED_EVIDENCE');
    const usage = usageKeyRoot(records);
    requireSync(
      stable[0].commitment!.keyRoot === usage.keyRoot && stable[0].commitment!.count === usage.count,
      'COMMITMENT_MISMATCH',
    );
  }

  const parentStable = parent?.ranges.filter(range => range.commitment) ?? [];
  if (parentStable.length) {
    requireSync(parent!.ranges.length === 1, 'UNSUPPORTED_EVIDENCE');
    const usage = usageKeyRoot(current);
    requireSync(
      parentStable[0].commitment!.keyRoot === usage.keyRoot
        && parentStable[0].commitment!.count === usage.count,
      'COMMITMENT_MISMATCH',
    );
  }

  let tokenTotal: number;
  if (manifest.intent === 'rebase') {
    requireSync(parent && manifest.epoch === parent.epoch + 1, 'INVALID_EPOCH');
    qualifyRanges(undefined, { ...manifest, parent: null });
    tokenTotal = qualifyRecords([], records, manifest);
  } else {
    requireSync(!input.fenced, 'ROLLED_BACK_LINEAGE');
    requireSync(!parent || manifest.epoch === parent.epoch, 'INVALID_EPOCH');
    qualifyRanges(parent, manifest);
    if (parent && manifest.intent === 'observe') {
      requireSync(
        parent.basisHash === manifest.basisHash && parent.mappingsHash === manifest.mappingsHash,
        'EXPLICIT_OWNER_REQUIRED',
      );
    }
    tokenTotal = qualifyRecords(current, records, manifest);
  }

  requireSync(Number.isSafeInteger(input.otherScopeTokenTotal + tokenTotal), 'TOKEN_TOTAL_OVERFLOW');
  input.beforeVisible?.();

  const changed = !parent
    || manifest.sequenceHash !== parent.sequenceHash
    || manifest.basisHash !== parent.basisHash
    || manifest.mappingsHash !== parent.mappingsHash
    || manifest.epoch !== parent.epoch
    || manifest.reader !== parent.reader;

  return { tokenTotal, changed };
}
