import { hash } from '../adapters/local/imports/identity';
import { decimalUnits, formatDecimal, type BillingRate } from '../domain/usage-billing';
import { kimiPricingIdentity, kimiPricingModels } from './billing-model-resolver';

export const modelsDevUrl = 'https://models.dev/api.json';
const moonshotUrl = 'https://www.kimi.ai/resources/kimi-k3-1-pro-pricing?trk=public_post_comment-text';
type PriceFields = BillingRate['perMillion'] & { input: string; output: string; cacheRead: string };
type VerifiedQuote = {
  model: string; provider: string; perMillion: PriceFields; cacheWriteTtl: NonNullable<BillingRate['cacheWriteTtl']>;
  url: string; officialDigest: string; catalogDigest: string; observedAt: string; confirmedFrom?: number;
};
export type PricingProvider = {
  id: string;
  url: string;
  match(raw: string): { model: string; exact: boolean } | undefined;
  validate(catalog: unknown, official: string, observedAt: string): Map<string, VerifiedQuote>;
};

function amount(value: unknown) {
  const raw = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  return formatDecimal(decimalUnits(raw, 12), 12);
}

const strip = (value: string) => value.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/g, ' ').trim();
function tableCells(page: string): string[][] {
  return [
    ...[...page.matchAll(/<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi)].map(r =>
      [...r[1].matchAll(/<t[dh](?:\s[^>]*)?>([\s\S]*?)<\/t[dh]>/gi)].map(cell => strip(cell[1]))),
    ...page.split('\n').filter(line => /^\s*\|/.test(line)).map(line => line.split('|').slice(1, -1).map(strip)),
  ];
}

const usdPerMillion = (cell: string) => {
  const match = /^\$\s*(\d+(?:\.\d+)?)\s*\/\s*MTok$/i.exec(cell);
  if (!match) throw Error('OFFICIAL_USD_UNIT_REQUIRED');
  return amount(match[1]);
};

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
    const plain = strip(official);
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

export const pricingProviders: readonly PricingProvider[] = [kimiPricingProvider];
