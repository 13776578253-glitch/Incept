# NLP Series Writing, Validation, and Publishing Playbook (Lessons from Modules 0–1)

> Scope: later modules in the `nlp-text-classification` collection (Module 2, Module 3, and subsequent articles)
>
> Basis: all conventions established through the editorial review, rendering troubleshooting, permission changes, and production publication of Modules 0 and 1 as of 2026-11-16

---

## 1. Core Principles and Content Boundaries

1. **Use the latest NLP learning roadmap v3 as the authoritative baseline**: strictly observe each module's responsibilities and keep **theoretical learning articles** separate from **independent engineering experiments (such as hyperparameter searches and complete training scaffolding)**.
2. **Do not repeat complete derivations across modules**:
   - When a previous module has already explained a fundamental concept or formula thoroughly, later modules should provide only a one- or two-sentence recap and an internal link. This prevents Wiki bloat and duplicate derivations that would both need maintenance.
   - If a derivation belonging to a later module is removed from the original draft, first archive it in full in a Git-tracked document and create a mapping table from each original section or formula number to its target module, ensuring **no content is lost**.
   - Keep work records and completed split/staged archives in this directory, `authoring/nlp-series/`, with their images in `authoring/nlp-series/assets/`. This playbook is `authoring/nlp-series/playbook-en.md`.
   - Temporary files may be placed in `.scratch/`, but final archived materials and conventions must remain in the Git-tracked `authoring/` directory.
3. **Teaching sequence (finalized during the Module 0/1 reviews)**:
   - Start with an intuitive, real-world question and a small example, then work through a concrete numerical calculation by hand, and only then abstract the mathematical formulas and terminology. Do not open with unexplained abstract concepts and long strings of formulas.
   - Remove the `Module N:` prefix and conversational wording. Use the formal topic as the article title. Each body section should answer one clear question and lead naturally into the next. Use a formal, concise textbook style: avoid conversational or defensive phrasing such as `有同学追问`, `请牢牢记住`, `切勿误认为`, and `仅用于演练`, as well as stiff constructions such as `并不等于` and `而不是`.
   - **Do not mechanically repeat `# 开场：...` / `# Opening: ...` in every article**: put the opening level-one heading first and name it naturally for the article's topic, such as `# 概述：...`, `# 核心问题与全篇脉络`, `# 引言：...`, or a lead-in heading that enters the topic directly. Use corresponding natural English headings rather than a template prefix.
4. **Fixed body plus three appendices**:
   - After the body, always include exactly three appendices: **Appendix A (Notation and Formula Index)**, **Appendix B (`高频易错点` / `Appendix B: Common Pitfalls`; introductory articles may include minimal code comparisons)**, and **Appendix C (Core Glossary)**. Do not append `与面试追问排查` or `and Interview Checkpoints` to the Appendix B title.
   - **Do not create Appendix D (self-check exercises and answer keys)**; this was explicitly removed before Module 1 was published.

---

## 2. Standard Four-Step Workflow

### Step 1: Split Boundaries and Archive Materials
- Check the original learning records or drafts against the v3 roadmap. Create or update work records in `authoring/nlp-series/`; for example, see the current [Module 7 handoff](handoff-m7.md).
- When a module is complete, finalize its split mappings and staged materials as `authoring/nlp-series/archive-mX.md`, and place related images in `authoring/nlp-series/assets/`. Continue maintaining the playbook in this directory.
- All split and staged-material archives for previous Modules 0–6 live in `authoring/nlp-series/`, and their images in `authoring/nlp-series/assets/`. Check earlier archives for staged material that the current module must incorporate. Historical handoffs include:
  - Module 2 incorporated material from the Module 1 archive [archive-m1.md](archive-m1.md): intuition for SVMs and linear classifiers (`SVM-1` through `SVM-7`: decision boundaries, maximum margins, support vectors, soft-margin hinge loss, regularization coefficient $C$, `LinearSVC`, and snippet C).
  - Module 3 incorporated material from the [archive-m0.md](archive-m0.md) and [archive-m1.md](archive-m1.md) archives: two-layer networks, the chain rule, backpropagation, general cross-entropy, exact `BCE`, numerical stability in `BCEWithLogitsLoss`, and the `pos_weight` weighting formula and worked examples (`1.6-2` through `1.6-6`).
  - Module 8 still needs systematic probability-calibration testing.
  - Staged optional reading, not required for the main track: high-dimensional saddle points and local optima.

