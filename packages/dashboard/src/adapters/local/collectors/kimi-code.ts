import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from '../imports/identity';
import type { RawUsageEvent, UnitPricing } from '../types';
import { emptyCollection, markCovered, usageEvent } from './common';

function directories(path: string) {
  try {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function kimiCodeSessions(home: string) {
  const kimi = join(home, '.kimi-code');
  if (!lstatSync(kimi, { throwIfNoEntry: false })?.isDirectory()) return [];
  const root = join(kimi, 'sessions');
  return directories(root).flatMap(workspace => {
    const project = join(root, workspace);
    return directories(project).filter(name => /^session_[a-z\d_-]+$/i.test(name)).flatMap(sessionId => {
      const directory = join(project, sessionId);
      const state = join(directory, 'state.json');
      // Kimi publishes state.json after it has finished copying a fork's wire history.
      if (!lstatSync(state, { throwIfNoEntry: false })?.isFile()) return [];
      const agents = join(directory, 'agents');
      const wires = directories(agents).flatMap(agentId => {
        const path = join(agents, agentId, 'wire.jsonl');
        return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? [{ agentId, path }] : [];
      });
      return [{ sessionId, state, wires }];
    });
  });
}

/** A writer interrupted in the middle of its final line has yet to publish that record. */
function completeKimiCodeWire(bytes: Buffer) {
  if (bytes.length === 0 || bytes.at(-1) === 10) return bytes;
  const lastLine = bytes.lastIndexOf(10) + 1;
  try {
    JSON.parse(bytes.subarray(lastLine).toString('utf8'));
    return bytes;
  } catch {
    return bytes.subarray(0, lastLine);
  }
}

function count(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw Error('INVALID_USAGE_RECORD');
  return value;
}

type WireRecord = { type?: string; time?: number; model?: string; usage?: Record<string, unknown> };

function usageJournal(bytes: Buffer) {
  const rows = completeKimiCodeWire(bytes).toString('utf8').split('\n')
    .filter(line => line.trim()).map(line => JSON.parse(line) as WireRecord);
  if (rows.length && rows[0]?.type !== 'metadata') throw Error('INVALID_WIRE_HEADER');
  const fork = rows.reduce((last, row, index) => row.type === 'forked' ? index : last, -1);
  const records = rows.slice(fork + 1).filter(row => row.type === 'usage.record').map(({ time, model, usage }) => ({
    type: 'usage.record', time, model, usage: usage && {
      inputOther: usage.inputOther, output: usage.output,
      inputCacheRead: usage.inputCacheRead, inputCacheCreation: usage.inputCacheCreation,
    },
  }));
  return { forked: fork >= 0, records };
}

/** Kimi rewrites transient Wire events after turns. Commit only the durable usage sequence. */
export function kimiCodeEvidence(bytes: Buffer) {
  const { forked, records } = usageJournal(bytes);
  return Buffer.from([{ type: 'metadata' }, ...(forked ? [{ type: 'forked' }] : []), ...records]
    .map(row => JSON.stringify(row)).join('\n') + '\n');
}

function wireUsage(path: string, agentId: string, metadata: { id: string; cwd?: string; forkedFrom?: string },
  pricing: Map<string, UnitPricing>) {
  const { forked, records } = usageJournal(readFileSync(path));
  if (metadata.forkedFrom && agentId === 'main' && !forked) throw Error('MISSING_FORK_BOUNDARY');
  const events: RawUsageEvent[] = [];
  const occurrenceByTime = new Map<number, number>();
  for (const row of records) {
    const { time, model, usage } = row;
    if (typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0
      || typeof model !== 'string' || !model.trim() || !usage) throw Error('INVALID_USAGE_RECORD');
    const ordinal = occurrenceByTime.get(time) ?? 0;
    occurrenceByTime.set(time, ordinal + 1);
    const tokens = {
      inputTokens: count(usage.inputOther),
      outputTokens: count(usage.output),
      cacheReadTokens: usage.inputCacheRead === undefined ? 0 : count(usage.inputCacheRead),
      cacheCreationTokens: count(usage.inputCacheCreation),
    };
    if (Object.values(tokens).every(value => value === 0)) continue;
    const alias = /^kimi-code\/(k3\.1-pro(?:-highspeed)?)$/i.exec(model.trim());
    const event = usageEvent({
      sourceId: 'kimiCode', sourceLabel: 'Kimi Code', sessionId: metadata.id,
      timestampMs: time, modelName: alias ? 'kimi-' + alias[1].toLowerCase() : model.trim(),
      cwd: metadata.cwd, sourceFile: path, ...tokens,
    }, pricing);
    event.eventId = hash(['kimi-code-usage/1', metadata.id, agentId, time, ordinal]);
    events.push(event);
  }
  return events;
}

export function collectKimiCodeEvents(home: string, pricing: Map<string, UnitPricing>) {
  const result = emptyCollection();
  const events = new Map<string, RawUsageEvent>();
  for (const { sessionId, state, wires } of kimiCodeSessions(home)) {
    try {
      const metadata = JSON.parse(readFileSync(state, 'utf8')) as { id: string; cwd?: string; forkedFrom?: string };
      if (metadata.id !== sessionId) throw Error('INVALID_SESSION_METADATA');
      const collected = wires.map(wire => ({ ...wire, events: wireUsage(wire.path, wire.agentId, metadata, pricing) }));
      for (const wire of collected) {
        markCovered(result, 'kimiCode', wire.path, [sessionId]);
        result.latestMtimeMs = Math.max(result.latestMtimeMs, lstatSync(wire.path).mtimeMs);
        for (const event of wire.events) {
          if (!events.has(event.eventId!)) events.set(event.eventId!, event);
        }
      }
    } catch (error) {
      const sourceFiles = [state, ...wires.map(wire => wire.path)];
      for (const file of sourceFiles) markCovered(result, 'kimiCode', file, [sessionId]);
      result.sessionReadIssues.push({ source: 'kimiCode', sessionIds: [sessionId], sourceFiles,
        reason: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'SESSION_READ_FAILED' });
    }
  }
  result.events = [...events.values()];
  return result;
}
