import {
  readDashboardPreferences,
  recordKnownDashboardModels,
  resetDashboardPreferences,
} from '@incept/dashboard/react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardSettingsPanel } from '../dashboard-settings-panel';

const mocks = vi.hoisted(() => ({
  locale: 'zh' as 'zh' | 'en',
  diagnosticsState: {
    data: null as Record<string, unknown> | null,
    billing: null as Record<string, unknown> | null,
    remoteInfo: null as Record<string, unknown> | null,
    loading: false,
    error: false,
    refresh: vi.fn(),
  },
  summary: {
    alertCount: 0,
    unpricedCount: 0,
    unpricedModels: [] as string[],
    informationalGapCount: 0,
    activeSourceCount: 0,
    totalSourceCount: 0,
    managedBillingUnavailable: false,
    attentionFingerprint: null as string | null,
  },
}));

vi.mock('@incept/dashboard/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@incept/dashboard/react')>();
  return {
    ...actual,
    useDashboardDiagnosticsData: () => mocks.diagnosticsState,
    getDiagnosticsSummary: () => mocks.summary,
    PricingMaintenance: ({ defaultOpen = false }: { defaultOpen?: boolean }) => (
      <div
        data-testid="mock-pricing-maintenance"
        data-default-open={String(defaultOpen)}
      >
        pricing-maintenance
      </div>
    ),
  };
});

vi.mock('@/hooks/use-language', () => ({
  useLanguage: () => ({
    language: mocks.locale,
    setLanguage: vi.fn(),
  }),
}));

