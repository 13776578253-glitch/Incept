import { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  dashboardDate,
  dateWindow,
  type TokenDashboardData,
  type TransferBundle,
  type TransferEvent,
  type UsageRange,
} from '../domain';
import type { SyncBasis, SyncRecord, SyncScope } from '../domain/sync';
import type { RawUsageEvent, UnitPricing } from '../adapters/local/types';
import { canonicalModelName, readLocalOverrides } from '../adapters/local/overrides';
import { canPriceUsage, computeCostFromPricing, loadLocalPricingMap, lookupPricing } from '../adapters/local/pricing';
import { applyCommandCodeQuota } from '../adapters/local/pricing-schedule';
import { summarizeUsageEvents } from '../adapters/local/aggregation/summarize';
import { collectCommandCodeEvents } from '../adapters/local/collectors/commandcode';
import { collectAiusageAndRawAgentEvents } from '../adapters/local/collectors/agents';
import { normalizeFile } from '../adapters/local/collectors/common';
import { CODEX_AUTO_REVIEW_MODEL, isCodexAutoReviewModel } from '../adapters/local/collectors/codex-purpose';
import { canonicalTransferId, hasWeakIdentity, identityIndex } from '../adapters/local/imports/matching';
import { hash, nativeEventId, recordHash } from '../adapters/local/imports/identity';
import { capturedPricing } from '../adapters/local/imports/pricing';
import type { CompatibleSyncService } from '../sync/ledger';
import { billingLedgerVersion } from '../sync/billing-ledger-version';
import { requireSync } from '../sync/wire';

export const LEGACY_READ_SQL = `
  SELECT p.*, o.record_json
  FROM sync_legacy_projection p
  JOIN sync_observations o ON o.id = p.observation_id
  LEFT JOIN sync_adoptions a ON a.batch_id = p.batch_id AND a.position = p.position
  LEFT JOIN sync_scopes s ON s.scope_id = a.scope_id
  WHERE s.visible_generation IS NULL
  ORDER BY p.source_order, p.position
`;

export const CURRENT_READ_SQL = `
  SELECT c.scope_id, c.position, c.observation_id, o.record_json
  FROM sync_current c
  JOIN sync_observations o ON o.id = c.observation_id
  JOIN sync_scopes s ON s.scope_id = c.scope_id
  WHERE s.visible_generation IS NOT NULL
  ORDER BY c.scope_id, c.position
`;

const SCOPE_CONTEXT_SQL = `
  SELECT s.scope_id, g.basis_json, g.mappings_json, r.scope_json, r.label
  FROM sync_scopes s
  JOIN sync_generations g ON g.id = s.visible_generation
  JOIN sync_origins r ON r.scope_id = s.scope_id
  WHERE s.visible_generation IS NOT NULL
`;

export const PROVENANCE_READ_SQL = `
  SELECT p.*
  FROM sync_provenance p
  JOIN sync_scopes s ON s.scope_id = p.scope_id
  WHERE s.visible_generation IS NOT NULL
  ORDER BY p.source_order
`;

const SOURCE_LABELS: Record<SyncScope['source'], string> = {
  codex: 'Codex CLI',
  commandcode: 'CommandCode',
  antigravity: 'Antigravity',
  claudeCode: 'Claude Code',
  deepseekHarness: 'DeepSeek Harness',
  geminiCli: 'Gemini CLI',
  opencode: 'OpenCode',
  zcode: 'ZCode',
  kimiCode: 'Kimi Code',
};

export type LedgerUsageMember = {
  kind: 'current' | 'legacy';
  container: string;
  position: number;
  observation: string;
  event: TransferEvent;
};

type DecodedScopeContext = {
  scope: SyncScope;
  basis: SyncBasis;
  rateMap: Map<string, UnitPricing>;
  mappings: Record<string, string | null>;
  label: string;
  modelCache: Map<string, { canonicalName: string; price: UnitPricing | undefined; autoReview: boolean }>;
};

/**
 * Single canonical rate-map normalizer for historical SyncBasis and fallback catalogs.
 * Lowercases every key once so lookupPricing matches mixed-case historical basis rates,
 * while letting stored basis rates override receiver fallback rates case-insensitively.
 */
export function normalizeRateMap(
  rates: Record<string, UnitPricing>,
  fallback?: ReadonlyMap<string, UnitPricing>,
): Map<string, UnitPricing> {
  const normalized = new Map<string, UnitPricing>();
  if (fallback) {
    for (const [model, rate] of fallback) {
      normalized.set(model.toLowerCase(), rate);
    }
  }
  for (const [model, rate] of Object.entries(rates)) {
    normalized.set(model.toLowerCase(), rate);
  }
  return normalized;
}

