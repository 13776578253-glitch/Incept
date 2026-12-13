import { hash } from '../adapters/local/imports/identity';
import { decimalUnits, formatDecimal, type BillingRate } from '../domain/usage-billing';
import { kimiPricingIdentity, kimiPricingModels } from '../usage/pricing';

export const modelsDevUrl = 'https://models.dev/api.json';
const moonshotUrl = 'https://www.kimi.ai/resources/kimi-k3-1-pro-pricing?trk=public_post_comment-text';
const openaiUrl = 'https://developers.openai.com/api/docs/pricing.md';
const googleUrl = 'https://aistudio.google.com/docs/pricing';
const anthropicUrl = 'https://platform.claude.com/docs/en/about-claude/pricing';
const deepseekUrl = 'https://api-docs.deepseek.com/quick_start/pricing/';

type PriceFields = BillingRate['perMillion'] & {
  input: string;
  output: string;
  cacheRead: string;
};

export type VerifiedQuote = {
  model: string;
  provider: string;
  perMillion: PriceFields;
  cacheWriteTtl?: NonNullable<BillingRate['cacheWriteTtl']>;
  url: string;
  officialDigest: string;
  catalogDigest: string;
  observedAt: string;
  confirmedFrom?: number;
};

export type PricingProvider = {
  id: string;
  url: string;
  match(raw: string): { model: string; exact: boolean } | undefined;
  validate(catalog: unknown, official: string, observedAt: string): Map<string, VerifiedQuote>;
};

type CatalogModelEntry = {
  name?: string;
  cost?: Record<string, unknown>;
};

type CatalogRoot = Record<string, { models?: Record<string, CatalogModelEntry> } | undefined>;

type ExtractedTable = {
  heading: string;
  headingId?: string;
  headers: string[];
  rows: string[][];
};

const EFFORT_SUFFIX_PATTERN = /-(?:low|medium|high|xhigh|extra-high|max)$/;
const NON_STANDARD_TIER_PATTERN = /\b(?:fast|ultrafast|batch|flex|priority|fine-?tuning|audio|image|realtime|video|transcription|speech|free\s*tier)\b/i;

