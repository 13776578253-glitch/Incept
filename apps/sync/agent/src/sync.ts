import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  INDEPENDENT_REQUEST_STREAM,
  hash,
  syncOriginId,
  type CollectorSessionIssue,
  type ReportedUsageBucket,
  type RequestUsageGap,
  type RequestUsageSyncStatus,
  type SyncHeader,
  type SyncReceipt,
  type SyncScope,
} from '@incept/dashboard/sync/wire';
import {
  buildCandidate,
  captureHome,
  type Capture,
  type CaptureOptions,
  type CaptureResult,
  type ParentCapture,
  type SessionIsolation,
} from '@incept/dashboard/capture';
import type { TransferSource } from '@incept/dashboard/domain';
import { AgentState, localScopeKey, scopeKey } from './state';
import { AgentHttp, RemoteError } from './transport';
import { classifyIssues } from './issues';

export type Config = {
  version: 1;
  endpoint: string;
  deviceId: string;
  home: string;
  allowedSources: TransferSource[];
  allowLoopbackHttp?: boolean;
  remote?: boolean;
  autoReviewSessions?: string[];
  independentRequests?: boolean;
  independentRequestsFrom?: string;
  performance?: boolean;
  since?: string;
};

export type ScanCoverage = 'complete' | 'partial' | 'unavailable';

export type SourceReport = {
  capturedSessions: number;
  isolatedSessions: number;
  sealedSessions?: number;
  heldHistoricalSessions?: number;
  failed: boolean;
  coverage: ScanCoverage;
  changedSessions?: number;
  outcome?: string;
  captureMs?: number;
};

export type Collector = (
  home: string,
  allowed: TransferSource[],
  parents: ParentCapture[],
  signal?: AbortSignal,
  options?: CaptureOptions,
) => Promise<CaptureResult>;

function captureScope(capture: Capture, deviceId: string): SyncScope {
  const { source, sessionId, stream } = capture;
  return {
    deviceId,
    source,
    sessionId,
    ...(stream ? { stream } : {}),
    originId: syncOriginId(capture),
  };
}

function resolveBody({ source, sessionId, stream }: SyncScope) {
  return { source, sessionId, ...(stream ? { stream } : {}) };
}

