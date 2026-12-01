import 'server-only';
import { readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { generation, step } from '../../adapters/local/collectors/antigravity/metadata';
import { kimiCodeSessions } from '../../adapters/local/collectors/kimi-code';
import { decodeHarnessZstd } from '../../adapters/local/collectors/harness-zstd';
import { walkFiles } from '../../adapters/local/files';
import { hash } from '../../adapters/local/imports/identity';
import { openSqliteReadOnly } from '../../adapters/local/sqlite';
import { resolveModelIdentity } from '../../domain/model-registry';
import type { PerformanceObservation } from '../types';

function model(name: string) {
  const identity = resolveModelIdentity(name);
  return { modelId: identity.canonicalModelId, modelName: name };
}

function antigravity(file: string): PerformanceObservation[] {
  const result: PerformanceObservation[] = [];
  const files = [file];
  const seen = new Set<string>();
  for (const file of files) {
    const db = openSqliteReadOnly(file);
    if (!db) throw new Error('Source database unavailable');
    try {
      const steps = new Map(db.prepare('SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL').all()
        .map(row => [Number(row.idx), step(Number(row.idx), row.metadata as Uint8Array)]));
      for (const entry of db.prepare('SELECT idx, data FROM gen_metadata WHERE data IS NOT NULL').all()) {
        const row = generation(Number(entry.idx), entry.data as Uint8Array);
        const linked = row.steps.map(index => steps.get(index)).find(Boolean);
        const atMs = linked?.timestampMs ?? row.timestampMs;
        const name = row.modelName ?? linked?.modelName;
        const primary = row.events.find(event => event.key.endsWith(':usage:0'));
        const identity = primary?.usage.identities[0];
        if (!row.ttftMs || !atMs || !name || !identity) continue;
        const key = hash(['antigravity', basename(file, '.db'), identity]);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ key, source: 'antigravity', ...model(name), atMs, attribution: 'source-step', clock: 'source-reported',
          ttft: { definition: 'antigravity_source_first_output', value: row.ttftMs } });
      }
    } finally { db.close(); }
  }
  return result;
}

type WireRow = { type?: string; time?: number; model?: string; usageScope?: string; usage?: Record<string, number>;
  event?: { type?: string; uuid?: string; turnId?: string; finishReason?: string; usage?: Record<string, number>;
    llmServerFirstTokenMs?: number; llmStreamDurationMs?: number } };

function kimi(session: ReturnType<typeof kimiCodeSessions>[number], wire: ReturnType<typeof kimiCodeSessions>[number]['wires'][number]): PerformanceObservation[] {
  const result: PerformanceObservation[] = [];
  const seen = new Set<string>();
  {
    {
      const raw = readFileSync(wire.path, 'utf8');
      const lines = raw.split('\n');
      if (!raw.endsWith('\n')) lines.pop();
      const rows = lines.filter(line => line.trim()).map(line => JSON.parse(line) as WireRow);
      const fork = rows.reduce((last, row, index) => row.type === 'forked' ? index : last, -1);
      const state = JSON.parse(readFileSync(session.state, 'utf8')) as { id?: string; forkedFrom?: string };
      if (state.id !== session.sessionId || (state.forkedFrom && wire.agentId === 'main' && fork < 0)) throw new Error('Kimi session identity incomplete');
      const active = rows.slice(fork + 1);
      const signature = (usage?: Record<string, number>) => JSON.stringify([
        usage?.inputOther ?? 0, usage?.output ?? 0, usage?.inputCacheRead ?? 0, usage?.inputCacheCreation ?? 0,
      ]);
      const uses = new Map<string, WireRow[]>();
      for (const row of active) if (row.type === 'usage.record' && row.usageScope === 'turn' && row.model && row.usage) {
        const key = signature(row.usage), matching = uses.get(key) ?? [];
        matching.push(row); uses.set(key, matching);
      }
      const steps = active.filter(row => row.type === 'context.append_loop_event' && row.event?.type === 'step.end');
      const counts = new Map<string, number>();
      for (const row of steps) {
        const key = signature(row.event?.usage);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const row of steps) {
        const event = row.event!, signatureKey = signature(event.usage), candidates = uses.get(signatureKey);
        if (!event.uuid || counts.get(signatureKey) !== 1 || candidates?.length !== 1) continue;
        if (!['end_turn', 'tool_use'].includes(event.finishReason ?? '')) continue;
        const first = event.llmServerFirstTokenMs, stream = event.llmStreamDurationMs, output = event.usage?.output;
        const atMs = candidates[0].time ?? row.time;
        if (!atMs || !Number.isFinite(atMs) || !first || first <= 0 || !Number.isFinite(first)) continue;
        const rawName = candidates[0].model!;
        const name = rawName.replace(/^kimi-code\/(k3\.1-pro(?:-highspeed)?)$/i, 'kimi-$1');
        const key = hash(['kimi-code', session.sessionId, wire.agentId, event.uuid]);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ key, source: 'kimiCode', ...model(name), atMs, attribution: 'source-step',
          clock: 'client-monotonic', outputScope: 'source-output-unspecified',
          ...(name.toLowerCase().endsWith('-highspeed') ? { tier: 'highspeed' } : {}),
          ttft: { definition: 'kimi_client_send_first_part', value: first },
          ...(stream && stream > 0 && Number.isFinite(stream) && output && output > 0
            ? { tps: { definition: 'kimi_send_to_decode_end_effective', value: output * 1000 / (first + stream) } } : {}) });
      }
    }
  }
  return result;
}