function amount(value: unknown): string {
  const raw = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  return formatDecimal(decimalUnits(raw, 12), 12);
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&le;|&#8804;/gi, '<=')
    .replace(/&ge;|&#8805;/gi, '>=')
    .replace(/&amp;/gi, '&')
    .replace(/&ndash;|&#8211;|&mdash;|&#8212;/gi, '-')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"');
}

const strip = (value: string): string =>
  decodeHtmlEntities(
    value
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/gi, ''),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();

const stripInline = (value: string): string => strip(value).replace(/\s+/g, ' ').trim();

function tableCells(page: string): string[][] {
  return [
    ...[...page.matchAll(/<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi)].map(r =>
      [...r[1].matchAll(/<t[dh](?:\s[^>]*)?>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripInline(cell[1])),
    ),
    ...page
      .split('\n')
      .filter(line => /^\s*\|/.test(line))
      .map(line => line.split('|').slice(1, -1).map(stripInline)),
  ];
}

function extractHtmlTables(page: string): ExtractedTable[] {
  const tables: ExtractedTable[] = [];
  const tokenPattern = /<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>|<table(?:\s[^>]*)?>([\s\S]*?)<\/table>/gi;
  let currentHeading = '';
  let currentHeadingId: string | undefined;

  for (const match of page.matchAll(tokenPattern)) {
    if (match[1]) {
      const attrs = match[2] ?? '';
      const idMatch = /\bid=["']([^"']+)["']/i.exec(attrs);
      currentHeading = stripInline(match[3] ?? '');
      currentHeadingId = idMatch?.[1]?.trim();
      continue;
    }

    const body = match[4] ?? '';
    const trMatches = [...body.matchAll(/<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi)];
    if (!trMatches.length) continue;

    let headers: string[] = [];
    const rows: string[][] = [];
    let inHeader = true;
    for (const tr of trMatches) {
      const cellMatches = [...tr[1].matchAll(/<(t[dh])(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)];
      if (!cellMatches.length) continue;
      const isHeaderRow = cellMatches.every(cell => cell[1].toLowerCase() === 'th');
      const cells = cellMatches.map(cell => strip(cell[2]));
      if (inHeader && isHeaderRow) {
        headers = cells.map(cell => cell.replace(/\s+/g, ' ').trim().toLowerCase());
      } else {
        inHeader = false;
        rows.push(cells);
      }
    }

    if (!headers.length && rows.length > 1) {
      const firstRowText = rows[0].join(' ').toLowerCase();
      if (/\b(?:model|input|output|price|tier|cached|cache)\b/.test(firstRowText)) {
        headers = rows.shift()!.map(cell => cell.replace(/\s+/g, ' ').trim().toLowerCase());
      }
    }

    if (rows.length) {
      tables.push({
        heading: currentHeading,
        headingId: currentHeadingId,
        headers,
        rows,
      });
    }
  }

  return tables;
}

function isMarkdownSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every(cell => /^:?-{2,}:?$/.test(cell.trim()));
}

function extractMarkdownTables(page: string): ExtractedTable[] {
  const tables: ExtractedTable[] = [];
  const lines = page.split(/\r?\n/);
  let currentHeading = '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const headingMatch = /^#{1,6}\s+(.*)$/.exec(line.trim());
    if (headingMatch) {
      currentHeading = stripInline(headingMatch[1]);
      i++;
      continue;
    }

    if (!/^\s*\|/.test(line)) {
      i++;
      continue;
    }

    const rawRows: string[][] = [];
    while (i < lines.length && /^\s*\|/.test(lines[i])) {
      const cells = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(strip);
      rawRows.push(cells);
      i++;
    }

    if (rawRows.length < 2) continue;

    let headers: string[] = [];
    let dataRows: string[][] = rawRows;
    if (isMarkdownSeparatorRow(rawRows[1])) {
      headers = rawRows[0].map(cell => cell.replace(/\s+/g, ' ').trim().toLowerCase());
      dataRows = rawRows.slice(2);
    }

    if (dataRows.length) {
      tables.push({
        heading: currentHeading,
        headers,
        rows: dataRows,
      });
    }
  }

  return tables;
}

function cleanMarkdocText(value: string): string {
  return strip(
    value
      .replace(/\{%[\s\S]*?%\}/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1'),
  );
}

function extractMarkdocTables(page: string): ExtractedTable[] {
  const tables: ExtractedTable[] = [];
  const tokenPattern =
    /^#{1,6}\s+([^\r\n]+)$|\{%\s*tab\b([^%]*)%\}|\{%\s*\/tab\s*%\}|\{%\s*table\s*%\}([\s\S]*?)\{%\s*\/table\s*%\}/gim;
  let currentHeading = '';
  let currentHeadingId: string | undefined;
  let currentTab: string | undefined;

  for (const match of page.matchAll(tokenPattern)) {
    if (match[1] !== undefined) {
      const rawHeading = match[1].trim();
      const idMatch = /\{%\s*id=["']([^"']+)["']\s*%\}/i.exec(rawHeading);
      currentHeadingId = idMatch?.[1]?.trim();
      currentHeading = cleanMarkdocText(rawHeading).replace(/\s+/g, ' ').trim();
      continue;
    }

    if (match[2] !== undefined) {
      const titleMatch = /\btitle=["']([^"']+)["']/i.exec(match[2]);
      currentTab = titleMatch?.[1]?.trim();
      continue;
    }

    if (match[3] === undefined) {
      currentTab = undefined;
      continue;
    }

    const rowChunks = match[3]
      .split(/\r?\n\s*---\s*\r?\n/)
      .map(chunk => chunk.trim())
      .filter(Boolean);
    const parsedRows: string[][] = [];

    for (const chunk of rowChunks) {
      const lines = chunk.split(/\r?\n/);
      const cells: string[] = [];
      for (const line of lines) {
        const bulletMatch = /^\s*\*\s+(.*)$/.exec(line);
        if (bulletMatch) {
          cells.push(bulletMatch[1]);
        } else if (cells.length > 0 && line.trim()) {
          cells[cells.length - 1] += '\n' + line.trim();
        }
      }
      if (cells.length) {
        parsedRows.push(cells.map(cleanMarkdocText));
      }
    }

    if (parsedRows.length < 2) continue;
    if (currentTab && !/^standard$/i.test(currentTab)) continue;

    const headers = parsedRows[0].map(cell => cell.replace(/\s+/g, ' ').trim().toLowerCase());
    const rows = parsedRows.slice(1);
    tables.push({
      heading: currentTab ? `${currentHeading} (${currentTab})` : currentHeading,
      headingId: currentHeadingId,
      headers,
      rows,
    });
  }

  return tables;
}

function extractTables(page: string): ExtractedTable[] {
  return [...extractHtmlTables(page), ...extractMarkdownTables(page), ...extractMarkdocTables(page)];
}

function extractConfirmedFrom(page: string, observedAt: string): number | undefined {
  const plain = stripInline(page);
  const monthDateMatch =
    /(?:Rates checked on|Last updated:?|Updated:?)\s+([A-Za-z]+ \d{1,2}, \d{4})/i.exec(plain)?.[1];
  const isoDateMatch =
    /(?:Rates checked on|Last updated:?|Updated:?)\s+(\d{4}-\d{2}-\d{2})/i.exec(plain)?.[1];
  const parsed = monthDateMatch
    ? Date.parse(`${monthDateMatch} UTC`)
    : isoDateMatch
      ? Date.parse(`${isoDateMatch}T00:00:00Z`)
      : NaN;
  const cutoff = Number.isFinite(parsed) ? parsed + 86_400_000 : NaN;
  return Number.isFinite(cutoff) && cutoff <= Date.parse(observedAt) ? cutoff : undefined;
}

const usdPerMillion = (cell: string): string => {
  const match = /^\$\s*(\d+(?:\.\d+)?)\s*\/\s*MTok$/i.exec(cell);
  if (!match) throw Error('OFFICIAL_USD_UNIT_REQUIRED');
  return amount(match[1]);
};

function parseSingleUsdCell(text: string): string | undefined {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned || /^(?:-|—|–|n\/a|none|free|included)$/i.test(cleaned)) return undefined;
  if (/[¥€£]|CNY|RMB|EUR/i.test(cleaned) && !/(?:US)?\$/.test(cleaned)) return undefined;

  const dollarMatches = [...cleaned.matchAll(/(?:US)?\$\s*(\d+(?:\.\d+)?)/gi)];
  if (dollarMatches.length !== 1) return undefined;

  const strictPattern =
    /^(?:US)?\$\s*(\d+(?:\.\d+)?)(?:\s*(?:\/\s*(?:1\s*M|MTok|M|million)(?:\s*tokens?)?|per\s+(?:1\s*M|million)(?:\s*tokens?)?))?(?:\s*(?:,?\s*(?:for\s+)?(?:prompts?\s*)?(?:<=|≤|up\s+to)\s*(?:\d+(?:,\d{3})+|\d+k)(?:\s*tokens?)?|\([^)]*\)))*$/i;
  const strictMatch = strictPattern.exec(cleaned);
  if (!strictMatch) return undefined;
  return amount(strictMatch[1]);
}

function parseBaseUsdAmount(cell: string): string | undefined {
  const single = parseSingleUsdCell(cell);
  if (single !== undefined) return single;

  const segments = cell
    .split(/[\n;]+/)
    .map(segment => segment.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const baseCandidates: string[] = [];
  for (const segment of segments) {
    if (/(?:>|≥|\bover\b)\s*(?:\d+(?:,\d{3})+|\d+k)|\b(?:batch|flex|priority|free|storage)\b/i.test(segment)) continue;
    if (/\baudio\b/i.test(segment) && !/\btext\b/i.test(segment)) continue;
    const match = /(?:US)?\$\s*(\d+(?:\.\d+)?)/i.exec(segment);
    if (!match) continue;
    if (/(?:<=|≤|up\s+to)\s*(?:\d+(?:,\d{3})+|\d+k)|\bstandard\b|\btext\b/i.test(segment)) {
      baseCandidates.push(amount(match[1]));
    }
  }

  if (baseCandidates.length > 0 && new Set(baseCandidates).size === 1) {
    return baseCandidates[0];
  }

  // Handle single-price cells followed by descriptive footnotes on subsequent lines (e.g. Google Markdoc notes)
  if (segments.length > 1 && segments.slice(1).every(segment => !/(?:US)?\$/.test(segment))) {
    const firstLine = parseSingleUsdCell(segments[0]);
    if (firstLine !== undefined) return firstLine;
  }

  // Fallback for single-line multi-tier cells like "$2.00, prompts <= 200k tokens $4.00, prompts > 200k tokens"
  const inlineBaseMatch =
    /(?:US)?\$\s*(\d+(?:\.\d+)?)(?:\s*\/\s*(?:1\s*M|MTok|M|million)(?:\s*tokens?)?)?\s*,?\s*(?:for\s+)?(?:prompts?\s*)?(?:<=|≤|up\s+to)\s*(?:\d+(?:,\d{3})+|\d+k)/i.exec(
      cell.replace(/\s+/g, ' '),
    );
  if (inlineBaseMatch) {
    return amount(inlineBaseMatch[1]);
  }

  return undefined;
}

function slugWithDots(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function slugHyphenOnly(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

type CatalogLookup = {
  models: Record<string, CatalogModelEntry>;
  resolve(label: string | undefined): string | undefined;
};

function buildCatalogLookup(models: Record<string, CatalogModelEntry>): CatalogLookup {
  const exact = new Map<string, string>();
  const aliases = new Map<string, Set<string>>();

  const addAlias = (alias: string, canonical: string) => {
    if (!alias) return;
    let bucket = aliases.get(alias);
    if (!bucket) {
      bucket = new Set();
      aliases.set(alias, bucket);
    }
    bucket.add(canonical);
  };

  for (const [key, entry] of Object.entries(models)) {
    const lowerKey = key.toLowerCase();
    exact.set(lowerKey, key);
    addAlias(slugWithDots(key), key);
    addAlias(slugHyphenOnly(key), key);
    if (typeof entry?.name === 'string' && entry.name.trim()) {
      addAlias(slugWithDots(entry.name), key);
      addAlias(slugHyphenOnly(entry.name), key);
    }
  }

  return {
    models,
    resolve(label: string | undefined): string | undefined {
      if (!label) return undefined;
      const cleaned = stripInline(label).replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (!cleaned) return undefined;
      const lower = cleaned.toLowerCase();
      if (exact.has(lower)) return exact.get(lower);

      for (const candidateSlug of [slugWithDots(cleaned), slugHyphenOnly(cleaned)]) {
        if (exact.has(candidateSlug)) return exact.get(candidateSlug);
        const matches = aliases.get(candidateSlug);
        if (matches && matches.size === 1) {
          return [...matches][0];
        }
      }
      return undefined;
    },
  };
}

function getProviderCatalog(catalog: unknown, providerId: string): CatalogLookup {
  const root = catalog as CatalogRoot | undefined;
  const models = root?.[providerId]?.models;
  if (!models || typeof models !== 'object') {
    throw Error('MODELS_DEV_PROVIDER_MISSING');
  }
  return buildCatalogLookup(models);
}

type ObservedModelQuote = {
  input: string;
  output: string;
  cacheRead: string;
  cacheWriteTtl?: NonNullable<BillingRate['cacheWriteTtl']>;
  digestSource: unknown;
};

function recordObservedQuote(
  observed: Map<string, ObservedModelQuote>,
  model: string,
  next: ObservedModelQuote,
): void {
  const existing = observed.get(model);
  if (!existing) {
    observed.set(model, next);
    return;
  }
  const sameCore =
    existing.input === next.input &&
    existing.output === next.output &&
    existing.cacheRead === next.cacheRead &&
    existing.cacheWriteTtl?.['5m'] === next.cacheWriteTtl?.['5m'] &&
    existing.cacheWriteTtl?.['1h'] === next.cacheWriteTtl?.['1h'];
  if (!sameCore) {
    throw Error('OFFICIAL_PRICING_CONFLICT');
  }
}

function verifyObservedQuotes(options: {
  observed: Map<string, ObservedModelQuote>;
  lookup: CatalogLookup;
  providerLabel: string;
  url: string;
  observedAt: string;
  confirmedFrom?: number;
}): Map<string, VerifiedQuote> {
  const { observed, lookup, providerLabel, url, observedAt, confirmedFrom } = options;
  const verified = new Map<string, VerifiedQuote>();

  for (const [model, quote] of observed.entries()) {
    const entry = lookup.models[model];
    const cost = entry?.cost;
    if (!cost) continue;

    if (
      cost.input === undefined ||
      cost.output === undefined ||
      cost.cache_read === undefined
    ) {
      continue;
    }

    const inputMatches = amount(cost.input) === quote.input;
    const outputMatches = amount(cost.output) === quote.output;
    const cacheReadMatches = amount(cost.cache_read) === quote.cacheRead;
    const cacheWriteMatches =
      !quote.cacheWriteTtl ||
      cost.cache_write === undefined ||
      amount(cost.cache_write) === quote.cacheWriteTtl['5m'];

    if (!inputMatches || !outputMatches || !cacheReadMatches || !cacheWriteMatches) {
      throw Error('PRICING_SOURCE_DISAGREEMENT');
    }

    verified.set(model, {
      model,
      provider: providerLabel,
      perMillion: {
        input: quote.input,
        output: quote.output,
        cacheRead: quote.cacheRead,
        reasoning: quote.output,
      },
      ...(quote.cacheWriteTtl ? { cacheWriteTtl: quote.cacheWriteTtl } : {}),
      url,
      observedAt,
      confirmedFrom,
      officialDigest: hash(quote.digestSource),
      catalogDigest: hash(entry),
    });
  }

  if (!verified.size) {
    throw Error('OFFICIAL_PRICING_TABLE_MISSING');
  }

  return verified;
}

function isNonStandardTable(table: ExtractedTable): boolean {
  const nonStandardPattern =
    /\b(?:fast|ultrafast|batch|flex|priority|contributor|grouped|fine-?tuning|audio|image|realtime|video|transcription|speech)\b/i;
  if (nonStandardPattern.test(table.heading)) {
    return true;
  }
  const headerText = table.headers.join(' ');
  if (/\b(?:modality|training)\b/i.test(headerText)) {
    return true;
  }
  if (nonStandardPattern.test(headerText) && !/\b(?:standard|paid)\b/i.test(headerText)) {
    return true;
  }
  return false;
}

function isNonStandardRowLabel(label: string): boolean {
  return /\b(?:batch|flex|priority|long\s*context|free\s*tier)\b|(?:>|≥)\s*\d+k/i.test(label);
}

function findHeaderIndex(headers: string[], include: RegExp, exclude?: RegExp): number {
  return headers.findIndex(header => include.test(header) && (!exclude || !exclude.test(header)));
}

export const kimiPricingProvider: PricingProvider = {
  id: 'moonshotai',
  url: moonshotUrl,
  match(raw) {
    const known = kimiPricingIdentity(raw);
    if (known) return { model: known.model, exact: true };
    if (/^k3\.1-pro(?:-highspeed)?$/i.test(raw)) return { model: 'kimi-' + raw.toLowerCase(), exact: false };
  },
  validate(catalog, official, observedAt) {
    const providers = catalog as { moonshotai?: { models?: Record<string, { cost?: Record<string, unknown> }> } };
    const candidates = providers.moonshotai?.models;
    if (!candidates) throw Error('MODELS_DEV_PROVIDER_MISSING');
    const table = tableCells(official);
    const verified = new Map<string, VerifiedQuote>();
    const plain = stripInline(official);
    // The published observation establishes a conservative UTC date after the day quoted by the source.
    const checkedDate = /Rates checked on ([A-Za-z]+ \d{1,2}, \d{4})\./.exec(plain)?.[1];
    const cutoff = checkedDate ? Date.parse(checkedDate + ' UTC') + 86_400_000 : NaN;
    const confirmedFrom = Number.isFinite(cutoff) && cutoff <= Date.parse(observedAt) ? cutoff : undefined;
    for (const model of kimiPricingModels) {
      const rows = table.filter(row => row[0] === model && row.length === 6 && row.slice(1).every(cell => cell.startsWith('$')));
      if (!rows.length || !candidates[model]?.cost) continue;
      const canonical = rows.map(row => row.slice(1).map(usdPerMillion));
      if (new Set(canonical.map(row => JSON.stringify(row))).size !== 1) throw Error('OFFICIAL_PRICING_CONFLICT');
      const [input, output, cacheRead, five, hour] = canonical[0];
      const cost = candidates[model].cost!;
      if (amount(cost.input) !== input || amount(cost.output) !== output || amount(cost.cache_read) !== cacheRead
        || (cost.cache_write !== undefined && amount(cost.cache_write) !== five)) throw Error('PRICING_SOURCE_DISAGREEMENT');
      verified.set(model, { model, provider: 'Moonshot AI', perMillion: { input, output, cacheRead, reasoning: output },
        cacheWriteTtl: { '5m': five, '1h': hour }, url: moonshotUrl, observedAt, confirmedFrom,
        officialDigest: hash(rows[0]), catalogDigest: hash(candidates[model]) });
    }
    if (!verified.size) throw Error('OFFICIAL_PRICING_TABLE_MISSING');
    return verified;
  },
};

export const openaiPricingProvider: PricingProvider = {
  id: 'openai',
  url: openaiUrl,
  match(raw) {
    const trimmed = raw.trim().toLowerCase();
    const withoutPrefix = trimmed.replace(/^openai\//, '');
    const canonical = withoutPrefix.replace(EFFORT_SUFFIX_PATTERN, '');
    if (!/^(?:gpt-(?!oss\b)[a-z0-9._-]+|o[134](?:-[a-z0-9._-]+)?)$/.test(canonical)) {
      return undefined;
    }
    return { model: canonical, exact: raw === canonical };
  },
  validate(catalog, official, observedAt) {
    const lookup = getProviderCatalog(catalog, 'openai');
    const confirmedFrom = extractConfirmedFrom(official, observedAt);
    const observed = new Map<string, ObservedModelQuote>();

    for (const table of extractTables(official)) {
      if (isNonStandardTable(table) || !table.headers.length) continue;
      const modelCol = Math.max(0, findHeaderIndex(table.headers, /\bmodel\b/i));
      const inputCol = findHeaderIndex(table.headers, /\binput\b/i, /\bcached|cache\b/i);
      const cachedCol = findHeaderIndex(table.headers, /\bcached\b|cache\s*(?:read|hit)/i);
      const outputCol = findHeaderIndex(table.headers, /\boutput\b/i);
      if (inputCol < 0 || cachedCol < 0 || outputCol < 0) continue;

      for (const row of table.rows) {
        const label = row[modelCol];
        if (!label || isNonStandardRowLabel(label)) continue;
        const model = lookup.resolve(label);
        if (!model) continue;

        const input = parseBaseUsdAmount(row[inputCol] ?? '');
        const cacheRead = parseBaseUsdAmount(row[cachedCol] ?? '');
        const output = parseBaseUsdAmount(row[outputCol] ?? '');
        if (!input || !cacheRead || !output) continue;

        recordObservedQuote(observed, model, {
          input,
          output,
          cacheRead,
          digestSource: row,
        });
      }
    }

    return verifyObservedQuotes({
      observed,
      lookup,
      providerLabel: 'OpenAI',
      url: openaiUrl,
      observedAt,
      confirmedFrom,
    });
  },
};

export const googlePricingProvider: PricingProvider = {
  id: 'google',
  url: googleUrl,
  match(raw) {
    const trimmed = raw.trim().toLowerCase();
    const withoutPrefix = trimmed.replace(/^(?:google|models)\//, '');
    const canonical = withoutPrefix.replace(EFFORT_SUFFIX_PATTERN, '');
    if (!/^gemini-[a-z0-9._-]+$/.test(canonical)) {
      return undefined;
    }
    return { model: canonical, exact: raw === canonical };
  },
  validate(catalog, official, observedAt) {
    const lookup = getProviderCatalog(catalog, 'google');
    const confirmedFrom = extractConfirmedFrom(official, observedAt);
    const observed = new Map<string, ObservedModelQuote>();

    for (const table of extractTables(official)) {
      if (isNonStandardTable(table)) continue;

      // Format 1: Summary table (`Model | Input | Cached | Output`)
      const modelCol = findHeaderIndex(table.headers, /\bmodel\b/i);
      const inputCol = findHeaderIndex(table.headers, /\binput\b/i, /\bcached|cache\b/i);
      const cachedCol = findHeaderIndex(table.headers, /\bcached\b|context\s*cach|cache\s*(?:read|hit)/i);
      const outputCol = findHeaderIndex(table.headers, /\boutput\b/i);

      if (modelCol >= 0 && inputCol >= 0 && cachedCol >= 0 && outputCol >= 0) {
        for (const row of table.rows) {
          const label = row[modelCol];
          if (!label || isNonStandardRowLabel(label)) continue;
          const model = lookup.resolve(label);
          if (!model) continue;

          const input = parseBaseUsdAmount(row[inputCol] ?? '');
          const cacheRead = parseBaseUsdAmount(row[cachedCol] ?? '');
          const output = parseBaseUsdAmount(row[outputCol] ?? '');
          if (!input || !cacheRead || !output) continue;

          recordObservedQuote(observed, model, {
            input,
            output,
            cacheRead,
            digestSource: row,
          });
        }
        continue;
      }

      // Format 2: Per-model section table (`## Gemini 4 Neon` -> `Input price / Output price / Context caching`)
      const sectionModel = lookup.resolve(table.headingId) ?? lookup.resolve(table.heading);
      if (!sectionModel) continue;

      let priceCol = findHeaderIndex(table.headers, /\b(?:paid|standard)\b/i, /\b(?:free|batch)\b/i);
      if (priceCol < 0 && table.headers.length >= 2) {
        priceCol = findHeaderIndex(table.headers, /\b(?:price|cost|usd|rate)\b/i, /\b(?:free|batch)\b/i);
      }
      if (priceCol < 0) {
        priceCol = table.headers.length >= 2 ? table.headers.length - 1 : 1;
      }
      if (priceCol < 1) continue;
      if (table.headers[priceCol] && /\b(?:free|batch)\b/i.test(table.headers[priceCol])) continue;

      let input: string | undefined;
      let output: string | undefined;
      let cacheRead: string | undefined;
      const digestRows: string[][] = [];

      for (const row of table.rows) {
        const rowLabel = (row[0] ?? '').replace(/\s+/g, ' ').trim();
        const cellValue = row[priceCol] ?? '';
        if (!rowLabel || !cellValue) continue;
        if (NON_STANDARD_TIER_PATTERN.test(rowLabel) || /\bstorage\b/i.test(rowLabel)) continue;

        if (!input && /^input(?:\s+price|\s+tokens?)?\b/i.test(rowLabel)) {
          input = parseBaseUsdAmount(cellValue);
          if (input) digestRows.push(row);
        } else if (!output && /^output(?:\s+price|\s+tokens?)?\b/i.test(rowLabel)) {
          output = parseBaseUsdAmount(cellValue);
          if (output) digestRows.push(row);
        } else if (
          !cacheRead &&
          /^(?:context\s*caching(?:\s*price)?|cached\s*input|cache\s*read)/i.test(rowLabel)
        ) {
          cacheRead = parseBaseUsdAmount(cellValue);
          if (cacheRead) digestRows.push(row);
        }
      }

      if (input && output && cacheRead) {
        recordObservedQuote(observed, sectionModel, {
          input,
          output,
          cacheRead,
          digestSource: digestRows,
        });
      }
    }

    return verifyObservedQuotes({
      observed,
      lookup,
      providerLabel: 'Google',
      url: googleUrl,
      observedAt,
      confirmedFrom,
    });
  },
};

export const anthropicPricingProvider: PricingProvider = {
  id: 'anthropic',
  url: anthropicUrl,
  match(raw) {
    const trimmed = raw.trim().toLowerCase();
    const withoutPrefix = trimmed.replace(/^anthropic\//, '');
    const canonical = withoutPrefix.replace(EFFORT_SUFFIX_PATTERN, '');
    if (!/^claude-[a-z0-9._-]+$/.test(canonical)) {
      return undefined;
    }
    return { model: canonical, exact: raw === canonical };
  },
  validate(catalog, official, observedAt) {
    const lookup = getProviderCatalog(catalog, 'anthropic');
    const confirmedFrom = extractConfirmedFrom(official, observedAt);
    const observed = new Map<string, ObservedModelQuote>();

    for (const table of extractTables(official)) {
      if (isNonStandardTable(table) || !table.headers.length) continue;

      const modelCol = Math.max(0, findHeaderIndex(table.headers, /\b(?:model|name)\b/i));
      const inputCol = findHeaderIndex(table.headers, /\b(?:base\s*)?input\b/i, /\bcache/i);
      const write5mCol = findHeaderIndex(
        table.headers,
        /(?:5\s*m(?:in)?\s*(?:cache\s*)?writes?|cache\s*write.*5\s*m)/i,
      );
      const write1hCol = findHeaderIndex(
        table.headers,
        /(?:1\s*h(?:our|r)?\s*(?:cache\s*)?writes?|cache\s*write.*1\s*h)/i,
      );
      const cacheReadCol = findHeaderIndex(
        table.headers,
        /(?:cache\s*)?(?:hits?|reads?|refresh(?:es)?)|cached\s*input/i,
        /\bwrite\b/i,
      );
      const outputCol = findHeaderIndex(table.headers, /\boutput\b/i);

      if (inputCol < 0 || cacheReadCol < 0 || outputCol < 0) continue;

      for (const row of table.rows) {
        const label = row[modelCol];
        if (!label || isNonStandardRowLabel(label)) continue;
        const claudePrefix = /^(claude\s+(?:[a-z]+\s+\d+(?:\.\d+)?|\d+(?:\.\d+)?\s+[a-z]+))/i.exec(
          stripInline(label),
        )?.[1];
        const model = lookup.resolve(label) ?? lookup.resolve(claudePrefix);
        if (!model) continue;

        const input = parseBaseUsdAmount(row[inputCol] ?? '');
        const cacheRead = parseBaseUsdAmount(row[cacheReadCol] ?? '');
        const output = parseBaseUsdAmount(row[outputCol] ?? '');
        if (!input || !cacheRead || !output) continue;

        const write5m = write5mCol >= 0 ? parseBaseUsdAmount(row[write5mCol] ?? '') : undefined;
        const write1h = write1hCol >= 0 ? parseBaseUsdAmount(row[write1hCol] ?? '') : undefined;
        const cacheWriteTtl =
          write5m && write1h ? { '5m': write5m, '1h': write1h } : undefined;

        recordObservedQuote(observed, model, {
          input,
          output,
          cacheRead,
          cacheWriteTtl,
          digestSource: row,
        });
      }
    }

    return verifyObservedQuotes({
      observed,
      lookup,
      providerLabel: 'Anthropic',
      url: anthropicUrl,
      observedAt,
      confirmedFrom,
    });
  },
};

export const deepseekPricingProvider: PricingProvider = {
  id: 'deepseek',
  url: deepseekUrl,
  match(raw) {
    const trimmed = raw.trim().toLowerCase();
    const withoutPrefix = trimmed.replace(/^deepseek\//, '');
    const withoutEffort = withoutPrefix.replace(EFFORT_SUFFIX_PATTERN, '');
    const canonical = withoutEffort.replace(/-(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/, '');
    if (!/^deepseek-[a-z0-9._-]+$/.test(canonical)) {
      return undefined;
    }
    return { model: canonical, exact: raw === canonical };
  },
  validate(catalog, official, observedAt) {
    const lookup = getProviderCatalog(catalog, 'deepseek');
    const confirmedFrom = extractConfirmedFrom(official, observedAt);
    const observed = new Map<string, ObservedModelQuote>();

    for (const table of extractTables(official)) {
      if (isNonStandardTable(table) || !table.headers.length) continue;

      // Format 1: Row-per-model table (`Model | Input (Cache Miss) | Input (Cache Hit) | Output`)
      const modelCol = findHeaderIndex(table.headers, /\bmodel\b/i);
      const cacheMissCol = findHeaderIndex(
        table.headers,
        /cache\s*miss|\binput\b/i,
        /cache\s*hit|\bcny\b|\brmb\b|discount/i,
      );
      const cacheHitCol = findHeaderIndex(
        table.headers,
        /cache\s*hit|cached\s*input|cache\s*read/i,
        /\bcny\b|\brmb\b|discount/i,
      );
      const outputCol = findHeaderIndex(
        table.headers,
        /\boutput\b/i,
        /\bcny\b|\brmb\b|discount/i,
      );

      if (modelCol >= 0 && cacheMissCol >= 0 && cacheHitCol >= 0 && outputCol >= 0) {
        for (const row of table.rows) {
          const label = row[modelCol];
          if (!label || isNonStandardRowLabel(label)) continue;
          const model = lookup.resolve(label);
          if (!model) continue;

          const input = parseBaseUsdAmount(row[cacheMissCol] ?? '');
          const cacheRead = parseBaseUsdAmount(row[cacheHitCol] ?? '');
          const output = parseBaseUsdAmount(row[outputCol] ?? '');
          if (!input || !cacheRead || !output) continue;

          recordObservedQuote(observed, model, {
            input,
            output,
            cacheRead,
            digestSource: row,
          });
        }
        continue;
      }

      // Format 2: Column-per-model transposed table (`MODEL | deepseek-chat | deepseek-reasoner`)
      // Handles both flat rows and HTML rowSpan rows where pricing values align to the trailing model columns.
      const modelColumns: Array<{ offset: number; model: string }> = [];
      const modelCount = Math.max(0, table.headers.length - 1);
      for (let col = 1; col < table.headers.length; col++) {
        const resolved = lookup.resolve(table.headers[col]);
        if (resolved) {
          modelColumns.push({ offset: col - 1, model: resolved });
        }
      }
      if (!modelColumns.length || !modelCount) continue;

      for (const { offset, model } of modelColumns) {
        let input: string | undefined;
        let cacheRead: string | undefined;
        let output: string | undefined;
        let currentMetric: 'input' | 'cacheRead' | 'output' | undefined;
        const digestRows: string[][] = [];

        for (const row of table.rows) {
          if (row.length < modelCount + 1) continue;
          const labelCells = row.slice(0, row.length - modelCount);
          const valueCells = row.slice(row.length - modelCount);
          const rowLabel = labelCells.join(' ').replace(/\s+/g, ' ').trim();
          const cellValue = valueCells[offset] ?? '';
          if (!rowLabel || !cellValue) continue;

          if (/cache\s*hit/i.test(rowLabel)) {
            currentMetric = 'cacheRead';
          } else if (/cache\s*miss/i.test(rowLabel) || /\b1m\s*input\b/i.test(rowLabel)) {
            currentMetric = 'input';
          } else if (/\boutput\b/i.test(rowLabel)) {
            currentMetric = 'output';
          } else if (!/^(?:off-?peak|peak)$/i.test(rowLabel)) {
            currentMetric = undefined;
          }

          if (/\b(?:discount|cny|rmb)\b/i.test(rowLabel)) continue;
          if (/\bpeak\b/i.test(rowLabel) && !/\boff-?peak\b/i.test(rowLabel)) continue;

          if (currentMetric === 'cacheRead' && !cacheRead) {
            cacheRead = parseBaseUsdAmount(cellValue);
            if (cacheRead) digestRows.push([rowLabel, cellValue]);
          } else if (currentMetric === 'input' && !input) {
            input = parseBaseUsdAmount(cellValue);
            if (input) digestRows.push([rowLabel, cellValue]);
          } else if (currentMetric === 'output' && !output) {
            output = parseBaseUsdAmount(cellValue);
            if (output) digestRows.push([rowLabel, cellValue]);
          }
        }

        if (input && cacheRead && output) {
          recordObservedQuote(observed, model, {
            input,
            output,
            cacheRead,
            digestSource: digestRows,
          });
        }
      }
    }

    return verifyObservedQuotes({
      observed,
      lookup,
      providerLabel: 'DeepSeek',
      url: deepseekUrl,
      observedAt,
      confirmedFrom,
    });
  },
};

export const pricingProviders: readonly PricingProvider[] = [
  kimiPricingProvider,
  openaiPricingProvider,
  googlePricingProvider,
  anthropicPricingProvider,
  deepseekPricingProvider,
];

export const pricingProviderIds: readonly string[] = pricingProviders.map(provider => provider.id);
