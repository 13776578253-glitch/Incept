'use client';

import {
  FAMILY_COLOR_PALETTES,
  type DashboardColorScheme,
  type DashboardPaletteStyle,
  type DashboardThemeMode,
} from '@incept/dashboard/react';
import { SegmentedControl, SettingsGroup, SettingsRow } from '@incept/ui';
import { ChevronDown, Moon, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  FALLBACK_HEX_MAP,
  FAMILY_CONFIG,
  resolveCssExprToHex,
} from './dashboard-palette-config';

export function ChartPaletteSection({
  isZh,
  editingTheme,
  editingBadgeLabel,
  activeScheme,
  resolvedChartVars,
  advancedOpen,
  advancedSummary,
  pinnedSection,
  onToggleAdvanced,
  onEditingThemeChange,
  onUpdateActiveScheme,
}: {
  isZh: boolean;
  editingTheme: DashboardThemeMode;
  editingBadgeLabel: string;
  activeScheme: DashboardColorScheme;
  resolvedChartVars: Record<string, string>;
  advancedOpen: boolean;
  advancedSummary: string;
  pinnedSection?: ReactNode;
  onToggleAdvanced: () => void;
  onEditingThemeChange: (mode: DashboardThemeMode) => void;
  onUpdateActiveScheme: (updater: (scheme: DashboardColorScheme) => DashboardColorScheme) => void;
}) {
  return (
    <SettingsGroup title={isZh ? '图表配色' : 'Chart palette'}>
      <SettingsRow
        id="dashboard-color-mode"
        title={isZh ? '配色适用主题' : 'Theme color scope'}
        description={
          isZh
            ? '亮色与暗色模式分别保存独立的色板、家族色系及单模型颜色，切换网站外观时自动生效'
            : 'Store separate palette styles, family hues, and model colors for Light and Dark modes'
        }
        control={
          <SegmentedControl<DashboardThemeMode>
            ariaLabel={isZh ? '配色适用主题' : 'Theme color scope'}
            value={editingTheme}
            onValueChange={onEditingThemeChange}
            options={[
              { id: 'light', label: isZh ? '亮色模式' : 'Light' },
              { id: 'dark', label: isZh ? '暗色模式' : 'Dark' },
            ]}
          />
        }
      />

      <SettingsRow
        id="dashboard-palette"
        title={isZh ? '色彩风格' : 'Palette style'}
        description={
          isZh
            ? '在主题自适应色板基础上切换清透饱和度倾向'
            : 'Choose overall chart saturation relative to your active site theme'
        }
        hint={
          <span
            className={`mt-1.5 inline-flex flex-wrap items-center gap-3 rounded-lg border px-2.5 py-1.5 text-[length:var(--text-2xs)] ${
              editingTheme === 'dark'
                ? 'dark border-zinc-700/80 bg-[#16171d] text-zinc-200'
                : 'border-zinc-200/90 bg-white text-zinc-700'
            }`}
            data-dashboard-palette={activeScheme.paletteStyle}
          >
            <span className="inline-flex items-center gap-1 font-medium opacity-75">
              {editingTheme === 'dark' ? (
                <Moon className="size-3" strokeWidth={1.75} />
              ) : (
                <Sun className="size-3" strokeWidth={1.75} />
              )}
              <span>{editingBadgeLabel}</span>
            </span>
            {FAMILY_CONFIG.map((item) => {
              const effectiveColor =
                activeScheme.familyColors[item.key] ?? FAMILY_COLOR_PALETTES[item.key][0];
              return (
                <span key={item.key} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-full border border-current/20"
                    style={{ backgroundColor: effectiveColor }}
                  />
                  <span>{item.key}</span>
                </span>
              );
            })}
          </span>
        }
        control={
          <SegmentedControl<DashboardPaletteStyle>
            ariaLabel={isZh ? '色彩风格' : 'Palette style'}
            value={activeScheme.paletteStyle}
            onValueChange={(value) =>
              onUpdateActiveScheme((scheme) => ({ ...scheme, paletteStyle: value }))
            }
            options={[
              { id: 'theme', label: isZh ? '跟随主题' : 'Theme' },
              { id: 'vivid', label: isZh ? '清透活力' : 'Vivid' },
              { id: 'pastel', label: isZh ? '柔和粉彩' : 'Pastel' },
            ]}
          />
        }
      />

      <div id="dashboard-advanced-colors" className="scroll-mt-20">
        <button
          type="button"
          aria-expanded={advancedOpen}
          aria-controls="dashboard-advanced-colors-panel"
          onClick={onToggleAdvanced}
          className="group flex w-full cursor-pointer items-center justify-between gap-4 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)]"
        >
          <div className="min-w-0 space-y-1">
            <div className="text-[length:var(--text-base)] font-medium leading-5 text-[var(--color-text)]">
              {isZh ? '高级配色与固化模型' : 'Advanced colors & pinned models'}
            </div>
            <p className="max-w-2xl text-[length:var(--text-sm)] leading-relaxed text-[var(--color-text-muted)]">
              {isZh
                ? '按模型家族微调色系、单模型覆盖配色及固化展示模型'
                : 'Fine-tune family hues, per-model color overrides, and pinned models'}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2">
            <span className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
              {advancedSummary}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={`size-4 text-[var(--color-text-soft)] transition-transform duration-150 motion-reduce:transition-none group-hover:text-[var(--color-text)] ${
                advancedOpen ? 'rotate-180' : ''
              }`}
              strokeWidth={1.75}
            />
          </span>
        </button>

        {advancedOpen ? (
          <div
            id="dashboard-advanced-colors-panel"
            className="divide-y divide-[var(--color-border-faint)] border-t border-[var(--color-border-faint)]"
          >
            <SettingsRow
              id="dashboard-family-colors"
              title={
                <span className="inline-flex items-center gap-2">
                  <span>{isZh ? '模型家族色系' : 'Family hues'}</span>
                  <span className="rounded-full bg-[var(--surface-chip-bg,var(--color-row-bg))] px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                    {editingBadgeLabel}
                  </span>
                </span>
              }
              description={
                isZh
                  ? '为不同模型家族指定当前主题下的主色，同家族模型会自动按亮/暗模式派生区分色阶'
                  : 'Set a base hue per model family for the active theme; sibling models auto-derive distinct shades'
              }
              stacked
              control={
                <div className="space-y-2">
                  {FAMILY_CONFIG.map((family) => {
                    const customHex = activeScheme.familyColors[family.key];
                    const previewCssColor = customHex ?? FAMILY_COLOR_PALETTES[family.key][0];
                    const pickerValue =
                      customHex ??
                      resolveCssExprToHex(
                        resolvedChartVars,
                        FAMILY_COLOR_PALETTES[family.key][0],
                        FALLBACK_HEX_MAP[family.key],
                      );
                    const modeSwatches = family.swatches[editingTheme];

                    return (
                      <div
                        key={family.key}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md,10px)] border border-[var(--color-border-faint)] bg-[var(--color-surface-subtle)] px-3 py-2"
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="size-3.5 shrink-0 rounded-full border border-[var(--color-border-subtle)]"
                            style={{ backgroundColor: previewCssColor }}
                          />
                          <span className="text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
                            {isZh ? family.label.zh : family.label.en}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            {modeSwatches.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                aria-label={`${family.key} ${hex}`}
                                onClick={() =>
                                  onUpdateActiveScheme((scheme) => ({
                                    ...scheme,
                                    familyColors: { ...scheme.familyColors, [family.key]: hex },
                                  }))
                                }
                                className={`size-4 cursor-pointer rounded-full border transition-transform hover:scale-110 ${
                                  customHex === hex
                                    ? 'border-[var(--color-text)] ring-2 ring-[var(--color-ring-focus)]'
                                    : 'border-[var(--color-border)]'
                                }`}
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </div>

                          <input
                            type="color"
                            aria-label={isZh ? `${family.key} 自定义颜色` : `${family.key} custom color`}
                            value={pickerValue}
                            onChange={(e) => {
                              const val = e.target.value;
                              onUpdateActiveScheme((scheme) => ({
                                ...scheme,
                                familyColors: { ...scheme.familyColors, [family.key]: val },
                              }));
                            }}
                            className="h-6 w-7 cursor-pointer rounded border border-[var(--color-border)] bg-transparent p-0.5"
                          />

                          {customHex ? (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateActiveScheme((scheme) => {
                                  const next = { ...scheme.familyColors };
                                  delete next[family.key];
                                  return { ...scheme, familyColors: next };
                                })
                              }
                              className="cursor-pointer rounded px-1.5 py-0.5 text-[length:var(--text-2xs)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)]"
                            >
                              {isZh ? '重置' : 'Reset'}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              }
            />
            {pinnedSection}
          </div>
        ) : null}
      </div>
    </SettingsGroup>
  );
}
