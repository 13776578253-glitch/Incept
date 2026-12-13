import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { highlightDocsCode, isPlainTextDiagramCode } from '@/features/docs/code-highlighting/highlight-code';
import { validateSvgContent } from '@/features/docs/importer/media/resolve';
import { loadDocsImportSource } from '@/features/docs/importer/source-loader';
import { parseMarkdownLikeDocument } from '../document';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('Docs dual-theme media, SVG safety, inline parsing, and ASCII diagram handling', () => {
  it('parses explicit {dark=...} images, inline list/quote/heading syntax, and c++ code fences', () => {
    const raw = `---
locale: zh
slug: upgrade-sample
title: 升级测试
summary: 验证图片、内联语法与代码块解析
---

# 章节

## 使用 \`CDP\` 协议

- \`GoF 设计模式\`\t23 个经典模式
- 普通纯文本列表项

> 引用中的 \`inline\` 与 [链接](https://example.com)

\`\`\`c++ caption="C++ snippet"
int main() { return 0; }
\`\`\`

![架构图](./assets/arch.png "明暗架构图") {dark=./assets/arch-dark.png}
`;

    const parsed = parseMarkdownLikeDocument(raw);
    expect(parsed.issues).toEqual([]);
    const blocks = parsed.document.sections[0]?.blocks ?? [];

    const heading = blocks.find((b) => b.type === 'heading');
    expect(heading?.type === 'heading' && heading.content).toEqual([
      { type: 'text', text: '使用 ' },
      { type: 'inlineCode', code: 'CDP' },
      { type: 'text', text: ' 协议' },
    ]);

    const list = blocks.find((b) => b.type === 'list');
    expect(list?.type === 'list' && list.items[0]).toEqual([
      { type: 'inlineCode', code: 'GoF 设计模式' },
      { type: 'text', text: ' 23 个经典模式' },
    ]);
    expect(list?.type === 'list' && list.items[1]).toBe('普通纯文本列表项');

    const quote = blocks.find((b) => b.type === 'quote');
    expect(quote?.type === 'quote' && quote.content?.some((item) => item.type === 'inlineCode')).toBe(true);

    const code = blocks.find((b) => b.type === 'code');
    expect(code?.type === 'code' && code.language).toBe('c++');

    const image = blocks.find((b) => b.type === 'image');
    expect(image?.type === 'image' && image.darkSrc).toBe('./assets/arch-dark.png');
  });

  it('auto-pairs <stem>.dark.<ext> sibling images and mirrors safe SVGs while rejecting unsafe SVGs', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'incept-docs-dual-media-'));
    tempDirs.push(root);
    const mediaDir = path.join(root, 'published-media');
    const assetsDir = path.join(root, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });

    await fs.writeFile(path.join(assetsDir, 'flow.png'), crypto.randomBytes(32));
    await fs.writeFile(path.join(assetsDir, 'flow.dark.png'), crypto.randomBytes(32));
    await fs.writeFile(
      path.join(assetsDir, 'safe.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/></svg>',
      'utf8',
    );
    await fs.writeFile(
      path.join(assetsDir, 'evil.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>',
      'utf8',
    );

    const prevRoot = process.env.DOCS_CONTENT_ROOT;
    const prevMedia = process.env.INCEPT_DOCS_MEDIA_DIR;
    process.env.DOCS_CONTENT_ROOT = root;
    process.env.INCEPT_DOCS_MEDIA_DIR = mediaDir;

    try {
      const validFile = path.join(root, 'dual.docs.md');
      await fs.writeFile(
        validFile,
        `---
locale: zh
slug: dual-media
title: 双主题媒体
summary: 自动配对暗色图与安全 SVG
---

# 图表

![流程图](./assets/flow.png)
![矢量图](./assets/safe.svg)
`,
        'utf8',
      );

      const loaded = await loadDocsImportSource(validFile, { mediaMode: 'publish' });
      expect(loaded.issues).toEqual([]);
      const images = loaded.source.body.sections[0]?.blocks.filter((b) => b.type === 'image') ?? [];
      expect(images).toHaveLength(2);
      expect(images[0].src).toMatch(/^\/_docs-media\/[a-f0-9]{64}\.png$/);
      expect(images[0].darkSrc).toMatch(/^\/_docs-media\/[a-f0-9]{64}\.png$/);
      expect(images[0].darkSrc).not.toBe(images[0].src);
      expect(images[1].src).toMatch(/^\/_docs-media\/[a-f0-9]{64}\.svg$/);

      const evilFile = path.join(root, 'evil.docs.md');
      await fs.writeFile(
        evilFile,
        `---
locale: zh
slug: evil-svg
title: 恶意矢量图
summary: 应拒绝不安全 SVG
---

# 图表

![恶意图](./assets/evil.svg)
`,
        'utf8',
      );
      const evilLoaded = await loadDocsImportSource(evilFile, { mediaMode: 'validate' });
      expect(evilLoaded.issues.some((issue) => issue.code === 'unsafe_svg_media')).toBe(true);
    } finally {
      if (prevRoot === undefined) delete process.env.DOCS_CONTENT_ROOT;
      else process.env.DOCS_CONTENT_ROOT = prevRoot;
      if (prevMedia === undefined) delete process.env.INCEPT_DOCS_MEDIA_DIR;
      else process.env.INCEPT_DOCS_MEDIA_DIR = prevMedia;
    }
  });

  it('rejects dangerous SVG payloads in validateSvgContent', () => {
    expect(validateSvgContent('<svg><script>alert(1)</script></svg>')).not.toBeNull();
    expect(validateSvgContent('<svg onclick="alert(1)"></svg>')).not.toBeNull();
    expect(validateSvgContent('<svg><a href="javascript:alert(1)"></a></svg>')).not.toBeNull();
    expect(validateSvgContent('<svg><foreignObject><div>x</div></foreignObject></svg>')).not.toBeNull();
    expect(validateSvgContent('<svg><image href="https://evil.test/x.png"/></svg>')).not.toBeNull();
    expect(validateSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>')).toBeNull();
  });

  it('skips Shiki syntax coloring for ASCII / box-drawing diagrams even under bash or markdown tags', async () => {
    const boxDiagram = [
      '┌──────────────┐     ┌──────────────┐',
      '│  Tokenizer   │ ──▶ │  Transformer │',
      '└──────────────┘     └──────────────┘',
    ].join('\n');

    const verticalCjkDiagram = [
      '原始文本输入',
      '     |',
      '分词与词表映射',
      '     |',
      '向量表示输出',
    ].join('\n');

    expect(isPlainTextDiagramCode(boxDiagram, 'bash')).toBe(true);
    expect(isPlainTextDiagramCode(boxDiagram, 'markdown')).toBe(true);
    expect(isPlainTextDiagramCode(verticalCjkDiagram, 'bash')).toBe(true);
    expect(isPlainTextDiagramCode('echo "hello world" | grep hello', 'bash')).toBe(false);

    expect(await highlightDocsCode(boxDiagram, 'bash')).toBeNull();
    expect(await highlightDocsCode(verticalCjkDiagram, 'md')).toBeNull();
    expect(await highlightDocsCode('const x = 1;', 'ts')).not.toBeNull();
  });
});
