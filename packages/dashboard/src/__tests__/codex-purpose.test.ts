import { expect, it } from 'vitest';
import { CODEX_AUTO_REVIEW_MODEL, isCodexAutoReviewModel } from '../adapters/local/collectors/codex-purpose';
import { priceSyncRecord } from '../usage/read';
import type { SyncBasis, SyncRecord, SyncScope } from '../domain/sync';

const scope: SyncScope = { deviceId: 'device', source: 'codex', sessionId: 'fixture', originId: 'origin' };
const record = (modelName: string): SyncRecord => ({ envelopeHash: '', event: {
  eventId: 'event', source: 'codex', sessionId: 'fixture', timestampMs: Date.parse('2026-10-19T00:00:00Z'),
  modelName, projectKey: 'project', projectName: 'Project', inputTokens: 80, cacheReadTokens: 20,
  outputTokens: 15, reasoningTokens: 5, cacheCreationTokens: 0,
} });
const basis = (rate: number): SyncBasis => ({ schedule: 'commandcode-peak-v1', aliases: {}, rates: Object.fromEntries(
  ['codex-auto-review', CODEX_AUTO_REVIEW_MODEL, 'ordinary-model'].map(name => [name, {
    inputPerMillion: rate, outputPerMillion: rate, cacheReadPerMillion: rate,
  }]),
) });

it('identifies only the two exact auto-review model names, ignoring case', () => {
  expect(isCodexAutoReviewModel('CODEX-AUTO-REVIEW')).toBe(true);
  expect(isCodexAutoReviewModel('Codex-Auto-Review-Unpriced')).toBe(true);
  for (const name of ['codex-auto-review-other', ' codex-auto-review', 'codex-auto-review\n', 'ordinary-model']) {
    expect(isCodexAutoReviewModel(name)).toBe(false);
  }
});

it.each([0, 2])('keeps review usage unpriced despite an old %s rate or recorded cost', rate => {
  for (const name of ['codex-auto-review', 'CODEX-AUTO-REVIEW-UNPRICED']) {
    const input = record(name); input.event.recordedCost = 99;
    const prices = basis(rate); prices.aliases[name] = 'ordinary-model';
    const result = priceSyncRecord(scope, input, prices, {}, 'Fixture');
    expect(result).toMatchObject({ modelName: CODEX_AUTO_REVIEW_MODEL, missingPricing: true,
      costSource: 'calculated', inputTokens: 80, cacheReadTokens: 20, outputTokens: 15, reasoningTokens: 5 });
    expect(result.cost).toBe(0); // Numeric storage placeholder; missingPricing and null distinguish unknown from free.
  }
});

it('continues pricing ordinary models normally', () => {
  const result = priceSyncRecord(scope, record('ordinary-model'), basis(2), {}, 'Fixture');
  expect(result.missingPricing).toBe(false);
  expect(result.cost).toBeCloseTo(0.00024);
});
