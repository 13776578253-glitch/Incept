// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import zh from '../messages/zh.json';
import en from '../messages/en.json';
import { emptyDashboard, type BillingReadResponse, type UsageRange } from '../domain';
import { resetDashboardPreferences, writeDashboardPreferences } from '../react/dashboard-preferences';
import { clearSnapshots } from '../react/hooks/client-snapshots';
import { useBillingPreview } from '../react/hooks/use-billing-preview';
import { buildReferenceTrendDays } from '../react/sections/overview/reference-cost-trend';
import { ProjectsSection } from '../react/sections/projects/projects-section';
import { ModelsSection } from '../react/sections/models/models-section';
import { CompositionAndModels } from '../react/sections/workbench/composition-and-models';
import { applyOfficialBillingToDashboard } from '../usage/publication';
import { TokenDashboardFeature } from '../react/token-dashboard-feature';

afterEach(() => {
  cleanup();
  clearSnapshots('owner');
  resetDashboardPreferences();
  vi.unstubAllGlobals();
});

function withMessages(children: React.ReactNode) {
  return <NextIntlClientProvider locale="zh" timeZone="Asia/Singapore" messages={{ dashboard: zh }}>{children}</NextIntlClientProvider>;
}

it('Guest sees the workbench overview and the minimalist Diagnostics checklist without private records', async () => {
  render(withMessages(<TokenDashboardFeature data={emptyDashboard()} />));
  expect(screen.getByRole('button', { name: zh.page.range30d })).toBeDefined();
  expect(screen.getByRole('heading', { name: zh.workbench.trendTitle })).toBeDefined();
  expect(screen.getByRole('heading', { name: zh.workbench.modelsTitle })).toBeDefined();
  expect(screen.getByRole('tab', { name: zh.workbench.tabVolume })).toBeDefined();
  expect(screen.getByRole('tab', { name: zh.workbench.tabMigration })).toBeDefined();
  expect(screen.getByRole('tab', { name: zh.workbench.tabCalendar })).toBeDefined();
  expect(screen.queryByRole('tab', { name: zh.workbench.tabCache })).toBeNull();
  expect(screen.queryByRole('tab', { name: zh.workbench.tabCost })).toBeNull();
  expect(screen.queryByRole('button', { name: '导入' })).toBeNull();
  expect(screen.queryByRole('heading', { name: zh.costs.reference.diagnostics })).toBeNull();

  // Healthy Guest view renders zero diagnostics modal or notice chrome
  expect(screen.queryByRole('button', { name: zh.workbench.diagnosticsOpen })).toBeNull();
  expect(screen.queryByRole('button', { name: zh.workbench.noticeTriggerLabel })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('无权限查看')).toBeNull();
});

