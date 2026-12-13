import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocsHtmlBlock } from '../docs-html-block';

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
  delete document.documentElement.dataset.themePreset;
  delete document.documentElement.dataset.accent;
});

describe('DocsHtmlBlock', () => {
  it('renders a minimal frameless sandboxed iframe without allow-same-origin or extra controls', () => {
    const rawHtml = '<!doctype html><html><body><canvas id="gl"></canvas></body></html>';
    render(
      <DocsHtmlBlock
        id="html-demo"
        type="html"
        title="Three.js Cube"
        height={2400}
        caption="Interactive wireframe cube"
        html={rawHtml}
      />,
    );

    const iframe = screen.getByTitle('Three.js Cube') as HTMLIFrameElement;
    expect(iframe.tagName).toBe('IFRAME');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(iframe.getAttribute('srcdoc')).toBe(rawHtml);
    expect(iframe.style.height).toBe('1200px');
    expect(screen.getByText('Interactive wireframe cube')).toBeTruthy();
    expect(document.querySelectorAll('button')).toHaveLength(0);
  });

  it('clamps small heights up to 120px and omits figcaption when absent', () => {
    render(
      <DocsHtmlBlock
        id="html-compact"
        type="html"
        height={40}
        html="<p>Compact scene</p>"
      />,
    );

    const iframe = screen.getByTitle('Interactive HTML embed') as HTMLIFrameElement;
    expect(iframe.style.height).toBe('120px');
    expect(document.querySelector('figcaption')).toBeNull();
  });

  it('posts dark theme, preset, accent, and tokens on load and when html.dark changes', async () => {
    document.documentElement.classList.add('dark');
    document.documentElement.dataset.themePreset = 'catppuccin-mocha';
    document.documentElement.dataset.accent = 'lavender';

    render(
      <DocsHtmlBlock
        id="html-theme"
        type="html"
        title="Themed Demo"
        html="<p>Theme aware</p>"
      />,
    );

    const iframe = screen.getByTitle('Themed Demo') as HTMLIFrameElement;
    const postMessage = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage },
    });

    fireEvent.load(iframe);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'incept:theme',
        theme: 'dark',
        preset: 'catppuccin-mocha',
        accent: 'lavender',
        tokens: expect.objectContaining({
          bg: expect.any(String),
          surface: expect.any(String),
          text: expect.any(String),
          textMuted: expect.any(String),
          border: expect.any(String),
          accent: expect.any(String),
        }),
      }),
      '*',
    );

    postMessage.mockClear();
    document.documentElement.classList.remove('dark');
    document.documentElement.dataset.themePreset = 'warm-paper';

    await waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'incept:theme',
          theme: 'light',
          preset: 'warm-paper',
          accent: 'lavender',
        }),
        '*',
      );
    });
  });
});
