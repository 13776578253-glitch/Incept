'use client';

import {
  deriveFamilyColorVariants,
  FAMILY_COLOR_PALETTES,
  normalizeModelColorKey,
  resolveFamilyModelColor,
  resolveModelFamily,
  toColorFamilyKey,
  type DashboardColorScheme,
  type DashboardThemeMode,
  type KnownDashboardModel,
} from '@incept/dashboard/react';
import { SettingsGroup, SettingsRow } from '@incept/ui';
import { Check, ChevronDown, Palette, Pin, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CROSS_ACCENT_SWATCHES,
  FALLBACK_HEX_MAP,
  MAX_PINNED_MODELS,
  resolveCssExprToHex,
} from './dashboard-palette-config';

export function PinnedModelsSection({
  isZh,
  editingTheme,
  editingBadgeLabel,
  activeScheme,
  lightModelColors,
  darkModelColors,
  pinnedModels,
  knownModels,
  resolvedChartVars,
  embedded = false,
  onTogglePin,
  onAddManualModel,
  onUpdateActiveScheme,
}: {
  isZh: boolean;
  editingTheme: DashboardThemeMode;
  editingBadgeLabel: string;
  activeScheme: DashboardColorScheme;
  lightModelColors: Record<string, string>;
  darkModelColors: Record<string, string>;
  pinnedModels: string[];
  knownModels: KnownDashboardModel[];
  resolvedChartVars: Record<string, string>;
  embedded?: boolean;
  onTogglePin: (modelName: string) => void;
  onAddManualModel: (modelId: string) => void;
  onUpdateActiveScheme: (updater: (scheme: DashboardColorScheme) => DashboardColorScheme) => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [manualModelId, setManualModelId] = useState('');
  const [editingModelKey, setEditingModelKey] = useState<string | null>(null);
  const [hexDraft, setHexDraft] = useState('');

  // Merge known observed models + pinned/colored models so custom entries always remain visible
  const mergedModels = useMemo(() => {
    const map = new Map<string, KnownDashboardModel>();
    for (const item of knownModels) {
      map.set(normalizeModelColorKey(item.modelName), item);
    }
    for (const pinned of pinnedModels) {
      const norm = normalizeModelColorKey(pinned);
      if (!map.has(norm)) {
        map.set(norm, { modelName: pinned, displayName: pinned, provider: 'other' });
      }
    }
    for (const coloredKey of [...Object.keys(lightModelColors), ...Object.keys(darkModelColors)]) {
      const norm = normalizeModelColorKey(coloredKey);
      if (!map.has(norm)) {
        map.set(norm, { modelName: coloredKey, displayName: coloredKey, provider: 'other' });
      }
    }

    const pinnedSet = new Set(pinnedModels.map(normalizeModelColorKey));
    const q = searchQuery.trim().toLowerCase();

    return Array.from(map.values())
      .filter((item) => {
        if (!q) return true;
        return (
          item.modelName.toLowerCase().includes(q) || item.displayName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPin = pinnedSet.has(normalizeModelColorKey(a.modelName)) ? 0 : 1;
        const bPin = pinnedSet.has(normalizeModelColorKey(b.modelName)) ? 0 : 1;
        if (aPin !== bPin) return aPin - bPin;
        return a.displayName.localeCompare(b.displayName);
      });
  }, [knownModels, darkModelColors, lightModelColors, pinnedModels, searchQuery]);

  const submitManualModel = () => {
    const trimmed = manualModelId.trim();
    if (!trimmed) return;
    onAddManualModel(trimmed);
    setManualModelId('');
  };

  const row = (
    <SettingsRow
      id="dashboard-pinned-models"
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>
            {isZh
              ? `固化模型与单模型配色（${pinnedModels.length} / ${MAX_PINNED_MODELS}）`
              : `Pinned models & overrides (${pinnedModels.length} / ${MAX_PINNED_MODELS})`}
          </span>
          <span className="rounded-full bg-[var(--surface-chip-bg,var(--color-row-bg))] px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
            {editingBadgeLabel}
          </span>
        </span>
      }
      description={
        isZh
          ? '优先级：单模型自定义色 > 家族自动色阶 > 默认色板；点击右侧色块即可修改当前主题下的单模型颜色'
          : 'Precedence: per-model override > family auto-shade > default palette; click a swatch to recolor for the selected theme'
      }
      stacked
      control={
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--color-text-soft)]"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  value={searchQuery}
                  aria-label={isZh ? '筛选模型' : 'Filter models'}
                  placeholder={isZh ? '筛选已记录模型…' : 'Filter observed models…'}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-full rounded-[var(--radius-md,10px)] border border-[var(--color-border-input)] bg-[var(--color-surface-card,var(--color-bg))] pl-8 pr-3 text-[length:var(--text-xs)] text-[var(--color-text)] outline-none placeholder:text-[var(--color-text-soft)] focus:border-[var(--color-border-focus)]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={manualModelId}
                  aria-label={isZh ? '手动添加模型 ID' : 'Add model ID'}
                  placeholder={isZh ? '手动输入模型 ID' : 'Add model ID'}
                  onChange={(e) => setManualModelId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      submitManualModel();
                    }
                  }}
                  className="h-8 w-44 rounded-[var(--radius-md,10px)] border border-[var(--color-border-input)] bg-[var(--color-surface-card,var(--color-bg))] px-2.5 font-mono text-[length:var(--text-xs)] text-[var(--color-text)] outline-none placeholder:font-sans placeholder:text-[var(--color-text-soft)] focus:border-[var(--color-border-focus)]"
                />
                <button
                  type="button"
                  disabled={!manualModelId.trim()}
                  onClick={submitManualModel}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[var(--radius-md,10px)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-row-bg)] disabled:cursor-default disabled:opacity-40"
                >
                  <Plus className="size-3.5" strokeWidth={1.75} />
                  <span>{isZh ? '添加并固化' : 'Add & Pin'}</span>
                </button>
              </div>
            </div>

            {mergedModels.length === 0 ? (
              <p className="rounded-[var(--radius-md,10px)] border border-dashed border-[var(--color-border-subtle)] py-6 text-center text-[length:var(--text-xs)] text-[var(--color-text-soft)]">
                {isZh
                  ? '暂无已发现模型，访问一次仪表盘或上方手动输入模型 ID 即可配置'
                  : 'No observed models yet; visit Dashboard or add a model ID above'}
              </p>
            ) : (
              <div className="max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
                {mergedModels.map((item) => {
                  const norm = normalizeModelColorKey(item.modelName);
                  const isPinned = pinnedModels.some((m) => normalizeModelColorKey(m) === norm);
                  const family = resolveModelFamily(item.modelName, item.provider);
                  const familyKey = toColorFamilyKey(family);
                  const customFamilyHex = activeScheme.familyColors[familyKey];
                  const customModelHex = activeScheme.modelColors[norm];
                  const effectiveColor =
                    customModelHex ??
                    resolveFamilyModelColor(item.modelName, family, customFamilyHex, editingTheme);
                  const familyBaseHex =
                    customFamilyHex ??
                    resolveCssExprToHex(
                      resolvedChartVars,
                      FAMILY_COLOR_PALETTES[familyKey][0],
                      FALLBACK_HEX_MAP[familyKey],
                    );
                  const pickerFallback =
                    customModelHex ??
                    (/^#[0-9a-f]{6}$/i.test(effectiveColor)
                      ? effectiveColor
                      : resolveCssExprToHex(resolvedChartVars, effectiveColor, familyBaseHex));
                  const isEditingColor = editingModelKey === norm;
                  const sameFamilySwatches = deriveFamilyColorVariants(
                    familyBaseHex,
                    editingTheme,
                  ).slice(0, 6);
                  const crossSwatches = CROSS_ACCENT_SWATCHES[editingTheme];
                  const normalizedDraft = hexDraft.trim().toLowerCase();
                  const isDraftValidHex = /^#[0-9a-f]{6}$/.test(normalizedDraft);

                  const toggleColorEditor = () => {
                    if (isEditingColor) {
                      setEditingModelKey(null);
                    } else {
                      setEditingModelKey(norm);
                      setHexDraft(pickerFallback);
                    }
                  };

                  const applyModelHex = (hex: string) => {
                    const nextHex = hex.trim().toLowerCase();
                    if (!/^#[0-9a-f]{6}$/.test(nextHex)) return;
                    setHexDraft(nextHex);
                    onUpdateActiveScheme((scheme) => ({
                      ...scheme,
                      modelColors: { ...scheme.modelColors, [norm]: nextHex },
                    }));
                  };

                  return (
                    <div
                      key={item.modelName}
                      className="rounded-[var(--radius-md,10px)] border border-[var(--color-border-faint)] bg-[var(--color-surface-subtle)] px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="size-2.5 shrink-0 rounded-full border border-black/10 dark:border-white/15"
                            style={{ backgroundColor: effectiveColor }}
                          />
                          <span className="truncate font-mono text-[length:var(--text-xs)] font-medium text-[var(--color-text)]">
                            {item.displayName || item.modelName}
                          </span>
                          <span className="shrink-0 rounded-full bg-[var(--surface-chip-bg)] px-1.5 py-0.5 text-[10px] text-[var(--color-text-soft)]">
                            {family === '__others__' ? 'Other' : family}
                          </span>
                          {customModelHex ? (
                            <span className="shrink-0 rounded-full border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--color-text)]">
                              {isZh ? '已覆盖' : 'Custom'}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-expanded={isEditingColor}
                            aria-label={isZh ? `${item.modelName} 颜色` : `${item.modelName} color`}
                            onClick={toggleColorEditor}
                            className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] border px-2 text-[length:var(--text-2xs)] transition-colors ${
                              isEditingColor
                                ? 'border-[var(--color-accent-border)] bg-[var(--color-surface)] text-[var(--color-text)]'
                                : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="size-3.5 rounded-[4px] border border-black/15 dark:border-white/20"
                              style={{ backgroundColor: effectiveColor }}
                            />
                            <ChevronDown
                              className={`size-3 transition-transform duration-150 ${
                                isEditingColor ? 'rotate-180' : ''
                              }`}
                              strokeWidth={1.75}
                            />
                          </button>

                          {customModelHex ? (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateActiveScheme((scheme) => {
                                  const next = { ...scheme.modelColors };
                                  delete next[norm];
                                  return { ...scheme, modelColors: next };
                                })
                              }
                              className="cursor-pointer rounded px-1.5 py-0.5 text-[length:var(--text-2xs)] text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)]"
                            >
                              {isZh ? '重置' : 'Reset'}
                            </button>
                          ) : null}

                          <button
                            type="button"
                            aria-pressed={isPinned}
                            disabled={!isPinned && pinnedModels.length >= MAX_PINNED_MODELS}
                            onClick={() => onTogglePin(item.modelName)}
                            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[length:var(--text-2xs)] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                              isPinned
                                ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-text)]'
                                : 'border-[var(--color-border-subtle)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            <Pin className="size-3" strokeWidth={1.75} />
                            <span>{isPinned ? (isZh ? '已固化' : 'Pinned') : (isZh ? '固化' : 'Pin')}</span>
                          </button>
                        </div>
                      </div>

                      {isEditingColor ? (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--color-border-faint)] pt-2.5">
                          <div className="flex flex-wrap items-center gap-3">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-[var(--color-text-soft)]">
                                {isZh ? '同系' : 'Family'}
                              </span>
                              {sameFamilySwatches.map((hex) => (
                                <button
                                  key={`fam-${hex}`}
                                  type="button"
                                  aria-label={`${item.modelName} ${hex}`}
                                  onClick={() => applyModelHex(hex)}
                                  className={`size-4 cursor-pointer rounded-full border transition-transform hover:scale-110 ${
                                    customModelHex === hex
                                      ? 'border-[var(--color-text)] ring-2 ring-[var(--color-ring-focus)]'
                                      : 'border-[var(--color-border)]'
                                  }`}
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-[var(--color-text-soft)]">
                                {isZh ? '跨色' : 'Accent'}
                              </span>
                              {crossSwatches.map((hex) => (
                                <button
                                  key={`acc-${hex}`}
                                  type="button"
                                  aria-label={`${item.modelName} ${hex}`}
                                  onClick={() => applyModelHex(hex)}
                                  className={`size-4 cursor-pointer rounded-full border transition-transform hover:scale-110 ${
                                    customModelHex === hex
                                      ? 'border-[var(--color-text)] ring-2 ring-[var(--color-ring-focus)]'
                                      : 'border-[var(--color-border)]'
                                  }`}
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={hexDraft}
                              maxLength={7}
                              aria-label={isZh ? `${item.modelName} 十六进制颜色` : `${item.modelName} hex color`}
                              placeholder="#rrggbb"
                              onChange={(e) => {
                                const val = e.target.value;
                                setHexDraft(val);
                                if (/^#[0-9a-f]{6}$/i.test(val.trim())) {
                                  applyModelHex(val);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && isDraftValidHex) {
                                  e.preventDefault();
                                  applyModelHex(normalizedDraft);
                                }
                              }}
                              className="h-7 w-[78px] rounded-[6px] border border-[var(--color-border-input)] bg-[var(--color-surface-card,var(--color-bg))] px-2 font-mono text-[11px] text-[var(--color-text)] outline-none focus:border-[var(--color-border-focus)]"
                            />
                            <button
                              type="button"
                              disabled={!isDraftValidHex}
                              aria-label={isZh ? `应用 ${item.modelName} 颜色` : `Apply ${item.modelName} color`}
                              onClick={() => applyModelHex(normalizedDraft)}
                              className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-[var(--color-text)] hover:bg-[var(--color-row-bg)] disabled:cursor-default disabled:opacity-40"
                            >
                              <Check className="size-3.5" strokeWidth={1.75} />
                            </button>
                            <label
                              title={isZh ? '系统调色盘' : 'System color picker'}
                              className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--color-border)] bg-[var(--color-surface)] px-1.5 text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)]"
                            >
                              <Palette className="size-3.5" strokeWidth={1.75} />
                              <input
                                type="color"
                                aria-label={isZh ? `${item.modelName} 系统调色盘` : `${item.modelName} system color`}
                                value={pickerFallback}
                                onChange={(e) => applyModelHex(e.target.value)}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        }
      />
  );

  if (embedded) {
    return row;
  }

  return (
    <SettingsGroup
      title={
        isZh
          ? `固化模型与单模型配色（${pinnedModels.length} / ${MAX_PINNED_MODELS}）`
          : `Pinned models & overrides (${pinnedModels.length} / ${MAX_PINNED_MODELS})`
      }
    >
      {row}
    </SettingsGroup>
  );
}