it('restricted project panels never render private records or interactive data controls', () => {
  const data = emptyDashboard();
  data.projects = [{ ...data.totals, projectKey: 'private-key', projectName: 'Private project', workspacePath: 'private-path',
    modelsUsed: [], shareOfTokens: 1, shareOfCost: 1, lastActivity: '2026-10-14' }];
  render(withMessages(<ProjectsSection data={data} canViewDetails={false} />));
  expect(screen.getAllByText('无权限查看')).toHaveLength(3);
  expect(screen.queryByText('Private project')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});

it('Pro sees project records when permitted while import remains Owner-only', async () => {
  const data = emptyDashboard();
  data.projects = [{ ...data.totals, projectKey: 'readable-key', projectName: 'Readable project',
    modelsUsed: [], shareOfTokens: 1, shareOfCost: 1, lastActivity: '2026-10-14' }];
  render(withMessages(
    <>
      <TokenDashboardFeature data={data} canViewDetails />
      <ProjectsSection data={data} canViewDetails />
    </>,
  ));
  expect(screen.getByText('Readable project')).toBeDefined();
  expect(screen.queryByText('无权限查看')).toBeNull();
  expect(screen.queryByRole('button', { name: '导入' })).toBeNull();
});

it('shows the reviewed USD total and coverage to an Owner, then clears them when a window is unavailable', async () => {
  const data = emptyDashboard();
  data.totals.cost = 999;
  const cost = { estimatedCostUsd: '1.25', estimatedTokens: 60, unpricedTokens: 20, excludedTokens: 40 };
  const channel = { estimatedCostUsd: '0.25', estimatedTokens: 20, unpricedTokens: 0, excludedTokens: 0 };
  const fetchDashboard = vi.fn(async (url: string) => {
    if (url === '/api/dashboard/billing?range=30d') {
      return Response.json({ range: '30d', ...cost, tokens: 120, recordedUnknownCurrency: 1, asOf: '2026-10-28T01:00:00Z',
        revision: 3287, liveRevision: 3288, unpricedGroups: 1, conflicted: 2, breakdown: {
          days: [{ day: '2026-10-28', ...cost }],
          models: [{ model: 'provider/model', ...cost, channels: [
            { channel: 'claudeCode', ...channel },
            { channel: 'codex', estimatedCostUsd: '1.00', estimatedTokens: 40, unpricedTokens: 20, excludedTokens: 40 },
          ] }],
          unpriced: [{ channel: 'codex', model: 'provider/unknown', reason: 'RATE_NOT_FOUND', observations: 1 }],
        } });
    }
    if (url.startsWith('/api/dashboard/billing?')) return new Response(null, { status: 503 });
    return Response.json({ ...emptyDashboard('7d'), checkedAt: new Date().toISOString() });
  });
  vi.stubGlobal('fetch', fetchDashboard);
  writeDashboardPreferences({ modules: { cacheHitRate: true, performance: true, referenceCost: true } });
  render(withMessages(<TokenDashboardFeature data={data} canImport billingPreviewEnabled />));
  await waitFor(() => expect(screen.getAllByText('$1.25').length).toBeGreaterThan(0));
  expect(screen.getByText(/估算覆盖率 75%/)).toBeDefined();
  expect(screen.getByText(/计费正在从版本 3287 更新至 3288/)).toBeDefined();
  expect(screen.queryByText('$999.00')).toBeNull();

  // Quiet rightmost notice cue surfaces unpriced model without heavy modal overlay;
  // pricing management link stays hidden when pricingMaintenanceEnabled is not set
  const noticeTrigger = screen.getByRole('button', { name: zh.workbench.noticeTriggerLabel });
  fireEvent.click(noticeTrigger);
  const noticePopover = screen.getByTestId('dashboard-notice-popover');
  expect(within(noticePopover).getByText(/provider\/unknown/)).toBeDefined();
  expect(within(noticePopover).queryByRole('link', { name: zh.workbench.noticeViewInSettings })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });

  // Switch to cost trend tab in main workbench
  fireEvent.click(screen.getByRole('tab', { name: zh.workbench.tabCost }));
  expect(screen.getByRole('button', { name: '2026-10-28: $1.25' })).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: zh.page.range7d }));
  await waitFor(() => expect(screen.getByText(zh.costs.reference.unavailable)).toBeDefined());
  expect(screen.queryByText('$1.25')).toBeNull();
});

