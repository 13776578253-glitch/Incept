import type { DocsParagraphBlockModel } from '@/features/docs/block-system';
import { DocsInlineContent, DocsInlineText } from '../docs-inline-content';

// 段落块组件，根据提供的文本内容和可选的变体（如引导、柔和等）渲染不同样式的段落，适用于文档中的普通文本内容展示
export function DocsParagraphBlock({
  text,
  content,
  variant = 'default',
  spacing = 'default',
}: DocsParagraphBlockModel) {
  const variantClassName =
    variant === 'lead'
      ? 'text-[length:calc(var(--docs-font-size)*1.05)] text-[var(--color-text)]'
      : variant === 'muted'
        ? 'text-[length:calc(var(--docs-font-size)*0.94)] text-[var(--color-text-soft)]'
        : 'text-[length:var(--docs-font-size)] text-[color:color-mix(in_oklab,var(--color-text)_88%,var(--color-text-muted))]';

  const spacingClassName =
    spacing === 'relaxed'
      ? 'leading-[var(--docs-paragraph-line-height-relaxed)]'
      : 'leading-[var(--docs-paragraph-line-height)]';

  const className = ['w-full max-w-full', variantClassName, spacingClassName].join(' ');

  return (
    <p className={className}>
      {content && content.length > 0
        ? <DocsInlineContent content={content} />
        : text
          ? <DocsInlineText text={text} />
          : null}
    </p>
  );
}
