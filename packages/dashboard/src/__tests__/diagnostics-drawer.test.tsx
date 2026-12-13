// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyDashboard } from '../domain';
import zh from '../messages/zh.json';
import {
  DashboardDiagnosticsAlertsBody,
  DashboardDiagnosticsPricingBody,
  DashboardDiagnosticsSourcesBody,
  getDiagnosticsSummary,
  useDashboardDiagnosticsData,
  type PublicBillingSnapshot,
} from '../react/sections/workbench/diagnostics-sections';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type UnpricedModel = { modelName: string; source: string; totalTokens: number };

function dashboardWithUnpriced(unpricedModels: UnpricedModel[]) {
  const base = emptyDashboard();
  base.costs.unpricedModels = unpricedModels.map((item) => ({
    modelName: item.modelName,
    source: item.source,
    inputTokens: item.totalTokens,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: item.totalTokens,
    sessionCount: 1,
  }));
  return base;
}

describe('DashboardDiagnostics sections & summary', () => {
  it('shows Usage estimate basis, sorts unpriced models by tokens descending, and toggles compact limit', () => {
    const data = dashboardWithUnpriced([
      { modelName: 'model-small', source: 'codex', totalTokens: 1_000_000 },
      { modelName: 'model-huge', source: 'antigravity', totalTokens: 2_500_000_000 },
      { modelName: 'model-mid', source: 'deepseekHarness', totalTokens: 500_000_000 },
      { modelName: 'model-4', source: 'codex', totalTokens: 40_000_000 },
      { modelName: 'model-5', source: 'codex', totalTokens: 30_000_000 },
      { modelName: 'model-6', source: 'codex', totalTokens: 20_000_000 },
      { modelName: 'model-7', source: 'codex', totalTokens: 500_000 },
    ]);

    render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DashboardDiagnosticsPricingBody data={data} billing={null} showPricingMaintenance={false} />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(zh.workbench.diagnosticsBasisUsage)).toBeDefined();
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('model-huge');
    expect(items[1].textContent).toContain('model-mid');
    expect(screen.queryByText('model-7')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '展开全部 7 项' }));
    expect(screen.getByText('model-7')).toBeDefined();
  });

  it('shows Managed Billing basis, distinguishes missing rate vs missing tier, and surfaces excluded tokens', () => {
    const preview: PublicBillingSnapshot = {
      status: 'ready',
      data: {
        run: 'test-run',
        revision: 4487,
        catalog: 'cat',
        asOf: '2026-11-26T00:00:00.000Z',
        range: 'all',
        members: 100,
        tokens: 1_000_000_000,
        estimatedCostUsd: '100.00',
        estimatedTokens: 600_000_000,
        excludedTokens: 300_000_000,
        recordedUnknownCurrency: 0,
        unpricedTokens: 100_000_000,
        breakdown: {
          days: [],
          models: [
            {
              model: 'claude-opus-5-5',
              estimatedCostUsd: '0',
              estimatedTokens: 0,
              unpricedTokens: 12_678_053,
              excludedTokens: 0,
              channels: [
                { channel: 'claudeCode', estimatedCostUsd: '0', estimatedTokens: 0, unpricedTokens: 12_678_053, excludedTokens: 0 },
              ],
            },
            {
              model: 'gemini-flash-worker-agy',
              estimatedCostUsd: '0',
              estimatedTokens: 0,
              unpricedTokens: 127_185_164,
              excludedTokens: 0,
              channels: [
                { channel: 'antigravity', estimatedCostUsd: '0', estimatedTokens: 0, unpricedTokens: 127_185_164, excludedTokens: 0 },
              ],
            },
          ],
          unpriced: [
            { channel: 'claudeCode', model: 'claude-opus-5-5', reason: 'RATE_COMPONENT_MISSING', observations: 67 },
            { channel: 'antigravity', model: 'gemini-flash-worker-agy', reason: 'RATE_NOT_FOUND', observations: 481 },
          ],
        },
      },
    };

    render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DashboardDiagnosticsPricingBody billing={preview} showPricingMaintenance={false} />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(zh.workbench.diagnosticsBasisManaged)).toBeDefined();
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('gemini-flash-worker-agy');
    expect(items[0].textContent).toContain(zh.workbench.diagnosticsReasonRateMissing);
    expect(items[1].textContent).toContain('claude-opus-5-5');
    expect(items[1].textContent).toContain(zh.workbench.diagnosticsReasonComponentMissing);
    expect(screen.getByText(/政策排除/)).toBeDefined();
  });

  it('shows fallback basis label when Managed Billing is unavailable', () => {
    render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DashboardDiagnosticsPricingBody
          data={emptyDashboard()}
          billing={{ status: 'unavailable' }}
          showPricingMaintenance={false}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(zh.workbench.diagnosticsBasisFallbackUnavailable)).toBeDefined();
  });

  it('places known upstream format gaps in collapsible log notes without raising alerts, while keeping conflicts as alerts', () => {
    const base = emptyDashboard();
    const makeRemote = (
      requestUsageGaps: NonNullable<
        NonNullable<Parameters<typeof DashboardDiagnosticsAlertsBody>[0]['remoteInfo']>['devices'][number]['integrity']
      >['requestUsageGaps'],
    ) => ({
      remoteEnabled: true,
      readMode: 'v2',
      intervalMs: 300000,
      devices: [
        {
          id: 'dev-1',
          name: 'Win',
          online: true,
          integrity: {
            version: 1 as const,
            collectedAt: '2026-11-30T08:00:00Z',
            reportedAt: '2026-11-30T08:00:05Z',
            outcome: 'complete_success',
            lastConfirmedRevision: 4900,
            totalIsolatedSessions: 0,
            actionableSessions: 0,
            totalBlockedRecords: 0,
            totalBlockedTokens: 0,
            earliestAffectedAt: null,
            items: [],
            requestUsageGaps,
          },
        },
      ],
    });

    const informationalRemote = makeRemote([
      { source: 'codex', reason: 'REQUEST_MODEL_UNVERIFIED', records: 8, reportedTokens: 3_219_821 },
      { source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 12, reportedTokens: 181_374 },
    ]);

    const infoSummary = getDiagnosticsSummary(base, null, informationalRemote, 'dev-1');
    expect(infoSummary.alertCount).toBe(0);
    expect(infoSummary.attentionFingerprint).toBeNull();

    const { rerender } = render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DashboardDiagnosticsAlertsBody data={base} remoteInfo={informationalRemote} remoteDevice="dev-1" />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(zh.workbench.diagnosticsNoAlerts)).toBeDefined();
    const notes = screen.getByTestId('diagnostics-log-notes');
    expect(notes.hasAttribute('open')).toBe(false);
    expect(notes.textContent).toContain(zh.workbench.diagnosticsSectionLogNotes);
    expect(notes.textContent).toContain(zh.workbench.diagnosticsLogNotesWindow);
    expect(notes.textContent).toContain('已按近似量叠加展示（未入计费账本）');
    expect(notes.textContent).toContain('请求模型待核实');

    const conflictRemote = makeRemote([
      { source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 12, reportedTokens: 181_374 },
      { source: 'commandcode', reason: 'REQUEST_EVIDENCE_CONFLICT', records: 1, reportedTokens: 0 },
    ]);
    const conflictSummary = getDiagnosticsSummary(base, null, conflictRemote, 'dev-1');
    expect(conflictSummary.alertCount).toBe(1);
    expect(conflictSummary.attentionFingerprint).not.toBeNull();

    rerender(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DashboardDiagnosticsAlertsBody data={base} remoteInfo={conflictRemote} remoteDevice="dev-1" />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('请求证据冲突')).toBeDefined();
    expect(screen.queryByText(zh.workbench.diagnosticsNoAlerts)).toBeNull();
  });

  it('renders active and pending sources cleanly and fetches diagnostics data via useDashboardDiagnosticsData', async () => {
    const base = dashboardWithUnpriced([
      { modelName: 'gpt-6.3-astra', source: 'codex', totalTokens: 5_000_000 },
    ]);
    base.sources = [
      { sourceId: 'codex', label: 'Codex CLI', descriptionKey: 'codex', status: 'active', totalTokens: 5_000_000, sessionCount: 4, modelsUsed: ['gpt-6.3-astra'], inputTokens: 2_000_000, outputTokens: 1_000_000, cacheReadTokens: 2_000_000, cacheCreationTokens: 0, reasoningTokens: 0, cost: 0, shareOfTokens: 1, shareOfCost: 0 },
      { sourceId: 'opencode', label: 'OpenCode', descriptionKey: 'opencode', status: 'pending', totalTokens: 0, sessionCount: 0, modelsUsed: [], inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0, cost: 0, shareOfTokens: 0, shareOfCost: 0 },
    ];

    const summary = getDiagnosticsSummary(base, null);
    expect(summary.activeSourceCount).toBe(1);
    expect(summary.totalSourceCount).toBe(2);
    expect(summary.unpricedCount).toBe(1);
    expect(summary.attentionFingerprint).not.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes('/api/dashboard/usage')) {
          return Response.json(base);
        }
        return new Response(null, { status: 404 });
      }),
    );

    function Harness() {
      const { data, loading, error } = useDashboardDiagnosticsData('30d');
      if (loading) return <div>loading</div>;
      if (error || !data) return <div>error</div>;
      return <DashboardDiagnosticsSourcesBody sources={data.sources} />;
    }

    const { container } = render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <Harness />
      </NextIntlClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('Codex CLI')).toBeDefined());
    expect(screen.getByText('OpenCode')).toBeDefined();
    expect(screen.getByText(zh.workbench.diagnosticsSourceIdle)).toBeDefined();
    expect(container.querySelector('.rounded-full')).toBeNull();
  });
});
