import { dashboardDate } from '../domain/window';
import { performanceMetricDefinitions } from './types';
import type {
  MetricSummary, ModelPerformance, PerformanceBucket, PerformanceGrain, PerformanceGroup,
  PerformanceMetric, PerformanceObservation,
} from './types';

const dayMs = 86_400_000;
const offsetMs = 8 * 3_600_000;
const grains = ['day', 'week', 'month'] as const satisfies readonly PerformanceGrain[];

export function performanceWindow(from: string, to: string) {
  const start = dayEpoch(from), last = dayEpoch(to);
  if (!Number.isFinite(start) || !Number.isFinite(last) || last < start || last - start > 3660 * dayMs
    || from < '2000-01-01' || to > '2100-01-01') return null;
  return { from, to, fromMs: start - offsetMs, untilMs: last + dayMs - offsetMs };
}

function dayEpoch(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && dayKey(time) === date ? time : NaN;
}

function dayKey(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

export function nearestRank(ordered: readonly number[], percentile: number): number | null {
  return ordered[Math.max(0, Math.ceil(ordered.length * percentile) - 1)] ?? null;
}

type GroupRows = { observation: PerformanceObservation; rows: PerformanceObservation[] };

function metricSummary(groupKey: string, group: GroupRows, metric: PerformanceMetric): MetricSummary | null {
  const recorded = group.rows.flatMap(row => row[metric] ? [row[metric]] : []);
  if (!recorded.length) return null;
  const values = recorded.map(value => value.value).sort((a, b) => a - b);
  return {
    n: values.length,
    observed: group.rows.length,
    p50: values.length >= 10 ? nearestRank(values, 0.5) : null,
    p90: values.length >= 30 ? nearestRank(values, 0.9) : null,
    definition: recorded[0].definition,
    source: group.observation.source,
    groupKey,
  };
}

function pickMetric(groups: readonly PerformanceGroup[], key: PerformanceMetric) {
  return groups.flatMap(group => group[key] ? [group[key]] : [])
    .sort((a, b) => b.n - a.n || (a.groupKey ?? '').localeCompare(b.groupKey ?? ''))[0] ?? null;
}

function summarize(observations: readonly PerformanceObservation[]): ModelPerformance[] {
  const models = new Map<string, Map<string, GroupRows>>();
  const names = new Map<string, string>();
  for (const row of observations) {
    const { modelId, modelName, source, provider, tier, effort, purpose, attribution, clock, outputScope } = row;
    const definitions = performanceMetricDefinitions[source as keyof typeof performanceMetricDefinitions];
    const key = JSON.stringify([source, provider, tier, effort, purpose, attribution, clock, outputScope,
      row.ttft?.definition ?? definitions?.ttft, row.tps?.definition ?? (definitions && 'tps' in definitions ? definitions.tps : undefined)]);
    let groups = models.get(modelId);
    if (!groups) {
      groups = new Map();
      models.set(modelId, groups);
      names.set(modelId, modelName);
    }
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { observation: row, rows: [row] });
  }
  return [...models.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([modelId, modelGroups]) => {
    const groups = [...modelGroups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => {
      const { source, provider, tier, effort, purpose, attribution, clock, outputScope } = group.observation;
      return { key, source, provider, tier, effort, purpose, attribution, clock, outputScope,
        ttft: metricSummary(key, group, 'ttft'), tps: metricSummary(key, group, 'tps') };
    });
    return { modelId, modelName: names.get(modelId) ?? modelId, groups,
      ttft: pickMetric(groups, 'ttft'), tps: pickMetric(groups, 'tps') };
  });
}

function bucketAt(date: string, grain: PerformanceGrain): { from: string; to: string } {
  const start = dayEpoch(date);
  if (grain === 'week') {
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    return { from: dayKey(start - offset * dayMs), to: dayKey(start + (6 - offset) * dayMs) };
  }
  if (grain === 'month') {
    const point = new Date(start);
    return { from: `${date.slice(0, 7)}-01`, to: dayKey(Date.UTC(point.getUTCFullYear(), point.getUTCMonth() + 1, 0)) };
  }
  return { from: date, to: date };
}

export function aggregatePerformance(observations: readonly PerformanceObservation[], from: string, to: string) {
  if (!performanceWindow(from, to)) throw new Error('INVALID_PERFORMANCE_WINDOW');
  const daily = new Map<string, PerformanceObservation[]>();
  const inWindow = observations.filter(row => {
    const date = dashboardDate(row.atMs);
    if (date < from || date > to) return false;
    const rows = daily.get(date);
    if (rows) rows.push(row);
    else daily.set(date, [row]);
    return true;
  });

  const buckets = Object.fromEntries(grains.map(grain => {
    const result: PerformanceBucket[] = [];
    for (let first = from; first <= to;) {
      const range = bucketAt(first, grain);
      const last = range.to > to ? to : range.to;
      const rows: PerformanceObservation[] = [];
      for (let day = dayEpoch(first); day <= dayEpoch(last); day += dayMs) {
        for (const row of daily.get(dayKey(day)) ?? []) rows.push(row);
      }
      result.push({ from: first, to: last, models: summarize(rows) });
      first = dayKey(dayEpoch(last) + dayMs);
    }
    return [grain, result];
  })) as Record<PerformanceGrain, PerformanceBucket[]>;

  return { from, to, models: summarize(inWindow), buckets };
}
