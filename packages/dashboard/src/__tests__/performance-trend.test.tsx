// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyDashboard } from '../domain';
import zh from '../messages/zh.json';
import type { MetricSummary, ModelPerformance, PerformanceGroup, PerformanceView } from '../performance/types';
import { PerformanceHistory, PerformanceRanking } from '../react/sections/workbench/performance-charts';
import { TrendWorkbench } from '../react/sections/workbench/trend-workbench';

afterEach(cleanup);

function summary(value: number, key: string): MetricSummary {
  return { p50: value, p90: null, n: 12, observed: 12, definition: 'effective', source: 'kimiCode', groupKey: key };
}

function model(name: string, value: number, key: string, ttftMs?: number): ModelPerformance {
  const tps = summary(value, key);
  const ttft = ttftMs !== undefined ? summary(ttftMs, key) : null;
  const group: PerformanceGroup = { key, source: 'kimiCode', tps, ttft };
  return { modelId: name, modelName: name, tps, ttft, groups: [group] };
}

function ttftOnlyModel(name: string, ttftMs: number, key = 'ag'): ModelPerformance {
  const ttft: MetricSummary = {
    p50: ttftMs, p90: ttftMs * 1.4, n: 20, observed: 20, definition: 'antigravity_source_first_output', source: 'antigravity', groupKey: key,
  };
  return {
    modelId: name,
    modelName: name,
    tps: null,
    ttft,
    groups: [{ key, source: 'antigravity', tps: null, ttft }],
  };
}