it('keeps the current billing state during refresh and loads anew when the range changes', async () => {
  const respondTo: ((response: Response) => void)[] = [];
  const fetchBilling = vi.fn(() => new Promise<Response>(resolve => {
    respondTo.push(resolve);
  }));
  vi.stubGlobal('fetch', fetchBilling);
  const { result, rerender } = renderHook(
    ({ range, cycle }: { range: UsageRange; cycle: number }) => useBillingPreview(true, range, cycle),
    { initialProps: { range: '30d', cycle: 0 } },
  );
  const first: BillingReadResponse = {
    range: '30d', estimatedCostUsd: '1.25', estimatedTokens: 60, unpricedTokens: 20, excludedTokens: 40,
    members: 3, tokens: 120, recordedUnknownCurrency: 1, asOf: '2026-10-28T01:00:00Z',
    run: 'first', revision: 1, catalog: 'test',
  };
  const second = { ...first, estimatedCostUsd: '2.50', estimatedTokens: 80, unpricedTokens: 0, revision: 2, run: 'second' };
  const respond = (index: number, response: Response) => act(async () => respondTo[index](response));

  expect(result.current).toEqual({ status: 'loading' });
  await respond(0, Response.json(first));
  rerender({ range: '30d', cycle: 1 });
  expect(result.current).toEqual({ status: 'ready', data: first });
  await respond(1, Response.json(second));
  expect(result.current).toEqual({ status: 'ready', data: second });

  rerender({ range: '30d', cycle: 2 });
  expect(result.current).toEqual({ status: 'ready', data: second });
  await respond(2, new Response(null, { status: 503 }));
  expect(result.current).toEqual({ status: 'unavailable' });
  rerender({ range: '30d', cycle: 3 });
  expect(result.current).toEqual({ status: 'unavailable' });

  rerender({ range: '7d', cycle: 3 });
  expect(result.current).toEqual({ status: 'loading' });
  // Switching back reuses the still-running 30d request instead of aborting and re-issuing it.
  rerender({ range: '30d', cycle: 3 });
  expect(result.current).toEqual({ status: 'loading' });
  expect(fetchBilling).toHaveBeenCalledTimes(5);
  await respond(3, Response.json(second));
  expect(result.current).toEqual({ status: 'ready', data: second });

  // A newer cycle supersedes the older request for the same range while keeping the last ready value visible.
  rerender({ range: '30d', cycle: 4 });
  expect(result.current).toEqual({ status: 'ready', data: second });
  rerender({ range: '30d', cycle: 5 });
  expect(fetchBilling).toHaveBeenCalledTimes(7);
  await respond(5, Response.json(first));
  expect(result.current).toEqual({ status: 'ready', data: second });
  await respond(6, Response.json({ ...first, run: 'latest' }));
  expect(result.current).toEqual({ status: 'ready', data: { ...first, run: 'latest' } });
});

it('reuses cached ready billing snapshots across range switches without double-fetching and clears cache when disabled', async () => {
  const billingFor = (range: UsageRange, cost: string): BillingReadResponse => ({
    range, estimatedCostUsd: cost, estimatedTokens: 60, unpricedTokens: 0, excludedTokens: 0,
    members: 2, tokens: 60, recordedUnknownCurrency: 0, asOf: '2026-10-28T01:00:00Z',
    run: 'reuse', revision: 10, liveRevision: 10, catalog: 'test',
  });
  const fetchMock = vi.fn(async (url: string) => {
    const range = new URL(url, 'http://localhost').searchParams.get('range') as UsageRange;
    if (url.startsWith('/api/dashboard/billing')) return Response.json(billingFor(range, range === '7d' ? '2.00' : '1.00'));
    return Response.json({ ...emptyDashboard(range), checkedAt: new Date().toISOString(), sync: { readMode: 'v2', dataRevision: 10 } });
  });
  vi.stubGlobal('fetch', fetchMock);

  const initial = { ...emptyDashboard('30d'), sync: { readMode: 'v2' as const, dataRevision: 10 } };
  render(withMessages(<TokenDashboardFeature data={initial} canImport billingPreviewEnabled />));
  await waitFor(() => expect(screen.getByText('$1.00')).toBeDefined());
  const billingCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/dashboard/billing')).length;
  expect(billingCalls()).toBe(1);

  fireEvent.click(screen.getByRole('button', { name: zh.page.range7d }));
  await waitFor(() => expect(screen.getByText('$2.00')).toBeDefined());
  expect(billingCalls()).toBe(2);

  // Returning to 30d at the same revision/cycle reuses cached billing without another request.
  fireEvent.click(screen.getByRole('button', { name: zh.page.range30d }));
  await waitFor(() => expect(screen.getByText('$1.00')).toBeDefined());
  expect(billingCalls()).toBe(2);

  // Disabling billing preview clears cached state cleanly.
  const { result, rerender } = renderHook(
    ({ enabled, range, cycle }: { enabled: boolean; range: UsageRange; cycle: number }) => useBillingPreview(enabled, range, cycle),
    { initialProps: { enabled: true, range: '30d', cycle: 0 } },
  );
  await waitFor(() => expect(result.current?.status).toBe('ready'));
  rerender({ enabled: false, range: '30d', cycle: 0 });
  expect(result.current).toBeUndefined();
  rerender({ enabled: true, range: '30d', cycle: 0 });
  expect(result.current).toEqual({ status: 'loading' });
  await waitFor(() => expect(result.current?.status).toBe('ready'));
  expect(billingCalls()).toBe(4);
});

