// @vitest-environment jsdom
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyReportedUsageOverlay,
  emptyDashboard,
  publicDashboardSummary,
  type ReportedUsageBucket,
  type TokenDashboardData,
} from '../domain';
import { overlayDeviceReportedUsage } from '../adapters/runtime/device-reported-usage';
import { commandCodeReportedUsage } from '../adapters/local/collectors/commandcode-requests';
import { reconcileIndependentUsage } from '../adapters/local/collectors/independent-usage';
import { deriveTokenComposition } from '../react/analytics/derive-analytics';
import { applyOfficialBillingToDashboard } from '../usage/publication';
import { KpiStrip } from '../react/sections/workbench/kpi-strip';
import { CompositionAndModels } from '../react/sections/workbench/composition-and-models';
import zh from '../messages/zh.json';

afterEach(() => {
  cleanup();
});

function sampleDashboard(): TokenDashboardData {
  const base = emptyDashboard('30d', Date.parse('2026-11-29T23:55:00+08:00'));
  const hourly = Array<number>(24).fill(0);
  hourly[22] = 1_189_204;
  hourly[23] = 2_737_992;
  return {
    ...base,
    updatedAt: '2026-11-29T15:55:00.000Z',
    dateRange: { from: '2026-10-31', to: '2026-11-29', activeDays: 1, calendarDays: 30 },
    totals: {
      inputTokens: 397_085,
      outputTokens: 60_287,
      cacheCreationTokens: 0,
      cacheReadTokens: 3_469_824,
      reasoningTokens: 0,
      totalTokens: 3_927_196,
      cost: 0.05,
      cacheHitRate: 3_469_824 / (397_085 + 3_469_824),
      outputToInputRatio: 60_287 / (397_085 + 3_469_824),
      sessionCount: 2,
      projectCount: 1,
    },
    daily: [
      {
        date: '2026-11-29',
        inputTokens: 397_085,
        outputTokens: 60_287,
        cacheCreationTokens: 0,
        cacheReadTokens: 3_469_824,
        reasoningTokens: 0,
        totalTokens: 3_927_196,
        cost: 0.05,
        modelsUsed: ['deepseek-v4.1-flash'],
        modelBreakdowns: [
          {
            modelName: 'deepseek-v4.1-flash',
            inputTokens: 397_085,
            outputTokens: 60_287,
            cacheCreationTokens: 0,
            cacheReadTokens: 3_469_824,
            reasoningTokens: 0,
            totalTokens: 3_927_196,
            cost: 0.05,
          },
        ],
        hourlyTokens: hourly,
        hourlyMeasuredTokens: 3_927_196,
      },
    ],
    monthly: [
      {
        month: '2026-11',
        inputTokens: 397_085,
        outputTokens: 60_287,
        cacheCreationTokens: 0,
        cacheReadTokens: 3_469_824,
        reasoningTokens: 0,
        totalTokens: 3_927_196,
        cost: 0.05,
        modelsUsed: ['deepseek-v4.1-flash'],
        modelBreakdowns: [
          {
            modelName: 'deepseek-v4.1-flash',
            inputTokens: 397_085,
            outputTokens: 60_287,
            cacheCreationTokens: 0,
            cacheReadTokens: 3_469_824,
            reasoningTokens: 0,
            totalTokens: 3_927_196,
            cost: 0.05,
          },
        ],
      },
    ],
    models: [
      {
        modelName: 'deepseek-v4.1-flash',
        displayName: 'DeepSeek V4.1 Flash',
        canonicalModelId: 'deepseek-v4.1-flash',
        provider: 'deepseek',
        source: 'CommandCode',
        sourcesUsed: ['CommandCode'],
        inputTokens: 397_085,
        outputTokens: 60_287,
        cacheCreationTokens: 0,
        cacheReadTokens: 3_469_824,
        reasoningTokens: 0,
        totalTokens: 3_927_196,
        cost: 0.05,
        shareOfTokens: 1,
        shareOfCost: 1,
        cacheHitRate: 3_469_824 / (397_085 + 3_469_824),
        missingPricing: false,
        slotStatus: 'measured',
        sessionCount: 2,
        activeDays: 1,
      },
    ],
    sources: [
      {
        sourceId: 'commandcode',
        label: 'CommandCode',
        descriptionKey: 'commandcode',
        inputTokens: 397_085,
        outputTokens: 60_287,
        cacheCreationTokens: 0,
        cacheReadTokens: 3_469_824,
        reasoningTokens: 0,
        totalTokens: 3_927_196,
        cost: 0.05,
        shareOfTokens: 1,
        shareOfCost: 1,
        sessionCount: 2,
        modelsUsed: ['deepseek-v4.1-flash'],
        status: 'active',
      },
    ],
  };
}

