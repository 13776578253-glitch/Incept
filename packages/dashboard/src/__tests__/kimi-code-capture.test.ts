import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { buildCandidate, captureHome } from '../agent/capture';
import { collectKimiCodeEvents } from '../adapters/local/collectors/kimi-code';
import { eventTokens, hash } from '../adapters/local/imports/identity';
import { syncScopeId } from '../adapters/local/imports/sync/contract';
import { SyncService } from '../adapters/local/imports/sync/service';

const source = 'kimiCode' as const;
const sessionId = 'session_shared';
const time = 1795923941813;
const header = { type: 'metadata', protocol_version: '1.5' };
const usage = { inputOther: 10, output: 2, inputCacheRead: 30, inputCacheCreation: 4 };
const entry = (at: number, model = 'kimi-code/k3.1-pro') => ({ type: 'usage.record', time: at, model, usage });
const jsonl = (...rows: unknown[]) => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
const pathFor = (home: string, session = sessionId, agent = 'main') =>
  join(home, '.kimi-code', 'sessions', 'wd_test', session, 'agents', agent, 'wire.jsonl');

it('captures a shared session once and appends across journal rewrites and added agents', async () => {
  const home = mkdtempSync(join(tmpdir(), 'incept-kimi-code-'));
  const wire = pathFor(home);
  const scope = { source, sessionId, originId: hash(sessionId), deviceId: '00000000-0000-4000-8000-000000000001' };
  const device = { role: 'device' as const, deviceId: scope.deviceId };
  const service = new SyncService(join(home, 'ledger.db'));
  try {
    mkdirSync(dirname(wire), { recursive: true });
    writeFileSync(join(dirname(wire), '..', '..', 'state.json'), JSON.stringify({ id: sessionId, cwd: join(home, 'project') }));
    writeFileSync(wire, jsonl(header, { type: 'context.append_message', text: 'private prompt' }, entry(time),
      { type: 'step.end', event: { usage } }, { type: 'token_counting.measured', tokens: 1000 }) + '{"incomplete"');
    expect((await captureHome(home, join(home, 'unauthorized'), [])).captures).toEqual([]);
    const first = await captureHome(home, join(home, 'before'), [source]);
    expect(first.issues).toEqual([]);
    expect(first.captures).toHaveLength(1);
    const baseline = buildCandidate(first.captures[0], scope, undefined, 'baseline');
    expect(baseline.records[0].event).toMatchObject({ modelName: 'kimi-k3.1-pro', inputTokens: 10, outputTokens: 2,
      cacheReadTokens: 30, cacheCreationTokens: 4, reasoningTokens: 0 });
    expect(baseline.records).toHaveLength(1);
    const projected = readFileSync(pathFor(join(home, 'before')), 'utf8');
    expect(projected).not.toMatch(/private prompt|step\.end|token_counting/);
    service.register(scope, 'Kimi Code fixture', { role: 'owner', subject: 'fixture', reason: 'test' });
    expect(service.ingest(baseline.header, baseline.records, device).status).toBe('committed');

    writeFileSync(wire + '.rewrite', jsonl(header, entry(time), entry(time, 'kimi-code/k3.1-pro-highspeed')));
    renameSync(wire + '.rewrite', wire);
    const child = pathFor(home, sessionId, 'side');
    mkdirSync(dirname(child), { recursive: true });
    writeFileSync(child, jsonl(header, entry(time + 1, 'kimi-code/k3.1-pro-highspeed')));
    const parent = { header: baseline.header, proofs: baseline.proofs };
    const next = await captureHome(home, join(home, 'after'), [source], [parent]);
    expect(next.issues).toEqual([]);
    const appended = buildCandidate(next.captures[0], scope, parent, 'append');
    expect(appended.records).toHaveLength(3);
    expect(appended.records[0].event.eventId).toBe(baseline.records[0].event.eventId);
    expect(appended.records.filter(record => record.event.modelName === 'kimi-k3.1-pro-highspeed')).toHaveLength(2);
    expect(service.ingest(appended.header, appended.records, device).status).toBe('committed');
    expect(service.ingest(appended.header, appended.records, device).status).toBe('committed');
    expect([...service.current(syncScopeId(scope))].reduce((total, row) => total + eventTokens(row.event), 0)).toBe(138);
  } finally {
    service.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it('excludes inherited fork history and counts only new usage after the boundary', () => {
  const home = mkdtempSync(join(tmpdir(), 'incept-kimi-fork-'));
  const fork = 'session_fork';
  const wire = pathFor(home, fork);
  try {
    mkdirSync(dirname(wire), { recursive: true });
    writeFileSync(wire, jsonl(header, entry(time), { type: 'forked' }, entry(time + 1)));
    expect(collectKimiCodeEvents(home, new Map()).events).toEqual([]);
    writeFileSync(join(dirname(wire), '..', '..', 'state.json'), JSON.stringify({ id: fork, forkedFrom: sessionId }));
    const collected = collectKimiCodeEvents(home, new Map());
    expect(collected.errors).toEqual([]);
    expect(collected.events.map(event => [event.sessionId, event.timestampMs])).toEqual([[fork, time + 1]]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
