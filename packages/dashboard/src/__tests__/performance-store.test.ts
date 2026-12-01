// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { performanceWindow } from '../performance/aggregate';
import { ingestPerformance, readPerformanceSnapshot } from '../performance/store';
import { isPerformanceObservation, performanceMetricDefinitions, type PerformanceObservation } from '../performance/types';

let directory: string;
let file: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dashboard-performance-'));
  file = join(directory, 'performance.sqlite');
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function sample(index: number, overrides: Partial<PerformanceObservation> = {}): PerformanceObservation {
  return { key: index.toString(16).padStart(64, '0'), source: 'kimiCode', modelId: 'kimi-k3.1-pro', modelName: 'Kimi K3.1 Pro',
    atMs: Date.parse('2026-11-29T16:00:00Z'), attribution: 'source-step', provider: 'Moonshot',
    ttft: { definition: performanceMetricDefinitions.kimiCode.ttft, value: index + 1 },
    tps: { definition: performanceMetricDefinitions.kimiCode.tps, value: index + 1 }, ...overrides };
}

describe('performance window and persistence', () => {
  it('uses UTC+8 day boundaries, clipped Monday weeks, and quantiles over raw samples', () => {
    const before = Date.parse('2026-11-29T15:59:59.999Z');
    const low = Array.from({ length: 10 }, (_, index) => sample(index, { atMs: before }));
    const high = Array.from({ length: 30 }, (_, index) => sample(index + 10));
    expect(ingestPerformance([...low, ...high], 'device', 'owner', file)).toBe(40);
    const twoDays = readPerformanceSnapshot('2026-11-29', '2026-11-30', 'owner', file);
    expect(twoDays.models[0].tps).toMatchObject({ n: 40, p50: 20, p90: 36 });
    expect(twoDays.buckets.day.map(bucket => bucket.models[0].tps)).toMatchObject([
      { n: 10, p50: 5, p90: null }, { n: 30, p50: 25, p90: 37 },
    ]);
    expect(twoDays.buckets.week.map(({ from, to }) => [from, to])).toEqual([
      ['2026-11-29', '2026-11-29'], ['2026-11-30', '2026-11-30'],
    ]);
    expect(readPerformanceSnapshot('2026-11-30', '2026-11-30', 'owner', file).models[0].tps)
      .toEqual(twoDays.buckets.day[1].models[0].tps);
    expect(performanceWindow('2026-02-30', '2026-03-01')).toBeNull();
  });

  it('dedupes confirmed native identities, quarantines conflicts, and isolates owners', () => {
    const rows = Array.from({ length: 12 }, (_, index) => sample(index));
    expect(ingestPerformance(rows, 'local', 'owner', file)).toBe(12);
    expect(ingestPerformance(rows, 'another-device', 'owner', file)).toBe(0);
    const read = () => readPerformanceSnapshot('2026-11-30', '2026-11-30', 'owner', file);
    expect(read().revision).toBe(1);
    expect(read().models[0].tps?.n).toBe(12);
    expect(ingestPerformance([sample(0, { tps: { value: 50, definition: performanceMetricDefinitions.kimiCode.tps } })],
      'other', 'owner', file)).toBe(1);
    expect(read().models[0].tps?.n).toBe(11);
    expect(readPerformanceSnapshot('2026-11-30', '2026-11-30', 'another-owner', file).models).toEqual([]);
  });

  it('keeps route, tier, clock and source definitions separate and rejects malformed measurements', () => {
    const rows = Array.from({ length: 20 }, (_, index) => sample(index, { tier: index < 12 ? 'standard' : 'fast' }));
    ingestPerformance(rows, 'device', 'owner', file);
    const { models } = readPerformanceSnapshot('2026-11-30', '2026-11-30', 'owner', file);
    expect(models[0].groups.map(group => group.tps?.n).sort((a, b) => Number(a) - Number(b))).toEqual([8, 12]);
    expect(models[0].tps).toMatchObject({ n: 12, p50: 6, p90: null });
    expect(isPerformanceObservation(sample(42, { tps: { value: 42, definition: 'pure_server_tps' } }))).toBe(false);
    expect(isPerformanceObservation({ ...sample(42), prompt: 'private' })).toBe(false);
  });
});
