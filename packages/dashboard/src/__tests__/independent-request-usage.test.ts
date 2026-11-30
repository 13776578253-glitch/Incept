import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureHome, buildCandidate } from '../agent/capture';
import { hash } from '../adapters/local/imports/identity';
import { CompatibleSyncService } from '../adapters/local/imports/sync/legacy';
import { syncOriginId, syncScopeId } from '../adapters/local/imports/sync/contract';
import { resolveScope } from '../sync/admission';
import { INDEPENDENT_REQUEST_STREAM, type SyncScope } from '../domain/sync';
import type { TransferSource } from '../domain';

const at = Date.parse('2026-11-29T23:00:00+08:00');
const deviceId = '00000000-0000-4000-8000-000000000001';
const actor = { role: 'device', deviceId } as const;
let root: string, home: string;

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'incept-independent-')); home = join(root, 'home'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, value: object | object[]) {
  const out = join(home, path);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Array.isArray(value) ? value.map(row => JSON.stringify(row)).join('\n') + '\n' : JSON.stringify(value));
}
const scan = (source: TransferSource, suffix = '1', independentRequests = true) =>
  captureHome(home, join(root, 'snapshot-' + suffix), [source], [], { independentRequests });
const count = (input: number, output: number) =>
  ({ input_tokens: input, output_tokens: output, total_tokens: input + output });
const row = (offset: number, type: string, payload: object = {}) =>
  ({ timestamp: new Date(at + offset).toISOString(), type, payload });
const counter = (offset: number, input: number, output: number, lastInput: number, lastOutput: number) =>
  row(offset, 'event_msg', { type: 'token_count', info: {
    total_token_usage: count(input, output), last_token_usage: count(lastInput, lastOutput),
  } });
const request = (offset: number, response_id: string, input: number, output: number, model?: string) =>
  row(offset, 'token_usage_record', { thread_id: 'thread', response_id, usage: count(input, output), model });

function codex(model: string | undefined, alreadyCounted = false, continued = true) {
  write('.codex/sessions/rollout.jsonl', [
    row(0, 'session_meta', { id: 'thread' }),
    row(1, 'turn_context', { model: 'ordinary-model' }),
    counter(2, 20, 2, 20, 2),
    request(3, 'compact-1', 10, 3, model),
    row(4, 'compacted'),
    counter(5, alreadyCounted ? 30 : 20, alreadyCounted ? 5 : 2, 10, 3),
    ...(continued ? [request(6, 'ordinary-1', 30, 4), counter(7, alreadyCounted ? 60 : 50, alreadyCounted ? 9 : 6, 30, 4)] : []),
  ]);
}

