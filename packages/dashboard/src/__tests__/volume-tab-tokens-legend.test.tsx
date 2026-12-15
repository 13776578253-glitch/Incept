// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyDashboard, dateWindow } from '../domain';
import zh from '../messages/zh.json';
import { defaultGrainForRange } from '../react/sections/workbench/hover-inspector';
import { VolumeTab } from '../react/sections/workbench/volume-tab';

afterEach(cleanup);

describe('90d window & unified Token share legend', () => {
  it('computes 90-day dateWindow and defaults 90d grain to week', () => {
    const win = dateWindow('90d', Date.parse('2026-12-15T12:00:00+08:00'));
    expect(win.calendarDays).toBe(90);
    expect(win.to).toBe('2026-12-15');
    expect(win.from).toBe('2026-09-17');
    expect(defaultGrainForRange('90d')).toBe('week');
    expect(defaultGrainForRange('30d')).toBe('day');
    expect(defaultGrainForRange('all')).toBe('month');
  });

  it('renders VolumeTab tokens mode with flat StackedBarChart spotlight legend and no hatched micro pills', () => {
    const data = emptyDashboard('7d', Date.parse('2026-12-15T12:00:00+08:00'));
    data.totals.inputTokens = 52;
    data.totals.cacheReadTokens = 943;
    data.totals.cacheCreationTokens = 0;
    data.totals.outputTokens = 3;
    data.totals.reasoningTokens = 2;
    data.totals.totalTokens = 1000;

    const bucket = {
      key: '2026-12-15',
      label: '12-15',
      fullLabel: '2026-12-15',
      grain: 'day' as const,
      dates: ['2026-12-15'],
      isPartial: false,
      inputTokens: 52,
      cacheReadTokens: 943,
      cacheCreationTokens: 0,
      outputTokens: 3,
      reasoningTokens: 2,
      totalTokens: 1000,
      cost: 0,
      modelsUsed: [],
      modelBreakdowns: [],
    };

    const { container } = render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Shanghai">
        <VolumeTab
          ctx={{
            locale: 'zh',
            data,
            sortedDaily: [],
            buckets: [bucket],
            effectiveGrain: 'day',
            isSevenDayWeekly: false,
            weeklySpanLabel: '2026-12-09 — 2026-12-15',
            weeklyDonutLabel: '12-09 ~ 12-15',
            defaultSpan: '2026-12-09 — 2026-12-15',
            orderedModelNames: [],
            modelColorMap: new Map(),
            tokenLabels: {
              input: zh.workbench.tokenLabels.input,
              cacheRead: zh.workbench.tokenLabels.cacheRead,
              cacheWrite: zh.workbench.tokenLabels.cacheWrite,
              output: zh.workbench.tokenLabels.output,
              reasoning: zh.workbench.tokenLabels.reasoning,
              unstructured: zh.workbench.tokenLabels.unstructured,
            },
            getStableColor: () => '#38bdf8',
            onSelectDate: vi.fn(),
          }}
          volumeMode="tokens"
          showMovingAvg={false}
          onToggleMovingAvg={vi.fn()}
          showPerformanceTab={false}
          showWeeklyPerformance={false}
          onShowWeeklyPerformanceChange={vi.fn()}
          performanceWeeks={[]}
          onSelectPerformanceWeek={vi.fn()}
          weeklyPerformanceModels={[]}
        />
      </NextIntlClientProvider>,
    );

    expect(container.querySelectorAll('.dashboard-hatched-bar.is-micro')).toHaveLength(0);

    const cacheReadBtn = screen.getByRole('button', { name: /缓存读取.*94\.3%/ });
    const standardInputBtn = screen.getByRole('button', { name: /标准输入.*5\.2%/ });
    const reasoningBtn = screen.getByRole('button', { name: /推理输出.*0\.2%/ });

    expect(cacheReadBtn.getAttribute('aria-pressed')).toBe('false');
    expect(standardInputBtn).toBeDefined();
    expect(reasoningBtn).toBeDefined();

    fireEvent.click(cacheReadBtn);
    expect(cacheReadBtn.getAttribute('aria-pressed')).toBe('true');
  });
});
