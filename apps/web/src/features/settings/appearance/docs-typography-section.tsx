'use client';

import {
  ACCENT_PRESETS,
  DOCS_FONT_SIZES,
  DOCS_IMAGE_SCALES,
  DOCS_LINE_HEIGHTS,
  SegmentedControl,
  Select,
  SettingsGroup,
  SettingsRow,
  UI_FONTS,
  type DocsCodeAccentId,
  type DocsFontId,
  type DocsFontSizeId,
  type DocsImageScaleId,
  type DocsInlineCodeAccentId,
  type DocsLineHeightId,
  type ThemePresetId,
} from '@incept/ui';
import { ChevronRight, Code2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  docsCodePaletteIds,
  type DocsCodePalette,
} from '@/features/docs/code-highlighting/palette';
import {
  SETTINGS_NAVIGATE_EVENT,
  type SettingsNavigateDetail,
} from '../shared/settings-search-index';
import { CODE_PALETTE_LABELS, resolveCodePreviewColors } from './code-preview-colors';

const DOCS_ADVANCED_ANCHOR_IDS = new Set([
  'appearance-docs-image-scale',
  'appearance-code-palette',
  'appearance-docs-inline-code-accent',
  'appearance-docs-code-accent',
]);

function useSmoothDisclosure(initialOpen = false) {
  const [open, setOpen] = useState(initialOpen);
  const [mounted, setMounted] = useState(initialOpen);
  const [visualOpen, setVisualOpen] = useState(initialOpen);
  const frameRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearPending = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearPending, [clearPending]);

  const openPanel = useCallback(() => {
    clearPending();
    setOpen(true);
    setMounted(true);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      setVisualOpen(true);
    });
  }, [clearPending]);

  const closePanel = useCallback(() => {
    clearPending();
    setOpen(false);
    setVisualOpen(false);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setMounted(false);
    }, 220);
  }, [clearPending]);

  const toggle = useCallback(() => {
    if (open) closePanel();
    else openPanel();
  }, [closePanel, open, openPanel]);

  return { open, mounted, visualOpen, openPanel, closePanel, toggle };
}