describe('DashboardSettingsPanel', () => {
  beforeEach(() => {
    mocks.locale = 'zh';
    mocks.diagnosticsState = {
      data: {
        sources: [
          { sourceId: 'codex', label: 'Codex', status: 'active', sessionCount: 4, totalTokens: 12000 },
        ],
      },
      billing: null,
      remoteInfo: null,
      loading: false,
      error: false,
      refresh: vi.fn(),
    };
    mocks.summary = {
      alertCount: 0,
      unpricedCount: 0,
      unpricedModels: [],
      informationalGapCount: 0,
      activeSourceCount: 1,
      totalSourceCount: 1,
      managedBillingUnavailable: false,
      attentionFingerprint: null,
    };
    window.history.replaceState(null, '', '/zh/settings?section=dashboard');
    window.localStorage.clear();
    resetDashboardPreferences();
  });

  afterEach(() => {
    cleanup();
    resetDashboardPreferences();
    window.localStorage.clear();
  });

  it('collapses advanced colors and pinned models by default, persists customizations when expanded, and resets cleanly', async () => {
    const user = userEvent.setup();
    recordKnownDashboardModels([
      { modelName: 'gpt-5', displayName: 'GPT-5', provider: 'openai' },
    ]);

    render(<DashboardSettingsPanel />);

    expect(screen.getByRole('heading', { name: '仪表盘' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '工作台扩展模块' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '图表配色' })).toBeInTheDocument();

    // Advanced family hues & pinned models are collapsed by default
    const advancedToggle = screen.getByRole('button', { name: /高级配色与固化模型/ });
    expect(advancedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('默认')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'DeepSeek #0284c7' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '手动添加模型 ID' })).toBeNull();

    // Workbench modules default to off and toggle independently
    const cacheSwitch = screen.getByRole('switch', { name: '启用缓存命中率模块' });
    const perfSwitch = screen.getByRole('switch', { name: '启用性能模块' });
    const costSwitch = screen.getByRole('switch', { name: '启用参考费用模块' });
    expect(cacheSwitch).toHaveAttribute('aria-checked', 'false');
    expect(perfSwitch).toHaveAttribute('aria-checked', 'false');
    expect(costSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(perfSwitch);
    expect(readDashboardPreferences().modules).toEqual({
      cacheHitRate: false,
      performance: true,
      referenceCost: false,
    });

    // Switch Light palette style to Vivid
    expect(screen.getByRole('button', { name: '亮色模式' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '清透活力' }));
    expect(readDashboardPreferences().light.paletteStyle).toBe('vivid');
    expect(document.querySelector('[data-dashboard-palette="vivid"]')).not.toBeNull();

    // Expand advanced colors & pinned models
    await user.click(advancedToggle);
    expect(advancedToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('固化模型与单模型配色（0 / 8）')).toBeInTheDocument();

    // Pick a DeepSeek swatch color in Light mode
    await user.click(screen.getByRole('button', { name: 'DeepSeek #0284c7' }));
    expect(readDashboardPreferences().light.familyColors.DeepSeek).toBe('#0284c7');
    expect(readDashboardPreferences().dark.familyColors).toEqual({});

    // Switch to Dark mode scope and verify independent preferences
    await user.click(screen.getByRole('button', { name: '暗色模式' }));
    expect(screen.getByRole('button', { name: '跟随主题' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '柔和粉彩' }));
    await user.click(screen.getByRole('button', { name: 'DeepSeek #7dd3fc' }));
    expect(readDashboardPreferences().dark.paletteStyle).toBe('pastel');
    expect(readDashboardPreferences().dark.familyColors.DeepSeek).toBe('#7dd3fc');
    expect(readDashboardPreferences().light.familyColors.DeepSeek).toBe('#0284c7');

    // Add and pin a custom model ID
    await user.type(screen.getByRole('textbox', { name: '手动添加模型 ID' }), 'claude-sonnet');
    await user.click(screen.getByRole('button', { name: '添加并固化' }));
    expect(readDashboardPreferences().pinnedModels).toEqual(['claude-sonnet']);
    expect(screen.getByText('固化模型与单模型配色（1 / 8）')).toBeInTheDocument();
    expect(screen.getByText('已自定义 2 项 · 固化 1 个')).toBeInTheDocument();

    // Unpin claude-sonnet via the pin toggle button
    const pinnedToggle = screen.getByRole('button', { name: '已固化' });
    expect(pinnedToggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(pinnedToggle);
    expect(readDashboardPreferences().pinnedModels).toEqual([]);

    // Reset all dashboard customizations
    await user.click(screen.getByRole('button', { name: '恢复默认设置' }));
    expect(readDashboardPreferences()).toEqual({
      paletteStyle: 'theme',
      familyColors: {},
      modelColors: {},
      light: { paletteStyle: 'theme', familyColors: {}, modelColors: {} },
      dark: { paletteStyle: 'theme', familyColors: {}, modelColors: {} },
      pinnedModels: [],
      modules: { cacheHitRate: false, performance: false, referenceCost: false },
    });
    expect(screen.getByText('默认')).toBeInTheDocument();
  });

  it('auto-expands advanced colors when URL hash targets pinned models and supports per-model color override', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/zh/settings?section=dashboard#dashboard-pinned-models');
    recordKnownDashboardModels([
      { modelName: 'gemini-4-hydrogen', displayName: 'gemini-4-hydrogen', provider: 'gemini' },
      { modelName: 'gemini-4-neon', displayName: 'gemini-4-neon', provider: 'gemini' },
    ]);

    render(<DashboardSettingsPanel />);

    expect(screen.getByRole('button', { name: /高级配色与固化模型/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Open inline color picker for gemini-4-neon in Light mode
    const toggleBtn = screen.getByRole('button', { name: 'gemini-4-neon 颜色' });
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');

    // Click an accent swatch and verify Light-only persistence
    await user.click(screen.getByRole('button', { name: 'gemini-4-neon #2563eb' }));
    expect(readDashboardPreferences().light.modelColors['gemini-4-neon']).toBe('#2563eb');
    expect(readDashboardPreferences().dark.modelColors).toEqual({});

    // Edit hex input and verify persistence
    const hexInput = screen.getByRole('textbox', { name: 'gemini-4-neon 十六进制颜色' });
    await user.clear(hexInput);
    await user.type(hexInput, '#cc5500');
    expect(readDashboardPreferences().light.modelColors['gemini-4-neon']).toBe('#cc5500');

    // Reset per-model override back to auto family shade
    await user.click(screen.getByRole('button', { name: '重置' }));
    expect(readDashboardPreferences().light.modelColors).toEqual({});
  });

  it('renders zero diagnostics sections for guests and mounts only owner pricing maintenance when enabled', () => {
    const { rerender } = render(<DashboardSettingsPanel showPricingMaintenance={false} />);

    expect(document.getElementById('diagnostics-alerts')).toBeNull();
    expect(document.getElementById('diagnostics-sources')).toBeNull();
    expect(document.getElementById('diagnostics-pricing')).toBeNull();
    expect(screen.queryByTestId('mock-pricing-maintenance')).toBeNull();

    mocks.summary = {
      alertCount: 1,
      unpricedCount: 2,
      unpricedModels: ['kimi-k3.1-pro', 'gpt-6.3-astra'],
      informationalGapCount: 0,
      activeSourceCount: 1,
      totalSourceCount: 1,
      managedBillingUnavailable: false,
      attentionFingerprint: 'unpriced:gpt-6.3-astra,kimi-k3.1-pro',
    };

    rerender(<DashboardSettingsPanel showPricingMaintenance />);

    expect(document.getElementById('diagnostics-alerts')).toBeNull();
    expect(document.getElementById('diagnostics-sources')).toBeNull();
    const pricingRoot = document.getElementById('diagnostics-pricing');
    expect(pricingRoot).not.toBeNull();
    expect(pricingRoot?.querySelector('[data-surface="flat"]')).not.toBeNull();

    expect(screen.getByRole('heading', { name: '费率维护' })).toBeInTheDocument();
    expect(screen.getByText(/当前 2 个缺价模型/)).toBeInTheDocument();
    expect(screen.getByText('kimi-k3.1-pro, gpt-6.3-astra')).toBeInTheDocument();
    expect(screen.getByTestId('mock-pricing-maintenance')).toHaveAttribute(
      'data-default-open',
      'true',
    );
  });

  it('renders localized English labels for core controls, advanced disclosure, and owner pricing maintenance', () => {
    mocks.locale = 'en';
    mocks.summary = {
      ...mocks.summary,
      unpricedCount: 1,
      unpricedModels: ['gpt-6.3-astra'],
    };

    render(<DashboardSettingsPanel showPricingMaintenance />);

    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Chart palette' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Theme' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Advanced colors & pinned models/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pricing maintenance' })).toBeInTheDocument();
    expect(screen.getByText(/1 unpriced model/)).toBeInTheDocument();
    expect(screen.getByText('gpt-6.3-astra')).toBeInTheDocument();
  });
});