describe('independent usage evidence', () => {
  it('submits only proven Codex compaction in a separate scope, preserving normal rows and retry identity', async () => {
    codex('actual-compaction-model');
    const old = await scan('codex', 'old', false);
    const fresh = await scan('codex');
    const standard = fresh.captures.find(c => !c.stream)!;
    const extra = fresh.captures.find(c => c.stream)!;
    expect(standard.records).toEqual(old.captures[0].records);
    expect(extra.records).toHaveLength(1);
    expect(extra.records[0]).toMatchObject({ requestKind: 'context-compaction', event: {
      sessionId: 'thread', modelName: 'actual-compaction-model', inputTokens: 10, outputTokens: 3,
    } });
    expect(extra.records[0].cumulative).toBeUndefined();
    const prospective = await captureHome(home, join(root, 'prospective'), ['codex'], [],
      { independentRequests:true, independentRequestsAfterMs:at+4 });
    expect(prospective.captures.filter(c=>c.stream)).toEqual([]);
    expect(prospective.observedIndependentRequests).toBe(1);
    const service = new CompatibleSyncService(join(root, 'ledger.db'));
    try {
      const commit = (capture: typeof standard, suffix: string, parent?: ReturnType<typeof buildCandidate>) => {
        const binding = resolveScope(service, capture, actor);
        const c = buildCandidate(capture, binding.scope, parent, 'audit-batch-' + suffix);
        service.begin(c.header, actor);
        service.stage(deviceId, c.header.batchId, 0, c.records, actor);
        return { candidate: c, receipt: service.commit(deviceId, c.header.batchId, actor) };
      };
      const base = commit(standard, 'base');
      const independent = commit(extra, 'extra');
      expect(independent.receipt.status).toBe('committed');
      expect(base.receipt.status).toBe('committed');
      expect([...service.current(syncScopeId(base.candidate.header.manifest.scope))]).toEqual(standard.records);
      expect([...service.current(syncScopeId(independent.candidate.header.manifest.scope))]).toEqual(extra.records);
      const replay = commit(extra, 'replay', independent.candidate);
      expect(replay.receipt.outcome).toBe('unchanged');
      expect(replay.receipt.dataRevision).toBe(independent.receipt.dataRevision);
      expect(() => resolveScope(service, extra, { ...actor, deviceId: 'second-device' })).toThrow('ORIGIN_OWNERSHIP_CONFLICT');
      const duplicate = { ...extra, records: [
        { ...extra.records[0], event: standard.records[0].event, envelopeHash: standard.records[0].envelopeHash,
          nativeKey: { source: 'codex' as const, keyHash: hash(standard.records[0].event.eventId) } },
        ...extra.records,
      ] };
      const conflict = commit(duplicate, 'overlap', replay.candidate);
      expect(conflict.receipt).toMatchObject({ status: 'review-required', code: 'REQUEST_COVERAGE_AMBIGUOUS' });
    } finally { service.close(); }
  });

  it('keeps unknown-model, unconfirmed and already counted compression out of the independent stream', async () => {
    codex(undefined);
    const unverified = await scan('codex', 'model');
    expect(unverified.captures.filter(c => c.stream)).toEqual([]);
    expect(unverified.requestUsageGaps).toEqual([{ source: 'codex', reason: 'REQUEST_MODEL_UNVERIFIED', records: 1, reportedTokens: 13 }]);
    codex('actual', false, false);
    const unconfirmed = await scan('codex', 'gate');
    expect(unconfirmed.captures.filter(c => c.stream)).toEqual([]);
    expect(unconfirmed.requestUsageGaps?.[0]?.reason).toBe('REQUEST_COVERAGE_AMBIGUOUS');
    codex('actual', true);
    const included = await scan('codex', 'included');
    expect(included.captures.filter(c => c.stream)).toEqual([]);
    expect(included.requestUsageGaps).toEqual([]);
  });

  it('reconciles CommandCode background results by launch, and accepts explicitly metered requests', async () => {
    const trailer = '<usage>total_tokens: 13\ntool_uses: 1\nturns: 1\nduration_ms: 90</usage>';
    const launch = (id: string, name: string, agent_id?: string) =>
      ({ id, timestamp: at, message: { content: [{ type: 'tool_use', id, name, input: { agent_id } }] } });
    const result = (id: string, text: string) =>
      ({ id: 'result-' + id, timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } });
    write('.commandcode/projects/project/session.jsonl', [
      launch('launch', 'agent'), result('launch', 'Background agent launched.\nagent_id: child\nworking'),
      launch('read-1', 'agent_output', 'child'), result('read-1', trailer),
      launch('read-2', 'agent_output', 'child'), result('read-2', trailer), result('unlinked', trailer),
      { id: 'main', timestamp: at + 1, model: 'parent-model', usage: { inputTokens: 14, outputTokens: 2 } },
    ]);
    const reported = await scan('commandcode', 'reported');
    expect(reported.requestUsageGaps).toEqual([{ source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 1, reportedTokens: 13 }]);
    expect(reported.reportedUsageBuckets).toEqual([{
      source: 'commandcode',
      date: '2026-11-29',
      hour: 23,
      model: 'parent-model',
      records: 1,
      reportedTokens: 13,
    }]);
    expect(reported.captures).toHaveLength(1);
    const child = { type: 'request', launchId: 'launch', runId: 'child', requestId: 'attempt-1',
      timestampMs: at + 2, model: 'actual-child', tokens: { inputTokens: 8, outputTokens: 3, cacheReadTokens: 2, cacheCreationTokens: 0, reasoningTokens: 0 } };
    write('.commandcode/projects/project/session.subagent-usage.jsonl', [
      { format: 'commandcode-subagent-usage/1', sessionId: 'cc-session' }, child, child,
      { type: 'run-end', launchId: 'launch', runId: 'child', requestCount: 1 },
    ]);
    const metered = await scan('commandcode', 'metered');
    expect(metered.requestUsageGaps).toEqual([]);
    expect(metered.reportedUsageBuckets).toEqual([]);
    expect(metered.captures.find(c => c.stream)?.records).toHaveLength(1);
    expect(metered.captures.find(c => c.stream)?.records[0].event.modelName).toBe('actual-child');
    expect(metered.captures.find(c => !c.stream)?.records).toEqual(reported.captures[0].records);
    const scope: SyncScope = { deviceId, source:'commandcode', sessionId:'cc-session', stream:INDEPENDENT_REQUEST_STREAM, originId:'' };
    expect(syncOriginId(scope)).not.toBe(syncOriginId({ ...scope, stream:undefined }));
  });

  it('scopes informational requestUsageGaps to the 30-day window while preserving historical reportedUsageBuckets and conflicts', async () => {
    const thirtyOneDaysMs = 31 * 24 * 60 * 60 * 1000;
    const oldAt = at - thirtyOneDaysMs;
    const cutoff = at - 30 * 24 * 60 * 60 * 1000;

    // Stale Codex compaction (>30d) + recent Codex compaction (<30d)
    const oldRow = (offset: number, type: string, payload: object = {}) =>
      ({ timestamp: new Date(oldAt + offset).toISOString(), type, payload });
    write('.codex/sessions/stale.jsonl', [
      oldRow(0, 'session_meta', { id: 'stale-thread' }),
      oldRow(1, 'turn_context', { model: 'ordinary-model' }),
      oldRow(2, 'event_msg', { type: 'token_count', info: { total_token_usage: count(20, 2), last_token_usage: count(20, 2) } }),
      oldRow(3, 'token_usage_record', { thread_id: 'stale-thread', response_id: 'stale-compact', usage: count(100, 10) }),
      oldRow(4, 'compacted'),
      oldRow(5, 'event_msg', { type: 'token_count', info: { total_token_usage: count(20, 2), last_token_usage: count(100, 10) } }),
      oldRow(6, 'token_usage_record', { thread_id: 'stale-thread', response_id: 'stale-next', usage: count(30, 4) }),
      oldRow(7, 'event_msg', { type: 'token_count', info: { total_token_usage: count(50, 6), last_token_usage: count(30, 4) } }),
    ]);
    codex(undefined);
    const codexFiltered = await captureHome(home, join(root, 'codex-30d'), ['codex'], [], {
      independentRequests: true,
      requestUsageGapAfterMs: cutoff,
    });
    expect(codexFiltered.requestUsageGaps).toEqual([
      { source: 'codex', reason: 'REQUEST_MODEL_UNVERIFIED', records: 1, reportedTokens: 13 },
    ]);

    // Stale CommandCode subagent (>30d) + recent CommandCode subagent (<30d) + malformed journal conflict
    const trailer = (tokens: number) => `<usage>total_tokens: ${tokens}\ntool_uses: 1\nturns: 1\nduration_ms: 90</usage>`;
    write('.commandcode/projects/project/old-session.jsonl', [
      { id: 'old-launch', timestamp: oldAt, model: 'deepseek/deepseek-v4.1-flash', message: { content: [{ type: 'tool_use', id: 'old-launch', name: 'agent', input: {} }] } },
      { id: 'old-result', timestamp: oldAt + 1, message: { content: [{ type: 'tool_result', tool_use_id: 'old-launch', content: [{ type: 'text', text: trailer(500) }] }] } },
      { id: 'old-main', timestamp: oldAt + 2, model: 'deepseek/deepseek-v4.1-flash', usage: { inputTokens: 10, outputTokens: 2 } },
    ]);
    write('.commandcode/projects/project/recent-session.jsonl', [
      { id: 'new-launch', timestamp: at, model: 'deepseek/deepseek-v4.1-flash', message: { content: [{ type: 'tool_use', id: 'new-launch', name: 'agent', input: {} }] } },
      { id: 'new-result', timestamp: at + 1, message: { content: [{ type: 'tool_result', tool_use_id: 'new-launch', content: [{ type: 'text', text: trailer(75) }] }] } },
      { id: 'new-main', timestamp: at + 2, model: 'deepseek/deepseek-v4.1-flash', usage: { inputTokens: 10, outputTokens: 2 } },
    ]);
    write('.commandcode/projects/project/old-session.subagent-usage.jsonl', [{ format: 'wrong-format', sessionId: 'bad' }]);

    const ccFiltered = await captureHome(home, join(root, 'cc-30d'), ['commandcode'], [], {
      independentRequests: true,
      requestUsageGapAfterMs: cutoff,
    });
    // Only the recent subagent gap (75 tokens) appears in requestUsageGaps; real conflict is ALWAYS kept.
    expect(ccFiltered.requestUsageGaps).toEqual(expect.arrayContaining([
      { source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 1, reportedTokens: 75 },
      { source: 'commandcode', reason: 'REQUEST_EVIDENCE_CONFLICT', records: 1, reportedTokens: 0 },
    ]));
    expect(ccFiltered.requestUsageGaps).toHaveLength(2);
    // BOTH historical (500) and recent (75) CommandCode runs remain in reportedUsageBuckets for all-time overlay.
    expect(ccFiltered.reportedUsageBuckets?.reduce((sum, b) => sum + b.reportedTokens, 0)).toBe(575);
    expect(ccFiltered.reportedUsageBuckets).toHaveLength(2);
  });
});

