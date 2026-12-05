import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { zstdCompressSync } from 'node:zlib';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { collectCodexEvents } from '../adapters/local/collectors/codex';
import { summarizeUsageEvents } from '../adapters/local/aggregation/summarize';
import { publicDashboardSummary } from '../domain/public-summary';

let home = '';
const prices = new Map([['model', { inputPerMillion: 2, outputPerMillion: 10, cacheReadPerMillion: .2 }]]);
const tokens = (input: number, output = 0) => ({ input_tokens: input, output_tokens: output });
const entry = (minute: number, input: number, last?: number) => ({ timestamp: `2026-10-08T11:${String(minute).padStart(2,'0')}:00Z`,
  type:'event_msg', payload:{type:'token_count',info:{total_token_usage:tokens(input),last_token_usage:last===undefined?undefined:tokens(last)}} });
beforeEach(() => { home=mkdtempSync(join(tmpdir(),'incept-usage-residuals-')); });
afterEach(() => {
  if(!resolve(home).startsWith(join(resolve(tmpdir()),'incept-usage-residuals-'))) throw new Error('Unsafe fixture cleanup');
  rmSync(home,{recursive:true,force:true});
});
function rollout(name: string, entries: object[], compressed = false, session = 'session') {
  const dir=join(home,'.codex',compressed?'archived_sessions':'sessions'); mkdirSync(dir,{recursive:true});
  const content=[{type:'session_meta',payload:{id:session}},{type:'turn_context',payload:{model:'model'}},...entries]
    .map(value=>JSON.stringify(value)).join('\n');
  const path=join(dir,name+'.jsonl'+(compressed?'.zst':''));
  writeFileSync(path,compressed?zstdCompressSync(Buffer.from(content)):content); return path;
}
const collect = () => collectCodexEvents(home);
const sum = (events: ReturnType<typeof collect>['events']) => events.reduce((n,e)=>n+e.inputTokens+e.outputTokens+e.cacheReadTokens+e.reasoningTokens,0);

it('counts only the last turn without a parent, labels missing history, and keeps later cumulative deltas', () => {
  rollout('orphan',[entry(0,28_617_837,295_127),entry(1,28_617_847,10)]);
  const result=collect();
  expect(sum(result.events)).toBe(295_137);
  expect(result.events.every(e=>e.historyIncomplete)).toBe(true);
  expect(result.sessionIntegrity).toEqual([expect.objectContaining({
    sessionId:'session',reason:'OPENING_PREFIX_MISSING',unattributedTokens:28_322_710,affectedRecords:1,
  })]);
  expect(result.errors).toHaveLength(0);
  const data=summarizeUsageEvents(result.events,home,prices,Date.now());
  expect(data.sessions[0].historyIncomplete).toBe(true);
  expect(publicDashboardSummary(data,true).sessions[0].historyIncomplete).toBe(true);
  expect(collect().events).toEqual(result.events);
});

it('uses an opening without last-turn data only as an undated anchor and removes uncertainty when earlier history is present', () => {
  rollout('tail',[entry(1,110)]);
  const incomplete=collect();
  expect(incomplete.events).toHaveLength(0);
  expect(incomplete.sessionIntegrity).toEqual([expect.objectContaining({
    sessionId:'session',reason:'OPENING_USAGE_UNCERTAIN',unattributedTokens:110,affectedRecords:1,
  })]);
  expect(incomplete.errors).toHaveLength(0);
  rollout('parent',[entry(0,100,100)]);
  expect(sum(collect().events)).toBe(110);
  expect(collect().events.every(e=>!e.historyIncomplete)).toBe(true);
  expect(collect().sessionIntegrity).toHaveLength(0);
});

it('keeps event identity, date, totals and costs unchanged when a normal rollout becomes a compressed archive', () => {
  const original=rollout('history',[entry(0,100,100),entry(1,120,20)]);
  const before=collect().events;
  const archive=join(home,'.codex','archived_sessions');mkdirSync(archive,{recursive:true});
  writeFileSync(join(archive,'history.jsonl.zst'),zstdCompressSync(readFileSync(original)));
  unlinkSync(original);
  const after=collect().events;
  const comparable=(events:typeof before)=>events.map(({sourceFile,...event})=>event);
  expect(comparable(after)).toEqual(comparable(before)); expect(sum(after)).toBe(120);
});

it('deduplicates plain and compressed copies and shares watermarks with later resumed files', () => {
  rollout('parent',[entry(0,100,100)]);
  rollout('copy',[entry(0,100,100)],true);
  rollout('resume',[entry(1,150,50)],true);
  expect(collect().events.map(e=>e.inputTokens)).toEqual([100,50]);
  expect(collect().events).toHaveLength(2);
});

it('reports a damaged compressed archive without discarding valid files', () => {
  rollout('valid',[entry(0,100,100)]);
  const dir=join(home,'.codex','archived_sessions');mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'broken.jsonl.zst'),'invalid compressed bytes');
  expect(sum(collect().events)).toBe(100);
  expect(collect().errors.some(e=>e.includes('could not be read'))).toBe(true);
});