it('preserves channel selection across range switches, formats sub-cent totals without rounding to zero, and toggles billing disclosures', async () => {
  const data = emptyDashboard('30d');
  const makeSnapshot = (range: UsageRange, claudeUsd: string, codexUsd: string) => ({
    range,
    estimatedCostUsd: range === 'all' ? '4.00' : '0.0042',
    estimatedTokens: 150,
    unpricedTokens: 50,
    excludedTokens: 10,
    tokens: 210,
    recordedUnknownCurrency: 0,
    asOf: '2026-10-28T01:00:00Z',
    revision: 3290,
    liveRevision: 3290,
    unpricedGroups: 1,
    conflicted: 0,
    breakdown: {
      days: [
        { day: '2026-10-27', estimatedCostUsd: '0', estimatedTokens: 0, unpricedTokens: 50, excludedTokens: 0 },
        { day: '2026-10-28', estimatedCostUsd: range === 'all' ? '4.00' : '0.0042', estimatedTokens: 150, unpricedTokens: 0, excludedTokens: 10 },
      ],
      models: [{
        model: 'deepseek/v4.1-flash',
        estimatedCostUsd: range === 'all' ? '4.00' : '0.0042',
        estimatedTokens: 150,
        unpricedTokens: 0,
        excludedTokens: 0,
        channels: [
          { channel: 'claudeCode', estimatedCostUsd: claudeUsd, estimatedTokens: 50, unpricedTokens: 0, excludedTokens: 0 },
          { channel: 'codex', estimatedCostUsd: codexUsd, estimatedTokens: 100, unpricedTokens: 0, excludedTokens: 0 },
        ],
      }],
      unpriced: [{ channel: 'codex', model: 'provider/new-model', reason: 'RATE_NOT_FOUND', observations: 2 }],
    },
  });

  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/dashboard/billing?range=30d') return Response.json(makeSnapshot('30d', '0.0042', '0.00'));
    if (url === '/api/dashboard/billing?range=all') return Response.json(makeSnapshot('all', '1.50', '2.50'));
    return Response.json({ ...emptyDashboard('all'), checkedAt: new Date().toISOString() });
  }));

  writeDashboardPreferences({ modules: { cacheHitRate: true, performance: true, referenceCost: true } });
  render(withMessages(<TokenDashboardFeature data={data} canImport billingPreviewEnabled />));
  await waitFor(() => expect(screen.getByText('<$0.01')).toBeDefined());
  expect(screen.queryByText('$0.00')).toBeNull();

  const noticeBtn = screen.getByRole('button', { name: zh.workbench.noticeTriggerLabel });
  fireEvent.click(noticeBtn);
  const noticePopover = screen.getByTestId('dashboard-notice-popover');
  expect(within(noticePopover).getByText(/provider\/new-model/)).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: zh.page.rangeAll }));
  await waitFor(() => expect(screen.getByText('$4.00')).toBeDefined());
  expect(within(screen.getByTestId('dashboard-notice-popover')).getByText(/provider\/new-model/)).toBeDefined();

  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(screen.getByRole('tab', { name: zh.workbench.tabCost }));
  expect(screen.getByRole('button', { name: '2026-10-28: $4.00' })).toBeDefined();
});

it('keeps en and zh costs.reference localization keys aligned without Chinese full stops', () => {
  const collectKeys = (node: unknown, prefix = ''): string[] => {
    if (!node || typeof node !== 'object') return [prefix];
    return Object.entries(node as Record<string, unknown>)
      .flatMap(([key, value]) => collectKeys(value, prefix ? `${prefix}.${key}` : key));
  };
  const collectStrings = (node: unknown): string[] => {
    if (typeof node === 'string') return [node];
    if (!node || typeof node !== 'object') return [];
    return Object.values(node as Record<string, unknown>).flatMap(collectStrings);
  };
  expect(collectKeys(zh.costs.reference).sort()).toEqual(collectKeys(en.costs.reference).sort());
  for (const text of collectStrings(zh.costs.reference)) {
    expect(text).not.toContain('。');
  }
});