describe('model performance charts', () => {
  it('ranks TPS descending then TTFT-only ascending, and supports toggling to TTFT sort', () => {
    const models = [
      model('slower-tps', 12, 'a', 6000),
      model('faster-tps', 32, 'a', 7000),
      ttftOnlyModel('slow-ttft', 8500),
      ttftOnlyModel('fast-ttft', 1800),
    ];
    const view: PerformanceView = {
      status: 'ready',
      data: { from: '2026-11-01', to: '2026-11-02', models, revision: 1, collecting: false, buckets: { day: [], week: [], month: [] } },
    };
    const { container } = render(<PerformanceRanking view={view} models={models} locale="en" getColor={() => '#123456'} />);

    // Default TPS sort: faster-tps > slower-tps > fast-ttft > slow-ttft
    const text = container.textContent ?? '';
    expect(text.indexOf('faster-tps')).toBeLessThan(text.indexOf('slower-tps'));
    expect(text.indexOf('slower-tps')).toBeLessThan(text.indexOf('fast-ttft'));
    expect(text.indexOf('fast-ttft')).toBeLessThan(text.indexOf('slow-ttft'));

    // Toggle to TTFT sort: fast-ttft (1.8s) moves ahead of slower-tps (6s) and faster-tps (7s)
    fireEvent.click(screen.getByRole('button', { name: 'By TTFT' }));
    const ttftText = container.textContent ?? '';
    expect(ttftText.indexOf('fast-ttft')).toBeLessThan(ttftText.indexOf('slower-tps'));
    expect(ttftText.indexOf('slower-tps')).toBeLessThan(ttftText.indexOf('faster-tps'));
    expect(ttftText.indexOf('faster-tps')).toBeLessThan(ttftText.indexOf('slow-ttft'));
  });

  it('paginates excess models without scrolling and resets to page 1 on sort toggle', () => {
    const models = [1, 2, 3, 4, 5].map((i) => model(`model-${i}`, 60 - i * 5, 'a', 1000 + i * 200));
    const view: PerformanceView = {
      status: 'ready',
      data: { from: '2026-11-01', to: '2026-11-02', models, revision: 1, collecting: false, buckets: { day: [], week: [], month: [] } },
    };
    render(<PerformanceRanking view={view} models={models} locale="zh" getColor={() => '#123456'} pageSize={3} />);
    expect(screen.getByText('model-1')).toBeDefined();
    expect(screen.queryByText('model-4')).toBeNull();
    expect(screen.getByText('1/2')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByText('model-4')).toBeDefined();
    expect(screen.getByText('2/2')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: '按 TTFT' }));
    expect(screen.getByText('1/2')).toBeDefined();
  });

  it('keeps independently missing TTFT accessible on single-layer bar', () => {
    const models = [model('slower', 12, 'a'), model('faster', 32, 'a')];
    const view: PerformanceView = { status: 'ready', data: { from: '2026-11-01', to: '2026-11-02', models, revision: 1, collecting: false, buckets: { day: [], week: [], month: [] } } };
    render(<PerformanceRanking view={view} models={models} locale="en" getColor={() => '#123456'} />);
    expect(screen.getAllByLabelText('First output latency TTFT —')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'By TPS' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('leaves a gap when a different route replaces the chosen group', () => {
    const base = model('same-model', 42, 'chosen');
    const otherRoute = model('same-model', 999, 'other');
    const day = [
      { from: '2026-11-01', to: '2026-11-01', models: [base] },
      { from: '2026-11-02', to: '2026-11-02', models: [otherRoute] },
    ];
    const view: PerformanceView = { status: 'ready', data: { from: '2026-11-01', to: '2026-11-02', models: [base], revision: 1, collecting: false, buckets: { day, week: [], month: [] } } };
    const { container } = render(<PerformanceHistory view={view} grain="day" locale="en" getColor={() => '#123456'} />);
    expect(screen.queryByText('999.0 tok/s')).toBeNull();
    const hitTargets = container.querySelectorAll('svg rect.cursor-pointer');
    expect(hitTargets).toHaveLength(2);
    expect(screen.getByText('2026-11-01')).toBeDefined();
    fireEvent.mouseEnter(hitTargets[1]);
    expect(screen.getByText('—')).toBeDefined();
    expect(screen.queryByText('999.0 tok/s')).toBeNull();
    fireEvent.mouseEnter(hitTargets[0]);
    expect(screen.getAllByText('42.0 tok/s').length).toBeGreaterThan(0);
  });

  it('auto-defaults to TTFT when TPS has only a single measured bucket while TTFT spans multiple days', () => {
    const agModel = (value: number): ModelPerformance => ttftOnlyModel('gemini-4-neon', value);
    const kimiModel = model('kimi-k3.1-pro', 36.8, 'kimi');
    const day = [
      { from: '2026-11-28', to: '2026-11-28', models: [agModel(4200)] },
      { from: '2026-11-29', to: '2026-11-29', models: [agModel(5100), kimiModel] },
    ];
    const view: PerformanceView = {
      status: 'ready',
      data: { from: '2026-11-28', to: '2026-11-29', models: [agModel(4600), kimiModel], revision: 1, collecting: false, buckets: { day, week: [], month: [] } },
    };
    const { container } = render(<PerformanceHistory view={view} grain="day" locale="zh" getColor={() => '#22c55e'} />);
    expect(screen.getByRole('button', { name: '首输出延迟 TTFT' }).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('linearGradient')).not.toBeNull();
    expect(container.textContent).toContain('gemini-4-neon');
  });

  it('provides segmented performance toggles in single-day and 7d weekly views and model picker in performance tab', () => {
    const data = emptyDashboard('7d');
    data.dateRange = { from: '2026-11-24', to: '2026-11-30', activeDays: 2 };
    data.totals = { ...data.totals, inputTokens: 1_000_000, outputTokens: 200_000, cacheReadTokens: 8_000_000, cacheCreationTokens: 0, reasoningTokens: 0, totalTokens: 9_200_000, cacheHitRate: 0.88 };
    data.daily = [
      {
        date: '2026-11-28',
        ...data.totals,
        modelsUsed: ['kimi-k3.1-pro'],
        modelBreakdowns: [{ modelName: 'kimi-k3.1-pro', ...data.totals, cost: 0 }],
        missingPricing: false,
        cost: 0,
      },
      {
        date: '2026-11-29',
        ...data.totals,
        modelsUsed: ['kimi-k3.1-pro', 'gemini-4-neon'],
        modelBreakdowns: [{ modelName: 'kimi-k3.1-pro', ...data.totals, cost: 0 }],
        missingPricing: false,
        cost: 0,
      },
    ];
    data.models = [
      { ...data.totals, modelName: 'kimi-k3.1-pro', displayName: 'kimi-k3.1-pro', provider: 'kimi', source: 'kimiCode', missingPricing: false, shareOfTokens: 0.6, shareOfCost: 0, sessionCount: 1, activeDays: 2 },
      { ...data.totals, modelName: 'gemini-4-neon', displayName: 'gemini-4-neon', provider: 'gemini', source: 'antigravity', missingPricing: false, shareOfTokens: 0.4, shareOfCost: 0, sessionCount: 1, activeDays: 2 },
    ];
    const kimiModel = model('kimi-k3.1-pro', 36.8, 'kimi', 6600);
    const geminiModel = ttftOnlyModel('gemini-4-neon', 5100);
    const view: PerformanceView = {
      status: 'ready',
      data: {
        from: '2026-11-24', to: '2026-11-30', revision: 1, collecting: false,
        models: [kimiModel, geminiModel],
        buckets: {
          day: [
            { from: '2026-11-28', to: '2026-11-28', models: [kimiModel, geminiModel] },
            { from: '2026-11-29', to: '2026-11-29', models: [kimiModel, geminiModel] },
          ],
          week: [{ from: '2026-11-24', to: '2026-11-30', models: [kimiModel, geminiModel] }],
          month: [],
        },
      },
    };
    const { rerender } = render(
      <NextIntlClientProvider locale="zh" timeZone="Asia/Shanghai" messages={{ dashboard: zh }}>
        <TrendWorkbench
          data={data}
          performance={view}
          rangePreset="7d"
          viewMode="day"
          selectedDay={data.daily[1]}
          onSelectDate={vi.fn()}
          onExitSingleDay={vi.fn()}
          activeTab="volume"
          onTabChange={vi.fn()}
          cacheSubView="global"
          onCacheSubViewChange={vi.fn()}
          selectedCacheModels={null}
          onSelectedCacheModelsChange={vi.fn()}
        />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '性能视图' }));
    expect(screen.getByText(/36\.8 tok\/s/)).toBeDefined();

    rerender(
      <NextIntlClientProvider locale="zh" timeZone="Asia/Shanghai" messages={{ dashboard: zh }}>
        <TrendWorkbench
          data={data}
          performance={view}
          rangePreset="7d"
          viewMode="range"
          selectedDay={data.daily[1]}
          onSelectDate={vi.fn()}
          onExitSingleDay={vi.fn()}
          activeTab="volume"
          onTabChange={vi.fn()}
          cacheSubView="global"
          onCacheSubViewChange={vi.fn()}
          selectedCacheModels={null}
          onSelectedCacheModelsChange={vi.fn()}
        />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '按周' }));
    fireEvent.click(screen.getByRole('button', { name: '性能视图' }));
    expect(screen.getByText(/36\.8 tok\/s/)).toBeDefined();
    expect(screen.getAllByLabelText(zh.workbench.weeklyModelsTitle).length).toBeGreaterThanOrEqual(1);

    // Performance tab opens provider-grouped model picker popover
    rerender(
      <NextIntlClientProvider locale="zh" timeZone="Asia/Shanghai" messages={{ dashboard: zh }}>
        <TrendWorkbench
          data={data}
          performance={view}
          rangePreset="7d"
          viewMode="range"
          selectedDay={data.daily[1]}
          onSelectDate={vi.fn()}
          onExitSingleDay={vi.fn()}
          activeTab="performance"
          onTabChange={vi.fn()}
          cacheSubView="global"
          onCacheSubViewChange={vi.fn()}
          selectedCacheModels={null}
          onSelectedCacheModelsChange={vi.fn()}
        />
      </NextIntlClientProvider>,
    );
    const pickerButton = screen.getByRole('button', { name: zh.workbench.cachePickerTitle });
    fireEvent.click(pickerButton);
    expect(screen.getByRole('dialog', { name: zh.workbench.cachePickerTitle })).toBeDefined();
    expect(screen.getByRole('checkbox', { name: /kimi-k3\.1-pro/ })).toBeDefined();
  });
});
