import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { aggregatePerformance, performanceWindow } from './aggregate';
import { isPerformanceObservation, type PerformanceObservation, type PerformanceSnapshot } from './types';

export function performanceDatabaseFile() {
  return resolve(process.env.INCEPT_PERFORMANCE_DATABASE_FILE ??
    join(process.env.INCEPT_DASHBOARD_HOME ?? homedir(), '.incept', 'performance-v1.sqlite'));
}

const schema = `
  CREATE TABLE IF NOT EXISTS performance_observations (
    owner_id TEXT NOT NULL, namespace TEXT NOT NULL, source TEXT NOT NULL, attempt_key TEXT NOT NULL,
    timestamp_ms INTEGER NOT NULL, dimensions TEXT NOT NULL, model_name TEXT NOT NULL,
    ttft REAL, tps REAL, ttft_definition TEXT, tps_definition TEXT, conflicted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, namespace, source, attempt_key)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS performance_window
    ON performance_observations(owner_id, timestamp_ms) WHERE conflicted = 0;
  CREATE TABLE IF NOT EXISTS performance_revision (
    owner_id TEXT PRIMARY KEY, revision INTEGER NOT NULL
  ) STRICT;
`;

function observationsDatabase(file: string) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
    db.exec(schema);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

type StoredDimensions = Pick<PerformanceObservation, 'modelId' | 'provider' | 'tier' | 'effort' |
  'purpose' | 'attribution' | 'clock' | 'outputScope'>;
type StoredRow = { source: string; attempt_key: string; timestamp_ms: number; dimensions: string;
  model_name: string; ttft: number | null; tps: number | null; ttft_definition: string | null;
  tps_definition: string | null; conflicted: number };

// These adapters hash the native session and/or response identity, which remains stable
// in mirrored storage and when the same origin is read by the web and an Agent.
const sharedNativeIdentities = new Set(['antigravity', 'kimiCode', 'deepseekHarness']);

export function ingestPerformance(observations: readonly PerformanceObservation[], namespace: string,
  owner = 'owner', file = performanceDatabaseFile()): number {
  if (!namespace || !owner || observations.some(row => !isPerformanceObservation(row))) {
    throw new Error('INVALID_PERFORMANCE_OBSERVATION');
  }
  if (!observations.length) return 0;
  const db = observationsDatabase(file);
  try {
    const primaryKey = 'owner_id=? AND namespace=? AND source=? AND attempt_key=?';
    const select = db.prepare(`SELECT * FROM performance_observations WHERE ${primaryKey}`);
    const insert = db.prepare(`INSERT INTO performance_observations
      (owner_id, namespace, source, attempt_key, timestamp_ms, dimensions, model_name, ttft, tps, ttft_definition, tps_definition)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const update = db.prepare(`UPDATE performance_observations SET model_name=?, ttft=?, tps=?, ttft_definition=?, tps_definition=? WHERE ${primaryKey}`);
    const quarantine = db.prepare(`UPDATE performance_observations SET conflicted=1 WHERE ${primaryKey}`);
    db.exec('BEGIN IMMEDIATE');
    let changes = 0;
    for (const row of observations) {
      const { source, key, atMs, modelId, modelName, provider, tier, effort, purpose, attribution, clock, outputScope } = row;
      const dimensions = JSON.stringify({ modelId, provider, tier, effort, purpose, attribution, clock, outputScope } satisfies StoredDimensions);
      const identity = [owner, sharedNativeIdentities.has(source) ? 'native' : `device:${namespace}`, source, key] as const;
      const existing = select.get(...identity) as StoredRow | undefined;
      const ttft = row.ttft?.value ?? null, tps = row.tps?.value ?? null;
      const ttftDefinition = row.ttft?.definition ?? null, tpsDefinition = row.tps?.definition ?? null;
      if (!existing) {
        insert.run(...identity, atMs, dimensions, modelName, ttft, tps, ttftDefinition, tpsDefinition);
      } else if (existing.conflicted) {
        continue;
      } else if (existing.timestamp_ms !== atMs || existing.dimensions !== dimensions
        || (ttft !== null && existing.ttft !== null && (ttft !== existing.ttft || ttftDefinition !== existing.ttft_definition))
        || (tps !== null && existing.tps !== null && (tps !== existing.tps || tpsDefinition !== existing.tps_definition))) {
        quarantine.run(...identity);
      } else {
        const nextTtft = ttft ?? existing.ttft, nextTps = tps ?? existing.tps;
        if (nextTtft === existing.ttft && nextTps === existing.tps && modelName === existing.model_name) continue;
        update.run(modelName, nextTtft, nextTps, ttftDefinition ?? existing.ttft_definition,
          tpsDefinition ?? existing.tps_definition, ...identity);
      }
      changes++;
    }
    if (changes) db.prepare(`INSERT INTO performance_revision VALUES (?, 1)
      ON CONFLICT(owner_id) DO UPDATE SET revision=revision+1`).run(owner);
    db.exec('COMMIT');
    return changes;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
}

const summaryCache = new Map<string, Omit<PerformanceSnapshot, 'collecting'>>();

export function readPerformanceSnapshot(from: string, to: string, owner = 'owner', file = performanceDatabaseFile()) {
  const window = performanceWindow(from, to);
  if (!window) throw new Error('INVALID_PERFORMANCE_WINDOW');
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch (error) {
    if (!missingDataFile(file, error)) throw error;
    return { revision: 0, ...aggregatePerformance([], from, to) };
  }
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN;');
    const revision = Number(db.prepare('SELECT revision FROM performance_revision WHERE owner_id=?').get(owner)?.revision ?? 0);
    const identity = statSync(file);
    const cacheKey = JSON.stringify([file, identity.dev, identity.ino, owner, revision, from, to]);
    const cached = summaryCache.get(cacheKey);
    if (cached) return cached;
    const stored = db.prepare(`SELECT *
      FROM performance_observations WHERE owner_id=? AND timestamp_ms>=? AND timestamp_ms<? AND conflicted=0
      ORDER BY timestamp_ms, source, attempt_key`).all(owner, window.fromMs, window.untilMs) as StoredRow[];
    const rows = stored.map(observationFromRow);
    const result = { revision, ...aggregatePerformance(rows, from, to) };
    if (summaryCache.size >= 12) summaryCache.delete(summaryCache.keys().next().value!);
    summaryCache.set(cacheKey, result);
    return result;
  } finally {
    db.close();
  }
}

function observationFromRow(row: StoredRow): PerformanceObservation {
  const { source, timestamp_ms, attempt_key, dimensions, model_name, ttft, tps, ttft_definition, tps_definition } = row;
  return { key: attempt_key, source, atMs: timestamp_ms, modelName: model_name, ...JSON.parse(dimensions) as StoredDimensions,
    ...(ttft === null || !ttft_definition ? {} : { ttft: { definition: ttft_definition, value: ttft } }),
    ...(tps === null || !tps_definition ? {} : { tps: { definition: tps_definition, value: tps } }) };
}

function missingDataFile(file: string, error: unknown) {
  return error instanceof Error && 'errcode' in error && error.errcode === 14 && !existsSync(file);
}
