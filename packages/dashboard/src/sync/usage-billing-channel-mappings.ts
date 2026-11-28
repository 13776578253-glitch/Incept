import { readFileSync } from 'node:fs';
import { hash } from '../adapters/local/imports/identity';
import { TRANSFER_SOURCES, type TransferSource } from '../domain/imports';
import defaults from './usage-billing-channel-mappings.json';

type ChannelMapping = { channel: TransferSource; model: string; evidence: string } & (
  | { action: 'map'; canonicalModel: string }
  | { action: 'exclude' }
  | { action: 'silence-missing-cache-write' }
);

const key = (channel: TransferSource, model: string) => JSON.stringify([channel, model]);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value && value === value.trim();

export function readBillingChannelMappings(path?: string) {
  return parseBillingChannelMappings(path === undefined ? defaults : JSON.parse(readFileSync(path, 'utf8')));
}

export function parseBillingChannelMappings(input: { version: number; rules: ChannelMapping[] }) {
  const rules = new Map<string, ChannelMapping>();
  if (input?.version !== 2 || !Array.isArray(input.rules)) throw Error('INVALID_BILLING_CHANNEL_MAPPINGS');
  for (const rule of input.rules) {
    if (!rule || !TRANSFER_SOURCES.includes(rule.channel) || !isText(rule.model) || !isText(rule.evidence)) {
      throw Error('INVALID_BILLING_CHANNEL_MAPPING');
    }
    const { channel, model, evidence, action } = rule;
    const id = key(channel, model);
    if (rules.has(id)) throw Error('DUPLICATE_BILLING_CHANNEL_MAPPING');
    if (action === 'map' && isText(rule.canonicalModel) && rule.canonicalModel !== model) {
      rules.set(id, { channel, model, evidence, action, canonicalModel: rule.canonicalModel });
    } else if (action === 'exclude' || action === 'silence-missing-cache-write') {
      rules.set(id, { channel, model, evidence, action });
    } else throw Error('INVALID_BILLING_CHANNEL_MAPPING');
  }
  return {
    rules: [...rules.keys()].sort().map(id => rules.get(id)!),
    get: (channel: TransferSource, model: string) => rules.get(key(channel, model)),
  };
}

export function billingMappingDigest(mappings: Pick<ReturnType<typeof readBillingChannelMappings>, 'rules'>) {
  return hash(['billing-mappings/1', mappings.rules]);
}
