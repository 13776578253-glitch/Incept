import type { DocsImageBlockModel } from '@/features/docs/block-system';

// 图片块组件，根据提供的图片地址、替代文本和可选说明渲染独立图片内容，适用于文档中的插图、界面截图和视觉说明
export function DocsImageBlock({
  src,
  darkSrc,
  alt,
  caption,
}: DocsImageBlockModel) {
  const imageClassName =
    'h-auto w-full rounded-[14px] border border-[color:var(--color-border-image)] bg-[var(--color-bg)] object-contain';

  return (
    <figure className="w-full max-w-[var(--docs-prose-max-width)]">
      <div className="mx-auto w-full max-w-[var(--docs-image-max-width,90%)]">
        {darkSrc ? (
          <>
            <img
              src={src}
              alt={alt}
              className={`block dark:hidden ${imageClassName}`}
            />
            <img
              src={darkSrc}
              alt={alt}
              className={`hidden dark:block ${imageClassName}`}
            />
          </>
        ) : (
          <img
            src={src}
            alt={alt}
            className={`block ${imageClassName}`}
          />
        )}
        {caption ? (
          <figcaption className="mt-3 text-[0.88rem] leading-6 text-[var(--color-text-soft)]">
            {caption}
          </figcaption>
        ) : null}
      </div>
    </figure>
  );
}
