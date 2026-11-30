// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyDashboard } from '../domain';
import zh from '../messages/zh.json';
import { DiagnosticsDrawer } from '../react/sections/workbench/diagnostics-drawer';
import type { BillingPreview } from '../react/hooks/use-billing-preview';

afterEach(() => {
  cleanup();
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

function drawerElement(
  base: ReturnType<typeof emptyDashboard>,
  billingPreview?: BillingPreview,
  onClose: () => void = () => {},
  open = true,
) {
  return (
    <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
      <DiagnosticsDrawer open={open} onClose={onClose} data={base} billingPreview={billingPreview} />
    </NextIntlClientProvider>
  );
}

function renderDrawer(unpricedModels: UnpricedModel[] = [], billingPreview?: BillingPreview) {
  return render(drawerElement(dashboardWithUnpriced(unpricedModels), billingPreview));
}

describe('DiagnosticsDrawer', () => {
  it('shows Usage estimate basis, sorts unpriced models by tokens descending, and toggles compact limit', () => {
    renderDrawer([
      { modelName: 'model-small', source: 'codex', totalTokens: 1_000_000 },
      { modelName: 'model-huge', source: 'antigravity', totalTokens: 2_500_000_000 },
      { modelName: 'model-mid', source: 'deepseekHarness', totalTokens: 500_000_000 },
      { modelName: 'model-4', source: 'codex', totalTokens: 40_000_000 },
      { modelName: 'model-5', source: 'codex', totalTokens: 30_000_000 },
      { modelName: 'model-6', source: 'codex', totalTokens: 20_000_000 },
      { modelName: 'model-7', source: 'codex', totalTokens: 500_000 },
    ]);

    expect(screen.getByText(zh.workbench.diagnosticsBasisUsage)).toBeDefined();
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('model-huge');
    expect(items[1].textContent).toContain('model-mid');
    expect(screen.queryByText('model-7')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '展开全部 7 项' }));
    expect(screen.getByText('model-7')).toBeDefined();
  });

  it('shows Managed Billing basis, distinguishes missing rate vs missing tier, and surfaces excluded tokens', () => {
    const preview: BillingPreview = {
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

    renderDrawer([], preview);
    expect(screen.getByText(zh.workbench.diagnosticsBasisManaged)).toBeDefined();
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('gemini-flash-worker-agy');
    expect(items[0].textContent).toContain(zh.workbench.diagnosticsReasonRateMissing);
    expect(items[1].textContent).toContain('claude-opus-5-5');
    expect(items[1].textContent).toContain(zh.workbench.diagnosticsReasonComponentMissing);
    expect(screen.getByText(/政策排除/)).toBeDefined();
  });

  it('shows fallback basis label when Managed Billing is unavailable', () => {
    renderDrawer([], { status: 'unavailable' });
    expect(screen.getByText(zh.workbench.diagnosticsBasisFallbackUnavailable)).toBeDefined();
  });

  it('moves focus into the dialog, traps Tab, keeps focus across callback updates, and restores it on close', () => {
    const trigger = document.body.appendChild(document.createElement('button'));
    trigger.focus();
    const base = dashboardWithUnpriced(Array.from({ length: 7 }, (_, index) => ({
      modelName: `model-${index}`,
      source: 'codex',
      totalTokens: 1_000,
    })));
    const initialOnClose = vi.fn();
    const { rerender } = render(drawerElement(base, undefined, initialOnClose));
    const close = screen.getByRole('button', { name: zh.workbench.diagnosticsClose });
    const last = screen.getByRole('button', { name: '展开全部 7 项' });

    expect(document.activeElement).toBe(close);
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    const nextOnClose = vi.fn();
    rerender(drawerElement(base, undefined, nextOnClose));
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(nextOnClose).toHaveBeenCalledTimes(1);
    expect(initialOnClose).not.toHaveBeenCalled();

    rerender(drawerElement(base, undefined, nextOnClose, false));
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('places known upstream format gaps in collapsible log notes without raising alerts, while keeping conflicts as alerts', () => {
    const base = emptyDashboard();
    const makeRemote = (requestUsageGaps: NonNullable<NonNullable<Parameters<typeof DiagnosticsDrawer>[0]['remoteInfo']>['devices'][number]['integrity']>['requestUsageGaps']) => ({
      remoteEnabled: true,
      readMode: 'v2',
      intervalMs: 300000,
      devices: [{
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
      }],
    });

    const { rerender } = render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DiagnosticsDrawer
          open
          onClose={() => {}}
          data={base}
          remoteInfo={makeRemote([
            { source: 'codex', reason: 'REQUEST_MODEL_UNVERIFIED', records: 8, reportedTokens: 3_219_821 },
            { source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 12, reportedTokens: 181_374 },
          ])}
          remoteDevice="dev-1"
          remoteState="idle"
        />
      </NextIntlClientProvider>,
    );

    // Header badge stays green "全部正常" and alerts section reports no collection issues.
    expect(screen.getByText(zh.workbench.diagnosticsAllClear)).toBeDefined();
    expect(screen.getByText(zh.workbench.diagnosticsNoAlerts)).toBeDefined();

    // Informational gaps are collapsed in the gray details panel with updated CommandCode copy.
    const notes = screen.getByTestId('diagnostics-log-notes');
    expect(notes.hasAttribute('open')).toBe(false);
    expect(notes.textContent).toContain(zh.workbench.diagnosticsSectionLogNotes);
    expect(notes.textContent).toContain(zh.workbench.diagnosticsLogNotesWindow);
    expect(notes.textContent).toContain('已按近似量叠加展示（未入计费账本）');
    expect(notes.textContent).toContain('请求模型待核实');

    // A real REQUEST_EVIDENCE_CONFLICT still raises an amber alert count (1).
    rerender(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <DiagnosticsDrawer
          open
          onClose={() => {}}
          data={base}
          remoteInfo={makeRemote([
            { source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 12, reportedTokens: 181_374 },
            { source: 'commandcode', reason: 'REQUEST_EVIDENCE_CONFLICT', records: 1, reportedTokens: 0 },
          ])}
          remoteDevice="dev-1"
          remoteState="idle"
        />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('1 项待关注')).toBeDefined();
    expect(screen.getByText('请求证据冲突')).toBeDefined();
    expect(screen.queryByText(zh.workbench.diagnosticsNoAlerts)).toBeNull();
  });
});