it('fills continuous calendar dates for all-range reference cost trend and preserves model ranking prices for Owner', async () => {
  const allData = {
    range: 'all',
    estimatedCostUsd: '3.00',
    estimatedTokens: 300,
    unpricedTokens: 0,
    excludedTokens: 0,
    members: 2,
    tokens: 300,
    recordedUnknownCurrency: 0,
    asOf: '2026-10-28T01:00:00Z',
    run: 'continuous',
    revision: 3331,
    catalog: 'test',
    breakdown: {
      days: [
        { day: '2026-10-26', estimatedCostUsd: '1.00', estimatedTokens: 100, unpricedTokens: 0, excludedTokens: 0 },
        { day: '2026-10-28', estimatedCostUsd: '2.00', estimatedTokens: 200, unpricedTokens: 0, excludedTokens: 0 },
      ],
      models: [],
      unpriced: [],
    },
  } satisfies BillingReadResponse;

  expect(buildReferenceTrendDays(allData).map(day => [day.day, day.estimatedCostUsd])).toEqual([
    ['2026-10-26', '1.00'],
    ['2026-10-27', '0'],
    ['2026-10-28', '2.00'],
  ]);

  const data = emptyDashboard('30d');
  data.totals.cost = 999;
  data.models = [{
    modelName: 'gpt-5.4',
    displayName: 'GPT-5.4',
    provider: 'openai',
    source: 'Codex',
    sourcesUsed: ['Codex'],
    inputTokens: 100,
    outputTokens: 50,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    totalTokens: 150,
    cost: 12.34,
    shareOfTokens: 1,
    shareOfCost: 1,
    cacheHitRate: 0,
    missingPricing: false,
    sessionCount: 1,
    activeDays: 1,
  }];

  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/dashboard/billing?range=30d') return Response.json({ ...allData, range: '30d' });
    return Response.json(data);
  }));

  writeDashboardPreferences({ modules: { cacheHitRate: true, performance: true, referenceCost: true } });
  render(withMessages(<TokenDashboardFeature data={data} canImport billingPreviewEnabled />));
  await waitFor(() => expect(screen.getAllByText('$3.00').length).toBeGreaterThan(0));
  expect(screen.queryByText('$999.00')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: zh.workbench.curatedFilterOn }));
  expect(screen.getAllByText('$12.34').length).toBeGreaterThan(0);
});