export function DocsTypographySection({
  isZh,
  isReady,
  preset,
  resolvedPolarity,
  docsFont,
  docsFontSize,
  docsLineHeight,
  docsImageScale,
  docsCodeAccent,
  docsInlineCodeAccent,
  codePalette,
  isCodePaletteReady,
  setDocsFont,
  setDocsFontSize,
  setDocsLineHeight,
  setDocsImageScale,
  setDocsCodeAccent,
  setDocsInlineCodeAccent,
  setCodePalette,
}: {
  isZh: boolean;
  isReady: boolean;
  preset: ThemePresetId;
  resolvedPolarity: 'light' | 'dark';
  docsFont: DocsFontId;
  docsFontSize: DocsFontSizeId;
  docsLineHeight: DocsLineHeightId;
  docsImageScale: DocsImageScaleId;
  docsCodeAccent: DocsCodeAccentId;
  docsInlineCodeAccent: DocsInlineCodeAccentId;
  codePalette: DocsCodePalette;
  isCodePaletteReady: boolean;
  setDocsFont: (value: DocsFontId) => void;
  setDocsFontSize: (value: DocsFontSizeId) => void;
  setDocsLineHeight: (value: DocsLineHeightId) => void;
  setDocsImageScale: (value: DocsImageScaleId) => void;
  setDocsCodeAccent: (value: DocsCodeAccentId) => void;
  setDocsInlineCodeAccent: (value: DocsInlineCodeAccentId) => void;
  setCodePalette: (value: DocsCodePalette) => void;
}) {
  const router = useRouter();
  const docsAdvancedDisclosure = useSmoothDisclosure(false);
  const codePreviewDisclosure = useSmoothDisclosure(false);
  const openDocsAdvanced = docsAdvancedDisclosure.openPanel;

  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const detail = (event as CustomEvent<SettingsNavigateDetail>).detail;
      if (
        detail?.sectionId === 'appearance' &&
        detail.anchorId &&
        DOCS_ADVANCED_ANCHOR_IDS.has(detail.anchorId)
      ) {
        openDocsAdvanced();
      }
    };

    window.addEventListener(SETTINGS_NAVIGATE_EVENT, handleNavigate);
    return () => window.removeEventListener(SETTINGS_NAVIGATE_EVENT, handleNavigate);
  }, [openDocsAdvanced]);

  const hasCustomDocsReading =
    docsFont !== 'inherit' ||
    docsFontSize !== 'inherit' ||
    docsLineHeight !== 'comfortable' ||
    docsImageScale !== '90' ||
    codePalette !== 'auto' ||
    docsInlineCodeAccent !== 'inherit' ||
    docsCodeAccent !== 'inherit';

  const handleResetDocsReading = () => {
    const codePaletteChanged = codePalette !== 'auto';
    setDocsFont('inherit');
    setDocsFontSize('inherit');
    setDocsLineHeight('comfortable');
    setDocsImageScale('90');
    setCodePalette('auto');
    setDocsInlineCodeAccent('inherit');
    setDocsCodeAccent('inherit');
    if (codePaletteChanged) {
      router.refresh();
    }
  };

  const codeColors = resolveCodePreviewColors(preset, resolvedPolarity, codePalette);
  const activeCodePaletteLabel = isZh ? CODE_PALETTE_LABELS[codePalette].zh : CODE_PALETTE_LABELS[codePalette].en;
  const previewPaletteId = codePalette === 'auto' ? preset : `${codePalette}-${resolvedPolarity}`;

  const codeAccentOptions = [
    {
      value: 'inherit' as DocsCodeAccentId,
      label: isZh ? '跟随全局' : 'Follow Global',
      leading: (
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full border border-black/10 dark:border-white/15"
          style={{ forcedColorAdjust: 'none', backgroundColor: 'var(--color-accent)' }}
        />
      ),
    },
    {
      value: 'none' as DocsCodeAccentId,
      label: isZh ? '关闭' : 'Off',
      leading: (
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full border border-[var(--color-border-strong)] bg-transparent"
        />
      ),
    },
    ...ACCENT_PRESETS.filter((item) => item.id !== 'theme' && item.id !== 'custom').map((item) => ({
      value: item.id as DocsCodeAccentId,
      label: isZh ? item.label.zh : item.label.en,
      leading: (
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full border border-black/10 dark:border-white/15"
          style={{
            forcedColorAdjust: 'none',
            backgroundColor: resolvedPolarity === 'dark' ? item.swatch.dark : item.swatch.light,
          }}
        />
      ),
    })),
  ];

  return (
    <SettingsGroup title={isZh ? '文档阅读与代码' : 'Docs Reading & Code'}>
      <SettingsRow
        id="appearance-docs-font"
        title={isZh ? '文档字体' : 'Docs Font'}
        description={
          isZh
            ? '单独设定文档长文阅读字体，默认跟随界面字体'
            : 'Choose an independent reading typeface for docs or follow UI font'
        }
        control={
          <Select<DocsFontId>
            ariaLabel={isZh ? '文档字体' : 'Docs Font'}
            value={docsFont}
            disabled={!isReady}
            onValueChange={setDocsFont}
            options={[
              { value: 'inherit', label: isZh ? '跟随界面' : 'Follow UI' },
              ...UI_FONTS.map((item) => ({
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
              })),
            ]}
          />
        }
      />

      <SettingsRow
        id="appearance-docs-font-size"
        title={isZh ? '文档字号' : 'Docs Font Size'}
        description={
          isZh
            ? '独立设定文档正文字号；手机端自动温和微缩约 1px'
            : 'Set long-form article base size; gently tapers on mobile viewports'
        }
        control={
          <Select<DocsFontSizeId>
            ariaLabel={isZh ? '文档字号' : 'Docs Font Size'}
            value={docsFontSize}
            disabled={!isReady}
            onValueChange={setDocsFontSize}
            options={DOCS_FONT_SIZES.map((item) => ({
              value: item.id,
              label: isZh ? item.label.zh : item.label.en,
            }))}
          />
        }
      />

      <SettingsRow
        id="appearance-docs-line-height"
        title={isZh ? '文档行距' : 'Docs Line Height'}
        description={
          isZh
            ? '调节段落行间呼吸感，兼顾长文节奏与一屏密度'
            : 'Tune paragraph line spacing for comfortable long-form reading'
        }
        control={
          <SegmentedControl<DocsLineHeightId>
            ariaLabel={isZh ? '文档行距' : 'Docs Line Height'}
            value={isReady ? docsLineHeight : 'comfortable'}
            disabled={!isReady}
            onValueChange={setDocsLineHeight}
            options={DOCS_LINE_HEIGHTS.map((item) => ({
              id: item.id,
              label: isZh ? item.label.zh : item.label.en,
            }))}
          />
        }
      />

      {/* Advanced sub-disclosure for image scaling & code customization */}
      <div className="[overflow-anchor:none]">
        <div className="flex items-center justify-between gap-3 py-3.5">
          <button
            id="appearance-docs-advanced-toggle"
            type="button"
            aria-expanded={docsAdvancedDisclosure.open}
            onClick={docsAdvancedDisclosure.toggle}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] py-0.5 text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)]"
          >
            <span>{isZh ? '高级' : 'Advanced'}</span>
            <ChevronRight
              aria-hidden="true"
              className={`size-4 text-[var(--color-text-soft)] transition-transform duration-150 ${docsAdvancedDisclosure.open ? 'rotate-90' : ''}`}
            />
          </button>

          <button
            type="button"
            disabled={!isReady || !isCodePaletteReady || !hasCustomDocsReading}
            onClick={handleResetDocsReading}
            className="cursor-pointer rounded-[6px] px-1.5 py-0.5 text-[length:var(--text-xs)] text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isZh ? '重置为默认设置' : 'Reset to defaults'}
          </button>
        </div>

        {docsAdvancedDisclosure.mounted ? (
          <div
            inert={!docsAdvancedDisclosure.open || undefined}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none [overflow-anchor:none] ${
              docsAdvancedDisclosure.visualOpen
                ? 'grid-rows-[1fr] opacity-100'
                : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="-mx-1 overflow-hidden px-1">
              <div className="border-t border-[var(--color-border-faint)] [&>*:not(:last-child)]:border-b [&>*:not(:last-child)]:border-[var(--color-border-faint)]">
                <SettingsRow
                  id="appearance-docs-image-scale"
                  title={isZh ? '文档图片缩放' : 'Docs Image Scale'}
                  description={
                    isZh
                      ? '控制文档插图与流程图的默认显示宽度，仅缩放排版尺寸而不降低清晰度'
                      : 'Scale image and diagram display width in docs without reducing sharpness'
                  }
                  control={
                    <Select<DocsImageScaleId>
                      ariaLabel={isZh ? '文档图片缩放' : 'Docs Image Scale'}
                      value={docsImageScale}
                      disabled={!isReady}
                      onValueChange={setDocsImageScale}
                      options={DOCS_IMAGE_SCALES.map((item) => ({
                        value: item.id,
                        label: isZh ? item.label.zh : item.label.en,
                      }))}
                    />
                  }
                />

                <SettingsRow
                  id="appearance-code-palette"
                  title={isZh ? '代码块配色' : 'Code Palette'}
                  description={
                    isZh
                      ? '默认跟随当前站点主题自动匹配，也可手动指定编辑器配色'
                      : 'Automatically matches your theme by default or uses a manual editor palette'
                  }
                  control={
                    <Select<DocsCodePalette>
                      ariaLabel={isZh ? '代码块配色' : 'Code Palette'}
                      value={codePalette}
                      disabled={!isCodePaletteReady}
                      onValueChange={(next) => {
                        setCodePalette(next);
                        router.refresh();
                      }}
                      options={docsCodePaletteIds.map((id) => ({
                        value: id,
                        label: isZh ? CODE_PALETTE_LABELS[id].zh : CODE_PALETTE_LABELS[id].en,
                      }))}
                    />
                  }
                />

                <SettingsRow
                  id="appearance-docs-inline-code-accent"
                  title={isZh ? '行内代码强调色' : 'Inline Code Accent'}
                  description={
                    isZh
                      ? '柔和点缀正文内的术语与行内代码胶囊，默认跟随全局强调色，也可关闭'
                      : 'Subtly tints inline code pills in docs; follows global accent or can be turned off'
                  }
                  control={
                    <Select<DocsInlineCodeAccentId>
                      ariaLabel={isZh ? '行内代码强调色' : 'Inline Code Accent'}
                      value={docsInlineCodeAccent}
                      disabled={!isReady}
                      onValueChange={setDocsInlineCodeAccent}
                      options={codeAccentOptions}
                    />
                  }
                />

                <SettingsRow
                  id="appearance-docs-code-accent"
                  title={isZh ? '代码块强调色' : 'Code Accent'}
                  description={
                    isZh
                      ? '以极细侧边条与工具栏点缀代码块，默认跟随全局强调色，也可关闭'
                      : 'Subtly accents code blocks; follows global accent by default or can be turned off'
                  }
                  control={
                    <Select<DocsCodeAccentId>
                      ariaLabel={isZh ? '代码块强调色' : 'Code Accent'}
                      value={docsCodeAccent}
                      disabled={!isReady}
                      onValueChange={setDocsCodeAccent}
                      options={codeAccentOptions}
                    />
                  }
                />

                {/* Quiet expandable Code Preview disclosure row */}
                <div className="py-3.5 [overflow-anchor:none]">
                  <button
                    type="button"
                    aria-expanded={codePreviewDisclosure.open}
                    onClick={codePreviewDisclosure.toggle}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] py-0.5 text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Code2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      <span>{isZh ? '代码预览' : 'Code Preview'}</span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className={`size-4 text-[var(--color-text-soft)] transition-transform duration-150 ${codePreviewDisclosure.open ? 'rotate-90' : ''}`}
                    />
                  </button>

                  {codePreviewDisclosure.mounted ? (
                    <div
                      inert={!codePreviewDisclosure.open || undefined}
                      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none [overflow-anchor:none] ${
                        codePreviewDisclosure.visualOpen
                          ? 'grid-rows-[1fr] opacity-100'
                          : 'grid-rows-[0fr] opacity-0'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="relative mt-3 overflow-hidden rounded-[10px]">
                          <span
                            aria-hidden="true"
                            className="docs-code-accent-decor pointer-events-none absolute bottom-0 left-0 top-0 z-10 w-[2px] opacity-65"
                            style={{ backgroundColor: 'var(--docs-code-accent)' }}
                          />
                          <pre
                            data-preview-palette={previewPaletteId}
                            className="overflow-x-auto rounded-[10px] border p-3.5 pl-4 font-mono text-[length:var(--text-xs)] leading-6"
                            style={{
                              forcedColorAdjust: 'none',
                              backgroundColor: codeColors.bg,
                              borderColor: codeColors.border,
                              color: codeColors.text,
                            }}
                          >
                            <code>
                              <span style={{ color: codeColors.comment }}>
                                {isZh ? `// 代码块配色：${activeCodePaletteLabel}` : `// Code palette: ${activeCodePaletteLabel}`}
                              </span>
                              {'\n'}
                              <span style={{ color: codeColors.keyword }}>const</span>{' '}
                              <span>theme</span> ={' '}
                              <span style={{ color: codeColors.fn }}>useAppearance</span>();{'\n'}
                              <span style={{ color: codeColors.keyword }}>export const</span>{' '}
                              <span>preset</span> ={' '}
                              <span style={{ color: codeColors.string }}>&apos;{preset}&apos;</span>;
                            </code>
                          </pre>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </SettingsGroup>
  );
}