describe('CommandCode unstructured subagent reported-usage overlay', () => {
  it('infers subagent model from explicit input.model, launching parent turn, or session fallback', () => {
    const reports = commandCodeReportedUsage('cc-s1');
    const t1 = Date.parse('2026-11-29T23:47:27+08:00');
    const trailer = (n: number) => `<usage>total_tokens: ${n}\ntool_uses: 2\nturns: 1\nduration_ms: 100</usage>`;

    reports.read(
      [
        { type: 'tool_use', id: 'u1', name: 'agent', input: { model: 'xiaomi/mimo-v2.6-pro' } },
        { type: 'tool_use', id: 'u2', name: 'agent', input: {} },
      ],
      undefined,
      { model: 'deepseek/deepseek-v4.1-flash', timestampMs: t1 },
    );
    reports.read(
      [
        { type: 'tool_result', tool_use_id: 'u1', content: trailer(500) },
        { type: 'tool_result', tool_use_id: 'u2', content: trailer(14_448_149) },
      ],
      undefined,
      { timestampMs: t1 },
    );
    reports.finalize();

    const reconciled = reconcileIndependentUsage(reports.readings);
    expect(reconciled.reportedBuckets).toEqual([
      { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 1, reportedTokens: 14_448_149 },
      { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'xiaomi/mimo-v2.6-pro', records: 1, reportedTokens: 500 },
    ]);
  });

  it('overlays totals, hourly distribution, and unclassified donut slice while preserving structured metrics and public summary', () => {
    const base = sampleDashboard();
    const buckets: ReportedUsageBucket[] = [
      { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 2, reportedTokens: 14_448_149 },
      { source: 'commandcode', date: '2026-11-29', hour: 22, model: 'deepseek/deepseek-v4.1-flash', records: 10, reportedTokens: 181_374 },
      // Outside 30d window — must be ignored for 30d
      { source: 'commandcode', date: '2026-09-01', hour: 10, model: 'deepseek/deepseek-v4.1-flash', records: 3, reportedTokens: 999_999 },
    ];

    const overlaid = applyReportedUsageOverlay(base, buckets);
    expect(base.totals.totalTokens).toBe(3_927_196);
    expect(overlaid.totals.totalTokens).toBe(3_927_196 + 14_629_523);
    expect(overlaid.totals.unstructuredTokens).toBe(14_629_523);
    expect(overlaid.totals.unstructuredRuns).toBe(12);
    expect(overlaid.totals.inputTokens).toBe(397_085);
    expect(overlaid.totals.cost).toBe(0.05);

    const day = overlaid.daily[0];
    expect(day.hourlyTokens?.[22]).toBe(1_189_204 + 181_374);
    expect(day.hourlyTokens?.[23]).toBe(2_737_992 + 14_448_149);
    expect(day.hourlyMeasuredTokens).toBe(overlaid.totals.totalTokens);

    const slices = deriveTokenComposition(day);
    const unclassified = slices.find((slice) => slice.id === 'unstructured');
    expect(unclassified?.tokens).toBe(14_629_523);
    expect(slices.reduce((sum, slice) => sum + slice.tokens, 0)).toBe(overlaid.totals.totalTokens);

    const pub = publicDashboardSummary(overlaid, false);
    expect(pub.totals.unstructuredTokens).toBe(14_629_523);
    expect(pub.totals.unstructuredRuns).toBe(12);
    expect(pub.models[0].unstructuredTokens).toBe(14_629_523);
    expect(pub.daily[0].modelBreakdowns[0].unstructuredTokens).toBe(14_629_523);
  });

  it('does not dilute Managed Billing day cost allocation when unstructured subagent tokens are present', () => {
    const overlaid = {
      ...applyReportedUsageOverlay(sampleDashboard(), [
        { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 12, reportedTokens: 14_629_523 },
      ]),
      sync: { readMode: 'v2' as const, dataRevision: 4895 },
    };
    const reconciled = applyOfficialBillingToDashboard(overlaid, {
      range: '30d',
      run: 'test-run',
      revision: 4895,
      catalog: 'test-catalog',
      asOf: '2026-11-29T15:55:00.000Z',
      members: 2,
      tokens: 3_927_196,
      estimatedCostUsd: '0.12',
      estimatedTokens: 3_927_196,
      unpricedTokens: 0,
      excludedTokens: 0,
      recordedUnknownCurrency: 0,
      unpricedGroups: 0,
      conflicted: 0,
      breakdown: {
        days: [{ day: '2026-11-29', estimatedCostUsd: '0.12', estimatedTokens: 3_927_196, unpricedTokens: 0, excludedTokens: 0 }],
        models: [{
          model: 'deepseek-v4.1-flash',
          estimatedCostUsd: '0.12',
          estimatedTokens: 3_927_196,
          unpricedTokens: 0,
          excludedTokens: 0,
          channels: [{ channel: 'commandcode', estimatedCostUsd: '0.12', estimatedTokens: 3_927_196, unpricedTokens: 0, excludedTokens: 0 }],
        }],
        unpriced: [],
      },
    });
    expect(reconciled.data.models[0].cost).toBeCloseTo(0.12, 6);
    expect(reconciled.data.daily[0].modelBreakdowns[0].cost).toBeCloseTo(0.12, 6);
    expect(reconciled.data.models[0].unstructuredTokens).toBe(14_629_523);
  });

  it('reads and merges multi-device reportedUsageBuckets from device-integrity.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'incept-device-overlay-'));
    try {
      const dbPath = join(dir, 'sync.db');
      writeFileSync(join(dir, 'device-integrity.json'), JSON.stringify({
        version: 1,
        devices: {
          'dev-a': {
            reportedUsageBuckets: [
              { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 2, reportedTokens: 1000 },
            ],
          },
          'dev-b': {
            reportedUsageBuckets: [
              { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 3, reportedTokens: 2000 },
            ],
          },
        },
      }));
      const overlaid = overlayDeviceReportedUsage(sampleDashboard(), dbPath);
      expect(overlaid.totals.unstructuredTokens).toBe(3000);
      expect(overlaid.totals.unstructuredRuns).toBe(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renders ~ prefixed approximate metrics on input, output, cache read, cache hit, and cost, and keeps — on empty columns', () => {
    const overlaid = {
      ...applyReportedUsageOverlay(sampleDashboard(), [
        { source: 'commandcode', date: '2026-11-29', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 12, reportedTokens: 14_629_523 },
      ]),
      sync: { readMode: 'v2' as const, dataRevision: 4895 },
    };

    render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }}>
        <KpiStrip data={overlaid} viewMode="day" selectedDay={overlaid.daily[0]} />
        <CompositionAndModels
          data={overlaid}
          viewMode="day"
          selectedDay={overlaid.daily[0]}
          onInspectModelCache={() => {}}
        />
      </NextIntlClientProvider>,
    );

    expect(screen.getAllByText('18.56M').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('~89.7%').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('~$0.05').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/USD/)).toBeNull();

    const row = screen.getByText('DeepSeek V4.1 Flash').closest('tr')!;
    const cells = within(row).getAllByRole('cell');
    expect(cells[2].textContent).toBe('~397.1K');
    expect(cells[3].textContent).toBe('~60.3K');
    expect(cells[4].textContent).toBe('~3.47M');
    expect(cells[5].textContent).toBe('—');
    expect(cells[6].textContent).toBe('—');
    expect(cells[7].textContent).toBe('~89.7%');
    expect(cells[8].textContent).toBe('~$0.05');
    expect(cells[2].getAttribute('title')).toContain('14.63M');
    expect(cells[2].getAttribute('title')).toContain('12 次');
    expect(cells[2].getAttribute('title')).not.toContain('。');
  });
});