### Step 2: Prepare the Chinese Review Draft First (Including Mermaid Source)
- First produce a readable Chinese `.md` review draft, embedding Mermaid source wherever diagrams are needed.
- Submit it for user review and use external tools (Codex/GPT Mermaid preview components) to render all diagrams consistently as **1280px-wide PNG images with a light-orange, rounded-corner style**. Avoid compressed text, obscured arrows, and renderer incompatibilities.

### Step 3: Assemble Images, Write Both Language Versions, and Run a Second Emphasis Pass
1. Place images in:
   - `.scratch/docs-renderer-qa/collection-zh/nlp-text-classification/assets/<slug>/`
   - `.scratch/docs-renderer-qa/collection-en/nlp-text-classification/assets/<slug>/`
2. Write the final Chinese and English `.docs.md` files in the collection root, using flat names such as `03-<slug>.docs.md`. Replace Mermaid code blocks with image references such as `./assets/<slug>/01-*.png`.
3. **Run a mandatory second emphasis-marking pass**:
   - After completing the body and removing all unsupported syntax, audit `==...==` throughout each article in a separate pass. Remove all highlights in lists, tables, headings, and arbitrary words, and ensure that every Chinese highlight has a one-to-one English counterpart.
   - Include the emphasis-marking list for that pass in the response so it can be reviewed manually at a glance.

### Step 4: Validate Locally and Preview on the Server (Do Not Push Code Without Permission)
1. Locally run full syntax, anchor, image, link, and bilingual-symmetry checks using the project's `parseMarkdownLikeDocument`, `toMarkdownLikeDocsImportSource`, `resolveDocsImportPreviewLinks`, and `KaTeX`. After confirming zero errors in every check, delete the temporary checking scripts.
2. Upload `.scratch/docs-renderer-qa/collection-zh` and `collection-en` to the server over SSH/SCP and run the server-side scripts:
   - First run `--dir nlp-text-classification --replace --dry-run` and confirm zero errors and zero warnings.
   - Then run `--dir nlp-text-classification --replace` to generate the latest bilingual Import Preview URLs without proactively overwriting the published articles.
   - Immediately remove the server-side temporary directories (`/tmp/nlp-docs-import` and `/srv/incept/shared/tmp-nlp-import`) after the run.
3. **Deployment restriction**: unless the user explicitly requests production deployment, **do not run `git push` or rebuild or push the production Docker application containers without permission**.

---

## 3. Hard Constraints of the Incept `.docs.md` Renderer

The following rules come from the project source (`apps/web/src/features/docs/importer/` and `shared/renderers/`) and production-preview testing. Apply them while writing rather than fixing them afterward:

