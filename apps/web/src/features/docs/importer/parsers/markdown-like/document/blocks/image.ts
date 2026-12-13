import { addMarkdownLikeIssue } from '../../errors';
import { parseMarkdownLikeAttributes } from '../attributes';
import { ensureMarkdownLikeSection, makeMarkdownLikeBlockId } from '../state';
import type { MarkdownLikeParseState } from '../types';

const allowedImageAttributeKeys = new Set(['dark', 'darkSrc']);

export function parseMarkdownLikeImage(
  state: MarkdownLikeParseState,
  line: string,
  lineNumber: number,
) {
  const match = line.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]+)")?\)(?:\s*\{([^}]+)\})?$/);

  if (!match) {
    addMarkdownLikeIssue(
      state.issues,
      lineNumber,
      'invalid_image',
      'Image syntax must be ![alt](src "optional caption") with optional {dark=...}.',
    );
    return;
  }

  const [, alt, src, caption, rawAttrs] = match;

  if (!alt.trim() || !src.trim()) {
    addMarkdownLikeIssue(
      state.issues,
      lineNumber,
      'invalid_image',
      'Image must provide non-empty alt text and src.',
    );
  }

  let darkSrc: string | undefined;
  if (rawAttrs !== undefined) {
    const attrs = parseMarkdownLikeAttributes(rawAttrs);
    const keys = Object.keys(attrs);
    if (keys.length === 0 || keys.some((key) => !allowedImageAttributeKeys.has(key))) {
      addMarkdownLikeIssue(
        state.issues,
        lineNumber,
        'invalid_image',
        'Image attributes only support {dark=...} (or {darkSrc=...}).',
      );
    }
    const candidate = (attrs.dark ?? attrs.darkSrc)?.trim();
    if (candidate) {
      darkSrc = candidate;
    } else if (keys.length > 0) {
      addMarkdownLikeIssue(
        state.issues,
        lineNumber,
        'invalid_image',
        'Image dark attribute must provide a non-empty path or URL.',
      );
    }
  }

  const section = ensureMarkdownLikeSection(state, lineNumber);
  section.blocks.push({
    id: makeMarkdownLikeBlockId(state, section, 'image', alt || src),
    line: lineNumber,
    type: 'image',
    src,
    ...(darkSrc ? { darkSrc } : {}),
    alt,
    caption,
  });
}