export function priceSyncRecord(
  scope: SyncScope,
  record: SyncRecord,
  basis: SyncBasis,
  mappings: Record<string, string | null>,
  label: string,
  precomputed?: {
    rateMap?: Map<string, UnitPricing>;
    modelCache?: DecodedScopeContext['modelCache'];
  },
): RawUsageEvent {
  const event = record.event;
  let resolved = precomputed?.modelCache?.get(event.modelName);
  if (!resolved) {
    const canonicalName = canonicalModelName(event.modelName, basis.aliases);
    const autoReview = scope.source === 'codex'
      && (isCodexAutoReviewModel(event.modelName) || isCodexAutoReviewModel(canonicalName));
    const modelName = autoReview ? CODEX_AUTO_REVIEW_MODEL : canonicalName;
    const rateMap = precomputed?.rateMap ?? normalizeRateMap(basis.rates);
    const price = autoReview
      ? undefined
      : (lookupPricing(rateMap, modelName) ?? lookupPricing(rateMap, event.modelName));
    resolved = { canonicalName, price, autoReview };
    precomputed?.modelCache?.set(event.modelName, resolved);
  }

  const { canonicalName, price, autoReview } = resolved;
  const target = mappings[event.projectKey];
  const dateKey = dashboardDate(event.timestampMs);
  const raw: RawUsageEvent = {
    ...event,
    modelName: autoReview ? CODEX_AUTO_REVIEW_MODEL : canonicalName,
    sourceId: scope.source,
    sourceLabel: SOURCE_LABELS[scope.source],
    deviceId: scope.deviceId,
    deviceLabel: label,
    projectKey: target || `external:${scope.deviceId}:${event.projectKey}`,
    projectName: target ? event.projectName : `${event.projectName} · ${label}`,
    costSource: !autoReview && event.recordedCost !== undefined ? 'recorded' : 'calculated',
    cost: autoReview ? 0 : (event.recordedCost ?? computeCostFromPricing(price, event)),
    missingPricing: autoReview ? true : (event.recordedCost === undefined && !canPriceUsage(price, event)),
    dateKey,
    monthKey: dateKey.slice(0, 7),
  };
  return applyCommandCodeQuota(raw);
}

/**
 * Single authoritative read-path scanner. Decodes scope metadata ONCE per scope
 * instead of per row (eliminating 3xN redundant JSON parses across 107k+ rows).
 */
