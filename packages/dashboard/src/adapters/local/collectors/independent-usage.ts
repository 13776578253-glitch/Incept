import { dashboardDate, dashboardHour } from '../../../domain/window';
import {
  isInformationalRequestUsageGap,
  type IndependentRequestKind,
  type ReportedUsageBucket,
  type RequestUsageGap,
} from '../../../domain/sync';
import type { RawUsageEvent } from '../types';
import { hash } from '../imports/identity';

export type IndependentUsage = {
  source: RequestUsageGap['source'];
  key: string;
  kind: IndependentRequestKind;
  reportedTokens: number;
  timestampMs?: number;
  modelName?: string;
  covered?: boolean;
  event?: RawUsageEvent;
  reason?: RequestUsageGap['reason'];
};

export type ReconcileIndependentUsageOptions = {
  /** Drop informational gaps older than this epoch ms; reportedBuckets and REQUEST_EVIDENCE_CONFLICT are preserved. */
  gapAfterMs?: number;
};

export function reconcileIndependentUsage(
  readings: IndependentUsage[],
  options: ReconcileIndependentUsageOptions = {},
) {
  const selected = new Map<string, IndependentUsage>();
  for (const row of readings) {
    const prior = selected.get(row.key);
    if (!prior) {
      selected.set(row.key, row);
      continue;
    }
    const usage = (event: RawUsageEvent) => hash([event.sessionId, event.timestampMs, event.modelName, event.inputTokens,
      event.outputTokens, event.cacheReadTokens, event.cacheCreationTokens, event.reasoningTokens]);
    const conflict = prior.reason === 'REQUEST_EVIDENCE_CONFLICT' || row.reason === 'REQUEST_EVIDENCE_CONFLICT'
      || prior.reportedTokens !== row.reportedTokens || !!(prior.event && row.event && usage(prior.event) !== usage(row.event));
    if (conflict || (prior.covered || row.covered) && (prior.event || row.event)) {
      selected.set(row.key, { ...row, event: undefined, covered: false, reportedTokens: 0, reason: 'REQUEST_EVIDENCE_CONFLICT' });
    }
    else if (prior.covered || row.covered) selected.set(row.key, prior.covered ? prior : row);
    else if (row.event && !prior.event) selected.set(row.key, row);
    else if (row.event && prior.event) {
      const files = [...new Set([...(prior.event.sourceFiles ?? []), prior.event.sourceFile,
        ...(row.event.sourceFiles ?? []), row.event.sourceFile].filter((file): file is string => !!file))].sort();
      selected.set(row.key, { ...prior, event: { ...prior.event, sourceFiles: files } });
    } else if (!prior.modelName && row.modelName || !prior.timestampMs && row.timestampMs) {
      selected.set(row.key, {
        ...prior,
        modelName: prior.modelName ?? row.modelName,
        timestampMs: prior.timestampMs ?? row.timestampMs,
      });
    }
  }
  const gaps = new Map<string, RequestUsageGap>();
  const buckets = new Map<string, ReportedUsageBucket>();
  const events = [];
  for (const row of selected.values()) {
    if (row.event) events.push({ ...row.event, eventId: row.key, requestKind: row.kind });
    if (row.source === 'commandcode' && row.reason === 'SUBAGENT_USAGE_UNSTRUCTURED'
      && !row.event && !row.covered && row.reportedTokens > 0
      && typeof row.timestampMs === 'number' && Number.isFinite(row.timestampMs) && row.timestampMs > 0
      && typeof row.modelName === 'string' && row.modelName.trim() && row.modelName.trim() !== 'unknown') {
      const date = dashboardDate(row.timestampMs);
      const hour = dashboardHour(row.timestampMs);
      const model = row.modelName.trim();
      const bucketKey = `${date}\0${hour}\0${model}`;
      const bucket = buckets.get(bucketKey) ?? {
        source: 'commandcode' as const,
        date,
        hour,
        model,
        records: 0,
        reportedTokens: 0,
      };
      bucket.records++;
      bucket.reportedTokens += row.reportedTokens;
      buckets.set(bucketKey, bucket);
    }
    if (!row.reason) continue;
    const gapAfterMs = typeof options.gapAfterMs === 'number' && Number.isFinite(options.gapAfterMs)
      ? options.gapAfterMs
      : undefined;
    if (gapAfterMs !== undefined
      && isInformationalRequestUsageGap({ reason: row.reason })
      && typeof row.timestampMs === 'number'
      && Number.isFinite(row.timestampMs)
      && row.timestampMs < gapAfterMs) {
      continue;
    }
    const key = row.source + ':' + row.reason;
    const gap = gaps.get(key) ?? { source: row.source, reason: row.reason, records: 0, reportedTokens: 0 };
    gap.records++;
    gap.reportedTokens += row.reportedTokens;
    gaps.set(key, gap);
  }
  const reportedBuckets = [...buckets.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.model.localeCompare(b.model),
  );
  return { events, gaps: [...gaps.values()], reportedBuckets };
}