it('reconciles managed billing prices onto model ranking, models table, sources, and drops Unpriced on codex-auto-review', async () => {
  const data = emptyDashboard('30d');
  data.sync = { readMode: 'v2', dataRevision: 3336 };
  data.dateRange = { from: '2026-09-29', to: '2026-10-28', activeDays: 1, calendarDays: 30 };
  data.daily = [{
    date: '2026-10-28',
    inputTokens: 1000,
    outputTokens: 500,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    totalTokens: 1500,
    cost: 1.0,
    modelsUsed: [],
    modelBreakdowns: [],
  }];
  const baseModel = {
    inputTokens: 100,
    outputTokens: 50,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    sessionCount: 1,
    activeDays: 1,
    cacheHitRate: 0,
  };
  data.models = [
    {
      ...baseModel,
      modelName: 'gemini-3.8-flash-n',
      displayName: 'gemini-3.8-flash-n',
      provider: 'gemini',
      source: 'Antigravity',
      sourcesUsed: ['Antigravity'],
      totalTokens: 200,
      cost: 300,
      shareOfTokens: 0.4,
      shareOfCost: 0.6,
      missingPricing: false,
    },
    {
      ...baseModel,
      modelName: 'gemini-3.8-flash-tiered',
      displayName: 'gemini-3.8-flash-tiered',
      provider: 'gemini',
      source: 'Antigravity',
      sourcesUsed: ['Antigravity'],
      totalTokens: 100,
      cost: 100,
      shareOfTokens: 0.2,
      shareOfCost: 0.2,
      missingPricing: false,
    },
    {
      ...baseModel,
      modelName: 'gemini-4-hydrogen',
      displayName: 'gemini-4-hydrogen',
      provider: 'gemini',
      source: 'Antigravity',
      sourcesUsed: ['Antigravity'],
      totalTokens: 100,
      cost: 0,
      shareOfTokens: 0.1,
      shareOfCost: 0,
      missingPricing: true,
    },
    {
      ...baseModel,
      modelName: 'gpt-6.1-terra',
      displayName: 'gpt-6.1-terra',
      provider: 'openai',
      source: 'Codex CLI',
      sourcesUsed: ['Codex CLI'],
      totalTokens: 100,
      cost: 0,
      shareOfTokens: 0.1,
      shareOfCost: 0,
      missingPricing: true,
    },
    {
      ...baseModel,
      modelName: 'codex-auto-review',
      displayName: 'Codex Auto-review',
      provider: 'openai',
      source: 'Codex CLI',
      sourcesUsed: ['Codex CLI'],
      totalTokens: 100,
      cost: 0,
      shareOfTokens: 0.1,
      shareOfCost: 0,
      missingPricing: true,
    },
    {
      ...baseModel,
      modelName: 'gemini-4-argon-trial',
      displayName: 'gemini-4-argon-trial',
      provider: 'gemini',
      source: 'Antigravity',
      sourcesUsed: ['Antigravity'],
      totalTokens: 50,
      cost: 0,
      shareOfTokens: 0.05,
      shareOfCost: 0,
      missingPricing: true,
    },
    {
      ...baseModel,
      modelName: 'claude-opus-5-5',
      displayName: 'Claude Opus 5.5',
      provider: 'claude',
      source: 'Claude Code',
      sourcesUsed: ['Claude Code'],
      totalTokens: 500,
      cost: 0,
      shareOfTokens: 0.03,
      shareOfCost: 0,
      missingPricing: true,
    },
    {
      ...baseModel,
      modelName: 'claude-opus-5-5-low',
      displayName: 'Claude Opus 5.5 Low',
      provider: 'claude',
      source: 'Antigravity',
      sourcesUsed: ['Antigravity'],
      totalTokens: 50,
      cost: 0,
      shareOfTokens: 0.02,
      shareOfCost: 0,
      missingPricing: true,
    },
  ];
  data.sources = [
    {
      sourceId: 'antigravity',
      label: 'Antigravity',
      descriptionKey: 'antigravity',
      status: 'active',
      totalTokens: 500,
      inputTokens: 300,
      outputTokens: 200,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      cost: 400,
      missingPricing: true,
      sessionCount: 2,
      modelsUsed: ['gemini-4-hydrogen'],
      shareOfTokens: 0.5,
      shareOfCost: 0.8,
    },
    {
      sourceId: 'codex',
      label: 'Codex CLI',
      descriptionKey: 'codex',
      status: 'active',
      totalTokens: 200,
      inputTokens: 100,
      outputTokens: 100,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      cost: 0,
      missingPricing: true,
      sessionCount: 1,
      modelsUsed: ['gpt-6.1-terra'],
      shareOfTokens: 0.5,
      shareOfCost: 0.2,
    },
  ];

  // Without billing preview, codex-auto-review still never renders Unpriced badge.
  const withoutBilling = render(withMessages(<ModelsSection data={data} />));
  const autoReviewRowGuest = screen.getByText('codex-auto-review').closest('tr')!;
  expect(within(autoReviewRowGuest).queryByText(zh.models.table.unpricedBadge)).toBeNull();
  const terraRowGuest = screen.getAllByText('gpt-6.1-terra')[0].closest('tr')!;
  expect(within(terraRowGuest).getByText(zh.models.table.unpricedBadge)).toBeDefined();
  withoutBilling.unmount();

  const billing: BillingReadResponse = {
    range: '30d',
    estimatedCostUsd: '545.46',
    estimatedTokens: 600,
    unpricedTokens: 500,
    excludedTokens: 100,
    members: 8,
    tokens: 1200,
    recordedUnknownCurrency: 0,
    asOf: '2026-10-28T01:00:00Z',
    run: 'reconcile',
    revision: 3336,
    catalog: 'test',
    breakdown: {
      days: [{ day: '2026-10-28', estimatedCostUsd: '545.46', estimatedTokens: 600, unpricedTokens: 500, excludedTokens: 100 }],
      models: [
        {
          model: 'gemini-3.8-flash',
          estimatedCostUsd: '400.00',
          estimatedTokens: 300,
          unpricedTokens: 0,
          excludedTokens: 0,
          channels: [{ channel: 'antigravity', estimatedCostUsd: '400.00', estimatedTokens: 300, unpricedTokens: 0, excludedTokens: 0 }],
        },
        {
          model: 'gemini-4-hydrogen',
          estimatedCostUsd: '104.81',
          estimatedTokens: 100,
          unpricedTokens: 0,
          excludedTokens: 0,
          channels: [{ channel: 'antigravity', estimatedCostUsd: '104.81', estimatedTokens: 100, unpricedTokens: 0, excludedTokens: 0 }],
        },
        {
          model: 'gpt-6.1-terra',
          estimatedCostUsd: '36.18',
          estimatedTokens: 100,
          unpricedTokens: 0,
          excludedTokens: 0,
          channels: [{ channel: 'codex', estimatedCostUsd: '36.18', estimatedTokens: 100, unpricedTokens: 0, excludedTokens: 0 }],
        },
        {
          model: 'gemini-4-argon',
          estimatedCostUsd: '4.38',
          estimatedTokens: 50,
          unpricedTokens: 0,
          excludedTokens: 0,
          channels: [{ channel: 'antigravity', estimatedCostUsd: '4.38', estimatedTokens: 50, unpricedTokens: 0, excludedTokens: 0 }],
        },
        {
          model: 'codex-auto-review',
          estimatedCostUsd: '0',
          estimatedTokens: 0,
          unpricedTokens: 0,
          excludedTokens: 100,
          channels: [{ channel: 'codex', estimatedCostUsd: '0', estimatedTokens: 0, unpricedTokens: 0, excludedTokens: 100 }],
        },
        {
          model: 'claude-opus-5-5',
          estimatedCostUsd: '0.09',
          estimatedTokens: 50,
          unpricedTokens: 500,
          excludedTokens: 0,
          channels: [
            { channel: 'claudeCode', estimatedCostUsd: '0', estimatedTokens: 0, unpricedTokens: 500, excludedTokens: 0 },
            { channel: 'antigravity', estimatedCostUsd: '0.09', estimatedTokens: 50, unpricedTokens: 0, excludedTokens: 0 },
          ],
        },
      ],
      unpriced: [],
    },
  };

  const reconciled = applyOfficialBillingToDashboard(data, billing);
  expect(reconciled.aligned).toBe(true);
  expect(reconciled.excludedModels.has('codex-auto-review')).toBe(true);
  expect(reconciled.data.daily[0].cost).toBe(545.46);

  // Revision mismatch refuses to stitch Usage and Billing across generations.
  const mismatched = applyOfficialBillingToDashboard(
    { ...data, sync: { readMode: 'v2', dataRevision: 9999 } },
    billing,
  );
  expect(mismatched.aligned).toBe(false);
  expect(mismatched.data.totals.cost).toBe(data.totals.cost);

  const byName = new Map(reconciled.data.models.map(m => [m.modelName, m]));
  expect(byName.get('gemini-3.8-flash-n')).toMatchObject({ cost: 300, missingPricing: false });
  expect(byName.get('gemini-3.8-flash-tiered')).toMatchObject({ cost: 100, missingPricing: false });
  expect(byName.get('gemini-4-hydrogen')).toMatchObject({ cost: 104.81, missingPricing: false });
  expect(byName.get('gpt-6.1-terra')).toMatchObject({ cost: 36.18, missingPricing: false });
  expect(byName.get('gemini-4-argon-trial')).toMatchObject({ cost: 4.38, missingPricing: false });
  expect(byName.get('claude-opus-5-5')).toMatchObject({ cost: 0, missingPricing: true });
  expect(byName.get('claude-opus-5-5-low')).toMatchObject({ cost: 0.09, missingPricing: false });
  expect(reconciled.data.sources[0].cost).toBeCloseTo(509.28, 6);
  expect(reconciled.data.sources[0].missingPricing).toBe(false);
  expect(reconciled.data.sources[1]).toMatchObject({ sourceId: 'codex', cost: 36.18, missingPricing: false });

  render(withMessages(<ModelsSection data={reconciled.data} excludedModels={reconciled.excludedModels} />));
  expect(within(screen.getAllByText('gemini-4-hydrogen')[0].closest('tr')!).getByText('$104.81')).toBeDefined();
  expect(within(screen.getAllByText('gpt-6.1-terra')[0].closest('tr')!).getByText('$36.18')).toBeDefined();
  expect(within(screen.getAllByText('gemini-4-argon-trial')[0].closest('tr')!).getByText('$4.38')).toBeDefined();
  const autoReviewRowOwner = screen.getByText('codex-auto-review').closest('tr')!;
  expect(within(autoReviewRowOwner).getByText('—')).toBeDefined();
  expect(within(autoReviewRowOwner).queryByText(zh.models.table.unpricedBadge)).toBeNull();
  const opusRow = screen.getByText('claude-opus-5-5').closest('tr')!;
  expect(within(opusRow).getByText(zh.models.table.unpricedBadge)).toBeDefined();
});