function zcode(home: string): PerformanceObservation[] {
  const db = openSqliteReadOnly(join(home, '.zcode', 'cli', 'db', 'db.sqlite'));
  if (!db) return [];
  const result: PerformanceObservation[] = [];
  try {
    for (const row of db.prepare("SELECT * FROM model_usage WHERE status = 'completed'").all()) {
      const start = Number(row.started_at), end = Number(row.completed_at), duration = Number(row.duration_ms);
      const output = Number(row.output_tokens), first = Number(row.first_token_at), firstMs = Number(row.time_to_first_token_ms);
      if (!Number.isFinite(start) || start <= 0 || !Number.isFinite(end) || end <= start
        || !Number.isFinite(duration) || Math.abs(end - start - duration) > 1 || !row.logical_request_id
        || row.attempt_index === null || row.attempt_index === undefined || !row.model_id) continue;
      const validFirst = firstMs > 0 && first >= start && first < end && Math.abs(first - start - firstMs) <= 1;
      result.push({ key: hash(['zcode', String(row.logical_request_id), String(row.attempt_index)]),
        source: 'zcode', ...model(String(row.model_id)), atMs: start, attribution: 'attempt-start',
        clock: 'client-wall', outputScope: 'source-output-unspecified',
        ...(row.provider_id ? { provider: String(row.provider_id).replaceAll(':', '/') } : {}),
        ...(row.variant ? { effort: String(row.variant) } : {}),
        ...(validFirst ? { ttft: { definition: 'zcode_native_first_token', value: firstMs } } : {}),
        ...(Number.isFinite(output) && output > 0 ? { tps: { definition: 'zcode_attempt_effective', value: output * 1000 / duration } } : {}) });
    }
  } finally { db.close(); }
  return result;
}

