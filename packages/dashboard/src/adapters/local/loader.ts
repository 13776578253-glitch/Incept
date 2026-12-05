import 'server-only';
import { homedir } from 'node:os';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { applyReportedUsageOverlay, dashboardDate, dateWindow, type ReportedUsageBucket, type TokenDashboardData, type UsageRange } from '../../domain';
import { loadLocalPricingMap } from './pricing';
import type { RawUsageEvent, UnitPricing } from './types';
import { collectCommandCodeEvents } from './collectors/commandcode';
import { reconcileIndependentUsage } from './collectors/independent-usage';
import { collectNativeAgentEvents } from './collectors/agents';
import { summarizeUsageEvents } from './aggregation/summarize';
import { canonicalModelName, readLocalOverrides } from './overrides';
import { normalizeFile, priceLocalUsageEvent } from './collectors/common';
import { loadImportedEvents } from './imports/layer';
import { importStorePath, readImportSignature } from './imports/store';
import { applyCommandCodeQuota } from './pricing-schedule';

type Snapshot = {
  home: string;
  expiresAt: number;
  events: RawUsageEvent[];
  reportedUsageBuckets: ReportedUsageBucket[];
  pricing: Map<string, UnitPricing>;
  updatedAt: number;
  errors: string[];
  aliases: Record<string, string>;
};
let cachedSnapshot: Snapshot | null = null;
let snapshotEpoch = 0;

export async function loadTokenDashboardData(options: { range?: UsageRange; force?: boolean; home?: string } = {}): Promise<TokenDashboardData> {
  const now = Date.now();
  const home = options.home ?? homedir();
  if (options.force) {
    snapshotEpoch += 1;
  }
  if (!cachedSnapshot || cachedSnapshot.home !== home || options.force || cachedSnapshot.expiresAt <= now) {
    const scanEpoch = ++snapshotEpoch;
    const overrides = readLocalOverrides();
    const pricing = loadLocalPricingMap(home, overrides);
    const commandcode = collectCommandCodeEvents(home);
    const agents = collectNativeAgentEvents(home);
    const commandFiles = new Set(commandcode.events.flatMap(event => event.sourceFile ? [normalizeFile(event.sourceFile)] : []));
    const agentEvents = agents.events.filter(event => event.sourceId !== 'commandcode' || !event.sourceFile || !commandFiles.has(normalizeFile(event.sourceFile)));
    const events = [...commandcode.events, ...agentEvents]
      .filter(event => Number.isFinite(event.timestampMs) && event.timestampMs > 0)
      .map(event => {
        const priced = priceLocalUsageEvent(event, pricing, overrides.aliases);
        return {
          ...priced,
          dateKey: dashboardDate(priced.timestampMs),
          monthKey: dashboardDate(priced.timestampMs).slice(0, 7),
        };
      });
    let updatedAt = Math.max(commandcode.latestMtimeMs, agents.latestMtimeMs, overrides.updatedAt);
    for (const path of [['.aiusage', 'config.json'], ['.commandcode', 'config.json'], ['.codex', 'models_cache.json']]) {
      try { updatedAt = Math.max(updatedAt, statSync(join(home, ...path)).mtimeMs); } catch { /* Optional source. */ }
    }
    const reportedUsageBuckets = reconcileIndependentUsage(commandcode.independentUsage).reportedBuckets.map(bucket => ({
      ...bucket,
      model: canonicalModelName(bucket.model, overrides.aliases),
    }));
    const scannedAt = Date.now();
    const builtSnapshot: Snapshot = {
      home,
      events,
      reportedUsageBuckets,
      pricing,
      updatedAt,
      expiresAt: scannedAt + 15_000,
      aliases: overrides.aliases,
      errors: [
        ...agents.errors,
        ...agents.sessionReadIssues.map(item => item.source + ':' + item.reason),
        ...agents.harnessDiagnostics.map(item => 'deepseekHarness:' + item.reason + ':' + (item.sessionId ?? 'unidentified')),
        ...commandcode.errors,
        ...(overrides.error ? [overrides.error] : []),
      ],
    };
    if (scanEpoch === snapshotEpoch || !cachedSnapshot) cachedSnapshot = builtSnapshot;
  }
  const snapshot = cachedSnapshot;
  if (!snapshot) throw new Error('Snapshot unavailable');
  const range = options.range ?? 'all';
  // Captured before the import store is read: a commit landing during collection must invalidate this snapshot.
  const importsCheckedAt = new Date(Date.now()).toISOString(), importSignature = readImportSignature(home);
  const imported = loadImportedEvents(snapshot.events, snapshot.pricing, snapshot.aliases, importStorePath(home));
  const readAt = Date.now();
  const eligible = [...snapshot.events.filter(event => !imported.replacedIndexed.has(event)), ...imported.events].filter(event => event.timestampMs <= readAt);
  const firstDate = eligible.reduce<string | undefined>((first, event) => !first || event.dateKey < first ? event.dateKey : first, undefined);
  const window = dateWindow(range, readAt, firstDate);
  const selected = eligible.filter(event => event.dateKey >= window.from && event.dateKey <= window.to);
  const data = applyReportedUsageOverlay(
    summarizeUsageEvents(selected.map(applyCommandCodeQuota), home, imported.pricing, Math.max(snapshot.updatedAt, imported.updatedAt), window),
    snapshot.reportedUsageBuckets,
  );
  for (const source of data.sources) {
    const modes = new Set(selected.filter(event => event.sourceId === source.sourceId).map(event =>
      event.importBatchId ? 'imported' as const : 'native' as const));
    source.collectionMode = modes.size > 1 ? 'mixed' : [...modes][0];
  }
  return {
    ...data,
    range,
    checkedAt: new Date(Date.now()).toISOString(),
    importsCheckedAt,
    importSignature,
    collectionIssues: [...new Set([...snapshot.errors, ...imported.issues])],
  };
}
