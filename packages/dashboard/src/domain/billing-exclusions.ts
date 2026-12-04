import channelMappings from '../usage/pricing/channel-mappings.json';
import { resolveModelIdentity } from './model-registry';

type MappingRule = {
  channel: string;
  model: string;
  action: string;
  canonicalModel?: string;
};

const EXCLUDED_MODELS = new Set<string>(['codex-auto-review', 'codex-auto-review-unpriced']);

function stripPrefix(name: string): string {
  const slash = name.indexOf('/');
  return slash >= 0 ? name.slice(slash + 1) : name;
}

for (const rule of channelMappings.rules as MappingRule[]) {
  if (rule.action === 'exclude') {
    const raw = rule.model.trim().toLowerCase();
    EXCLUDED_MODELS.add(raw);
    EXCLUDED_MODELS.add(stripPrefix(raw));
  }
}

export function isExcludedBillingModelName(modelName: string): boolean {
  const lower = modelName.trim().toLowerCase();
  return (
    EXCLUDED_MODELS.has(lower)
    || EXCLUDED_MODELS.has(stripPrefix(lower))
    || EXCLUDED_MODELS.has(resolveModelIdentity(lower).canonicalModelId.toLowerCase())
  );
}
