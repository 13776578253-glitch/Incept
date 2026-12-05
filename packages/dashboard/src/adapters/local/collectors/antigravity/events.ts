import 'server-only';
import type { SqliteDatabaseSync } from '../../types';
import { generation, step, type NativeEvent, type NativeRow } from './metadata';
import { fields, message, timestamp } from './protobuf';

export function readConversation(db: SqliteDatabaseSync): { events: NativeEvent[]; errors: number; createdAt?: number; cwd?: string } {
  const generations = new Map<number, NativeRow>(), steps = new Map<number, NativeRow>();
  let errors = 0, createdAt: number | undefined, cwd: string | undefined;
  for (const [table, column, destination, parse] of [
    ['gen_metadata', 'data', generations, generation], ['steps', 'metadata', steps, step],
  ] as const) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) { errors++; continue; }
    for (const row of db.prepare(`SELECT idx, ${column} AS data FROM ${table} WHERE ${column} IS NOT NULL ORDER BY idx`).all()) {
      try { destination.set(Number(row.idx), parse(Number(row.idx), row.data as Uint8Array)); } catch { errors++; }
    }
  }
  try {
    const row = db.prepare('SELECT data FROM trajectory_metadata_blob LIMIT 1').get();
    if (row?.data) {
      const data = Buffer.from(row.data as Uint8Array);
      createdAt = timestamp(message(fields(data), 2));
      const uri = data.toString('utf8').match(/file:\/\/\/([^\x00-\x1f\s#"'*?<>|]+)/)?.[1];
      if (uri) cwd = decodeURIComponent(uri);
    }
  } catch { /* Metadata is optional; usage timestamps are preferred. */ }
  const learned = new Map<number, string>();
  for (const row of [...generations.values(), ...steps.values()]) if (row.modelId && row.modelName && !learned.has(row.modelId)) learned.set(row.modelId, row.modelName);
  const result: NativeEvent[] = [], linked = new Set<number>();
  let previousStep = -1;
  for (const [genIdx, row] of generations) {
    const groupKey = `gen:${genIdx}`;
    const lastStep = Math.max(previousStep, ...row.steps);
    const related = [...steps].filter(([index]) => index > previousStep && index <= lastStep);
    const linkedTime = row.steps.map(index => steps.get(index)?.timestampMs).find(value => value !== undefined);
    const append = (event: NativeEvent, owner: NativeRow) => {
      const id = event.usage.modelId;
      const modelName = owner.modelName && (id === undefined || owner.modelId === undefined || id === owner.modelId) ? owner.modelName
        : id !== undefined ? learned.get(id) : row.modelName;
      result.push({
        ...event,
        groupKey,
        modelName: modelName ?? owner.placeholder ?? (id === undefined ? 'unknown' : 'model-id:' + id),
        timestampMs: event.timestampMs ?? linkedTime ?? row.timestampMs ?? createdAt,
      });
    };
    for (const [index, item] of related) { linked.add(index); for (const event of item.events) append(event, item.modelName ? item : row); }
    for (const event of row.events) append(event, row);
    previousStep = lastStep;
  }
  for (const [index, row] of steps) if (!linked.has(index)) for (const event of row.events) result.push({
    ...event,
    groupKey: `step:${index}`,
    modelName: row.modelName ?? (event.usage.modelId ? learned.get(event.usage.modelId) ?? 'model-id:' + event.usage.modelId : 'unknown'),
    timestampMs: event.timestampMs ?? createdAt,
  });
  return { events: deduplicateRequests(result), errors, createdAt, cwd };
}

function isPlaceholderModelName(name?: string): boolean {
  return !name || /^(unknown|model-id:|model_placeholder_)/.test(name);
}

function isSameModel(a: NativeEvent, b: NativeEvent): boolean {
  if (a.usage.modelId !== undefined && b.usage.modelId !== undefined && a.usage.modelId !== b.usage.modelId) {
    return false;
  }
  if (!isPlaceholderModelName(a.modelName) && !isPlaceholderModelName(b.modelName)) {
    return a.modelName!.toLowerCase() === b.modelName!.toLowerCase();
  }
  return true;
}

function deduplicateRequests(events: NativeEvent[]) {
  const slots: Array<NativeEvent | undefined> = [];
  // Scope deduplication strictly to the same generation/step group AND compatible model
  // so distinct models or separate generations reusing a request ID are never merged or dropped.
  const identitiesByGroup = new Map<string, number[]>();

  const identityKey = (groupKey: string | undefined, id: string) => `${groupKey ?? ''}\0${id}`;

  for (const event of events) {
    const candidateIndices = new Set<number>();
    for (const id of event.usage.identities) {
      for (const idx of identitiesByGroup.get(identityKey(event.groupKey, id)) ?? []) {
        const existing = slots[idx];
        if (existing && isSameModel(existing, event)) {
          candidateIndices.add(idx);
        }
      }
    }

    const matches = [...candidateIndices].sort((a, b) => a - b);
    const index = matches[0] ?? slots.length;
    if (!matches.length) {
      slots.push({ ...event, usage: { ...event.usage, identities: [...event.usage.identities] } });
    }
    const target = slots[index]!;

    for (const duplicate of [event, ...matches.slice(1).map(match => slots[match]!)]) {
      if (target !== duplicate) {
        for (const key of ['inputTokens', 'outputTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheCreationTokens'] as const) {
          target.usage[key] = Math.max(target.usage[key], duplicate.usage[key]);
        }
        if (isPlaceholderModelName(target.modelName) && !isPlaceholderModelName(duplicate.modelName)) {
          target.modelName = duplicate.modelName;
        }
        if (target.usage.modelId === undefined && duplicate.usage.modelId !== undefined) {
          target.usage.modelId = duplicate.usage.modelId;
        }
        target.usage.identities = [...new Set([...target.usage.identities, ...duplicate.usage.identities])];
        if (duplicate.timestampMs !== undefined) {
          target.timestampMs = Math.min(target.timestampMs ?? duplicate.timestampMs, duplicate.timestampMs);
        }
      }
    }

    for (const match of matches.slice(1)) {
      slots[match] = undefined;
    }

    for (const id of target.usage.identities) {
      const k = identityKey(target.groupKey, id);
      const list = identitiesByGroup.get(k) ?? [];
      if (!list.includes(index)) list.push(index);
      identitiesByGroup.set(k, list);
    }
  }

  return slots.filter((event): event is NativeEvent => event !== undefined);
}
