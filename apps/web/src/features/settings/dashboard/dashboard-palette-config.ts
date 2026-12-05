import type {
  ColorFamilyKey,
  DashboardColorScheme,
  DashboardThemeMode,
} from '@incept/dashboard/react';

export const CHART_VAR_NAMES = [
  '--chart-deepseek-1', '--chart-deepseek-2', '--chart-deepseek-3', '--chart-deepseek-4',
  '--chart-gemini-1', '--chart-gemini-2', '--chart-gemini-3', '--chart-gemini-4',
  '--chart-gpt-1', '--chart-gpt-2', '--chart-gpt-3', '--chart-gpt-4',
  '--chart-claude-1', '--chart-claude-2', '--chart-claude-3', '--chart-claude-4',
  '--chart-other-1', '--chart-other-2', '--chart-other-3', '--chart-other-4',
] as const;

export const FAMILY_CONFIG: ReadonlyArray<{
  key: ColorFamilyKey;
  label: { zh: string; en: string };
  swatches: Record<DashboardThemeMode, readonly string[]>;
}> = [
  {
    key: 'DeepSeek',
    label: { zh: 'DeepSeek（蓝系）', en: 'DeepSeek (Blue)' },
    swatches: {
      light: ['#2b82df', '#2563eb', '#0284c7', '#1d4ed8'],
      dark: ['#93c5fd', '#7dd3fc', '#bae6fd', '#60a5fa'],
    },
  },
  {
    key: 'Gemini',
    label: { zh: 'Gemini（青绿系）', en: 'Gemini (Emerald)' },
    swatches: {
      light: ['#16a87a', '#059669', '#0d9488', '#40a02b'],
      dark: ['#6ee7b7', '#86efac', '#5eead4', '#a7f3d0'],
    },
  },
  {
    key: 'GPT',
    label: { zh: 'GPT（靛紫系）', en: 'GPT (Indigo)' },
    swatches: {
      light: ['#6461e0', '#4f46e5', '#7c3aed', '#6366f1'],
      dark: ['#c4b5fd', '#a5b4fc', '#d8b4fe', '#818cf8'],
    },
  },
  {
    key: 'Claude',
    label: { zh: 'Claude（暖杏系）', en: 'Claude (Apricot)' },
    swatches: {
      light: ['#e5773c', '#ea580c', '#d97706', '#c2410c'],
      dark: ['#fdba74', '#fca5a5', '#fcd34d', '#f9a8d4'],
    },
  },
  {
    key: 'Other',
    label: { zh: '其他家族', en: 'Other Families' },
    swatches: {
      light: ['#e05275', '#9333ea', '#ca8a04', '#0891b2'],
      dark: ['#f472b6', '#c084fc', '#fde047', '#67e8f9'],
    },
  },
];

export const FALLBACK_HEX_MAP: Record<ColorFamilyKey, string> = {
  DeepSeek: '#2b82df',
  Gemini: '#16a87a',
  GPT: '#6461e0',
  Claude: '#e5773c',
  Other: '#e05275',
};

export const CROSS_ACCENT_SWATCHES: Record<DashboardThemeMode, readonly string[]> = {
  light: ['#2563eb', '#0d9488', '#7c3aed', '#ea580c', '#db2777', '#ca8a04'],
  dark: ['#60a5fa', '#5eead4', '#c4b5fd', '#fdba74', '#f472b6', '#fde047'],
};

export const MAX_PINNED_MODELS = 8;

export function resolveCssExprToHex(
  resolvedVars: Record<string, string>,
  cssExpr: string,
  fallbackHex: string,
): string {
  const varMatch = cssExpr.match(/var\((--[^,)]+)/);
  if (varMatch?.[1]) {
    const val = resolvedVars[varMatch[1]];
    if (val && /^#[0-9a-f]{6}$/i.test(val)) {
      return val.toLowerCase();
    }
  }
  const literalHex = cssExpr.match(/#[0-9a-f]{6}/i);
  return literalHex ? literalHex[0].toLowerCase() : fallbackHex;
}

export function isColorSchemeCustomized(scheme: DashboardColorScheme): boolean {
  return (
    scheme.paletteStyle !== 'theme' ||
    Object.keys(scheme.familyColors).length > 0 ||
    Object.keys(scheme.modelColors).length > 0
  );
}
