import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DocsInlineContent } from '../../docs-inline-content';
import { DocsCalloutBlock } from '../docs-callout-block';
import { DocsChecklistBlock } from '../docs-checklist-block';
import { DocsCodeBlock } from '../docs-code-block';
import { DocsImageBlock } from '../docs-image-block';
import { DocsListBlock } from '../docs-list-block';
import { DocsQuoteBlock } from '../docs-quote-block';
import { DocsTableBlock } from '../docs-table-block';

describe('Docs blocks semantic theming integration', () => {
  it('renders Callout with semantic left accent bar, icon, and surface tint without legacy borders', () => {
    const { container } = render(
      <DocsCalloutBlock
        id="callout-tip"
        type="callout"
        tone="tip"
        title="设计建议"
        text="保持克制的颜色层次"
      />,
    );

    const card = container.firstElementChild as HTMLElement;
    const accentBar = card.querySelector('span[aria-hidden="true"]') as HTMLElement;
    expect(accentBar).toHaveStyle({ backgroundColor: 'var(--callout-tip-accent)' });
    expect(card.innerHTML).toContain('var(--callout-tip-accent)');
    expect(screen.getByText('设计建议')).toBeInTheDocument();
    expect(screen.getByText('保持克制的颜色层次')).toBeInTheDocument();
  });

  it('renders Quote with docs-quote-border and docs font sizing', () => {
    const { container } = render(
      <DocsQuoteBlock
        id="quote-1"
        type="quote"
        text="Simple things should be simple"
        attribution="Alan Kay"
      />,
    );

    const figure = container.querySelector('figure');
    expect(figure?.className).toContain('border-l-[color:var(--docs-quote-border)]');
    expect(screen.getByText('Simple things should be simple')).toBeInTheDocument();
    expect(screen.getByText('Alan Kay')).toBeInTheDocument();
  });

  it('renders Checklist using theme accent token instead of hardcoded blue hex', () => {
    const { container } = render(
      <DocsChecklistBlock
        id="checklist-1"
        type="checklist"
        items={[
          { id: 'c1', text: 'Done item', checked: true },
          { id: 'c2', text: 'Todo item', checked: false },
        ]}
      />,
    );

    expect(container.innerHTML).not.toContain('#4d9dff');
    expect(container.innerHTML).toContain('bg-[var(--color-accent)]');
    expect(screen.getByText('Done item')).toBeInTheDocument();
    expect(screen.getByText('Todo item')).toBeInTheDocument();
  });

  it('renders InlineContent with theme semantic tokens instead of hardcoded warm brown or yellow hex', () => {
    const { container } = render(
      <p>
        <DocsInlineContent
          content={[
            { type: 'link', label: 'Architecture', href: '/zh/docs/arch' },
            { type: 'mark', text: 'Highlighted' },
            { type: 'inlineCode', code: 'const x = 1' },
          ]}
        />
      </p>,
    );

    expect(container.innerHTML).not.toContain('#f3e8a8');
    expect(container.innerHTML).not.toContain('#f7f4ef');
    expect(container.innerHTML).toContain('var(--docs-mark-bg)');
    expect(container.innerHTML).toContain('var(--docs-inline-code-bg)');
  });

  it('renders Table with subtle container border and surface header', () => {
    const { container } = render(
      <DocsTableBlock
        id="table-1"
        type="table"
        align={['left', 'center']}
        header={[[{ type: 'text', text: 'Column' }], [{ type: 'text', text: 'Value' }]]}
        rows={[[[{ type: 'text', text: 'Theme' }], [{ type: 'text', text: '6' }]]]}
      />,
    );

    const wrapper = container.firstElementChild as HTMLElement;
    const thead = container.querySelector('thead');
    expect(wrapper.className).toContain('border-[var(--color-border-subtle)]');
    expect(thead?.className).toContain('bg-[var(--color-surface)]');
  });

  it('renders CodeBlock with semantic toolbar styling and accessible copy action', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    const { container } = render(
      <DocsCodeBlock id="code-1" type="code" language="ts" code="const a = 1;">
        <code>const a = 1;</code>
      </DocsCodeBlock>,
    );

    expect(container.innerHTML).not.toContain('#9a9a9a');
    expect(container.innerHTML).not.toContain('#f6f6f6');
    expect(container.innerHTML).toContain('var(--docs-code-accent)');
    expect(container.querySelectorAll('.docs-code-accent-decor')).toHaveLength(2);

    const copyBtn = screen.getByRole('button', { name: 'Copy code' });
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('const a = 1;');
    expect(screen.getByRole('button', { name: 'Copied code' })).toBeInTheDocument();
  });

  it('renders ImageBlock scaled cleanly via --docs-image-max-width without transform distortion', () => {
    const { container } = render(
      <DocsImageBlock
        id="img-1"
        type="image"
        src="/demo/workflow.png"
        alt="Workflow diagram"
        caption="模型训练与推理流程"
      />,
    );

    const innerWrapper = container.querySelector('figure > div');
    const image = screen.getByRole('img', { name: 'Workflow diagram' });
    expect(innerWrapper?.className).toContain('max-w-[var(--docs-image-max-width,90%)]');
    expect(image.className).toContain('h-auto');
    expect(image.className).toContain('w-full');
    expect(screen.getByText('模型训练与推理流程')).toBeInTheDocument();
  });

  it('renders native light and dark image pair when darkSrc is provided without invert filters', () => {
    const { container } = render(
      <DocsImageBlock
        id="img-dual"
        type="image"
        src="/_docs-media/light.png"
        darkSrc="/_docs-media/dark.png"
        alt="Architecture diagram"
        caption="Dual theme architecture"
      />,
    );

    const images = container.querySelectorAll('img');
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute('src')).toBe('/_docs-media/light.png');
    expect(images[0].className).toContain('block');
    expect(images[0].className).toContain('dark:hidden');
    expect(images[1].getAttribute('src')).toBe('/_docs-media/dark.png');
    expect(images[1].className).toContain('hidden');
    expect(images[1].className).toContain('dark:block');
    expect(container.innerHTML).not.toContain('invert');
    expect(container.innerHTML).not.toContain('brightness');
  });

  it('parses inline backticks and normalizes tabs in plain-string DocsListBlock items without re-import', () => {
    const { container } = render(
      <DocsListBlock
        id="list-legacy"
        type="list"
        items={['`GoF 设计模式`\t23 个经典设计模式', '`I feel happy.` 示例']}
      />,
    );

    const codeElements = container.querySelectorAll('code');
    expect(codeElements).toHaveLength(2);
    expect(codeElements[0].textContent).toBe('GoF 设计模式');
    expect(codeElements[1].textContent).toBe('I feel happy.');
    expect(container.textContent).not.toContain('`');
    expect(container.textContent).not.toContain('\t');
  });

  it('preserves multi-line breaks and renders inline code in Quote and Callout blocks', () => {
    const { container } = render(
      <>
        <DocsQuoteBlock
          id="quote-multi"
          type="quote"
          text={'第一行 `CDP`\n第二行说明'}
        />
        <DocsCalloutBlock
          id="callout-multi"
          type="callout"
          tone="note"
          title="提示"
          text={'包含 `inline` 代码\n以及第二行'}
        />
      </>,
    );

    expect(container.querySelector('blockquote')?.className).toContain('whitespace-pre-line');
    expect(Array.from(container.querySelectorAll('code')).map((el) => el.textContent)).toEqual(['CDP', 'inline']);
  });

  it('renders plain-text diagram code blocks calmly without accent decor or text badge and shows caption', () => {
    const { container } = render(
      <DocsCodeBlock
        id="code-plain"
        type="code"
        language="text"
        caption="调用链示意"
        code={'┌────┐\n│ UI │\n└────┘'}
        isPlainText
      >
        <code>{'┌────┐\n│ UI │\n└────┘'}</code>
      </DocsCodeBlock>,
    );

    expect(container.querySelector('figure')?.getAttribute('data-plain')).toBe('true');
    expect(container.querySelectorAll('.docs-code-accent-decor')).toHaveLength(0);
    expect(container.querySelector('.docs-code-language')).toBeNull();
    expect(screen.getByText('调用链示意')).toBeInTheDocument();
  });
});
