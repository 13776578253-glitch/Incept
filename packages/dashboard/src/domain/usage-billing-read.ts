import type { UsageRange } from './window';
import type { TransferSource } from './imports';
import type { ModelUnitPricing } from './types';

export type BillingCostBreakdown = {
  estimatedCostUsd: string;
  estimatedTokens: number;
  unpricedTokens: number;
  excludedTokens: number;
};

export type BillingDailyCost = BillingCostBreakdown & { day: string };
export type BillingChannelCost = BillingCostBreakdown & { channel: TransferSource };
export type BillingModelCost = BillingCostBreakdown & {
  model: string;
  channels: BillingChannelCost[];
  unitPricing?: ModelUnitPricing;
};
export type BillingUnpricedGroup = { channel: TransferSource; model: string; reason: string; observations: number };

export type BillingReadBreakdown = {
  days: BillingDailyCost[];
  models: BillingModelCost[];
  unpriced: BillingUnpricedGroup[];
  cacheWritesEstimatedAt5m?: number;
};

export type BillingReadWindow = {
  range: UsageRange;
  members: number;
  tokens: number;
  estimatedCostUsd: string;
  estimatedTokens: number;
  excludedTokens: number;
  recordedUnknownCurrency: number;
  unpricedTokens: number;
};

export type BillingReadResponse = BillingReadWindow & {
  run: string;
  revision: number;
  ledger?: string;
  catalog: string;
  asOf: string;
  pricingRelease?: string;
  pricingGeneration?: number;
  conflicted?: number;
  unpricedGroups?: number;
  liveRevision?: number;
  breakdown?: BillingReadBreakdown;
};