function parseOptionalTimestamp(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function workerCollector(stateDirectory: string): Collector {
  return async (home, allowed, parents, signal, options) => {
    const snapshot = resolve(stateDirectory, `capture-${randomUUID()}`);
    const worker = new Worker(fileURLToPath(new URL('./collect-worker.mjs', import.meta.url)), {
      workerData: {
        home,
        allowed,
        parents,
        snapshot,
        tolerantIncomplete: options?.tolerantIncomplete === true,
        recoveryRanges: options?.recoveryRanges,
        autoReviewSessions: options?.autoReviewSessions,
        independentRequests: options?.independentRequests,
        independentRequestsAfterMs: options?.independentRequestsAfterMs,
        requestUsageGapAfterMs: options?.requestUsageGapAfterMs,
        minObservedAtMs: options?.minObservedAtMs,
      },
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });

    try {
      return await new Promise<CaptureResult>((resolveCapture, rejectCapture) => {
        const abort = () => {
          clearTimeout(timer);
          void worker.terminate();
          rejectCapture(new Error('CAPTURE_STOPPED'));
        };
        const timer = setTimeout(abort, 300_000);
        signal?.addEventListener('abort', abort, { once: true });

        const finish = (error?: Error, result?: CaptureResult) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (error) rejectCapture(error);
          else resolveCapture(result!);
        };

        worker.once('message', message =>
          message.error ? finish(new Error('SOURCE_CAPTURE_FAILED')) : finish(undefined, message.result),
        );
        worker.once('error', () => finish(new Error('SOURCE_CAPTURE_FAILED')));
        worker.once('exit', code => {
          if (code) finish(new Error('SOURCE_CAPTURE_FAILED'));
        });
      });
    } finally {
      await worker.terminate();
      const base = resolve(stateDirectory);
      if (snapshot.startsWith(`${base}/capture-`) || snapshot.startsWith(`${base}\\capture-`)) {
        rmSync(snapshot, { recursive: true, force: true });
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Stage 1: Scope & review reconciliation helpers
// ---------------------------------------------------------------------------

export async function resumeReviewed(state: AgentState, http: AgentHttp, batch: string) {
  const row = state.db.prepare("SELECT header_json FROM outbox WHERE batch=? AND state='review'").get(batch);
  if (!row) throw new Error('REVIEW_BATCH_REQUIRED');

  const header = JSON.parse(String(row.header_json)) as SyncHeader;
  const scope = header.manifest.scope;
  const binding = await http.request<{ scope: unknown; headManifest: string }>(
    '/scopes/resolve',
    'POST',
    resolveBody(scope),
  );
  if (hash(binding.scope) !== hash(scope)) throw new Error('REVIEW_SCOPE_MISMATCH');

  const result = await http.request<{
    receipt?: SyncReceipt;
    review?: { id: number; resolution: { disposition: string; committedSuccessor?: string } | null };
  }>(`/batches/${batch}`, 'GET', undefined, [200, 409]);
  if (!result.receipt) throw new Error('REVIEW_RECEIPT_REQUIRED');

  if (result.review?.resolution) {
    const resolution = result.review.resolution;
    state.supersedeBatch(
      batch,
      resolution.disposition === 'accepted-successor' ? 'REVIEW_ACCEPTED_SUCCESSOR' : 'REVIEW_DISMISSED',
    );
    return { confirmed: false, superseded: true, dataRevision: result.receipt.dataRevision };
  }

  if (result.receipt.status === 'review-required') {
    state.markReviewRequired(batch, result.receipt, result.receipt.code);
    return { confirmed: false, reviewRequired: true, dataRevision: result.receipt.dataRevision };
  }

  if (result.receipt.status !== 'committed') throw new Error('REVIEW_RECEIPT_INVALID');
  state.acknowledge(batch, result.receipt);
  return { confirmed: true, dataRevision: result.receipt.dataRevision };
}

// Owner rebases change the server head outside the receipt flow. Refresh the
// local parent from the committed server head and drop candidates built on the old parent.
export async function reconcileHeads(
  state: AgentState,
  http: AgentHttp,
  options: { session?: string } = {},
) {
  const rows = state.db
    .prepare("SELECT scope, header_json FROM outbox WHERE state IN ('pending','review','held','lineage') ORDER BY serial")
    .all() as Array<{ scope: string; header_json: string }>;

  const scopes = new Map<string, SyncScope>();
  for (const row of rows) {
    const header = JSON.parse(String(row.header_json)) as SyncHeader;
    const scope = header.manifest.scope;
    if (options.session && scope.sessionId !== options.session) continue;
    scopes.set(String(row.scope), scope);
  }

  if (options.session) {
    const stored = state.db.prepare('SELECT scope, parent_json FROM scope_anchor').all() as Array<{
      scope: string;
      parent_json: string;
    }>;
    for (const row of stored) {
      const parent = JSON.parse(String(row.parent_json)) as ParentCapture;
      const scope = parent.header.manifest.scope;
      if (scope.sessionId === options.session && !scopes.has(String(row.scope))) {
        scopes.set(String(row.scope), scope);
      }
    }
  }

  const reconciled: Array<{ session: string; head: string; superseded: number }> = [];
  const skipped: Array<{ session: string; reason: string }> = [];

  for (const [key, scope] of scopes) {
    if (state.db.prepare("SELECT 1 FROM outbox WHERE scope=? AND state='quarantined' LIMIT 1").get(key)) {
      skipped.push({ session: scope.sessionId, reason: 'QUARANTINED' });
      continue;
    }

    let admission: { scope: unknown; status?: string; headManifest?: string | null; head?: SyncHeader | null };
    try {
      admission = await http.request('/scopes/resolve', 'POST', resolveBody(scope), [200, 409]);
    } catch (error) {
      skipped.push({ session: scope.sessionId, reason: error instanceof Error ? error.message : 'RESOLVE_FAILED' });
      continue;
    }

    if (admission.status === 'review-required' || !admission.head || !admission.headManifest) {
      skipped.push({ session: scope.sessionId, reason: admission.status ?? 'HEAD_UNAVAILABLE' });
      continue;
    }

    const headMatches = hash(admission.scope) === hash(scope)
      && hash(admission.head.manifest.scope) === hash(scope)
      && admission.head.manifest.manifestHash === admission.headManifest;
    if (!headMatches) {
      skipped.push({ session: scope.sessionId, reason: 'HEAD_MISMATCH' });
      continue;
    }

    const localParent = state.tail(key)?.parent;
    if (localParent?.header.manifest.manifestHash === admission.headManifest) {
      skipped.push({ session: scope.sessionId, reason: 'ALREADY_CURRENT' });
      continue;
    }

    const parent: ParentCapture = {
      header: admission.head,
      proofs: admission.head.manifest.ranges.map(range => ({
        range,
        parts: localParent?.proofs.find(proof => proof.range.locatorHash === range.locatorHash)?.parts,
      })),
    };
    const superseded = state.reconcileWith(key, parent, hash(['owner-rebase/reconcile/1', admission.headManifest]));
    reconciled.push({ session: scope.sessionId, head: admission.headManifest, superseded });
  }

  return { reconciled, skipped };
}

/**
 * Recover a stale head only when the newest local candidate ('pending' or 'held')
 * is already built on the server's current head and covers at least the same snapshot.
 * Does not deadlock with 'held' candidates while still respecting 'review' and 'quarantined'.
 */
export async function reconcileHeadLag(state: AgentState, http: AgentHttp) {
  const rows = state.db
    .prepare("SELECT DISTINCT scope FROM outbox WHERE state='lineage' ORDER BY scope")
    .all() as Array<{ scope: string }>;

  const reconciled: Array<{ session: string; head: string; keptBatch: string; superseded: number }> = [];
  const skipped: Array<{ session: string; reason: string }> = [];

  for (const row of rows) {
    const key = String(row.scope);
    if (state.db.prepare("SELECT 1 FROM outbox WHERE scope=? AND state IN ('review','quarantined') LIMIT 1").get(key)) {
      skipped.push({ session: key, reason: 'UNRESOLVED_WORK' });
      continue;
    }

    const candidates = state.db
      .prepare("SELECT batch, header_json FROM outbox WHERE scope=? AND state IN ('pending','held') ORDER BY serial")
      .all(key) as Array<{ batch: string; header_json: string }>;
    if (!candidates.length) {
      skipped.push({ session: key, reason: 'NO_NEWER_CANDIDATE' });
      continue;
    }

    const latest = candidates[candidates.length - 1];
    const header = JSON.parse(String(latest.header_json)) as SyncHeader;
    const scope = header.manifest.scope;
    if (header.manifest.intent !== 'observe' || !header.manifest.parent) {
      skipped.push({ session: scope.sessionId, reason: 'CANDIDATE_NOT_FULL_OBSERVATION' });
      continue;
    }

    let admission: { scope: unknown; status?: string; headManifest?: string | null; head?: SyncHeader | null };
    try {
      admission = await http.request('/scopes/resolve', 'POST', resolveBody(scope), [200, 409]);
    } catch (error) {
      skipped.push({ session: scope.sessionId, reason: error instanceof Error ? error.message : 'RESOLVE_FAILED' });
      continue;
    }

    if (admission.status === 'review-required' || !admission.head || !admission.headManifest) {
      skipped.push({ session: scope.sessionId, reason: admission.status ?? 'HEAD_UNAVAILABLE' });
      continue;
    }

    const headMatches = hash(admission.scope) === hash(scope)
      && hash(admission.head.manifest.scope) === hash(scope)
      && admission.head.manifest.manifestHash === admission.headManifest;
    if (!headMatches) {
      skipped.push({ session: scope.sessionId, reason: 'HEAD_MISMATCH' });
      continue;
    }

    if (
      header.manifest.parent.generationId !== admission.head.manifest.generationId
      || header.manifest.parent.manifestHash !== admission.headManifest
    ) {
      skipped.push({ session: scope.sessionId, reason: 'CANDIDATE_PARENT_CHANGED' });
      continue;
    }

    if (header.manifest.recordCount < admission.head.manifest.recordCount) {
      skipped.push({ session: scope.sessionId, reason: 'CANDIDATE_SNAPSHOT_SHORTER' });
      continue;
    }

    const head: ParentCapture = {
      header: admission.head,
      proofs: admission.head.manifest.ranges.map(range => ({ range, parts: [] })),
    };
    const superseded = state.reconcileHeadLag(
      key,
      latest.batch,
      head,
      hash(['safe-head-lag/reconcile/1', admission.headManifest]),
    );
    state.set('lastHeadLagRecovery', {
      at: new Date().toISOString(),
      session: scope.sessionId,
      head: admission.headManifest,
      keptBatch: latest.batch,
      superseded,
    });
    reconciled.push({ session: scope.sessionId, head: admission.headManifest, keptBatch: latest.batch, superseded });
  }

  return { reconciled, skipped };
}

function buildCaptureOptions(
  state: AgentState,
  config: Config,
  overrides: Partial<CaptureOptions> = {},
): CaptureOptions {
  const independentRequestsAfterMs = parseOptionalTimestamp(config.independentRequestsFrom);
  const independentRequests = config.independentRequests === true && independentRequestsAfterMs !== undefined;
  return {
    tolerantIncomplete: false,
    recoveryRanges: state.recoveryRanges(),
    autoReviewSessions: config.autoReviewSessions,
    independentRequests,
    independentRequestsAfterMs,
    minObservedAtMs: parseOptionalTimestamp(config.since),
    ...overrides,
  };
}

// Owner adoption must happen before this runs. The held/review candidate is
// superseded only after the server exposes a committed head for the same scope.
export async function resumeHeld(
  state: AgentState,
  http: AgentHttp,
  config: Config,
  batch: string,
  options: { collector?: Collector; signal?: AbortSignal } = {},
) {
  const row = state.db.prepare("SELECT header_json FROM outbox WHERE batch=? AND state IN ('review','held')").get(batch);
  if (!row) throw new Error('REVIEW_BATCH_REQUIRED');

  const header = JSON.parse(String(row.header_json)) as SyncHeader;
  const scope = header.manifest.scope;
  const { source, sessionId, stream } = scope;

  const admission = await http.request<{
    scope: unknown;
    status?: string;
    code?: string;
    headManifest?: string | null;
    head?: SyncHeader | null;
  }>('/scopes/resolve', 'POST', { source, sessionId, ...(stream ? { stream } : {}) });

  if (admission.status === 'review-required' || !admission.head) {
    throw new Error('REVIEW_NOT_RESOLVED');
  }

  const headMatches = hash(admission.scope) === hash(scope)
    && hash(admission.head.manifest.scope) === hash(scope)
    && admission.head.manifest.manifestHash === admission.headManifest;
  if (!headMatches) throw new Error('REVIEW_HEAD_MISMATCH');

  const localParent = state.tail(localScopeKey(scope))?.parent;
  const parent: ParentCapture = {
    header: admission.head,
    proofs: admission.head.manifest.ranges.map(range => ({
      range,
      parts: localParent?.proofs.find(proof => proof.range.locatorHash === range.locatorHash)?.parts,
    })),
  };

  const independentRequestsAfterMs = parseOptionalTimestamp(config.independentRequestsFrom);
  if (stream && (!config.independentRequests || independentRequestsAfterMs === undefined)) {
    throw new Error('INDEPENDENT_REQUESTS_DISABLED');
  }

  const captureOptions = buildCaptureOptions(state, config, {
    independentRequests: !!stream,
    independentRequestsAfterMs: stream ? independentRequestsAfterMs : undefined,
  });

  let captured: CaptureResult;
  if (options.collector) {
    captured = await options.collector(config.home, [source], [parent], options.signal, captureOptions);
  } else {
    const snapshot = mkdtempSync(join(tmpdir(), 'incept-resume-'));
    try {
      captured = await captureHome(config.home, snapshot, [source], [parent], captureOptions);
    } finally {
      rmSync(snapshot, { recursive: true, force: true });
    }
  }

  const capture = captured.captures.find(item => localScopeKey(item) === localScopeKey(scope));
  if (!capture) throw new Error('REVIEW_SOURCE_UNAVAILABLE');

  const candidate = buildCandidate(capture, scope, parent, randomUUID());
  const signature = hash([
    capture.reader,
    capture.records,
    capture.proofs.map(proof => [proof.range.locatorHash, proof.range.identityHash, proof.range.root]),
  ]);
  const superseded = state.resumeWith(localScopeKey(scope), candidate, signature, parent);
  return { resumed: true, batch: candidate.header.batchId, superseded, dataRevision: null };
}

// ---------------------------------------------------------------------------
// Stage 2–5: SyncEngine (collectSource -> reconcileScope -> advanceBatch -> summarizeReport)
// ---------------------------------------------------------------------------

type CollectionSummary = {
  issues: string[];
  isolations: SessionIsolation[];
  requestUsageGaps: RequestUsageGap[];
  reportedUsageBuckets: ReportedUsageBucket[];
  observed: Map<TransferSource, number>;
  sourceReports: Record<string, SourceReport>;
  quarantineNew: number;
  collectTotalMs: number;
  latestObservedAtMs?: number;
  coverage: ScanCoverage;
  aborted: boolean;
  currentPolicies: ParentCapture[];
  independentRequests: boolean;
};

export class SyncEngine {
  private running?: Promise<unknown>;

  constructor(
    readonly state: AgentState,
    readonly config: Config,
    readonly http: AgentHttp,
    readonly collect: Collector = workerCollector(state.directory),
  ) {}

  run(signal?: AbortSignal) {
    if (this.running) return this.running;
    this.state.set('activity', 'collecting');
    this.running = this.sync(signal).finally(() => {
      this.running = undefined;
      this.state.set('activity', 'idle');
    });
    return this.running;
  }

  async flush(signal?: AbortSignal) {
    if (this.running) return this.running;
    this.running = (async () => {
      await this.reconcileScope(signal);
      return this.advanceBatch(signal);
    })().finally(() => {
      this.running = undefined;
      this.state.set('activity', 'idle');
    });
    return this.running;
  }

  // Stage 5: Top-level orchestration.
  private async sync(signal?: AbortSignal) {
    const reviewBefore = new Set(this.state.reviewBatches());

    // 1. Collect & persist per source, releasing per-source record memory immediately.
    const collection = await this.collectSources(signal);

    // 2. Reconcile scopes ONCE per cycle (head lag, reviews, held candidates).
    if (!signal?.aborted) {
      await this.reconcileScope(signal);
    }

    // 3. Negotiate optional server capabilities & advance pending batches.
    const uploadStartedAt = Date.now();
    const collectorSessionIssues: CollectorSessionIssue[] = this.state
      .sessionIsolations()
      .flatMap(item =>
        item.active
        && (item.source === 'claudeCode' || item.source === 'kimiCode')
        && this.config.allowedSources.includes(item.source)
          ? [{ source: item.source, sessionHash: localScopeKey(item).slice(0, 12), reason: item.reason }]
          : [],
      )
      .slice(0, 32);

    const priorDiagnostics = this.state.get<boolean>('reportedCollectorDiagnostics');
    const hasDiagnostics = collection.requestUsageGaps.length > 0
      || collection.reportedUsageBuckets.length > 0
      || collectorSessionIssues.length > 0
      || [...collection.observed.values()].some(Boolean);

    const capabilities = !signal?.aborted && (this.config.independentRequests || hasDiagnostics || priorDiagnostics)
      ? await this.requestCapabilities()
      : undefined;

    const upload = signal?.aborted
      ? { sent: 0, newTokens: 0 as number | null, uploadedTokens: 0 }
      : await this.advanceBatch(signal, capabilities?.independentRequestStream === INDEPENDENT_REQUEST_STREAM);
    const uploadMs = Date.now() - uploadStartedAt;

    // 4. Summarize and publish sanitized integrity report.
    return this.summarizeReport({
      collection,
      reviewBefore,
      collectorSessionIssues,
      hasDiagnostics,
      capabilities,
      upload,
      uploadMs,
    });
  }

  // Stage 2: Collect per source, persist candidates immediately, track coverage accurately.
  private async collectSources(signal?: AbortSignal): Promise<CollectionSummary> {
    const collectStartedAt = Date.now();
    const historicalPolicies = this.state.historicalPolicies();
    const supersededScopes = this.state.supersededScopes();
    const policyFor = (source: string, sessionId: string) =>
      historicalPolicies.find(policy => policy.source === source && policy.sessionId === sessionId);
    const supersededFor = (source: string, sessionId: string) =>
      supersededScopes.find(item => item.source === source && item.sessionId === sessionId);
    const currentPolicies = this.state
      .parents()
      .filter(parent => this.state.isHistoricalPolicyCurrent(parent, this.config.deviceId));

    const issues: string[] = [];
    const allIsolations: SessionIsolation[] = [];
    const requestUsageGaps: RequestUsageGap[] = [];
    const reportedUsageBuckets: ReportedUsageBucket[] = [];
    const observed = new Map<TransferSource, number>();
    const sourceReports: Record<string, SourceReport> = {};
    const seen = new Set<string>();
    const capacityBlocked = new Set<string>();

    let quarantineNew = 0;
    let latestObservedAtMs: number | undefined;
    let aborted = Boolean(signal?.aborted);

    const requestUsageGapAfterMs = collectStartedAt - 30 * 24 * 60 * 60 * 1000;
    const independentRequestsAfterMs = parseOptionalTimestamp(this.config.independentRequestsFrom);
    const independentRequests = this.config.independentRequests === true && independentRequestsAfterMs !== undefined;

    const trackTimestamp = (ts: number | undefined) => {
      if (typeof ts === 'number' && Number.isFinite(ts) && (latestObservedAtMs === undefined || ts > latestObservedAtMs)) {
        latestObservedAtMs = ts;
      }
    };

    for (const source of this.config.allowedSources) {
      if (signal?.aborted) {
        aborted = true;
        sourceReports[source] = {
          capturedSessions: 0,
          isolatedSessions: 0,
          failed: true,
          coverage: 'unavailable',
          captureMs: 0,
        };
        continue;
      }

      const sourceStartedAt = Date.now();
      const oldParents = this.state.parents();

      try {
        const part = await this.collect(
          this.config.home,
          [source],
          oldParents,
          signal,
          buildCaptureOptions(this.state, this.config, { requestUsageGapAfterMs }),
        );

        const restricted = (sessionId: string) => !!policyFor(source, sessionId) || !!supersededFor(source, sessionId);
        const healthy = part.captures.filter(capture => !restricted(capture.sessionId));
        const isolations: SessionIsolation[] = [
          ...(part.isolations ?? []),
          ...part.captures
            .filter(capture => restricted(capture.sessionId))
            .map(capture => ({
              source,
              sessionId: capture.sessionId,
              ...(capture.stream ? { stream: capture.stream } : {}),
              reason:
                policyFor(source, capture.sessionId)?.disposition === 'isolated'
                  ? 'HISTORICAL_CONTINUATION_UNVERIFIED'
                  : 'HISTORICAL_SCOPE_SEALED',
              affectedRecords: capture.records.length,
              unattributedTokens: 0,
              coverage: 'session' as const,
            })),
        ];

        const sourceIssues = [...part.issues, ...(isolations.length ? [`${source}:SESSION_ISOLATED`] : [])];
        issues.push(...sourceIssues);
        allIsolations.push(...isolations);
        requestUsageGaps.push(...(part.requestUsageGaps ?? []));
        reportedUsageBuckets.push(...(part.reportedUsageBuckets ?? []));
        observed.set(source, part.observedIndependentRequests ?? 0);

        for (const iso of isolations) {
          trackTimestamp(iso.lastAffectedAtMs ?? iso.firstAffectedAtMs);
        }

        const hasBlockingCollectorIssue = classifyIssues(part.issues, [source]).blocking.length > 0;
        const fullScan = !hasBlockingCollectorIssue;
        quarantineNew += this.state.observeSessionIsolations(
          source,
          isolations,
          healthy.filter(capture => !capture.stream).map(capture => capture.sessionId),
          { fullScan, independentRequests },
        );

        const report: SourceReport = {
          capturedSessions: healthy.length,
          isolatedSessions: new Set(isolations.map(item => item.sessionId)).size,
          sealedSessions: currentPolicies.filter(
            parent =>
              parent.header.manifest.scope.source === source
              && policyFor(source, parent.header.manifest.scope.sessionId)?.disposition !== 'isolated',
          ).length,
          heldHistoricalSessions: currentPolicies.filter(
            parent =>
              parent.header.manifest.scope.source === source
              && policyFor(source, parent.header.manifest.scope.sessionId)?.disposition === 'isolated',
          ).length,
          failed:
            hasBlockingCollectorIssue
            || (!healthy.length && !(part.deferredScopes?.length) && isolations.some(item => !restricted(item.sessionId))),
          coverage: hasBlockingCollectorIssue ? 'partial' : 'complete',
          captureMs: Date.now() - sourceStartedAt,
        };
        sourceReports[source] = report;

        // Deferred active sessions (e.g. Antigravity 60s quiet cooldown) are still present on disk;
        // mark them seen so missing-origin and rotation checks never misclassify them as deleted history.
        const sourceSeen = new Set(healthy.map(localScopeKey));
        for (const deferred of part.deferredScopes ?? []) {
          const deferredKey = localScopeKey(deferred);
          seen.add(deferredKey);
          sourceSeen.add(deferredKey);
        }

        // Persist captures for this source immediately so we never accumulate all 9 sources in RAM.
        const activeIsolated = this.state
          .sessionIsolations()
          .filter(item => item.active && item.source === source);

        for (const capture of healthy) {
          for (const record of capture.records) {
            trackTimestamp(record.event.timestampMs);
          }

          const key = localScopeKey(capture);
          seen.add(key);
          if (capacityBlocked.has(source)) continue;
          // An unavailable/empty source is not a zero baseline and must not create a scope.
          if (!capture.records.length) continue;

          const previous = this.state.tail(key);
          const signature = hash([
            capture.reader,
            capture.records,
            capture.proofs.map(proof => [proof.range.locatorHash, proof.range.identityHash, proof.range.root]),
          ]);
          if (previous?.signature === signature) continue;

          if (this.state.blocked(key)) {
            try {
              const scope = previous?.parent.header.manifest.scope ?? captureScope(capture, this.config.deviceId);
              this.state.hold(buildCandidate(capture, scope, previous?.parent, randomUUID()), signature);
            } catch (error) {
              if (error instanceof Error && error.message === 'RUNNING_USAGE') continue;
              if (error instanceof Error && error.message === 'OUTBOX_CAPACITY') {
                capacityBlocked.add(source);
                report.failed = true;
                report.coverage = 'partial';
                issues.push(`${source}:OUTBOX_CAPACITY`);
                continue;
              }
              issues.push('HELD_WRITE_FAILED');
            }
            continue;
          }

          const independentSessionSource = !!capture.stream || source === 'codex' || source === 'antigravity';
          const independentSession = independentSessionSource
            && capture.reader === source
            && capture.proofs.length > 0
            && capture.proofs.every(
              proof =>
                (source === 'antigravity' || proof.range.sessionAnchorHash === hash(capture.sessionId))
                && !oldParents.some(
                  parent =>
                    parent.header.manifest.scope.source === source
                    && parent.header.manifest.scope.sessionId !== capture.sessionId
                    && parent.proofs.some(
                      old =>
                        old.range.locatorHash === proof.range.locatorHash
                        || old.range.identityHash === proof.range.identityHash
                        || old.range.root === proof.range.root,
                    ),
                ),
            );

          if (
            !previous
            && !independentSessionSource
            && oldParents.some(
              parent =>
                parent.header.manifest.scope.source === source
                && !parent.header.manifest.scope.stream
                && !sourceSeen.has(localScopeKey(parent.header.manifest.scope))
                && !this.state.isHistoricalPolicyCurrent(parent, this.config.deviceId)
                && !activeIsolated.some(
                  item => item.source === source && item.sessionId === parent.header.manifest.scope.sessionId,
                ),
            )
          ) {
            issues.push(`${source}:ROTATION_UNVERIFIED`);
            continue;
          }

          try {
            if (!previous && independentSessionSource && !independentSession) {
              throw new Error('ROTATION_UNVERIFIED');
            }
            const scope = previous?.parent.header.manifest.scope ?? captureScope(capture, this.config.deviceId);
            this.state.enqueue(buildCandidate(capture, scope, previous?.parent, randomUUID()), signature);
            report.changedSessions = (report.changedSessions ?? 0) + 1;
          } catch (error) {
            if (error instanceof Error && error.message === 'RUNNING_USAGE') continue;
            if (error instanceof Error && error.message === 'OUTBOX_CAPACITY') {
              capacityBlocked.add(source);
              report.failed = true;
              report.coverage = 'partial';
              issues.push(`${source}:OUTBOX_CAPACITY`);
              continue;
            }
            const isolation: SessionIsolation = {
              source,
              sessionId: capture.sessionId,
              ...(capture.stream ? { stream: capture.stream } : {}),
              reason:
                error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message)
                  ? error.message
                  : 'CANDIDATE_VALIDATION_FAILED',
              affectedRecords: capture.records.length,
              unattributedTokens: capture.records.reduce(
                (sum, record) =>
                  sum
                  + record.event.inputTokens
                  + record.event.outputTokens
                  + record.event.cacheReadTokens
                  + record.event.cacheCreationTokens
                  + record.event.reasoningTokens,
                0,
              ),
              models: [...new Set(capture.records.map(record => record.event.modelName).filter(Boolean))].sort(),
              firstAffectedAtMs: capture.records.length
                ? Math.min(...capture.records.map(record => record.event.timestampMs))
                : undefined,
              lastAffectedAtMs: capture.records.length
                ? Math.max(...capture.records.map(record => record.event.timestampMs))
                : undefined,
              coverage: 'session',
            };
            quarantineNew += this.state.observeSessionIsolations(source, [isolation], []);
            allIsolations.push(isolation);
            issues.push(`${source}:SESSION_ISOLATED`);
            report.isolatedSessions++;
            report.capturedSessions--;
          }
        }
      } catch {
        if (signal?.aborted) {
          aborted = true;
          sourceReports[source] = {
            capturedSessions: 0,
            isolatedSessions: 0,
            failed: true,
            coverage: 'unavailable',
            captureMs: Date.now() - sourceStartedAt,
          };
          continue;
        }
        issues.push(`${source}:COLLECTOR_FAILED`);
        sourceReports[source] = {
          capturedSessions: 0,
          isolatedSessions: 0,
          failed: true,
          coverage: 'unavailable',
          captureMs: Date.now() - sourceStartedAt,
        };
      }
    }

    // Bug 4 guard: only check missing origins for sources whose collection completed cleanly!
    const completeSources = new Set(
      this.config.allowedSources.filter(source => sourceReports[source]?.coverage === 'complete'),
    );

    const missingParents = this.state
      .parents()
      .filter(
        parent =>
          completeSources.has(parent.header.manifest.scope.source)
          && (!parent.header.manifest.scope.stream || independentRequests)
          && !seen.has(localScopeKey(parent.header.manifest.scope)),
      );

    const policyMissing = missingParents.filter(parent =>
      this.state.isHistoricalPolicyCurrent(parent, this.config.deviceId),
    );
    const missing = missingParents.filter(parent => !policyMissing.includes(parent));

    if (policyMissing.length) {
      for (const parent of policyMissing) {
        const scope = parent.header.manifest.scope;
        const suffix = policyFor(scope.source, scope.sessionId)?.disposition === 'isolated'
          ? ':HELD_ORIGIN_RETAINED'
          : ':SEALED_ORIGIN_RETAINED';
        issues.push(`${scope.source}${suffix}`);
      }
    }

    const isolated = this.state
      .sessionIsolations()
      .filter(item => item.active && completeSources.has(item.source));
    const unexpectedMissing = missing.filter(
      parent => !isolated.some(item => localScopeKey(item) === localScopeKey(parent.header.manifest.scope)),
    );

    const missingSessionScoped = unexpectedMissing.filter(
      parent =>
        parent.header.manifest.scope.stream
        || parent.header.manifest.scope.source === 'codex'
        || parent.header.manifest.scope.source === 'antigravity',
    );

    if (missingSessionScoped.length) {
      const bySource = new Map<TransferSource, SessionIsolation[]>();
      for (const parent of missingSessionScoped) {
        const { source, sessionId, stream } = parent.header.manifest.scope;
        const list = bySource.get(source) ?? [];
        list.push({
          source,
          sessionId,
          ...(stream ? { stream } : {}),
          reason: 'MISSING_ORIGIN_RETAINED',
          affectedRecords: parent.header.manifest.recordCount,
          unattributedTokens: 0,
          coverage: 'session',
          locatorHashes: parent.proofs.map(proof => proof.range.locatorHash),
        });
        bySource.set(source, list);
      }
      for (const [src, items] of bySource) {
        quarantineNew += this.state.observeSessionIsolations(src, items, []);
      }
    }

    const otherMissing = unexpectedMissing.filter(parent => !missingSessionScoped.includes(parent));
    for (const parent of otherMissing) {
      issues.push(`${parent.header.manifest.scope.source}:MISSING_ORIGIN_RETAINED`);
    }
    for (const parent of missingSessionScoped) {
      issues.push(`${parent.header.manifest.scope.source}:ISOLATED_ORIGIN_RETAINED`);
    }
    for (const parent of missing) {
      if (!unexpectedMissing.includes(parent)) {
        issues.push(`${parent.header.manifest.scope.source}:ISOLATED_ORIGIN_RETAINED`);
      }
    }

    const coverages = this.config.allowedSources.map(source => sourceReports[source]?.coverage ?? 'unavailable');
    const coverage: ScanCoverage = aborted
      ? (coverages.some(value => value === 'complete') ? 'partial' : 'unavailable')
      : coverages.length > 0 && coverages.every(value => value === 'complete')
        ? 'complete'
        : coverages.every(value => value === 'unavailable')
          ? 'unavailable'
          : 'partial';

    const uniqueIssues = [...new Set(issues)];
    this.state.set('issues', uniqueIssues);
    // Bug 4 guard: never advance lastCollectedAt on aborted or completely unavailable scans.
    if (!aborted && coverage !== 'unavailable') {
      this.state.set('lastCollectedAt', new Date().toISOString());
    }

    return {
      issues: uniqueIssues,
      isolations: allIsolations,
      requestUsageGaps,
      reportedUsageBuckets,
      observed,
      sourceReports,
      quarantineNew,
      collectTotalMs: Date.now() - collectStartedAt,
      latestObservedAtMs,
      coverage,
      aborted,
      currentPolicies,
      independentRequests,
    };
  }

  // Stage 3: Single reconciliation pass per cycle (head lag + reviewed + held).
  private async reconcileScope(signal?: AbortSignal): Promise<void> {
    try {
      const recovered = await reconcileHeadLag(this.state, this.http);
      if (recovered.reconciled.length) this.state.set('lastErrorCode', null);
    } catch {
      // Network/head lookup is retried on the next cycle.
    }

    for (const batch of this.state.reviewBatches()) {
      if (signal?.aborted) return;
      try {
        await resumeReviewed(this.state, this.http, batch);
        this.state.set('lastErrorCode', null);
      } catch {
        // Keep review state intact until server resolves it.
      }
    }

    const heldRows = this.state.db
      .prepare("SELECT batch, scope FROM outbox WHERE state='held'")
      .all() as Array<{ batch: string; scope: string }>;
    for (const row of heldRows) {
      if (signal?.aborted) return;
      const hasReview = this.state.db
        .prepare("SELECT 1 FROM outbox WHERE scope=? AND state='review' LIMIT 1")
        .get(row.scope);
      if (!hasReview) {
        try {
          await resumeHeld(this.state, this.http, this.config, row.batch, {
            collector: this.collect,
            signal,
          });
        } catch {
          // Keep held candidate until server exposes a committed head.
        }
      }
    }
  }

  // Stage 4: Upload pending batches with exact HTTP 409 classification and zero-reparse paging.
  private async advanceBatch(signal?: AbortSignal, allowIndependent?: boolean) {
    if (allowIndependent === undefined && this.config.independentRequests) {
      allowIndependent = (await this.requestCapabilities())?.independentRequestStream === INDEPENDENT_REQUEST_STREAM;
    }

    this.state.set('activity', 'uploading');
    let sent = 0;
    let newTokens: number | null = 0;
    let uploadedTokens = 0;

    for (let round = 0; round < 100 && !signal?.aborted; round++) {
      const pending = this.state.pending();
      if (!pending.length) break;
      let progress = false;

      for (const row of pending) {
        const header = JSON.parse(String(row.header_json)) as SyncHeader;
        const batch = String(row.batch);
        const base = `/batches/${batch}`;

        if (header.manifest.scope.stream && (!this.config.independentRequests || !allowIndependent)) {
          continue;
        }

        const acknowledgeCommitted = async (receipt: SyncReceipt, alreadyConfirmedFromStatus = false) => {
          const confirmed = alreadyConfirmedFromStatus
            ? { receipt }
            : await this.http.request<{ receipt?: SyncReceipt }>(base);
          if (!confirmed.receipt || hash(confirmed.receipt) !== hash(receipt)) {
            throw new Error('RECEIPT_MISMATCH');
          }
          const tokens = this.state.batchTokens(batch);
          const previousTokens = this.state.confirmedTokenTotal(String(row.scope))
            ?? (header.manifest.parent ? undefined : 0);

          this.state.acknowledge(batch, confirmed.receipt);
          uploadedTokens += tokens;
          if (previousTokens === undefined) newTokens = null;
          else if (newTokens !== null) newTokens += tokens - previousTokens;

          this.state.set('lastReportAt', new Date().toISOString());
          this.state.set('lastErrorCode', null);
          this.state.set('lastErrorDetail', null);
          sent++;
          progress = true;
        };

        try {
          if (!row.admitted) {
            const { source, sessionId, stream } = header.manifest.scope;
            const admission = await this.http.request<{
              scope: SyncScope;
              status?: string;
              code?: string;
              headManifest?: string | null;
            }>('/scopes/resolve', 'POST', { source, sessionId, ...(stream ? { stream } : {}) });

            if (admission.status === 'review-required') {
              this.state.markAdmissionReview(batch, admission.code ?? 'V1_ADOPTION_REVIEW_REQUIRED');
              progress = true;
              continue;
            }
            if (hash(admission.scope) !== hash(header.manifest.scope)) {
              throw new RemoteError('MANUAL_SCOPE_REVIEW_REQUIRED', 409);
            }
            if (!header.manifest.parent && admission.headManifest && admission.headManifest !== header.manifest.manifestHash) {
              throw new RemoteError('LOCAL_LINEAGE_RECOVERY_REQUIRED', 409);
            }
            this.state.db.prepare('UPDATE outbox SET admitted=1 WHERE batch=?').run(batch);
          }

          let status = await this.http.request<{
            state?: string;
            nextOffset?: number;
            receipt?: SyncReceipt;
          }>(base, 'GET', undefined, [200, 404]);

          if (status.state === 'expired') {
            this.state.renewExpired(batch, randomUUID());
            progress = true;
            continue;
          }

          if (status.receipt) {
            if (status.receipt.status === 'review-required') {
              this.state.markReviewRequired(batch, status.receipt, status.receipt.code);
              progress = true;
              continue;
            }
            if (status.receipt.status !== 'committed') {
              throw new RemoteError('INVALID_RECEIPT_STATUS', 502);
            }
            await acknowledgeCommitted(status.receipt, true);
            continue;
          }

          // Resume staging directly from the server's nextOffset when the original batch is already open.
          if (status.state !== 'staging' || typeof status.nextOffset !== 'number') {
            status = await this.http.request('/batches', 'POST', { header });
            if (status.receipt) {
              if (status.receipt.status === 'review-required') {
                this.state.markReviewRequired(batch, status.receipt, status.receipt.code);
                progress = true;
                continue;
              }
              if (status.receipt.status !== 'committed') {
                throw new RemoteError('INVALID_RECEIPT_STATUS', 502);
              }
              await acknowledgeCommitted(status.receipt);
              continue;
            }
          }

          let offset = status.nextOffset ?? 0;
          if (!Number.isSafeInteger(offset) || offset < 0 || offset > header.manifest.recordCount) {
            throw new Error('INVALID_REMOTE_OFFSET');
          }

          while (offset < header.manifest.recordCount) {
            let pageLength: number;
            let next: { nextOffset?: number };
            if (typeof this.http.requestRawJson === 'function') {
              const rawPage = this.state.pageJson(batch, offset);
              pageLength = rawPage.count;
              next = await this.http.requestRawJson(`${base}/pages/${offset}`, 'PUT', rawPage.body);
            } else {
              const page = this.state.page(batch, offset);
              pageLength = page.length;
              next = await this.http.request(`${base}/pages/${offset}`, 'PUT', { records: page });
            }
            if (next.nextOffset !== offset + pageLength) {
              throw new Error('INVALID_REMOTE_OFFSET');
            }
            offset = next.nextOffset;
          }

          status = await this.http.request(`${base}/commit`, 'POST');
          const committed = status.receipt;
          if (!committed) throw new RemoteError('INVALID_RECEIPT_STATUS', 502);
          if (committed.status === 'review-required') {
            this.state.markReviewRequired(batch, committed, committed.code);
            progress = true;
            continue;
          }
          if (committed.status !== 'committed') {
            throw new RemoteError('INVALID_RECEIPT_STATUS', 502);
          }
          await acknowledgeCommitted(committed);
        } catch (error) {
          const remote = error instanceof RemoteError ? error : undefined;
          const code = remote?.code ?? (error instanceof Error ? error.message : 'LOCAL_SYNC_FAILED');
          const retry = Math.max(
            remote?.retryMs ?? 0,
            Math.min(300_000, 1000 * 2 ** Math.min(Number(row.attempts), 8)) * (1 + Math.random() * 0.2),
          );

          if (remote) {
            this.state.set('lastErrorDetail', {
              code,
              status: remote.status,
              fromJson: remote.fromJson,
              stage: remote.stage ?? null,
              pathCategory: remote.pathCategory ?? null,
              durationMs: remote.durationMs ?? null,
              requestId: remote.requestId ?? null,
              retryMs: Math.round(retry),
              at: new Date().toISOString(),
            });
          }

          if (remote && remote.fromJson && (remote.status === 400 || remote.status === 413)) {
            this.state.quarantine(batch, code);
            progress = true;
            continue;
          }

          // Bug 1 fix: classify HTTP 409 strictly into batch review, admission review, or lineage conflict.
          if (remote && remote.fromJson && remote.status === 409) {
            const receipt = remote.receipt as SyncReceipt | undefined;
            if (receipt && receipt.status === 'review-required') {
              try {
                this.state.markReviewRequired(batch, receipt, receipt.code);
              } catch (receiptError) {
                const receiptCode = receiptError instanceof Error ? receiptError.message : 'REVIEW_RECEIPT_MISMATCH';
                this.state.quarantine(batch, receiptCode);
              }
            } else if (remote.stage === 'resolve' && remote.body?.status === 'review-required') {
              this.state.markAdmissionReview(batch, code);
            } else {
              this.state.markLineageRecovery(batch, code);
            }
            progress = true;
            continue;
          }

          if (code === 'RECEIPT_MISMATCH' || code === 'REVIEW_RECEIPT_MISMATCH') {
            this.state.quarantine(batch, code);
            progress = true;
            continue;
          }

          if (code === 'LOCAL_PARENT_MISMATCH' || code === 'LOCAL_LINEAGE_RECOVERY_REQUIRED') {
            this.state.markLineageRecovery(batch, code);
            progress = true;
            continue;
          }

          this.state.fail(batch, code, retry);
          if (
            remote?.status === 401
            || remote?.status === 403
            || remote?.status === 429
            || remote?.status === 502
            || remote?.status === 503
            || remote?.status === 504
          ) {
            break;
          }
        }
      }

      if (!progress) break;
    }

    return { sent, newTokens, uploadedTokens };
  }

  // Stage 5b: Build & publish summary + integrity report.
  private async summarizeReport(input: {
    collection: CollectionSummary;
    reviewBefore: Set<string>;
    collectorSessionIssues: CollectorSessionIssue[];
    hasDiagnostics: boolean;
    capabilities?: { independentRequestStream?: string; requestUsageDiagnostics?: boolean };
    upload: { sent: number; newTokens: number | null; uploadedTokens: number };
    uploadMs: number;
  }) {
    const { collection, reviewBefore, collectorSessionIssues, hasDiagnostics, capabilities, upload, uploadMs } = input;
    const { sourceReports, isolations, quarantineNew, collectTotalMs, currentPolicies, coverage } = collection;
    const { sent, newTokens, uploadedTokens } = upload;

    const issues = this.state.get<string[]>('issues') ?? [];
    const classified = classifyIssues(issues, this.config.allowedSources);

    const activeIsolations = this.state.sessionIsolations().filter(item => item.active);
    for (const source of this.config.allowedSources) {
      if (sourceReports[source]) {
        sourceReports[source].isolatedSessions = new Set(
          [...isolations, ...activeIsolations]
            .filter(item => item.source === source)
            .map(item => item.sessionId),
        ).size;
      }
    }

    const reviewTotal = this.state.reviewCount();
    const reviewNew = this.state.reviewBatches().filter(batch => !reviewBefore.has(batch)).length;
    const lineageCount = Number(this.state.db.prepare("SELECT COUNT(*) n FROM outbox WHERE state='lineage'").get()!.n);
    const quarantinedCount = Number(this.state.db.prepare("SELECT COUNT(*) n FROM outbox WHERE state='quarantined'").get()!.n);
    const uploadIncomplete = this.state.hasActiveOutbox();

    for (const source of this.config.allowedSources) {
      const report = sourceReports[source];
      if (!report) continue;
      const pending = !!this.state.db
        .prepare("SELECT 1 FROM outbox WHERE json_extract(header_json,'$.manifest.scope.source')=? AND state IN ('pending','review','held','lineage','quarantined') LIMIT 1")
        .get(source);
      const blocked = classifyIssues(issues, [source]).blocking.length > 0;
      report.outcome =
        report.failed
        || pending
        || blocked
        || (!report.capturedSessions && report.isolatedSessions > 0 && !report.sealedSessions && !report.heldHistoricalSessions)
          ? 'source_failed'
          : report.isolatedSessions || report.sealedSessions || report.heldHistoricalSessions
            ? 'partial_success'
            : report.changedSessions
              ? 'complete_success'
              : 'no_change';
    }

    const failed = Object.values(sourceReports).some(report => report.outcome === 'source_failed');
    const healthy = Object.values(sourceReports).some(report => report.capturedSessions > 0);
    const outcome =
      (failed && !healthy) || (uploadIncomplete && !sent)
        ? 'source_failed'
        : currentPolicies.some(parent => this.config.allowedSources.includes(parent.header.manifest.scope.source))
          || activeIsolations.some(item => this.config.allowedSources.includes(item.source))
          || failed
          || classified.blocking.length
          || reviewTotal
          || uploadIncomplete
          ? 'partial_success'
          : sent
            ? 'complete_success'
            : 'no_change';

    const integrityReport = this.buildIntegrityReport(outcome, collection.latestObservedAtMs);
    const requestUsageSync = this.requestUsageStatus(collection.observed);

    this.state.set('requestUsageGaps', collection.requestUsageGaps);
    this.state.set('reportedUsageBuckets', collection.reportedUsageBuckets);
    this.state.set('collectorSessionIssues', collectorSessionIssues);
    this.state.set('requestUsageSync', requestUsageSync);
    this.state.set('lastIntegrityReport', integrityReport);
    this.state.set('lastCollectionReport', {
      outcome,
      coverage,
      sourceReports,
      quarantineNew,
      newTokens,
      uploadedTokens,
      tokenDeltaKnown: newTokens !== null,
      collectTotalMs,
      uploadMs,
    });

    if (!collection.aborted) {
      // Best-effort sanitized integrity push after every cycle; never blocks or fails collection.
      await this.http
        .request(
          '/agent/integrity',
          'POST',
          capabilities?.requestUsageDiagnostics
            ? {
                ...integrityReport,
                requestUsageGaps: collection.requestUsageGaps,
                reportedUsageBuckets: collection.reportedUsageBuckets,
                collectorSessionIssues,
                requestUsageSync,
              }
            : integrityReport,
          [200, 204, 404],
        )
        .then(() => {
          if (capabilities?.requestUsageDiagnostics) {
            this.state.set('reportedCollectorDiagnostics', hasDiagnostics);
          }
        })
        .catch(() => {});
    }

    return {
      sent,
      newTokens,
      uploadedTokens,
      tokenDeltaKnown: newTokens !== null,
      reviewTotal,
      reviewNew,
      held: this.state.heldCount(),
      warnings: classified.warnings.length,
      blockingIssues: classified.blocking.length + (failed ? 1 : 0) + (lineageCount || quarantinedCount ? 1 : 0),
      outcome,
      coverage,
      quarantineNew,
      sourceReports,
      collectTotalMs,
      uploadMs,
      integrity: integrityReport,
      ...this.state.status(),
    };
  }

  private requestUsageStatus(observed: Map<TransferSource, number>): RequestUsageSyncStatus[] {
    const committed = this.state.db.prepare(`
      SELECT SUM(json_extract(parent_json, '$.header.manifest.recordCount')) count
      FROM scope_anchor
      WHERE kind = 'lineage'
        AND json_extract(parent_json, '$.header.manifest.scope.stream') = ?
        AND json_extract(parent_json, '$.header.manifest.scope.source') = ?
    `);
    const queued = this.state.db.prepare(`
      SELECT
        COUNT(DISTINCT scope) total,
        COUNT(DISTINCT CASE WHEN state != 'pending' THEN scope END) review
      FROM outbox
      WHERE state != 'superseded'
        AND json_extract(header_json, '$.manifest.scope.stream') = ?
        AND json_extract(header_json, '$.manifest.scope.source') = ?
    `);

    return (['codex', 'commandcode'] as const)
      .filter(source => this.config.allowedSources.includes(source))
      .map(source => {
        const row = queued.get(INDEPENDENT_REQUEST_STREAM, source)!;
        return {
          source,
          observedRecords: observed.get(source) ?? 0,
          pendingScopes: Number(row.total) - Number(row.review),
          reviewScopes: Number(row.review),
          committedRecords: Number(committed.get(INDEPENDENT_REQUEST_STREAM, source)?.count ?? 0),
        };
      })
      .filter(row => row.observedRecords || row.pendingScopes || row.reviewScopes || row.committedRecords);
  }

  private buildIntegrityReport(outcome: string, latestObservedAtMs?: number) {
    const active = this.state
      .sessionIsolations()
      .filter(item => item.active && this.config.allowedSources.includes(item.source));
    const policyScopes = new Set<string>([
      ...this.state.historicalPolicies().map(policy => policy.scope),
      ...this.state.supersededScopes().map(item => scopeKey(item.source, item.sessionId)),
    ]);

    const lineageMap = new Map<string, { records: number; tokens?: number; rev: number | null }>();
    const lineageRows = this.state.db
      .prepare("SELECT scope, parent_json, receipt_json, token_total FROM scope_anchor WHERE kind='lineage'")
      .all() as Array<{ scope: string; parent_json: string; receipt_json: string; token_total: number | null }>;

    for (const row of lineageRows) {
      try {
        const parent = JSON.parse(String(row.parent_json)) as ParentCapture;
        const receipt = JSON.parse(String(row.receipt_json)) as { dataRevision?: number };
        lineageMap.set(String(row.scope), {
          records: parent.header.manifest.recordCount,
          tokens: row.token_total === null ? undefined : Number(row.token_total),
          rev: typeof receipt.dataRevision === 'number' ? receipt.dataRevision : null,
        });
      } catch {
        // Ignore malformed row.
      }
    }

    const frozenCutoffMs =
      typeof latestObservedAtMs === 'number' && Number.isFinite(latestObservedAtMs)
        ? latestObservedAtMs - 14 * 24 * 60 * 60 * 1000
        : undefined;

    const allItems = active.map(item => {
      const key = localScopeKey(item);
      const confirmed = lineageMap.get(key);
      const observedTokens = Math.max(0, Math.round(Number(item.unattributedTokens ?? 0)));
      const blockedRecords = confirmed
        ? Math.max(0, item.affectedRecords - confirmed.records)
        : Math.max(0, item.affectedRecords);

      const policyExcluded = item.coverage === 'prefix'
        || item.reason === 'HISTORICAL_SCOPE_SEALED'
        || item.reason === 'HISTORICAL_CONTINUATION_UNVERIFIED'
        || (item.reason === 'MISSING_ORIGIN_RETAINED' && observedTokens === 0)
        || policyScopes.has(key);

      const blockedTokens = policyExcluded
        ? 0
        : confirmed
          ? confirmed.tokens !== undefined
            ? Math.max(0, observedTokens - confirmed.tokens)
            : blockedRecords > 0
              ? observedTokens
              : 0
          : observedTokens;

      const itemLastMs =
        typeof item.lastAffectedAtMs === 'number' && Number.isFinite(item.lastAffectedAtMs)
          ? item.lastAffectedAtMs
          : typeof item.firstAffectedAtMs === 'number' && Number.isFinite(item.firstAffectedAtMs)
            ? item.firstAffectedAtMs
            : undefined;
      const historicalFrozen = frozenCutoffMs !== undefined && itemLastMs !== undefined && itemLastMs < frozenCutoffMs;

      return {
        source: item.source,
        sessionHash: hash([item.source, item.sessionId]).slice(0, 12),
        models: (item.models ?? []).slice(0, 12),
        reason: item.reason,
        affectedRecords: Math.max(0, item.affectedRecords),
        blockedRecords: policyExcluded ? 0 : blockedRecords,
        blockedTokens,
        firstAffectedAt:
          typeof item.firstAffectedAtMs === 'number' && Number.isFinite(item.firstAffectedAtMs)
            ? new Date(item.firstAffectedAtMs).toISOString()
            : null,
        lastAffectedAt:
          typeof item.lastAffectedAtMs === 'number' && Number.isFinite(item.lastAffectedAtMs)
            ? new Date(item.lastAffectedAtMs).toISOString()
            : null,
        lastConfirmedRevision: confirmed?.rev ?? null,
        historicalFrozen,
      };
    });

    const actionable = allItems
      .filter(item => item.blockedTokens > 0 && !item.historicalFrozen)
      .map(({ historicalFrozen: _frozen, ...rest }) => rest);

    actionable.sort(
      (a, b) =>
        b.blockedTokens - a.blockedTokens
        || b.blockedRecords - a.blockedRecords
        || a.sessionHash.localeCompare(b.sessionHash),
    );

    const earliestMs = actionable
      .map(item => (item.firstAffectedAt ? Date.parse(item.firstAffectedAt) : NaN))
      .filter(Number.isFinite);
    const dataRev = this.state.get<number>('dataRevision');

    return {
      version: 1 as const,
      collectedAt: this.state.get<string>('lastCollectedAt') ?? new Date().toISOString(),
      outcome,
      lastConfirmedRevision: typeof dataRev === 'number' && Number.isSafeInteger(dataRev) ? dataRev : null,
      totalIsolatedSessions: new Set(allItems.map(item => `${item.source}:${item.sessionHash}`)).size,
      actionableSessions: new Set(actionable.map(item => `${item.source}:${item.sessionHash}`)).size,
      totalBlockedRecords: actionable.reduce((sum, item) => sum + item.blockedRecords, 0),
      totalBlockedTokens: actionable.reduce((sum, item) => sum + item.blockedTokens, 0),
      earliestAffectedAt: earliestMs.length ? new Date(Math.min(...earliestMs)).toISOString() : null,
      items: actionable.slice(0, 32),
    };
  }

  private async requestCapabilities() {
    return this.http
      .request<{ independentRequestStream?: string; requestUsageDiagnostics?: boolean }>('/agent')
      .catch(() => undefined);
  }
}
