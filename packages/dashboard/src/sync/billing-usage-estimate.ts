import { billingComponents, estimateUsage, usageComponentRates, type BillingUsage } from '../domain/usage-billing';
import type { readUsageRates } from '../adapters/local/usage-rate-catalog';
import type { readBillingChannelMappings } from './usage-billing-channel-mappings';
import { resolveBillingModel } from './billing-model-resolver';

export function estimateLedgerUsage(event: BillingUsage, rates: ReturnType<typeof readUsageRates>,
  mappings: ReturnType<typeof readBillingChannelMappings>, normalizeV1 = false) {
  const counters = { input: event.inputTokens, output: event.outputTokens, cacheRead: event.cacheReadTokens,
    cacheWrite: event.cacheCreationTokens, reasoning: event.reasoningTokens };
  const tokens = Object.values(counters).reduce((sum, count) => sum + count, 0);
  const { model: resolved, mapping } = resolveBillingModel(event.source, event.modelName, mappings, normalizeV1);
  const exact = !mapping && resolved !== event.modelName ? rates.select(event.modelName, event) : undefined;
  const model = exact ? event.modelName : resolved;
  const selected = exact ?? rates.select(model, event);
  const charge = mapping?.action === 'exclude'
    ? { status: 'excluded' as const, reason: 'CHANNEL_ROUTE_EXCLUDED' }
    : estimateUsage(event, selected);
  const perMillion = selected && usageComponentRates(event, selected.rate);
  const silent = charge.status === 'unpriced' && charge.reason === 'RATE_COMPONENT_MISSING'
    && mapping?.action === 'silence-missing-cache-write' && perMillion && counters.cacheWrite > 0
    && perMillion.cacheWrite === undefined
    && billingComponents.every(component => component === 'cacheWrite' || counters[component] === 0
      || perMillion[component] !== undefined);
  return { counters, tokens, model, charge, silent: !!silent };
}
