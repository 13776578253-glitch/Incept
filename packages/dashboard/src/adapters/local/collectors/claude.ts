import 'server-only';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { RawUsageEvent, UnitPricing } from '../types';
import { walkFiles } from '../files';
import { emptyCollection, fileUpdatedAt, markCovered, usageEvent } from './common';
import { hash } from '../imports/identity';

export function collectClaudeEvents(home: string, pricing: Map<string, UnitPricing>) {
  const result = emptyCollection(), requests = new Map<string, RawUsageEvent>();
  const blocked = new Set<string>();
  for (const file of walkFiles(join(home, '.claude', 'projects'), path => path.endsWith('.jsonl'),
    () => result.errors.push('Unreadable Claude Code projects directory'))) {
    result.latestMtimeMs = Math.max(result.latestMtimeMs, fileUpdatedAt(file));
    let reason: string | undefined;
    const sessions = new Set<string>(), fileEvents = new Map<string, RawUsageEvent>();
    try {
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (typeof row?.sessionId === 'string' && row.sessionId.trim()) sessions.add(row.sessionId);
          if (row.type !== 'assistant' || !row.message?.usage) continue;
          const msg = row.message, tokens = msg.usage, sessionId = row.sessionId || basename(file, '.jsonl');
          const timestampMs = Date.parse(row.timestamp);
          sessions.add(sessionId);
          if (typeof msg.model !== 'string' || !msg.model.trim()) { reason ??= 'USAGE_MODEL_MISSING'; continue; }
          if (!Number.isFinite(timestampMs) || timestampMs <= 0) { reason ??= 'USAGE_TIMESTAMP_MISSING'; continue; }
          const counters = [tokens.input_tokens, tokens.output_tokens, tokens.cache_read_input_tokens, tokens.cache_creation_input_tokens];
          if (!counters.every(value => value === undefined || Number.isSafeInteger(value) && value >= 0)) {
            reason ??= 'USAGE_COUNTER_INVALID';
            continue;
          }
          const event = usageEvent({ sourceId: 'claudeCode', sourceLabel: 'Claude Code', sourceFile: file,
            sessionId, modelName: msg.model, timestampMs, cwd: row.cwd, recordedCost: row.costUSD,
            inputTokens: Number(tokens.input_tokens ?? 0), outputTokens: Number(tokens.output_tokens ?? 0),
            cacheReadTokens: Number(tokens.cache_read_input_tokens ?? 0), cacheCreationTokens: Number(tokens.cache_creation_input_tokens ?? 0) }, pricing);
          const key = sessionId + ':' + (msg.id ? [row.requestId ?? '', msg.id].join(':') : basename(file) + ':' + index);
          if (msg.id) event.eventId = hash(['claudeCode', sessionId, row.requestId ?? '', msg.id]);
          const previous = fileEvents.get(key);
          if (!previous || event.inputTokens + event.outputTokens + event.cacheReadTokens + event.cacheCreationTokens
            >= previous.inputTokens + previous.outputTokens + previous.cacheReadTokens + previous.cacheCreationTokens) fileEvents.set(key, event);
        } catch { reason ??= 'MALFORMED_RECORD'; }
      }
    } catch { reason = 'SESSION_READ_FAILED'; }
    const sessionIds = sessions.size ? [...sessions] : [basename(file, '.jsonl')];
    markCovered(result, 'claudeCode', file, sessionIds);
    if (reason) {
      for (const id of sessionIds) blocked.add(id);
      result.sessionReadIssues.push({ source: 'claudeCode', sessionIds, sourceFiles: [file], reason });
    } else for (const [key, event] of fileEvents) {
        const existing = requests.get(key);
        if (!existing || event.inputTokens + event.outputTokens + event.cacheReadTokens + event.cacheCreationTokens
          >= existing.inputTokens + existing.outputTokens + existing.cacheReadTokens + existing.cacheCreationTokens) requests.set(key, event);
    }
  }
  result.events = [...requests.values()].filter(event => !blocked.has(event.sessionId));
  return result;
}
