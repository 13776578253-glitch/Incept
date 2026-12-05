import type { ThemePresetId } from '@incept/ui';
import type { DocsCodePalette } from '@/features/docs/code-highlighting/palette';

export type CodePreviewColors = {
  bg: string;
  border: string;
  text: string;
  keyword: string;
  string: string;
  fn: string;
  comment: string;
};

export const CODE_PALETTE_LABELS: Record<DocsCodePalette, { zh: string; en: string }> = {
  auto: { zh: '跟随主题', en: 'Follow theme' },
  vscode: { zh: 'VS Code', en: 'VS Code-like' },
  github: { zh: 'GitHub', en: 'GitHub-like' },
  vitesse: { zh: 'Vitesse', en: 'Vitesse' },
};

export const CODE_PREVIEW_PALETTES: Record<string, CodePreviewColors> = {
  'vscode-light': {
    bg: '#ffffff',
    border: 'rgba(0, 0, 0, 0.1)',
    text: '#000000',
    keyword: '#0000ff',
    string: '#a31515',
    fn: '#795e26',
    comment: '#008000',
  },
  'vscode-dark': {
    bg: '#1e1e1e',
    border: 'rgba(255, 255, 255, 0.12)',
    text: '#d4d4d4',
    keyword: '#569cd6',
    string: '#ce9178',
    fn: '#dcdcaa',
    comment: '#6a9955',
  },
  'github-light': {
    bg: '#ffffff',
    border: 'rgba(31, 35, 40, 0.12)',
    text: '#24292e',
    keyword: '#d73a49',
    string: '#032f62',
    fn: '#6f42c1',
    comment: '#6a737d',
  },
  'github-dark': {
    bg: '#24292e',
    border: 'rgba(225, 228, 232, 0.14)',
    text: '#e1e4e8',
    keyword: '#f97583',
    string: '#9ecbff',
    fn: '#b392f0',
    comment: '#6a737d',
  },
  'vitesse-light': {
    bg: '#ffffff',
    border: 'rgba(57, 58, 52, 0.12)',
    text: '#393a34',
    keyword: '#1e754f',
    string: '#b56959',
    fn: '#59873a',
    comment: '#a0ada0',
  },
  'vitesse-dark': {
    bg: '#121212',
    border: 'rgba(219, 215, 202, 0.12)',
    text: '#dbd7ca',
    keyword: '#4d9375',
    string: '#c98a7d',
    fn: '#80a665',
    comment: '#758575',
  },
  'warm-paper': {
    bg: '#faf4ed',
    border: 'rgba(94, 77, 59, 0.14)',
    text: '#575279',
    keyword: '#286983',
    string: '#ea9d34',
    fn: '#b4637a',
    comment: '#9893a5',
  },
  'catppuccin-latte': {
    bg: '#eff1f5',
    border: 'rgba(76, 79, 105, 0.14)',
    text: '#4c4f69',
    keyword: '#8839ef',
    string: '#40a02b',
    fn: '#1e66f5',
    comment: '#8c8fa1',
  },
  'catppuccin-mocha': {
    bg: '#1e1e2e',
    border: 'rgba(180, 190, 254, 0.14)',
    text: '#cdd6f4',
    keyword: '#cba6f7',
    string: '#a6e3a1',
    fn: '#89b4fa',
    comment: '#6c7086',
  },
  'rose-pine-dawn': {
    bg: '#faf4ed',
    border: 'rgba(87, 82, 121, 0.14)',
    text: '#575279',
    keyword: '#286983',
    string: '#ea9d34',
    fn: '#d7827e',
    comment: '#9893a5',
  },
  'rose-pine': {
    bg: '#191724',
    border: 'rgba(224, 222, 244, 0.12)',
    text: '#e0def4',
    keyword: '#31748f',
    string: '#f6c177',
    fn: '#ebbcba',
    comment: '#6e6a86',
  },
};

export function resolveCodePreviewColors(
  preset: ThemePresetId,
  polarity: 'light' | 'dark',
  codePalette: DocsCodePalette,
): CodePreviewColors {
  if (codePalette === 'auto') {
    if (preset === 'default') {
      return polarity === 'dark'
        ? CODE_PREVIEW_PALETTES['github-dark']
        : CODE_PREVIEW_PALETTES['github-light'];
    }
    return CODE_PREVIEW_PALETTES[preset] ?? CODE_PREVIEW_PALETTES['github-light'];
  }
  return (
    CODE_PREVIEW_PALETTES[`${codePalette}-${polarity}`] ??
    (polarity === 'dark' ? CODE_PREVIEW_PALETTES['github-dark'] : CODE_PREVIEW_PALETTES['github-light'])
  );
}
