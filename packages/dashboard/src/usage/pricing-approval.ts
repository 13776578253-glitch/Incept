import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TransferSource } from '../domain/imports';
import type { BillingRate } from '../domain/usage-billing';
import { atomicPricingFile, readPricingPointer } from './pricing-release';

export type PricingMissingGroup = {
  source: TransferSource;
  model: string;
  observations: number;
  tokens: number;
  firstSeen: number;
};

export type PricingDiscoveryCandidate = {
  id: string;
  provider: string;
  missing: PricingMissingGroup;
  rate: BillingRate;
  exact: boolean;
  verifiedFrom?: number;
  observedAt: string;
  url: string;
  officialDigest: string;
  catalogDigest: string;
};

export type PricingDiscoveryReport = {
  release: string;
  checkedAt: string;
  nextAt: number;
  failureCount: number;
  error?: string;
  missing: PricingMissingGroup[];
  candidates: PricingDiscoveryCandidate[];
  reviewRequired?: boolean;
};

export type PricingOwnerDecision = {
  id: string;
  actor: string;
  effectiveFrom: number;
  at: string;
};

export function readOptionalJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export const discoveryPath = (root: string): string => join(root, 'discovery.json');
export const decisionPath = (root: string, id: string): string => join(root, 'decisions', id + '.json');

export function readPricingDiscovery(root: string): PricingDiscoveryReport | undefined {
  const report = readOptionalJson<PricingDiscoveryReport>(discoveryPath(root));
  return report?.release === readPricingPointer(root)?.id ? report : undefined;
}

export function approvePricingCandidate(
  root: string,
  id: string,
  effectiveFrom: number,
  actor: string,
): { id: string; at: string } {
  if (
    !/^[a-f0-9]{64}$/.test(id)
    || !Number.isSafeInteger(effectiveFrom)
    || effectiveFrom <= 0
    || effectiveFrom > Date.now()
    || !actor.trim()
  ) {
    throw Error('INVALID_PRICING_DECISION');
  }
  const candidate = readPricingDiscovery(root)?.candidates.find(row => row.id === id);
  if (!candidate || effectiveFrom > candidate.missing.firstSeen) {
    throw Error('PRICING_CANDIDATE_CHANGED');
  }
  mkdirSync(join(root, 'decisions'), { recursive: true, mode: 0o700 });
  const at = new Date().toISOString();
  atomicPricingFile(
    decisionPath(root, id),
    JSON.stringify({ id, actor, effectiveFrom, at } satisfies PricingOwnerDecision),
  );
  return { id, at };
}
