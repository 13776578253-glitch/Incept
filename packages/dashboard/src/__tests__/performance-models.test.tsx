// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyDashboard } from '../domain';
import zh from '../messages/zh.json';
import type { MetricSummary, PerformanceView } from '../performance/types';
import { CompositionAndModels } from '../react/sections/workbench/composition-and-models';

afterEach(cleanup);

it('hides TPS/TTFT by default, reveals performance in-place on toggle, sorts via header, and expands details', () => {
  const data = emptyDashboard('30d');
  data.models = ['kimi-k3.1-pro', 'deepseek-v4.1-flash', 'gpt-6.2-sol', 'tiny-model'].map((modelName, index) => ({
    ...data.totals,
    modelName,
    displayName: modelName,
    provider: 'other',
    source: 'test',
    totalTokens: index === 3 ? 500_000 : (3 - index) * 2_000_000,
    missingPricing: false,
    shareOfTokens: index === 3 ? 0.05 : 0.3,
    shareOfCost: 0,
    cacheHitRate: 0,
    sessionCount: 1,
    activeDays: 1,
  }));
  const metric = (value: number, definition: string): MetricSummary => ({
    p50: value, p90: value * 1.5, n: 40, observed: 50, definition, source: 'kimiCode',
  });
  const first = { tps: metric(45, 'kimi_send_to_decode_end_effective'), ttft: metric(1200, 'kimi_client_send_first_part') };
  const second = { tps: metric(80, 'other_effective'), ttft: null };
  const performance: PerformanceView = {
    status: 'ready',
    data: {
      from: '2026-11-01', to: '2026-11-30', revision: 1, collecting: false,
      buckets: { day: [], week: [], month: [] },
      models: [
        {
          modelId: 'kimi-k3.1-pro', modelName: 'kimi-k3.1-pro', ...first,
          groups: [{ source: 'kimiCode', provider: 'Moonshot', tier: 'standard', ...first }],
        },
        { modelId: 'deepseek-v4.1-flash', modelName: 'deepseek-v4.1-flash', ...second, groups: [] },
      ],
    },
  };
  const messages = {
    dashboard: {
      ...zh,
      workbench: {
        ...zh.workbench,
        sortPerformance: '性能',
        performanceSamples: '{count} 样本',
        performanceObserved: '{eligible}/{observed} 条可用',
        performanceP90: 'P90 {value}',
        performanceDefinition: '口径',
        performanceTps: '有效 TPS',
        performanceTtft: '首输出',
        performanceDefKimiTtft: '发送至首个解码块',
        performanceDefKimiTps: '发送至解码结束',
      },
    },
  };
  render(
    <NextIntlClientProvider locale="zh" timeZone="Asia/Shanghai" messages={messages}>
      <CompositionAndModels data={data} viewMode="range" selectedDay={null} onInspectModelCache={vi.fn()} performance={performance} />
    </NextIntlClientProvider>,
  );

  // Default state: TPS / TTFT slot is collapsed (aria-hidden) and low-volume model (<1M) is hidden
  expect(screen.queryByRole('button', { name: /展开 tiny-model/ })).toBeNull();
  const perfToggle = screen.getByRole('button', { name: '性能' });
  expect(perfToggle.getAttribute('aria-pressed')).toBe('false');

  // Click "性能" toggle to reveal TPS / TTFT in-place and include all invoked models
  fireEvent.click(perfToggle);
  expect(perfToggle.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: /展开 tiny-model/ })).toBeDefined();

  const kimi = screen.getByRole('button', { name: /展开 kimi-k3\.1-pro/ }).closest('tr')!;
  expect(within(kimi).getByText('45.0 tok/s')).toBeDefined();
  expect(within(kimi).getByText('1.20 s')).toBeDefined();
  const missing = screen.getByRole('button', { name: /展开 gpt-6\.2-sol/ }).closest('tr')!;
  expect(within(missing).getAllByText('—').length).toBeGreaterThanOrEqual(2);

  // Click the TPS / TTFT column header to sort by TPS descending
  fireEvent.click(screen.getByRole('button', { name: 'TPS / TTFT' }));
  const rows = screen.getAllByRole('row');
  expect(within(rows[1]).getByRole('button', { name: /展开 deepseek-v4\.1-flash/ })).toBeDefined();

  // Expand kimi-k3.1-pro to inspect grouped performance breakdown alongside pricing
  fireEvent.click(screen.getByRole('button', { name: /展开 kimi-k3\.1-pro/ }));
  expect(screen.getByText(/Moonshot · standard/)).toBeDefined();
  expect(screen.getAllByText(/40\/50/)).toHaveLength(2);
});