it('keeps excluded automatic-review usage out of workbench pricing warnings', () => {
  const data = emptyDashboard('30d');
  data.models = [{
    ...data.totals,
    modelName: 'codex-auto-review',
    displayName: 'Codex Auto-review',
    provider: 'openai',
    source: 'Codex CLI',
    totalTokens: 95_590_000,
    cost: 0,
    missingPricing: true,
    shareOfTokens: 1,
    shareOfCost: 0,
    cacheHitRate: 0.8,
    sessionCount: 1,
    activeDays: 1,
  }];
  render(withMessages(<CompositionAndModels data={data} viewMode="range" selectedDay={null} onInspectModelCache={vi.fn()} />));
  const row = screen.getByText('Codex Auto-review').closest('tr')!;
  expect(within(row).queryByText(zh.workbench.unpricedBadge)).toBeNull();
  expect(row.lastElementChild?.textContent).toBe('—');
});

it('displays published unit rates when expanding a priced Kimi row', () => {
  const data = emptyDashboard('30d');
  data.models = [{
    ...data.totals,
    modelName: 'kimi-k3.1-pro',
    displayName: 'kimi-k3.1-pro',
    provider: 'kimi',
    source: 'Claude Code',
    totalTokens: 107_080_000,
    cost: 25.24,
    missingPricing: false,
    shareOfTokens: 1,
    shareOfCost: 1,
    cacheHitRate: 0.991,
    sessionCount: 1,
    activeDays: 1,
    unitPricing: { inputPerMillion: 2, outputPerMillion: 10, cacheReadPerMillion: 0.2,
      cacheWriteTtlPerMillion: { '5m': 2, '1h': 4 }, basis: 'published' },
  }];
  render(withMessages(<CompositionAndModels data={data} viewMode="range" selectedDay={null} onInspectModelCache={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: zh.workbench.expandRow.replace('{model}', 'kimi-k3.1-pro') }));
  expect(screen.getByText(/输入 \$2\.00 · 输出 \$10\.00/).textContent).toContain('5 分钟 $2.00 / 1 小时 $4.00');
  expect(screen.queryByText(zh.workbench.pricingUnavailable)).toBeNull();
  expect(screen.getByText('$25.24')).toBeDefined();
});

it.each([0, 2])('inserts model detail immediately after row %s without replacing neighboring models', (index) => {
  const data = emptyDashboard('30d');
  const names = ['first-model', 'middle-model', 'last-model'];
  data.models = names.map((modelName, rank) => ({
    ...data.totals, modelName, displayName: modelName, provider: 'other', source: 'Kimi Code',
    totalTokens: (3 - rank) * 1_000_000, missingPricing: false,
    shareOfTokens: 1 / 3, shareOfCost: 0, cacheHitRate: 0, sessionCount: 1, activeDays: 1,
  }));
  const { container } = render(withMessages(<CompositionAndModels data={data} viewMode="range" selectedDay={null} onInspectModelCache={vi.fn()} />));
  const button = screen.getByRole('button', { name: zh.workbench.expandRow.replace('{model}', names[index]) });
  const parent = button.closest('tr');
  const before = [...container.querySelectorAll('tbody tr')];
  fireEvent.click(button);
  expect(parent?.nextElementSibling?.getAttribute('data-expanded-detail')).toBe('true');
  expect([...container.querySelectorAll('tbody tr:not([data-expanded-detail])')]).toEqual(before);
});