export function visitEffectiveMembers(
  service: Pick<CompatibleSyncService, 'db' | 'revision'>,
  options: {
    native?: RawUsageEvent[];
    receiver?: Map<string, UnitPricing>;
    aliases?: Record<string, string>;
    includeLegacyOrder?: boolean;
    onMember?: (member: LedgerUsageMember, visible: RawUsageEvent) => void;
  } = {},
) {
  const native = options.native ?? [];
  const receiver = options.receiver ?? new Map<string, UnitPricing>();
  const aliases = options.aliases ?? {};
  const includeLegacyOrder = options.includeLegacyOrder ?? false;
  const onMember = options.onMember;

  const db = service.db;
  db.exec('BEGIN');
  let committed = false;
  try {
    const dataRevision = service.revision();
    let ledger: string | undefined;
    try {
      ledger = billingLedgerVersion(db).ledger;
    } catch {
      // Partial test fixtures without full sync_meta schema omit logical ledger digest.
    }
    const lastCommitted = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_receipt_clock'").get()
      ? Number(db.prepare('SELECT MAX(committed_at) at FROM sync_receipt_clock').get()?.at ?? 0)
      : 0;
    const legacyImportedRaw = db
      .prepare("SELECT MAX(json_extract(receipt_json, '$.importedAt')) at FROM sync_legacy_batches WHERE status='active'")
      .get()?.at;
    const legacyImported = legacyImportedRaw ? String(legacyImportedRaw) : undefined;
    const resolveModel = (model: string) => canonicalModelName(model, aliases);
    const pricing = new Map(receiver);
    let updatedAt = 0;

    // Only load legacy metadata when active legacy batches exist (zero overhead on pure V2 ledgers).
    const hasActiveLegacy = !!db
      .prepare("SELECT 1 FROM sync_legacy_batches WHERE status='active' LIMIT 1")
      .get();

    const catalogs = new Map<
      string,
      { bundle: TransferBundle; captured: Map<string, UnitPricing>; mappings: Record<string, string | null>; order: number }
    >();

    if (hasActiveLegacy) {
      const pricesByBatch = new Map<string, Record<string, UnitPricing>>();
      for (const row of db.prepare(`
        SELECT p.* FROM sync_legacy_prices p
        JOIN sync_legacy_batches b ON b.id = p.batch_id
        WHERE b.status = 'active'
        ORDER BY b.source_order DESC
      `).iterate()) {
        const id = String(row.batch_id);
        const prices = pricesByBatch.get(id) ?? {};
        prices[String(row.model)] = JSON.parse(String(row.price_json));
        pricesByBatch.set(id, prices);
      }

      for (const row of db.prepare("SELECT * FROM sync_legacy_batches WHERE status='active' ORDER BY source_order DESC").iterate()) {
        const id = String(row.id);
        const bundle = {
          ...JSON.parse(String(row.metadata_json)),
          events: [],
          prices: pricesByBatch.get(id) ?? {},
        } as TransferBundle;
        const captured = capturedPricing(bundle, aliases);
        for (const [model, price] of captured) {
          if (!lookupPricing(pricing, model)) pricing.set(model, price);
        }
        catalogs.set(id, {
          bundle,
          captured,
          mappings: JSON.parse(String(row.mappings_json)),
          order: Number(row.source_order),
        });
        updatedAt = Math.max(updatedAt, Date.parse(JSON.parse(String(row.receipt_json)).importedAt));
      }
    }

    const legacyRecords: Array<{
      event: TransferEvent;
      catalog: NonNullable<ReturnType<typeof catalogs.get>>;
      batchId: string;
      project: string;
      position: number;
      observation: string;
    }> = [];

    if (hasActiveLegacy) {
      for (const row of db.prepare(LEGACY_READ_SQL).iterate()) {
        legacyRecords.push({
          event: (JSON.parse(String(row.record_json)) as SyncRecord).event,
          catalog: catalogs.get(String(row.batch_id))!,
          batchId: String(row.batch_id),
          project: String(row.project),
          position: Number(row.position),
          observation: String(row.observation_id),
        });
      }
    }

    const local = native.length
      ? identityIndex(
          native.map(raw => ({ raw, event: { ...raw, eventId: nativeEventId(raw), source: raw.sourceId } as TransferEvent })),
          resolveModel,
        )
      : undefined;
    const transferred = legacyRecords.length ? identityIndex(legacyRecords, resolveModel) : undefined;
    const seen = new Set<string>();
    const replacedIndexed = new Set<RawUsageEvent>();
    const events: RawUsageEvent[] = [];
    const issues: string[] = [];
    const targets = new Map(native.map(row => [row.projectKey, row]));

    for (const { event, catalog, batchId, project: effectiveProject, position, observation } of legacyRecords) {
      const identity = canonicalTransferId(event);
      if (seen.has(identity)) continue;

      if (hasWeakIdentity(event) && transferred?.hasWeak(event)) {
        const strong = transferred.related(event).filter(row => !hasWeakIdentity(row.event));
        if (strong.length) {
          const ids = new Set(strong.map(row => row.event.eventId));
          const fingerprint = recordHash(event, resolveModel(event.modelName));
          if (
            ids.size === 1
            && strong.every(row => recordHash(row.event, resolveModel(row.event.modelName)) === fingerprint && row.project === effectiveProject)
          ) {
            continue;
          }
          issues.push('Ambiguous historical import identity; review the affected batches before updating data.');
        }
      }

      if (local) {
        const match = local.find(event, transferred);
        if (match.matches.length && !match.ambiguous) {
          const indexed = match.matches.filter(row => !row.raw.eventId && (row.raw.sourceId === 'codex' || row.raw.sourceId === 'commandcode'));
          if (indexed.length !== match.matches.length) continue;
          for (const row of indexed) replacedIndexed.add(row.raw);
        } else if (match.ambiguous) {
          issues.push('Ambiguous native/import identity; review the affected batches before updating data.');
        }
      }

      seen.add(identity);
      const modelName = resolveModel(event.modelName);
      const price =
        lookupPricing(receiver, modelName)
        ?? lookupPricing(catalog.captured, event.modelName)
        ?? lookupPricing(catalog.captured, modelName)
        ?? lookupPricing(pricing, modelName);
      if (price && !lookupPricing(pricing, modelName)) {
        pricing.set(modelName.toLowerCase(), price);
      }

      const target = catalog.mappings[event.projectKey];
      const project = target ? targets.get(target) : undefined;
      const dateKey = dashboardDate(event.timestampMs);
      const visible = applyCommandCodeQuota({
        ...event,
        modelName,
        sourceId: event.source,
        sourceLabel: SOURCE_LABELS[event.source],
        deviceId: catalog.bundle.device.id,
        deviceLabel: catalog.bundle.device.label,
        importBatchId: batchId,
        projectKey: effectiveProject,
        projectName: project?.projectName ?? (target ? event.projectName : `${event.projectName} · ${catalog.bundle.device.label}`),
        workspacePath: project?.workspacePath ?? event.workspacePath,
        costSource: event.recordedCost === undefined ? 'calculated' : 'recorded',
        cost: event.recordedCost ?? computeCostFromPricing(price, event),
        missingPricing: event.recordedCost === undefined && !canPriceUsage(price, event),
        dateKey,
        monthKey: dateKey.slice(0, 7),
      });

      if (onMember) onMember({ kind: 'legacy', container: batchId, position, observation, event }, visible);
      else events.push(visible);
    }

    const ancestors = new Map<string, { batchId: string; legacyEventId: string }[]>();
    if (!onMember && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_provenance'").get()) {
      for (const row of db.prepare(PROVENANCE_READ_SQL).iterate()) {
        const key = JSON.stringify([row.scope_id, row.kind, row.target_key]);
        const list = ancestors.get(key) ?? [];
        list.push({ batchId: String(row.batch_id), legacyEventId: String(row.legacy_event_id) });
        ancestors.set(key, list);
      }
    }

    // Decode each visible scope's metadata ONCE instead of once per record.
    const scopeContexts = new Map<string, DecodedScopeContext>();
    for (const row of db.prepare(SCOPE_CONTEXT_SQL).iterate()) {
      const scopeId = String(row.scope_id);
      const scope = JSON.parse(String(row.scope_json)) as SyncScope;
      const storedBasis = JSON.parse(String(row.basis_json)) as SyncBasis;
      const rateMap = normalizeRateMap(storedBasis.rates, pricing);
      const mappings = JSON.parse(String(row.mappings_json)) as Record<string, string | null>;
      scopeContexts.set(scopeId, {
        scope,
        basis: storedBasis,
        rateMap,
        mappings,
        label: String(row.label),
        modelCache: new Map(),
      });
    }

    for (const row of db.prepare(CURRENT_READ_SQL).iterate()) {
      const scopeId = String(row.scope_id);
      const context = scopeContexts.get(scopeId);
      if (!context) continue;

      const record = JSON.parse(String(row.record_json)) as SyncRecord;
      if (local) {
        const match = local.find(record.event);
        if (match.matches.length && !match.ambiguous) {
          const indexed = match.matches.filter(
            item => !item.raw.eventId && (item.raw.sourceId === 'codex' || item.raw.sourceId === 'commandcode'),
          );
          if (indexed.length !== match.matches.length) continue;
          for (const item of indexed) replacedIndexed.add(item.raw);
        } else if (match.ambiguous) {
          issues.push('Ambiguous native/import identity; review the affected batches before updating data.');
        }
      }

      const event = priceSyncRecord(context.scope, record, context.basis, context.mappings, context.label, {
        rateMap: context.rateMap,
        modelCache: context.modelCache,
      });

      if (onMember) {
        onMember(
          {
            kind: 'current',
            container: scopeId,
            position: Number(row.position),
            observation: String(row.observation_id),
            event: record.event,
          },
          event,
        );
      } else {
        let ancestor: string | undefined;
        if (ancestors.size) {
          const kind = record.nativeKey ? 'native' : record.pointKey ? 'point' : 'retained';
          const key = record.nativeKey?.keyHash ?? record.pointKey ?? hash(record);
          const supports = ancestors.get(JSON.stringify([scopeId, kind, key]))
            ?? ancestors.get(JSON.stringify([scopeId, 'session', scopeId]))
            ?? [];
          ancestor = (supports.find(item => item.legacyEventId === record.event.eventId) ?? supports[0])?.batchId;
        }
        const target = targets.get(event.projectKey);
        events.push({
          ...event,
          ...(target ? { projectName: target.projectName, workspacePath: target.workspacePath } : {}),
          ...(ancestor ? { importBatchId: ancestor } : {}),
        });
      }
    }

    if (
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_legacy_quarantine'").get()
      && Number(db.prepare('SELECT COUNT(*) n FROM sync_legacy_quarantine').get()!.n)
    ) {
      issues.push('LEGACY_OVERLAP_REVIEW_REQUIRED');
    }

    let legacyPositions: Map<string, [number, number]> | undefined;
    let legacySessionPositions: Map<string, [number, number]> | undefined;
    if (
      includeLegacyOrder
      && !onMember
      && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_legacy_members'").get()
      && db.prepare('SELECT 1 FROM sync_legacy_members LIMIT 1').get()
    ) {
      legacyPositions = new Map();
      legacySessionPositions = new Map();
      for (const row of db.prepare(`
        SELECT m.batch_id, b.source_order, m.position, o.source, o.session_id, json_extract(o.record_json, '$.event.eventId') event_id
        FROM sync_legacy_members m
        JOIN sync_legacy_batches b ON b.id = m.batch_id
        JOIN sync_observations o ON o.id = m.observation_id
        ORDER BY b.source_order, m.position
      `).iterate()) {
        const ord: [number, number] = [Number(row.source_order), Number(row.position)];
        legacyPositions.set(JSON.stringify([row.batch_id, row.event_id]), ord);
        const key = JSON.stringify([row.batch_id, row.source, row.session_id]);
        if (!legacySessionPositions.has(key)) legacySessionPositions.set(key, ord);
      }
    }

    const combined = native.length ? [...native.filter(row => !replacedIndexed.has(row)), ...events] : events;
    let tokens = 0;
    for (const row of combined) {
      tokens += row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheCreationTokens + row.reasoningTokens;
      requireSync(Number.isSafeInteger(tokens), 'TOKEN_TOTAL_OVERFLOW');
    }

    db.exec('COMMIT');
    committed = true;

    return {
      events: combined,
      pricing,
      updatedAt,
      dataRevision,
      ledger,
      lastCommitted,
      legacyImported,
      legacyPositions,
      legacySessionPositions,
      issues: [...new Set(issues)],
      replacedIndexed,
    };
  } finally {
    if (!committed) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Preserve the original error if SQLite already rolled back.
      }
    }
  }
}

