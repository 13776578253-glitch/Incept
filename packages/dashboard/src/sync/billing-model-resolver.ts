import type { TransferSource } from '../domain/imports';
import type { readBillingChannelMappings } from './usage-billing-channel-mappings';

export const kimiPricingModels = ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'] as const;
export type KimiPricingModel = typeof kimiPricingModels[number];

export function kimiPricingIdentity(value: string) {
  const match = /^(?:moonshotai\/)?(kimi-k3\.1-pro(?:-highspeed)?)(?:-(low|high|max))?$/.exec(value.trim().toLowerCase());
  if (!match) return undefined;
  return { model: match[1] as KimiPricingModel, effort: match[2] };
}

export function resolveBillingModel(source: TransferSource, raw: string,
  mappings: ReturnType<typeof readBillingChannelMappings>, normalizeV1 = false) {
  const mapping = mappings.get(source, raw);
  const identity = normalizeV1 ? kimiPricingIdentity(raw) : undefined;
  return { model: mapping?.action === 'map' ? mapping.canonicalModel : identity?.model ?? raw, mapping };
}
