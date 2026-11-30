# Docs Markdown-like Authoring Syntax

This is the current `.docs.md` authoring contract. See `docs/runbooks/en/docs-content-import.md` for operations and `apps/web/src/features/docs/importer/docs-push/README.md` for the bilingual importer reference.

## Input and publication flow

```text
.docs.md + media inside the content root
  -> Markdown-like parser
  -> DocsImportArticleSource
  -> validation / import draft
  -> Owner Preview
  -> Confirm
  -> PostgreSQL
```

`.docs.md` is the writing input, not the database or final rendering model. Real articles and source media live outside Git. Creating a draft is not publication; only Owner confirmation writes published data.

## Content root and media

Set an absolute `DOCS_CONTENT_ROOT` in `apps/web/.env.local`. Sources and local media must remain inside it:

```text
content-root/
  article.docs.md
  assets/cover.png
  shared/diagram.png
```

Use relative paths for local images, including shared media inside the root:

```md
![Architecture](./assets/cover.png "Optional caption")
```

- Supported extensions: `avif`, `gif`, `jpeg`, `jpg`, `png`, `webp`
- The importer validates paths and content hashes, mapping local media to `/_docs-media/<hash>.<ext>`
- A normal import copies new media into a Git-ignored preview mirror; `--dry-run` writes no draft, database or media
- `http://` / `https://` images remain external. `file://` and paths outside the content root are forbidden

## Frontmatter

Required fields are `locale`, `slug`, `title` and `summary`. New articles should provide a stable `documentKey`, shared by locale variants.

| Field | Current contract |
| --- | --- |
| `documentKey` | Optional lowercase-hyphen identity linking locale variants |
| `locale` | `en` or `zh` |
| `routeType` | `singleArticle` by default; `collectionArticle` for a series entry |
| `slug` | Locale-specific route slug |
| `title` / `summary` / `eyebrow` | Page and listing metadata |
| `publishedAt` | Optional; defaults to import time and supplies first-publication history |
| `kind` | `article`, `reference` or `note`; notes use `/{locale}/notes/{slug}` |
| `layoutMode` | `contentOnly` by default for a single article, or `sidebar`; collections always use `sidebar` |
| `accessRole` | `guest`, `pro` or `private`; defaults to `guest` |
| `isListed` | Defaults to `true` for a single article; `false` creates unlisted Docs-backed content |
| `seoTitle` / `seoDescription` | Optional search metadata |

Collection articles also require `collectionKey`, `collectionSlug`, `collectionTitle` and integer `position`. Locale variants of one `documentKey` retain collection identity and position; a collection and all its articles use the same `accessRole`.

In a directory batch, consecutively numbered `.docs.md` files become articles and numbered directories become folders. Siblings start at `01`; folders may nest to three levels. Unnumbered directories such as `assets` do not enter navigation. Moving a file does not change `documentKey`.

## Body structure

`#` creates a Docs section. `##`–`####` create body headings in the current section. Content belongs to a section.

```md
# Overview

## Context

A paragraph with [a link](https://example.com), `inline code`, ==mark== and ~~deleted text~~.
```

| Syntax | Result |
| --- | --- |
| Plain text | Paragraph; consecutive non-empty lines merge |
| `{paragraph variant=lead spacing=relaxed} Text` | Paragraph hierarchy and spacing |
| `- item` / `1. item` | Unordered or ordered list |
| `- [ ] item` / `- [x] item` | Single-level checklist |
| `> quote` | Quote; consecutive lines merge |
| `:::callout ...` | Callout |
| Fenced code | Code block with language, caption and variant |
| `---` / `--- {variant=spacious}` | Divider |
| `![alt](src "caption")` | Image block |
| `:::html ...` | Sandboxed HTML / Canvas / Three.js visualization |

### Paragraphs and inline syntax

Paragraph `variant` supports `default`, `lead` and `muted`; `spacing` supports `default` and `relaxed`.

Inline content supports text, links, inline code, `==mark==`, `~~delete~~` and `$…$` math. Bold and italic Markdown are unsupported and produce source-line errors rather than guessed conversions.

### Callout

```md
:::callout tone=tip variant=soft title="Writing tip"
Use a short note that should stand apart from the main prose.
:::
```

Tones are `note`, `tip`, `attention`, `warning` and `meta`; variants are `default`, `soft` and `context`. A callout is not a general nested container; do not assume arbitrary blocks or inline syntax inside it.

### Code

````md
```ts variant=compact caption="Example"
export const answer = 42;
```
````

Fences preserve source text. Highlighting, light/dark themes and eye-comfort palettes belong to the Docs renderer.

### Math and tables

Use `$…$` inline math in paragraphs, lists, quotes, body headings and table cells.

Display math opens and closes with `$$` on separate lines. An optional `\tag{M0-01}` before closing renders a number on the right and provides the `#eq-m0-01` link. Tags allow letters, digits, dots and hyphens and are case-insensitively unique within an article.

Start and end every table row with `|`. Include a header and a separator with at least three hyphens per column. `:---`, `:---:` and `---:` control alignment; unspecified columns are centered. Every data row has the same number of columns, including empty cells. Use `\|` for a literal pipe in plain text; pipes inside math or inline code stay in their cells.

### HTML visualizations

````md
:::html title="Orbiting Cube" height="420" caption="Interactive example"
<!doctype html>
<html><body><canvas id="scene"></canvas></body></html>
:::
````

A co-located `.html` or `.htm` file may instead be referenced from the source directory or its sibling `assets/`:

```md
:::html src="./scene.html" height="380" caption="Local visualization" :::
```

- Attributes: `title`, `height`, `caption`, `src`. Height is an integer from 120 to 1200, defaults to 380 and accepts `px`
- Inline HTML and `src` are mutually exclusive; exactly one must be non-empty. UTF-8 content is limited to 512 KB and `src` cannot leave the content root
- Rendering uses `<iframe sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer">` without `allow-same-origin`
- On load and theme changes, the host posts `{ type: 'incept:theme', theme, accent }`

## Unsupported syntax

The parser reports source lines instead of silently degrading:

- Raw HTML outside `:::html`
- Bold or italic Markdown
- Multiline or nested checklist items
- Heading attributes, list/checklist emphasis containers and quote attribution
- Native video or third-party video/embeds without a separate block contract

## Validation and confirmation

```powershell
pnpm docs:check-markdown-like
pnpm docs:check-media
pnpm docs:check-code-highlighting
pnpm docs:import --file <source> --dry-run
pnpm docs:import --dir <collection-directory> --dry-run
```

A non-dry-run directory import creates a batch draft and prints a Preview URL; it never publishes directly. Confirmation requires an Owner, a valid draft, same-origin and current publication authorization. Old documents must not be read as imposing an additional TOTP requirement on every ordinary collection confirmation.