export function readSyncView(
  service: Pick<CompatibleSyncService, 'db' | 'revision'>,
  native: RawUsageEvent[] = [],
  receiver = new Map<string, UnitPricing>(),
  aliases: Record<string, string> = {},
) {
  return visitEffectiveMembers(service, { native, receiver, aliases });
}

export function visitSyncUsage(
  service: Pick<CompatibleSyncService, 'db' | 'revision'>,
  receiver: Map<string, UnitPricing>,
  aliases: Record<string, string>,
  onMember: (member: LedgerUsageMember, visible: RawUsageEvent) => void,
) {
  return visitEffectiveMembers(service, { receiver, aliases, onMember }).dataRevision;
}

export function projectionAllRanges(
  service: Pick<CompatibleSyncService, 'db' | 'revision'>,
  home: string,
  ranges: readonly UsageRange[],
  minimumRevision = 0,
  legacyPath?: string,
  now = Date.now(),
): Partial<Record<UsageRange, TokenDashboardData>> {
  if (legacyPath && existsSync(legacyPath)) {
    const old = new DatabaseSync(legacyPath, { readOnly: true });
    try {
      for (const row of old.prepare('SELECT id, checksum, receipt FROM batches').iterate()) {
        const migrated = service.db
          .prepare('SELECT checksum, status FROM sync_legacy_batches WHERE id=?')
          .get(row.id as string);
        requireSync(
          migrated?.checksum === row.checksum && migrated.status === JSON.parse(String(row.receipt)).status,
          'LEGACY_PROJECTION_STALE',
        );
      }
    } finally {
      old.close();
    }
  }

  const trusted = process.env.INCEPT_SYNC_TRUSTED_MODE === '1';
  const overrides = readLocalOverrides();
  const pricing = loadLocalPricingMap(home, overrides);

  // Trusted projections use committed records only; never scan local host collector logs.
  const cc: Pick<ReturnType<typeof collectCommandCodeEvents>, 'events' | 'latestMtimeMs' | 'errors'> = trusted
    ? { events: [], latestMtimeMs: 0, errors: [] }
    : collectCommandCodeEvents(home, pricing);
  const agents: Pick<
    ReturnType<typeof collectAiusageAndRawAgentEvents>,
    'events' | 'latestMtimeMs' | 'errors' | 'fallbackEvents'
  > = trusted
    ? { events: [], latestMtimeMs: 0, errors: [], fallbackEvents: [] }
    : collectAiusageAndRawAgentEvents(home, pricing);

  const covered = new Set(cc.events.flatMap(row => (row.sourceFile ? [normalizeFile(row.sourceFile)] : [])));
  const native = trusted
    ? []
    : [
        ...cc.events,
        ...agents.events.filter(row => row.sourceId !== 'commandcode' || !row.sourceFile || !covered.has(normalizeFile(row.sourceFile))),
      ];

  // Single atomic read transaction + single pass over V2/V4 events & generational metadata.
  const view = visitEffectiveMembers(service, {
    native,
    receiver: pricing,
    aliases: overrides.aliases,
    includeLegacyOrder: !trusted,
  });
  requireSync(view.dataRevision >= minimumRevision, 'REVISION_NOT_VISIBLE');

  let eligible: RawUsageEvent[];
  if (view.legacyPositions && view.legacySessionPositions) {
    const positions = view.legacyPositions;
    const sessionPositions = view.legacySessionPositions;
    const orderFor = (event: RawUsageEvent, index: number): [number, number] =>
      event.importBatchId
        ? (positions.get(JSON.stringify([event.importBatchId, event.eventId]))
          ?? sessionPositions.get(JSON.stringify([event.importBatchId, event.sourceId, event.sessionId]))
          ?? [Number.MAX_SAFE_INTEGER, index])
        : [0, index];

    eligible = view.events
      .map((event, index) => ({ event, order: orderFor(event, index) }))
      .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
      .map(row => row.event)
      .filter(row => row.timestampMs <= now);
  } else {
    eligible = view.events.filter(row => row.timestampMs <= now);
  }

  let first: string | undefined;
  for (const row of eligible) {
    if (first === undefined || row.dateKey < first) first = row.dateKey;
  }

  const lastCommitted = view.lastCommitted;
  const legacyImported = view.legacyImported;

  let updatedAt = lastCommitted || Math.max(view.updatedAt, cc.latestMtimeMs, agents.latestMtimeMs);
  if (!lastCommitted) {
    for (const parts of [
      ['.aiusage', 'config.json'],
      ['.aiusage', 'cache.db-wal'],
      ['.commandcode', 'config.json'],
      ['.codex', 'models_cache.json'],
    ]) {
      try {
        updatedAt = Math.max(updatedAt, statSync(join(home, ...parts)).mtimeMs);
      } catch {
        // Optional source metadata.
      }
    }
  }

  const checkedAt = new Date(now).toISOString();
  const collectionIssues = [...view.issues, ...(cc.errors.length || agents.errors.length ? ['NATIVE_COLLECTION_INCOMPLETE'] : [])];
  const syncMeta = {
    readMode: 'v2' as const,
    dataRevision: view.dataRevision,
    ...(view.ledger ? { ledger: view.ledger } : {}),
    ...(lastCommitted ? { lastCommittedAt: new Date(lastCommitted).toISOString() } : {}),
    ...(legacyImported ? { legacyImportedAt: new Date(legacyImported).toISOString() } : {}),
  };

  const fallbackSet = new Set(agents.fallbackEvents);
  const output: Partial<Record<UsageRange, TokenDashboardData>> = {};

  for (const range of ranges) {
    const window = dateWindow(range, now, first);
    const selected = eligible.filter(event => event.dateKey >= window.from && event.dateKey <= window.to);
    const data = summarizeUsageEvents(selected, home, view.pricing, updatedAt, window);
    for (const source of data.sources) {
      const modes = new Set(
        selected
          .filter(event => event.sourceId === source.sourceId)
          .map(event => (event.deviceId ? ('imported' as const) : fallbackSet.has(event) ? ('indexed' as const) : ('native' as const))),
      );
      source.collectionMode = modes.size > 1 ? 'mixed' : [...modes][0];
    }
    output[range] = { ...data, range, checkedAt, collectionIssues, sync: { ...syncMeta } };
  }

  return output;
}

export function projection(
  service: CompatibleSyncService,
  home: string,
  range: UsageRange,
  minimumRevision = 0,
  legacyPath?: string,
  now = Date.now(),
): TokenDashboardData {
  return projectionAllRanges(service, home, [range], minimumRevision, legacyPath, now)[range]!;
}
