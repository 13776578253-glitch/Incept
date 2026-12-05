'use client';

import {
  ACCENT_PRESETS,
  SegmentedControl,
  Select,
  SettingsGroup,
  SettingsRow,
  THEME_PRESETS,
  UI_FONTS,
  UI_FONT_SIZES,
  type AccentContrastMode,
  type AccentPresetId,
  type ColorScheme,
  type ContrastMode,
  type ThemePresetId,
  type UiFontId,
  type UiFontSizeId,
} from '@incept/ui';
import { Check, Monitor, Moon, Sun } from 'lucide-react';

export function ThemeAndAccentSection({
  isZh,
  isReady,
  preset,
  colorScheme,
  resolvedPolarity,
  accent,
  accentCustom,
  accentContrast,
  contrast,
  font,
  fontSize,
  setPreset,
  setThemeMode,
  setAccent,
  setAccentCustom,
  setAccentContrast,
  setContrast,
  setFont,
  setFontSize,
}: {
  isZh: boolean;
  isReady: boolean;
  preset: ThemePresetId;
  colorScheme: ColorScheme;
  resolvedPolarity: 'light' | 'dark';
  accent: AccentPresetId;
  accentCustom: string;
  accentContrast: AccentContrastMode;
  contrast: ContrastMode;
  font: UiFontId;
  fontSize: UiFontSizeId;
  setPreset: (value: ThemePresetId) => void;
  setThemeMode: (value: ColorScheme) => void;
  setAccent: (value: AccentPresetId) => void;
  setAccentCustom: (value: string) => void;
  setAccentContrast: (value: AccentContrastMode) => void;
  setContrast: (value: ContrastMode) => void;
  setFont: (value: UiFontId) => void;
  setFontSize: (value: UiFontSizeId) => void;
}) {
  const activePresetSpec = THEME_PRESETS.find((item) => item.id === preset) ?? THEME_PRESETS[0];
  const isFixedPreset = activePresetSpec.polarity !== 'system';
  const activePresetSwatch =
    activePresetSpec.id === 'default' && resolvedPolarity === 'dark' && activePresetSpec.preview.dark
      ? activePresetSpec.preview.dark
      : activePresetSpec.preview.light;

  return (
    <>
      {/* Group 1: Color Scheme & Polarity */}
      <SettingsGroup
        title={isZh ? '视觉风格' : 'Color Scheme'}
        description={
          isZh
            ? '“默认”跟随下方明暗模式；其余预设自带完整亮暗配色'
            : '“Default” follows the mode below; curated presets define their own light/dark palette'
        }
      >
        <div id="appearance-preset" className="py-4">
          <div
            role="radiogroup"
            aria-label={isZh ? '配色方案' : 'Color scheme'}
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"
          >
            {THEME_PRESETS.map((item) => {
              const selected = preset === item.id;
              const swatch =
                item.id === 'default' && resolvedPolarity === 'dark' && item.preview.dark
                  ? item.preview.dark
                  : item.preview.light;

              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!isReady}
                  onClick={() => setPreset(item.id)}
                  className={`group relative flex cursor-pointer flex-col items-center justify-start gap-1.5 rounded-[var(--radius-md,10px)] p-2 text-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] disabled:cursor-not-allowed disabled:opacity-60 ${
                    selected
                      ? 'border-[1.5px] border-[var(--color-accent)] bg-[var(--color-accent-soft)]'
                      : 'border border-[var(--color-border-subtle)] bg-[var(--color-surface)] hover:border-[var(--color-border-strong)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="relative flex h-11 w-full shrink-0 items-center justify-center rounded-[7px] border"
                    style={{
                      forcedColorAdjust: 'none',
                      backgroundColor: swatch.bg,
                      borderColor: swatch.border,
                    }}
                  >
                    <span
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-1 shadow-xs"
                      style={{
                        backgroundColor: swatch.surface,
                        borderColor: swatch.border,
                      }}
                    >
                      {swatch.dots.map((dot, index) => (
                        <span
                          key={index}
                          className="size-2 rounded-full"
                          style={{ backgroundColor: dot }}
                        />
                      ))}
                    </span>
                    {selected ? (
                      <span
                        className="absolute right-1 top-1 flex size-3.5 items-center justify-center rounded-full"
                        style={{ backgroundColor: swatch.accent, color: swatch.surface }}
                      >
                        <Check className="size-2.5" strokeWidth={2.6} />
                      </span>
                    ) : null}
                  </span>
                  <span className="flex min-h-7 w-full items-center justify-center text-[length:var(--text-2xs)] font-medium leading-3.5 text-[var(--color-text)]">
                    {isZh ? item.label.zh : item.label.en}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <SettingsRow
          id="appearance-mode"
          title={isZh ? '明暗模式' : 'Theme Mode'}
          description={
            isZh
              ? '在跟随系统、亮色与暗色之间切换'
              : 'Switch between system, light, and dark modes'
          }
          hint={
            isFixedPreset
              ? isZh
                ? '当前预设已锁定明暗；点选此处将切回“默认”方案'
                : 'Active preset sets its own polarity; selecting a mode switches back to Default'
              : undefined
          }
          control={
            <SegmentedControl<ColorScheme>
              ariaLabel={isZh ? '明暗模式' : 'Theme Mode'}
              value={isReady ? (isFixedPreset ? '' : colorScheme) : ''}
              disabled={!isReady}
              onValueChange={setThemeMode}
              options={[
                {
                  id: 'system',
                  label: isZh ? '跟随系统' : 'System',
                  icon: <Monitor className="size-3.5" strokeWidth={1.75} />,
                },
                {
                  id: 'light',
                  label: isZh ? '亮色' : 'Light',
                  icon: <Sun className="size-3.5" strokeWidth={1.75} />,
                },
                {
                  id: 'dark',
                  label: isZh ? '暗色' : 'Dark',
                  icon: <Moon className="size-3.5" strokeWidth={1.75} />,
                },
              ]}
            />
          }
        />
      </SettingsGroup>

      {/* Group 2: Accent & Contrast */}
      <SettingsGroup title={isZh ? '强调色与对比度' : 'Accent & Contrast'}>
        <SettingsRow
          id="appearance-accent"
          title={isZh ? '强调色' : 'Accent Color'}
          description={
            isZh
              ? '克制点缀主操作按钮、高亮选中项与聚焦轮廓'
              : 'Subtly tint primary buttons, active highlights, and focus rings'
          }
          control={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select<AccentPresetId>
                ariaLabel={isZh ? '强调色' : 'Accent Color'}
                value={accent}
                disabled={!isReady}
                onValueChange={setAccent}
                options={ACCENT_PRESETS.map((item) => {
                  const dotColor =
                    item.id === 'theme'
                      ? activePresetSwatch.accent
                      : item.id === 'custom'
                        ? accentCustom
                        : resolvedPolarity === 'dark'
                          ? item.swatch.dark
                          : item.swatch.light;

                  return {
                    value: item.id,
                    label: isZh ? item.label.zh : item.label.en,
                    leading: (
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full border border-black/10 dark:border-white/15"
                        style={{ forcedColorAdjust: 'none', backgroundColor: dotColor }}
                      />
                    ),
                  };
                })}
              />
              <label
                title={isZh ? '自定义强调色 HEX' : 'Custom accent HEX'}
                className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] border px-2 text-[length:var(--text-xs)] transition-colors ${
                  accent === 'custom'
                    ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-text)]'
                    : 'border-[var(--color-border-input)] bg-[var(--color-surface-card,var(--color-bg))] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                }`}
              >
                <input
                  type="color"
                  aria-label={isZh ? '自定义强调色' : 'Custom accent color'}
                  disabled={!isReady}
                  value={accentCustom}
                  onChange={(event) => setAccentCustom(event.target.value)}
                  className="size-5 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                {accent === 'custom' ? (
                  <span className="font-mono text-[11px] uppercase tabular-nums">{accentCustom}</span>
                ) : null}
              </label>
            </div>
          }
        />

        <SettingsRow
          id="appearance-accent-contrast"
          title={isZh ? '强调色对比度' : 'Accent Contrast'}
          description={
            isZh
              ? '默认采用柔和弱化的强调色调，切换增强可恢复更醒目的点缀力度'
              : 'Uses a calmer, softened accent tone by default; switch to Strong for bolder emphasis'
          }
          control={
            <SegmentedControl<AccentContrastMode>
              ariaLabel={isZh ? '强调色对比度' : 'Accent Contrast'}
              value={isReady ? accentContrast : 'default'}
              disabled={!isReady}
              onValueChange={setAccentContrast}
              options={[
                { id: 'default', label: isZh ? '默认' : 'Default' },
                { id: 'strong', label: isZh ? '增强' : 'Strong' },
              ]}
            />
          }
        />

        <SettingsRow
          id="appearance-contrast"
          title={isZh ? '界面对比度' : 'Contrast'}
          description={
            isZh
              ? '增强次要文字与边框轮廓，提升低对比配色清晰度'
              : 'Strengthen secondary text and subtle borders for sharper visual separation'
          }
          control={
            <SegmentedControl<ContrastMode>
              ariaLabel={isZh ? '界面对比度' : 'Contrast'}
              value={isReady ? contrast : 'default'}
              disabled={!isReady}
              onValueChange={setContrast}
              options={[
                { id: 'default', label: isZh ? '默认' : 'Default' },
                { id: 'strong', label: isZh ? '增强' : 'Strong' },
              ]}
            />
          }
        />
      </SettingsGroup>

      {/* Group 3: Interface Typography */}
      <SettingsGroup title={isZh ? '界面排版' : 'Interface Typography'}>
        <SettingsRow
          id="appearance-font"
          title={isZh ? '界面字体' : 'Font'}
          description={
            isZh
              ? '切换全局导航与常规界面的字体风格'
              : 'Choose the primary typeface used across navigation and controls'
          }
          control={
            <Select<UiFontId>
              ariaLabel={isZh ? '界面字体' : 'Font'}
              value={font}
              disabled={!isReady}
              onValueChange={setFont}
              options={UI_FONTS.map((item) => ({
                value: item.id,
                label: isZh ? item.label.zh : item.label.en,
                leading: (
                  <span
                    className="inline-flex w-5 justify-center text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)]"
                    style={{ fontFamily: item.previewStack }}
                  >
                    Aa
                  </span>
                ),
              }))}
            />
          }
        />

        <SettingsRow
          id="appearance-font-size"
          title={isZh ? '全局字号' : 'Font Size'}
          description={
            isZh
              ? '调整常规界面与控件的基础文字大小'
              : 'Adjust the base text size across controls and navigation'
          }
          control={
            <Select<UiFontSizeId>
              ariaLabel={isZh ? '全局字号' : 'Font Size'}
              value={fontSize}
              disabled={!isReady}
              onValueChange={setFontSize}
              options={UI_FONT_SIZES.map((item) => ({
                value: item.id,
                label: item.label,
              }))}
            />
          }
        />
      </SettingsGroup>
    </>
  );
}
