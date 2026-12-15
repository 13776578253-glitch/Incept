// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emptyDashboard, type TokenDashboardData } from '@incept/dashboard/domain';
import { TokenDashboardPage } from '@incept/dashboard/next';
import { dashboardUsageRepresentation } from '../next/usage-validator';
import en from '@incept/dashboard/messages/en';
import zh from '@incept/dashboard/messages/zh';

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@incept/dashboard/adapters', () => ({ readDashboardSnapshot: mocks.load }));

const tokens = {
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
  cacheCreationTokens: 0, reasoningTokens: 0, totalTokens: 0, cost: 0,
};
const emptyData: TokenDashboardData = {
  range: '30d',
  updatedAt: '2026-10-01T04:00:00Z',
  dateRange: { from: '—', to: '—', activeDays: 0 },
  totals: {
    ...tokens, cacheHitRate: 0, outputToInputRatio: 0, sessionCount: 0, projectCount: 0,
  },
  daily: [], monthly: [], models: [], sources: [], projects: [], sessions: [],
  costs: {
    totalCost: 0, avgDailyCost: 0, peakDay: { date: '—', cost: 0, tokens: 0 },
    blendedCostPerMillion: 0, estimatedCacheSavings: 0, pricedTokens: 0,
    unpricedTokens: 0, tokenCoverageRate: 100, pricedModelCount: 0,
    totalModelCount: 0, modelCoverageRate: 100, unpricedModels: [],
  },
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('package server/client composition', () => {
  it('projects Guest and Pro data before handing it to the client', async () => {
    const data = { ...emptyData, collectionIssues: ['private-issue'], projects: [{ ...tokens, projectKey: 'project', projectName: 'Project',
      workspacePath: 'private-path', sessionCount: 1, shareOfTokens: 1, shareOfCost: 1, lastActivity: '2026-10-14', modelsUsed: [] }] };
    mocks.load.mockResolvedValue(data);
    const guest = await TokenDashboardPage();
    expect(guest.props.data.projects).toEqual([]);
    expect(guest.props.canViewDetails).toBe(false);
    expect(guest.props.initialValidator).toBe(dashboardUsageRepresentation(guest.props.data, false).validator);
    const pro = await TokenDashboardPage({ canViewDetails: true });
    expect(pro.props.data.projects[0].projectName).toBe('Project');
    expect(pro.props.canImport).toBe(false);
    expect(JSON.stringify(pro.props.data)).not.toContain('private-');
    expect(pro.props.initialValidator).toBe(dashboardUsageRepresentation(pro.props.data, true).validator);
    expect(pro.props.initialValidator).not.toBe(guest.props.initialValidator);
  });
  it('renders a loading shell when history is absent without waiting for native collection', async () => {
    mocks.load.mockResolvedValue(null);
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    expect((await TokenDashboardPage()).props.initialValidator).toBeUndefined();
    render(<NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Singapore">{await TokenDashboardPage()}</NextIntlClientProvider>);
    expect(screen.getByText(zh.page.loadingFirst)).toBeDefined();
    expect(screen.getByRole('region', { name: zh.workbench.trendTitle })).toBeDefined();
    expect(screen.queryByText(zh.overview.title)).toBeNull();
    expect(screen.queryByText(zh.overview.kpi.knownTokens)).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(zh.page.title);
  });
  it.each([
    [{ ok: true, json: async () => emptyDashboard('30d') }, zh.page.noSnapshot],
    [{ ok: false }, zh.page.firstLoadFailed],
  ] as const)('settles the workbench without a snapshot when the request finishes', async (response, message) => {
    mocks.load.mockResolvedValue(null);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    render(<NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Singapore">{await TokenDashboardPage()}</NextIntlClientProvider>);
    expect(await screen.findByText(message)).toBeDefined();
    expect(screen.queryByText(zh.page.loadingFirst)).toBeNull();
    expect(screen.queryByText(zh.workbench.totalThroughput)).toBeNull();
    expect(screen.getByRole('progressbar').getAttribute('aria-busy')).toBe('false');
  });
  it('hands an existing SSR snapshot to the client without a mandatory mount refresh', async () => {
    mocks.load.mockResolvedValue(emptyData);
    const page = await TokenDashboardPage({ canImport: true });
    expect(page.props.initialStatus).toBe('live');
    expect(page.props.data.range).toBe('30d');
  });
  it('keeps the empty-first-load path when no snapshot exists', async () => {
    mocks.load.mockResolvedValue(null);
    const page = await TokenDashboardPage({ canImport: true });
    expect(page.props.initialStatus).toBe('empty');
  });
  it('does not request usage immediately when the server supplied a snapshot', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    mocks.load.mockResolvedValue(emptyData);
    render(<NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Singapore">{await TokenDashboardPage({ canImport: true })}</NextIntlClientProvider>);
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    ['en', en], ['zh', zh],
  ] as const)('loads data and renders all dashboard sections with %s package messages', async (locale, messages) => {
    mocks.load.mockResolvedValue(emptyData);
    render(
      <NextIntlClientProvider locale={locale} messages={{ dashboard: messages }} timeZone="Asia/Shanghai">
        {await TokenDashboardPage({ canImport: true })}
      </NextIntlClientProvider>,
    );

    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(mocks.load).toHaveBeenCalledWith('30d', { waitForFresh: false });
    expect(screen.getByRole('button', { name: messages.page.range30d }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: messages.page.range90d }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(messages.page.title);
    expect(screen.getByRole('heading', { name: messages.workbench.trendTitle })).toBeDefined();
    expect(screen.getByRole('heading', { name: messages.workbench.modelsTitle })).toBeDefined();
    expect(screen.queryByRole('button', { name: messages.workbench.noticeTriggerLabel })).toBeNull();
  });
});