describe('session-scoped collector failures', () => {
  it('keeps healthy Claude sessions eligible when another session is missing its model', async () => {
    for (const id of ['good', 'bad']) write('.claude/projects/project/' + id + '.jsonl', [{
      type:'assistant', sessionId:id, timestamp:new Date(at).toISOString(),
      message:{ id:'message-' + id, model:id === 'good' ? 'claude-model' : undefined, usage:count(10, 3) },
    }]);
    const capture = await scan('claudeCode');
    expect(capture.captures.map(c => c.sessionId)).toEqual(['good']);
    expect(capture.isolations).toEqual([expect.objectContaining({ sessionId:'bad', reason:'USAGE_MODEL_MISSING' })]);
    expect(capture.issues).toEqual(['claudeCode:SESSION_ISOLATED']);
  });

  it('keeps healthy Kimi sessions eligible when another wire contains invalid counters', async () => {
    for (const id of ['session_good', 'session_bad']) {
      const base = '.kimi-code/sessions/project/' + id + '/';
      write(base + 'state.json', { id });
      write(base + 'agents/main/wire.jsonl', [{ type:'metadata' }, { type:'usage.record', time:at, model:'kimi-code/k3.1-pro',
        usage:{inputOther:10,output:3,inputCacheRead:0,inputCacheCreation:id === 'session_good' ? 0 : -1} }]);
    }
    const capture = await scan('kimiCode');
    expect(capture.captures.map(c => c.sessionId)).toEqual(['session_good']);
    expect(capture.isolations).toEqual([expect.objectContaining({ sessionId:'session_bad', reason:'INVALID_USAGE_RECORD' })]);
    expect(capture.issues).toEqual(['kimiCode:SESSION_ISOLATED']);
  });
});
