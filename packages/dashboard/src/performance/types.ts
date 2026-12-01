export const performanceMetricDefinitions = {
  antigravity: { ttft: 'antigravity_source_first_output' },
  kimiCode: { ttft: 'kimi_client_send_first_part', tps: 'kimi_send_to_decode_end_effective' },
  deepseekHarness: { ttft: 'deepseek_step_first_content' },
  zcode: { ttft: 'zcode_native_first_token', tps: 'zcode_attempt_effective' },
} as const;

export type PerformanceGrain = 'day' | 'week' | 'month';
export type PerformanceMetric = 'ttft' | 'tps';
export type PerformanceMeasurement = { definition: string; value: number };

export type PerformanceObservation = {
  key: string;
  source: string;
  modelId: string;
  modelName: string;
  provider?: string;
  tier?: string;
  effort?: string;
  purpose?: string;
  atMs: number;
  attribution?: 'attempt-start' | 'attempt-completion' | 'source-step';
  clock?: 'client-monotonic' | 'client-wall' | 'source-reported';
  outputScope?: 'source-output-unspecified' | 'total-output' | 'visible-text';
  ttft?: PerformanceMeasurement;
  tps?: PerformanceMeasurement;
};

export type MetricSummary = {
  p50: number | null;
  p90: number | null;
  n: number;
  observed: number;
  definition: string;
  source: string;
  groupKey?: string;
};

export type PerformanceGroup = {
  key?: string;
  source: string;
  provider?: string;
  tier?: string;
  effort?: string;
  purpose?: string;
  attribution?: PerformanceObservation['attribution'];
  clock?: PerformanceObservation['clock'];
  outputScope?: PerformanceObservation['outputScope'];
  ttft: MetricSummary | null;
  tps: MetricSummary | null;
};

export type ModelPerformance = {
  modelId: string;
  modelName: string;
  ttft: MetricSummary | null;
  tps: MetricSummary | null;
  groups: PerformanceGroup[];
};

export type PerformanceBucket = { from: string; to: string; models: ModelPerformance[] };
export type PerformanceSnapshot = PerformanceBucket & {
  revision: number;
  collecting: boolean;
  buckets: Record<PerformanceGrain, PerformanceBucket[]>;
};

export type PerformanceView =
  | { status: 'loading' | 'unavailable' | 'error' }
  | { status: 'ready'; data: PerformanceSnapshot };

const observationFields = new Set([
  'key', 'source', 'modelId', 'modelName', 'provider', 'tier', 'effort', 'purpose',
  'atMs', 'attribution', 'clock', 'outputScope', 'ttft', 'tps',
]);

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isPerformanceObservation(value: unknown): value is PerformanceObservation {
  if (!record(value) || Object.keys(value).some(key => !observationFields.has(key))) return false;
  const { key, source, modelId, modelName, provider, tier, effort, purpose, atMs, attribution, clock, outputScope, ttft, tps } = value;
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) return false;
  if (typeof source !== 'string' || !Object.hasOwn(performanceMetricDefinitions, source)) return false;
  if (typeof modelId !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} ._+\-/]{0,127}$/u.test(modelId)) return false;
  if (typeof modelName !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} ._+\-/()[\]]{0,127}$/u.test(modelName)) return false;
  if (![provider, tier, effort, purpose].every(item => item === undefined ||
    (typeof item === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._+\-/]{0,79}$/u.test(item) && !item.includes('://')))) return false;
  if (typeof atMs !== 'number' || !Number.isSafeInteger(atMs) || atMs < 946_684_800_000 || atMs > 4_102_444_800_000) return false;
  if (attribution !== undefined && !['attempt-start', 'attempt-completion', 'source-step'].includes(String(attribution))) return false;
  if (clock !== undefined && !['client-monotonic', 'client-wall', 'source-reported'].includes(String(clock))) return false;
  if (outputScope !== undefined && !['source-output-unspecified', 'total-output', 'visible-text'].includes(String(outputScope))) return false;
  const definitions: Partial<Record<PerformanceMetric, string>> = performanceMetricDefinitions[source as keyof typeof performanceMetricDefinitions];
  return ([['ttft', ttft], ['tps', tps]] as const).every(([metric, measurement]) => measurement === undefined || (
    record(measurement) && Object.keys(measurement).length === 2 && definitions[metric] !== undefined &&
    measurement.definition === definitions[metric] && typeof measurement.value === 'number' &&
    Number.isFinite(measurement.value) && measurement.value > 0
  ));
}
