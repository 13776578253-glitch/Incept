import type { UnitPricing } from '../types';
import { usageEvent } from './common';
import { hash } from '../imports/identity';
import type { IndependentUsage } from './independent-usage';

type Counters = { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number;
  cache_write_input_tokens?: number; reasoning_output_tokens?: number; total_tokens?: number };
export type CodexRequestRow = {
  type?: string;
  timestamp?: string;
  payload?: {
    type?: string; model?: string; thread_id?: string; response_id?: string; usage?: Counters;
    info?: { total_token_usage?: Counters; last_token_usage?: Counters };
  };
};

function vector(row: Counters | undefined) {
  if (!row || row.input_tokens === undefined || row.output_tokens === undefined) return;
  const v = [row.input_tokens, row.output_tokens, row.cached_input_tokens ?? 0,
    row.cache_write_input_tokens ?? 0, row.reasoning_output_tokens ?? 0];
  if (v.every(x => Number.isSafeInteger(x) && x >= 0) && v[2] <= v[0] && v[4] <= v[1]
    && (row.total_tokens === undefined || row.total_tokens === v[0] + v[1])) return v;
}

/** Resolve only observed compression boundaries within the physical rollout. */
export function codexRequestReader(file: string, pricing: Map<string, UnitPricing>) {
  type Request = { key: string; at: number; model?: string; usage: number[]; sessionId: string; cwd: string };
  let anchor: number[] | undefined;
  let pending: Request | undefined;
  let marked = false;
  let competing = false;
  const awaitingContinuation: Request[] = [];
  const readings: IndependentUsage[] = [];
  const discard = () => { pending = undefined; marked = false; competing = false; };
  const report = (request: Request, reason: IndependentUsage['reason']) => {
    readings.push({ source: 'codex', key: request.key, kind: 'context-compaction',
      timestampMs: request.at,
      reportedTokens: request.usage[0] + request.usage[1] + request.usage[3], reason });
  };
  const resolve = (request: Request) => {
    const { key, model, usage, cwd, at, sessionId } = request;
    if (usage[3] !== 0) {
      report(request, 'REQUEST_COVERAGE_AMBIGUOUS');
      return;
    }
    if (typeof model !== 'string' || !model.trim() || model === 'unknown') {
      report(request, 'REQUEST_MODEL_UNVERIFIED');
      return;
    }
    const [input, output, cacheReadTokens, cacheCreationTokens, reasoningTokens] = usage;
    const event = usageEvent({ sourceId: 'codex', sourceLabel: 'Codex CLI', sessionId, cwd, sourceFile: file,
      modelName: model, timestampMs: at, inputTokens: input - cacheReadTokens,
      outputTokens: output - reasoningTokens, cacheReadTokens, cacheCreationTokens, reasoningTokens }, pricing);
    readings.push({ source: 'codex', key, kind: 'context-compaction', timestampMs: at, event, reportedTokens: input + output + cacheCreationTokens });
  };
  return {
    readings,
    read(row: CodexRequestRow, sessionId: string, cwd: string) {
      const payload = row.payload;
      if (row.type === 'token_usage_record') {
        if (marked && pending) { report(pending, 'REQUEST_COVERAGE_AMBIGUOUS'); discard(); anchor = undefined; }
        if (pending) competing = true;
        const at = Date.parse(row.timestamp ?? ''), usage = vector(payload?.usage);
        if (!usage || !payload?.response_id || payload.thread_id !== sessionId || !Number.isSafeInteger(at) || at <= 0) {
          competing = true;
          return;
        }
        pending = { key: hash(['codex-request/1', sessionId, payload.response_id]), at,
          model: payload.model, usage, sessionId, cwd };
      } else if (row.type === 'compacted' || row.type === 'response_item' && payload?.type === 'compaction') {
        if (pending) marked = true;
      } else if (row.type === 'event_msg' && payload?.type === 'token_count' && payload.info?.total_token_usage) {
        const after = vector(payload.info.total_token_usage);
        const at = Date.parse(row.timestamp ?? '');
        const comparable = !competing && pending && at >= pending.at && anchor && after;
        const unchanged = comparable && hash(anchor) === hash(after);
        const included = comparable && hash(after.map((n, i) => n - anchor![i])) === hash(pending?.usage);
        if (included || (!unchanged && !marked)) {
          for (const request of awaitingContinuation.splice(0)) {
            if (included) resolve(request);
            else report(request, 'REQUEST_COVERAGE_AMBIGUOUS');
          }
        }
        if (marked && pending) {
          if (unchanged) awaitingContinuation.push(pending);
          else if (included) readings.push({ source:'codex', key:pending.key, kind:'context-compaction',
            timestampMs: pending.at,
            reportedTokens:pending.usage[0]+pending.usage[1]+pending.usage[3], covered:true });
          else report(pending, 'REQUEST_COVERAGE_AMBIGUOUS');
        }
        anchor = Number.isSafeInteger(at) ? after : undefined;
        discard();
      } else if (row.type === 'event_msg' && ['task_started', 'task_complete', 'turn_aborted'].includes(payload?.type ?? '')) {
        if (marked && pending) report(pending, 'REQUEST_COVERAGE_AMBIGUOUS');
        discard();
      }
    },
    finish() {
      if (marked && pending) report(pending, 'REQUEST_COVERAGE_AMBIGUOUS');
      for (const request of awaitingContinuation) report(request, 'REQUEST_COVERAGE_AMBIGUOUS');
    },
  };
}
