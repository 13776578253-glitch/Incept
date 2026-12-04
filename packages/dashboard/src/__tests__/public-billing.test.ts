import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDashboard, publicDashboardSummary, type BillingReadResponse, type TokenDashboardData } from '../domain';

const mocks = vi.hoisted(() => ({ read: vi.fn(), billing: vi.fn() }));
vi.mock('../adapters', () => ({ readDashboardSnapshot: mocks.read, refreshDashboardSnapshot: vi.fn() }));
vi.mock('../adapters/runtime/billing-publication', () => ({
  readPublishedBilling: mocks.billing,
  pricingReleaseRoot: () => process.env.INCEPT_BILLING_PRICING_ROOT,
}));

import { TokenDashboardPage } from '../next/dashboard-page';
import { publicDashboardWithBilling } from '../usage/publication';
import { dashboardUsageGet } from '../next/usage-route';

function snapshot(): TokenDashboardData {
  const data = emptyDashboard('30d');
  const tokens = {
    ...data.totals,
    inputTokens: 200,
    outputTokens: 100,
    cacheReadTokens: 700,
    totalTokens: 1000,
    cost: 0,
    missingPricing: true,
  };
  const breakdown = {
    modelName: 'k3.1-pro',
    inputTokens: 200,
    outputTokens: 100,
    cacheReadTokens: 700,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
    totalTokens: 1000,
    cost: 0,
    missingPricing: true,
  };
  data.updatedAt = '2026-11-01T12:00:00Z';
  data.sync = { readMode: 'v2', dataRevision: 10 };
  data.dateRange = { from: '2026-11-01', to: '2026-11-01', activeDays: 1, calendarDays: 1 };
  data.totals = tokens;
  data.models = [{
    ...tokens,
    modelName: 'k3.1-pro',
    displayName: 'kimi-k3.1-pro',
    canonicalModelId: 'kimi-k3.1-pro',
    provider: 'kimi',
    source: 'Codex CLI',
    sourcesUsed: ['Codex CLI'],
    shareOfTokens: 1,
    shareOfCost: 0,
    cacheHitRate: 0.7,
    sessionCount: 2,
    activeDays: 1,
  }];
  data.sources = [{
    ...tokens,
    sourceId: 'codex',
    label: 'Codex CLI',
    descriptionKey: 'codex',
    shareOfTokens: 1,
    shareOfCost: 0,
    sessionCount: 2,
    modelsUsed: ['k3.1-pro'],
    status: 'active',
  }];
  data.daily = [{ ...tokens, date: '2026-11-01', modelsUsed: ['k3.1-pro'], modelBreakdowns: [breakdown] }];
  data.monthly = [{ ...tokens, month: '2026-11', modelsUsed: ['k3.1-pro'], modelBreakdowns: [breakdown] }];
  data.costs = {
    ...data.costs,
    totalCost: 0,
    unpricedTokens: 1000,
    tokenCoverageRate: 0,
    pricedModelCount: 0,
    totalModelCount: 1,
    modelCoverageRate: 0,
    unpricedModels: [{
      modelName: 'k3.1-pro', source: 'Codex CLI', inputTokens: 200, outputTokens: 100,
      cacheReadTokens: 700, totalTokens: 1000, sessionCount: 2,
    }],
  };
  data.projects = [{
    ...tokens, projectKey: 'project', projectName: 'Project', workspacePath: 'private-path',
    sessionCount: 2, shareOfTokens: 1, shareOfCost: 0, lastActivity: '2026-11-01', modelsUsed: ['k3.1-pro'],
  }];
  data.collectionIssues = ['private-issue'];
  return data;
}

function billing(generation = 2): BillingReadResponse {
  const channel = { channel: 'codex' as const, estimatedCostUsd: '12.50', estimatedTokens: 1000, unpricedTokens: 0, excludedTokens: 0 };
  return {
    range: '30d', members: 2, tokens: 1000, estimatedCostUsd: '12.50', estimatedTokens: 1000,
    unpricedTokens: 0, excludedTokens: 0, recordedUnknownCurrency: 0, asOf: '2026-11-01T12:00:00Z',
    run: 'test', revision: 10, catalog: 'test-catalog', pricingGeneration: generation,
    breakdown: {
      days: [{ day: '2026-11-01', estimatedCostUsd: '12.50', estimatedTokens: 1000, unpricedTokens: 0, excludedTokens: 0 }],
      models: [{ model: 'kimi-k3.1-pro', ...channel, channels: [channel],
        unitPricing: { inputPerMillion: 2, outputPerMillion: 10, cacheReadPerMillion: 0.2,
          cacheWriteTtlPerMillion: { '5m': 2, '1h': 4 }, basis: 'published' } }],
      unpriced: [],
    },
  };
}