| Syntax or element | Required approach | Prohibited patterns and known pitfalls |
| --- | --- | --- |
| Document layout and frontmatter | By series convention, place `01-*.docs.md`, `02-*.docs.md`, and the other articles flat in the collection root; order them with `position: 1, 2...`; use `routeType: collectionArticle`, `kind: article`, and `accessRole: private` | Nested multi-level folders within this series; arbitrarily changing an existing `documentKey` or `slug` |
| Text emphasis | Use `==highlighted text==` only in ordinary body paragraphs | `**bold**`, `*italic*`, or any HTML tags such as `<details>` |
| Ordered/unordered lists and block quotes (`1.` / `-` / `>`) | Plain-text entries or short mathematical lists containing `$...$` | `==...==` anywhere in a list or quote (without `$`, the parser emits the literal `==` and backtick characters; rewrite bullet points containing `code` or hyperlinks as body paragraphs) |
| `:::callout` boxes | Plain-text explanations and intuitive summaries only | `$...$`, `$$...$$`, `` `code` ``, `==...==`, `[link](url)`, or `- ` lists inside a callout |
| Contents of `==...==` highlights | Plain-text phrases only | Nested `$...$`, `` `code` ``, or backslashes `\` (the parser does not recurse into `==` contents) |
| Mathematics | Display formulas as standalone `$$ ... \tag{Mx-yy} $$` blocks; keep inline `$tex$` tight against the characters at both ends | Display formulas inside callouts; spaces after the opening `$` or before the closing `$`, which prevent recognition |
| Cross-article and formula links | Always use internal paths with a locale prefix: `[中文标题](/zh/docs/series/nlp-text-classification/<slug>)`, `[公式 M0-03](/zh/docs/series/nlp-text-classification/<slug>#eq-m0-03)` (use `/en/docs/series/...` for English) | Relative paths such as `./<slug>` (they resolve to the wrong route under `/import-preview/<draftId>`; full internal paths allow `resolveDocsImportPreviewLinks` to convert them automatically to `?article=<slug>#eq-...` within a collection draft) |

The flat layout of `nlp-text-classification` is a content-organization convention for this series, not a limitation of the Incept importer; the importer does support nested collections.

---

## 4. Second-Pass Rules for Emphasis Marks (`==...==`)

During the second audit after each final draft, check all three rules item by item:

1. **Location allowlist**: `==...==` may appear only in **ordinary body paragraphs**. There must be **zero** occurrences in lists (`1.` / `-`), tables (`|...|`), `:::callout` boxes, block quotes (`>`), or headings (`#`–`####`).
2. **Only two valid semantic uses** (when in doubt, omit the highlight):
   - **First formal definition of a core term**: mark a concept only when it is first formally defined, for example `==词袋表示（Bag of Words, BoW）==`; do not mark later repetitions. Do not mark terms defined in earlier modules, such as `Softmax` in Module 0.
   - **Key intuition or conclusion anchor sentence**: use at most zero or one complete, standalone mechanism-comparison or conclusion sentence per major section, normally four to six sentences across the whole article.
3. **Do not highlight**: isolated numbers or percentages such as `83%`, ordinary verbs such as `忽略`, incomplete phrases, table-cell fields, or repeated emphasis on the same term.

---

## 5. Bilingual Symmetry and Pre-Publication Checklist

- [ ] **Git archive**: work records are in `authoring/nlp-series/`; completed out-of-scope or later-module material, split mapping tables, and staged material are in the same directory, with images in `authoring/nlp-series/assets/`; no content has been lost; the stable conventions are `playbook-zh.md` / `playbook-en.md` in this directory.
- [ ] **Frontmatter**: `documentKey`, `slug`, `collectionKey`, `collectionSlug`, `position`, and `accessRole: private` are identical between Chinese and English, and titles have no `Module X` prefix.
- [ ] **One-to-one structural symmetry**: Chinese and English have exactly matching `sections`, `headings`, `tables`, numbered-formula counts and `#eq-mx-yy` identifiers, `codeBlocks`, `callouts`, image paths and ordering, and `==...==` highlight counts (`paragraphMarkCount`).
- [ ] **Zero rendering defects**: `issues = 0`, `katexFail = 0`, `missingImages = 0`, `mermaid = 0`, `badCallouts = 0`, `badMarks = 0`, `nonParagraphMarks = 0`, `rawListLeaks = 0`, `relativeCrossArticleLinks = 0`, and `bold/italic/html = 0`.
- [ ] **Two-stage preview**: both server-side `--replace --dry-run` and `--replace` report `Errors: 0, Warnings: 0`; images are reused or uploaded correctly; server-side temporary directories have been removed; and the Preview URLs have been submitted to the site owner for acceptance and confirmation in an Owner session.
