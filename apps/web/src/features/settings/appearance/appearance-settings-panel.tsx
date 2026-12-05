'use client';

import { useDocsCodePaletteContext } from '@/components/base/docs-code-palette-provider';
import { useAppearance } from '@/hooks/use-appearance';
import { useLanguage } from '@/hooks/use-language';
import { DocsTypographySection } from './docs-typography-section';
import { ThemeAndAccentSection } from './theme-and-accent-section';

export function AppearanceSettingsPanel() {
  const { language } = useLanguage();
  const isZh = language === 'zh';
  const {
    preset,
    colorScheme,
    resolvedPolarity,
    accent,
    accentCustom,
    accentContrast,
    contrast,
    font,
    fontSize,
    docsFont,
    docsFontSize,
    docsLineHeight,
    docsImageScale,
    docsCodeAccent,
    docsInlineCodeAccent,
    isReady,
    setPreset,
    setThemeMode,
    setAccent,
    setAccentCustom,
    setAccentContrast,
    setContrast,
    setFont,
    setFontSize,
    setDocsFont,
    setDocsFontSize,
    setDocsLineHeight,
    setDocsImageScale,
    setDocsCodeAccent,
    setDocsInlineCodeAccent,
  } = useAppearance();
  const { codePalette, setCodePalette, isCodePaletteReady } = useDocsCodePaletteContext();

  return (
    <section id="appearance" className="max-w-[760px] space-y-7 [overflow-anchor:none]">
      <header className="space-y-1">
        <h2 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.025em] text-[var(--color-text)]">
          {isZh ? '外观' : 'Appearance'}
        </h2>
        <p className="text-[length:var(--text-sm)] leading-relaxed text-[var(--color-text-muted)]">
          {isZh
            ? '定制站点配色方案、强调色、对比度与全局排版'
            : 'Configure color schemes, accents, contrast, and typography'}
        </p>
      </header>

      <ThemeAndAccentSection
        isZh={isZh}
        isReady={isReady}
        preset={preset}
        colorScheme={colorScheme}
        resolvedPolarity={resolvedPolarity}
        accent={accent}
        accentCustom={accentCustom}
        accentContrast={accentContrast}
        contrast={contrast}
        font={font}
        fontSize={fontSize}
        setPreset={setPreset}
        setThemeMode={setThemeMode}
        setAccent={setAccent}
        setAccentCustom={setAccentCustom}
        setAccentContrast={setAccentContrast}
        setContrast={setContrast}
        setFont={setFont}
        setFontSize={setFontSize}
      />

      <DocsTypographySection
        isZh={isZh}
        isReady={isReady}
        preset={preset}
        resolvedPolarity={resolvedPolarity}
        docsFont={docsFont}
        docsFontSize={docsFontSize}
        docsLineHeight={docsLineHeight}
        docsImageScale={docsImageScale}
        docsCodeAccent={docsCodeAccent}
        docsInlineCodeAccent={docsInlineCodeAccent}
        codePalette={codePalette}
        isCodePaletteReady={isCodePaletteReady}
        setDocsFont={setDocsFont}
        setDocsFontSize={setDocsFontSize}
        setDocsLineHeight={setDocsLineHeight}
        setDocsImageScale={setDocsImageScale}
        setDocsCodeAccent={setDocsCodeAccent}
        setDocsInlineCodeAccent={setDocsInlineCodeAccent}
        setCodePalette={setCodePalette}
      />
    </section>
  );
}