function deepseek(file: string): PerformanceObservation[] {
  const result: PerformanceObservation[] = [];
  const seen = new Set<string>();
  const files = [file];
  for (const file of files) {
    try {
      const bytes = readFileSync(file);
      const decoded = file.endsWith('.zstd') ? decodeHarnessZstd(bytes) : { text: bytes.toString('utf8') };
      if ('error' in decoded && decoded.error) throw new Error('Compressed stream incomplete');
      const rows = decoded.text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
      const seed = rows.findIndex(row => row.type === 'session/end-seed');
      const header = rows.find(row => row.type === 'session');
      if (seed < 0 && header?.parentSession) continue;
      const active = rows.slice(seed + 1);
      const starts = new Map<string, number>(), retries = new Set<string>();
      for (const row of active) {
        const data = row.data ?? {}, key = JSON.stringify([data.turn, data.step]);
        if (data.turn == null || data.step == null) continue;
        if (row.type === 'step/start' && Number.isFinite(row.time)) starts.set(key, row.time);
        if (row.type === 'llm/retry' || row.type === 'assistant/attempt') retries.add(key);
      }
      for (const row of active) {
        if (row.type !== 'assistant/message') continue;
        const data = row.data ?? {}, stepKey = JSON.stringify([data.turn, data.step]);
        const start = starts.get(stepKey), message = data.message ?? {}, source = message.source ?? {};
        if (!start || retries.has(stepKey) || !message.id || !Array.isArray(data.stream)) continue;
        const first = data.stream.flatMap((part: { type?: string; time?: number; time0?: number }) => {
          if (!['text-chunks', 'reasoning-chunks', 'tool-call-chunks'].includes(part.type ?? '')) return [];
          const value = part.time0 ?? part.time;
          return typeof value === 'number' && Number.isFinite(value) ? [value] : [];
        }).reduce((lowest: number, value: number) => Math.min(lowest, value), Infinity);
        const name = source.replayState?.response?.responseModel ?? source.model;
        if (typeof name !== 'string' || !Number.isFinite(first) || first <= start) continue;
        const key = hash(['deepseekHarness', String(message.id)]);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ key, source: 'deepseekHarness', ...model(name), atMs: start, attribution: 'source-step',
          clock: 'client-wall', ...(typeof source.provider === 'string' ? { provider: source.provider } : {}),
          ttft: { definition: 'deepseek_step_first_content', value: first - start } });
      }
    } catch (error) { throw error; }
  }
  return result;
}

const cache = new Map<string, { signature: string; observations: PerformanceObservation[] }>();
const maxCachedFiles = 2048;

function fingerprint(file: string): string {
  try {
    const stat = statSync(file);
    return JSON.stringify([file, stat.size, stat.mtimeMs, stat.ctimeMs]);
  } catch {
    return JSON.stringify([file, null]);
  }
}

/** Cache complete file reads. Changed or unavailable files are retried independently. */
function cached(source: string, files: string[], collect: () => PerformanceObservation[]) {
  const key = JSON.stringify([source, files[0]]);
  const signature = files.map(fingerprint).join('\\n');
  const previous = cache.get(key);
  if (previous?.signature === signature) {
    cache.delete(key);
    cache.set(key, previous);
    return previous.observations;
  }
  try {
    const observations = collect();
    if (observations.length && signature === files.map(fingerprint).join('\\n')) {
      cache.delete(key);
      cache.set(key, { signature, observations });
      while (cache.size > maxCachedFiles) cache.delete(cache.keys().next().value!);
    }
    return observations;
  } catch {
    // Preserve an already published local sample while retrying an unreadable source.
    return previous?.observations ?? [];
  }
}

export function collectLocalPerformance(home: string): PerformanceObservation[] {
  const agFiles = ['antigravity', 'antigravity-cli', 'antigravity-ide'].flatMap(folder =>
    walkFiles(join(home, '.gemini', folder, 'conversations'), file => file.endsWith('.db'))).sort();
  const sessions = kimiCodeSessions(home);
  const zcodeFile = join(home, '.zcode', 'cli', 'db', 'db.sqlite');
  const deepseekFiles = walkFiles(join(home, '.dsh', 'sessions'), file => /session\.v4\.jsonl(?:\.zstd)?$/.test(file)).sort();
  const observations = [
    ...agFiles.flatMap(file => cached('antigravity', [file, file + '-wal'], () => antigravity(file))),
    ...sessions.flatMap(session => session.wires.flatMap(wire =>
      cached('kimiCode', [wire.path, session.state], () => kimi(session, wire)))),
    ...cached('zcode', [zcodeFile, zcodeFile + '-wal'], () => zcode(home)),
    ...deepseekFiles.flatMap(file => cached('deepseekHarness', [file], () => deepseek(file))),
  ];
  const unique = new Map<string, PerformanceObservation>();
  for (const observation of observations) if (!unique.has(observation.key)) unique.set(observation.key, observation);
  return [...unique.values()];
}
