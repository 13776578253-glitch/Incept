import { readFileSync } from 'node:fs';
import { hash } from '../imports/identity';
import type { UnitPricing } from '../types';
import { applyCommandCodeQuota } from '../pricing-schedule';
import { usageEvent } from './common';
import type { IndependentUsage } from './independent-usage';

export const COMMANDCODE_REQUEST_SUFFIX = '.subagent-usage.jsonl';
export const COMMANDCODE_REQUEST_FORMAT = 'commandcode-subagent-usage/1';
type ToolPart = { type?: string; id?: string; name?: string; input?: { agent_id?: string; model?: string };
  tool_use_id?: string; text?: string; content?: string | { type?: string; text?: string }[] };
type MessageMeta = { source?: string; isAutomated?: boolean; isMeta?: boolean };
type LineContext = { model?: string; timestampMs?: number };
const trailer = /<usage>total_tokens: (\d+)\r?\ntool_uses: \d+\r?\nturns: \d+\r?\nduration_ms: \d+<\/usage>\s*$/;

function cleanModel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed !== 'unknown' ? trimmed : undefined;
}

export function commandCodeReportedUsage(sessionId: string) {
  const launches = new Map<string, string>();
  const launchModels = new Map<string, string>();
  const background = new Map<string, string>();
  const readings: IndependentUsage[] = [];
  let lastKnownModel: string | undefined;
  const record = (launch: string, text: string, timestampMs?: number) => {
    const reportedTokens = Number(trailer.exec(text)?.[1]);
    if (Number.isSafeInteger(reportedTokens) && reportedTokens > 0) {
      const modelName = launchModels.get(launch) ?? lastKnownModel;
      readings.push({
        source: 'commandcode',
        key: hash(['commandcode-report/1', sessionId, launch]),
        kind: 'subagent',
        reportedTokens,
        ...(typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 0 ? { timestampMs } : {}),
        ...(modelName ? { modelName } : {}),
        reason: 'SUBAGENT_USAGE_UNSTRUCTURED',
      });
    }
  };
  return {
    readings,
    read(content: ToolPart[] | undefined, meta?: MessageMeta, context?: LineContext) {
      const lineModel = cleanModel(context?.model);
      if (lineModel) lastKnownModel = lineModel;
      if (!Array.isArray(content)) return;
      const ts = context?.timestampMs;
      if (meta?.isAutomated && meta.isMeta && typeof meta.source === 'string' && meta.source.startsWith('background-agent:')) {
        const launch = background.get(meta.source.slice('background-agent:'.length));
        if (launch) record(launch, content.filter(part => part.type === 'text').map(part => part.text).join('\n'), ts);
      }
      for (const part of content) {
        if (part.type === 'tool_use' && part.id) {
          if (part.name === 'agent') {
            launches.set(part.id, part.id);
            const inferred = cleanModel(part.input?.model) ?? lineModel ?? lastKnownModel;
            if (inferred) launchModels.set(part.id, inferred);
          }
          if (part.name === 'agent_output' && part.input?.agent_id) {
            const launch = background.get(part.input.agent_id);
            if (launch) launches.set(part.id, launch);
          }
        }
        if (part.type !== 'tool_result' || !part.tool_use_id) continue;
        const launch = launches.get(part.tool_use_id);
        if (!launch) continue;
        const text = typeof part.content === 'string' ? part.content
          : Array.isArray(part.content) ? part.content.filter(block => block.type === 'text').map(block => block.text).join('\n') : '';
        const backgroundId = /^(?:Background agent launched\.|The user moved this agent to the background\. It is still running\.)\r?\nagent_id: ([\w-]+)\r?\n/.exec(text)?.[1];
        if (backgroundId && launch === part.tool_use_id) background.set(backgroundId, launch);
        record(launch, text, ts);
      }
    },
    finalize() {
      if (!lastKnownModel) return;
      for (const reading of readings) {
        if (!reading.modelName) reading.modelName = lastKnownModel;
      }
    },
  };
}

/** Read a journal produced by a client integration at the completed request boundary. */
export function commandCodeRequestJournal(file: string, sessionId: string, pricing: Map<string, UnitPricing>,
  project: { projectKey: string; projectName: string; workspacePath: string }) {
  const [header, ...lines] = readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim());
  const meta = JSON.parse(header ?? 'null');
  if (meta?.format !== COMMANDCODE_REQUEST_FORMAT || meta.sessionId !== sessionId) throw Error('INVALID_REQUEST_JOURNAL_HEADER');
  const readings: IndependentUsage[] = [];
  const completed = new Map<string, { launchId: string; requested: number }>();
  const runs = new Map<string, { launchId: string; requests: Map<string, { signature: string; reportedTokens: number }> }>();
  for (const line of lines) {
    const row = JSON.parse(line);
    const { launchId, runId, requestId, model, timestampMs, tokens } = row;
    if (row.type === 'run-end') {
      if (![launchId, runId].every(value => typeof value === 'string' && value.trim())
        || !Number.isSafeInteger(row.requestCount) || row.requestCount < 1) throw Error('INVALID_REQUEST_JOURNAL_ENTRY');
      const prior = completed.get(runId);
      if (prior && (prior.launchId !== launchId || prior.requested !== row.requestCount)) throw Error('INVALID_REQUEST_JOURNAL_ENTRY');
      completed.set(runId, { launchId, requested: row.requestCount });
      continue;
    }
    if (row.type !== 'request' || ![launchId, runId, requestId, model].every(value => typeof value === 'string' && value.trim())
      || !Number.isSafeInteger(timestampMs) || timestampMs <= 0 || model === 'unknown' || !tokens) throw Error('INVALID_REQUEST_JOURNAL_ENTRY');
    const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, reasoningTokens } = tokens;
    const buckets = [inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, reasoningTokens];
    const total = buckets.reduce((n, value) => n + value, 0);
    if (!buckets.every(value => Number.isSafeInteger(value) && value >= 0) || !Number.isSafeInteger(total) || total <= 0) {
      throw Error('INVALID_REQUEST_JOURNAL_COUNTER');
    }
    const event = applyCommandCodeQuota({ ...usageEvent({ sourceId: 'commandcode', sourceLabel: 'CommandCode', sessionId,
      modelName: model, timestampMs, sourceFile: file, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, reasoningTokens }, pricing), ...project });
    const key = hash(['commandcode-request/1', sessionId, runId, requestId]);
    const run = runs.get(runId) ?? { launchId, requests: new Map() };
    if (run.launchId !== launchId) throw Error('INVALID_REQUEST_JOURNAL_ENTRY');
    const signature = hash([model, timestampMs, buckets]);
    const prior = run.requests.get(key);
    if (prior && prior.signature !== signature) throw Error('REQUEST_EVIDENCE_CONFLICT');
    run.requests.set(key, { signature, reportedTokens: total - cacheCreationTokens });
    runs.set(runId, run);
    readings.push({ source: 'commandcode', key, kind: 'subagent', timestampMs, reportedTokens: total, event });
  }
  const evidencedReports = new Map<string, number>();
  for (const [runId, end] of completed) {
    const run = runs.get(runId);
    if (run?.launchId !== end.launchId || run.requests.size !== end.requested) continue;
    const key = hash(['commandcode-report/1', sessionId, end.launchId]);
    const tokens = [...run.requests.values()].reduce((n, request) => n + request.reportedTokens, 0);
    evidencedReports.set(key, (evidencedReports.get(key) ?? 0) + tokens);
  }
  return { readings, evidencedReports };
}