beforeEach(() => {
  mocks.read.mockReset();
  mocks.billing.mockReset();
  vi.stubEnv('INCEPT_BILLING_PRICING_ROOT', '/tmp/incept-pricing');
  vi.stubEnv('INCEPT_SYNC_DATABASE_FILE', '/tmp/incept-test.db');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('public managed billing projection', () => {
  it.each([false, true])('prices models, totals, periods and diagnostics before the Guest/Pro allowlist (details=%s)', async (canViewDetails) => {
    mocks.billing.mockResolvedValue(billing());
    const projection = await publicDashboardWithBilling(snapshot(), canViewDetails);
    const visible = projection.data;

    expect(projection.pricingGeneration).toBe(2);
    expect(visible.models[0]).toMatchObject({ modelName: 'k3.1-pro', cost: 12.5, missingPricing: false, shareOfCost: 1 });
    expect(visible.models[0].unitPricing).toEqual(billing().breakdown!.models[0].unitPricing);
    expect(visible.sources[0]).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(visible.daily[0]).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(visible.daily[0].modelBreakdowns[0]).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(visible.monthly[0]).toMatchObject({ cost: 12.5 });
    expect(visible.monthly[0].modelBreakdowns[0]).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(visible.totals).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(visible.costs).toMatchObject({
      totalCost: 12.5, avgDailyCost: 12.5, blendedCostPerMillion: 12500,
      pricedTokens: 1000, unpricedTokens: 0, tokenCoverageRate: 1,
      pricedModelCount: 1, totalModelCount: 1, modelCoverageRate: 1,
      peakDay: { date: '2026-11-01', cost: 12.5, tokens: 1000 }, unpricedModels: [],
    });
    expect(visible.projects).toHaveLength(canViewDetails ? 1 : 0);
    expect(JSON.stringify(visible)).not.toContain('private-');
    expect(JSON.stringify(visible)).not.toContain('estimatedCostUsd');
  });

  it('falls back to the sanitized snapshot when Billing is unavailable', async () => {
    mocks.billing.mockRejectedValue(new Error('ledger unavailable'));
    const original = snapshot();
    const projection = await publicDashboardWithBilling(original);
    expect(projection.data).toEqual(publicDashboardSummary(original));
    expect(projection.data.models[0].missingPricing).toBe(true);
    expect(projection.pricingGeneration).toBeUndefined();
  });

  it('applies the same projection to the public API and invalidates ETags by pricing generation', async () => {
    mocks.read.mockResolvedValue(snapshot());
    mocks.billing.mockResolvedValue(billing(2));
    const url = 'http://site/api/dashboard/usage?range=30d';
    const first = await dashboardUsageGet(new Request(url));
    const firstBody = await first.json();
    const tag = first.headers.get('etag')!;
    expect(firstBody.models[0]).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(firstBody.models[0].unitPricing).toEqual(billing().breakdown!.models[0].unitPricing);
    expect(firstBody.totals.cost).toBe(12.5);
    expect(firstBody.costs.unpricedModels).toEqual([]);

    const same = await dashboardUsageGet(new Request(url, { headers: { 'If-None-Match': tag } }));
    expect(same.status).toBe(304);

    mocks.billing.mockResolvedValue(billing(3));
    const newerRelease = await dashboardUsageGet(new Request(url, { headers: { 'If-None-Match': tag } }));
    expect(newerRelease.status).toBe(200);
    expect(newerRelease.headers.get('etag')).not.toBe(tag);
  });

  it('uses the identical release-aware validator for SSR and the following public poll', async () => {
    mocks.read.mockResolvedValue(snapshot());
    mocks.billing.mockResolvedValue(billing(2));
    const page = await TokenDashboardPage();
    const response = await dashboardUsageGet(new Request('http://site/api/dashboard/usage?range=30d'));
    expect(page.props.data.models[0]).toMatchObject({ cost: 12.5, missingPricing: false });
    expect(page.props.initialValidator).toBe(response.headers.get('etag'));
  });
});
