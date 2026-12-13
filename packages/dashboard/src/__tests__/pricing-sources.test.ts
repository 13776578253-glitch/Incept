import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hash } from '../adapters/local/imports/identity';
import { readPublishedBilling } from '../adapters/runtime/billing-publication';
import type { TransferEvent } from '../domain/imports';
import type { BillingRate } from '../domain/usage-billing';
import {
  approvePricingCandidate,
  readPricingDiscovery,
  runPricingDiscovery,
} from '../maintenance/pricing-discovery';
import {
  anthropicPricingProvider,
  deepseekPricingProvider,
  googlePricingProvider,
  modelsDevUrl,
  openaiPricingProvider,
  pricingProviderIds,
  pricingProviders,
} from '../maintenance/pricing-sources';
import { CompatibleSyncService } from '../sync/ledger';
import { readManagedBillingCheckpoint } from '../sync/managed-billing';
import type { BillingRules } from '../usage/pricing';
import { publishPricingRules, readPricingRuntime, withPricingWriter } from '../usage/pricing-release';
import { fromEvents } from './fixtures/events';

const now = Date.parse('2026-12-12T12:00:00Z');
const at = Date.parse('2026-12-10T12:00:00Z');
const observedAt = new Date(now).toISOString();
const owner = { role: 'owner', subject: 'test', reason: 'fixture' } as const;
const approval = { kind: 'owner', actor: 'test', evidence: 'fixture', at: new Date(at).toISOString() } as const;
const scope = {
  source: 'codex',
  sessionId: 'pricing-multi',
  originId: 'origin',
  deviceId: '02421821-b6f6-4292-8271-9546f7d65ddd',
} as const;
const baselineRate: BillingRate = {
  provider: 'fixture',
  model: 'known',
  currency: 'USD',
  evidence: 'fixture',
  effectiveFrom: at - 3_600_000,
  perMillion: { input: '2', output: '10', cacheRead: '0.2' },
};
const emptyRules = (): BillingRules => ({
  version: 1,
  normalizeV1: false,
  rates: [{ rate: baselineRate }],
  mappings: { version: 2, rules: [] },
  evidence: { blocked: [], anchors: [], members: [] },
});
const fakeAlgorithm = Buffer.from('fixture multi-vendor pricing algorithm');
const tempFolders: string[] = [];

function createFixture(models: string[]) {
  const directory = mkdtempSync(join(tmpdir(), 'incept-pricing-sources-'));
  tempFolders.push(directory);
  const source = join(directory, 'v4.db');
  const root = join(directory, 'pricing');
  mkdirSync(root);

  const events: TransferEvent[] = models.map((modelName, index) => ({
    source: scope.source,
    sessionId: scope.sessionId,
    eventId: hash([index, modelName]),
    timestampMs: at + index,
    modelName,
    projectKey: 'fixture',
    projectName: 'Fixture',
    inputTokens: 100_000,
    outputTokens: 20_000,
    cacheReadTokens: 50_000,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
  }));
  const batch = fromEvents(events, scope, undefined, 'multi-vendor-batch');
  const service = new CompatibleSyncService(source);
  try {
    service.register(scope, 'fixture', owner);
    service.begin(batch.header, owner);
    service.stage(scope.deviceId, batch.header.batchId, 0, batch.records, owner);
    expect(service.commit(scope.deviceId, batch.header.batchId, owner).status).toBe('committed');
  } finally {
    service.close();
  }
  return { root, source, events };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of tempFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const mockModelsDevCatalog = {
  moonshotai: {
    models: {
      'kimi-k3.1-pro': { cost: { input: 2, output: 10, cache_read: 0.2, cache_write: 2 } },
    },
  },
  openai: {
    models: {
      'gpt-6.3-astra': { name: 'GPT-6.3 Astra', cost: { input: 10, output: 50, cache_read: 1 } },
      'gpt-6.2-sol': { name: 'GPT-6.2 Sol', cost: { input: 2, output: 10, cache_read: 0.1 } },
      o3: { name: 'o3', cost: { input: 2, output: 8, cache_read: 0.5 } },
    },
  },
  google: {
    models: {
      'gemini-4-neon': { name: 'Gemini 4 Neon', cost: { input: 3, output: 15, cache_read: 0.15 } },
      'gemini-4-carbon': { name: 'Gemini 4 Carbon', cost: { input: 4, output: 20, cache_read: 0.2 } },
      'gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', cost: { input: 1.5, output: 7.5, cache_read: 0.075 } },
    },
  },
  anthropic: {
    models: {
      'claude-opus-5-5': { name: 'Claude Opus 5.5', cost: { input: 4, output: 20, cache_read: 0.2, cache_write: 5 } },
      'claude-sonnet-5-5': { name: 'Claude Sonnet 5.5', cost: { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5 } },
    },
  },
  deepseek: {
    models: {
      'deepseek-chat': { name: 'DeepSeek Chat', cost: { input: 0.27, output: 1.1, cache_read: 0.07 } },
      'deepseek-flash': { name: 'DeepSeek Flash', cost: { input: 0.15, output: 0.6, cache_read: 0.003 } },
    },
  },
};

const mockOpenAiOfficial = `
<h2>Standard API pricing</h2>
<table>
  <tr><th>Model</th><th>Input</th><th>Cached input</th><th>Output</th></tr>
  <tr><td>gpt-6.3-astra</td><td>$10.00 / 1M</td><td>$1.00 / 1M</td><td>$50.00 / 1M</td></tr>
  <tr><td>gpt-6.3-astra (long context &gt; 272k)</td><td>$20.00 / 1M</td><td>$2.00 / 1M</td><td>$75.00 / 1M</td></tr>
  <tr><td>GPT-6.2 Sol</td><td>$2.00</td><td>$0.10</td><td>$10.00</td></tr>
  <tr><td>o3</td><td>$2.00 / MTok</td><td>$0.50 / MTok</td><td>$8.00 / MTok</td></tr>
</table>
<h2>Batch API pricing</h2>
<table>
  <tr><th>Model</th><th>Input</th><th>Cached input</th><th>Output</th></tr>
  <tr><td>gpt-6.3-astra</td><td>$5.00</td><td>$0.50</td><td>$25.00</td></tr>
</table>
<h2>Flex processing</h2>
<table>
  <tr><th>Model</th><th>Input</th><th>Cached input</th><th>Output</th></tr>
  <tr><td>gpt-6.3-astra</td><td>$5.00</td><td>$0.50</td><td>$25.00</td></tr>
</table>
<p>Last updated: December 1, 2026</p>
`;

const mockGoogleSectionOfficial = `
<h2 id="gemini-4-neon">Gemini 4 Neon</h2>
<table>
  <tr><th>Feature</th><th>Free Tier</th><th>Paid Tier</th><th>Batch Tier</th></tr>
  <tr><td>Input price</td><td>Free</td><td>$3.00, prompts &lt;= 200k tokens<br/>$6.00, prompts &gt; 200k tokens</td><td>$1.50</td></tr>
  <tr><td>Output price</td><td>Free</td><td>$15.00, prompts &lt;= 200k tokens<br/>$22.50, prompts &gt; 200k tokens</td><td>$7.50</td></tr>
  <tr><td>Context caching price</td><td>Not available</td><td>$0.15, prompts &lt;= 200k tokens<br/>$0.30, prompts &gt; 200k tokens</td><td>-</td></tr>
  <tr><td>Context caching storage</td><td>Not available</td><td>$1.00 / 1M tokens per hour</td><td>-</td></tr>
</table>
<h2 id="gemini-4-carbon">Gemini 4 Carbon</h2>
<table>
  <tr><th>Feature</th><th>Free Tier</th><th>Paid Tier (Standard)</th></tr>
  <tr><th>Input price</th><td>Free</td><td>$4.00 (text / image / video)<br/>$1.00 (audio)</td></tr>
  <tr><th>Output price</th><td>Free</td><td>$20.00</td></tr>
  <tr><th>Context caching</th><td>Free</td><td>$0.20</td></tr>
</table>
<p>Rates checked on December 5, 2026.</p>
`;

const mockGoogleSummaryOfficial = `
## Standard Pricing
| Model | Input | Cached input | Output |
| --- | --- | --- | --- |
| gemini-4-hydrogen | $1.50 / 1M | $0.075 / 1M | $7.50 / 1M |
| gemini-4-neon | $3.00, prompts <= 200k tokens; $6.00, prompts > 200k tokens | $0.15 | $15.00 |

## Batch API
| Model | Input | Cached input | Output |
| --- | --- | --- | --- |
| gemini-4-hydrogen | $0.75 | $0.0375 | $3.75 |
`;

const mockAnthropicOfficial = `
<h2>Model pricing</h2>
<table>
  <tr>
    <th>Model</th>
    <th>Base Input Tokens</th>
    <th>5m Cache Writes</th>
    <th>1h Cache Writes</th>
    <th>Cache Hits &amp; Refreshes</th>
    <th>Output Tokens</th>
  </tr>
  <tr>
    <td>Claude Opus 5.5</td>
    <td>$4 / MTok</td>
    <td>$5 / MTok</td>
    <td>$8 / MTok</td>
    <td>$0.20 / MTok</td>
    <td>$20 / MTok</td>
  </tr>
  <tr>
    <td>claude-sonnet-5-5</td>
    <td>$2 / MTok</td>
    <td>$2.50 / MTok</td>
    <td>$4 / MTok</td>
    <td>$0.10 / MTok</td>
    <td>$10 / MTok</td>
  </tr>
</table>
<h2>Batch API</h2>
<table>
  <tr><th>Model</th><th>Base Input Tokens</th><th>Cache Hits</th><th>Output Tokens</th></tr>
  <tr><td>Claude Opus 5.5</td><td>$2 / MTok</td><td>$0.10 / MTok</td><td>$10 / MTok</td></tr>
</table>
`;

const mockDeepSeekRowOfficial = `
## Standard Pricing
| Model | Input (Cache Miss) | Input (Cache Hit) | Output |
| --- | --- | --- | --- |
| deepseek-flash | $0.15 / 1M | $0.003 / 1M | $0.60 / 1M |
`;

const mockDeepSeekTransposedOfficial = `
<table>
  <tr><th>MODEL</th><th>deepseek-chat</th><th>deepseek-flash</th></tr>
  <tr><td>1M INPUT TOKENS (CACHE HIT)</td><td>$0.07</td><td>$0.003</td></tr>
  <tr><td>1M INPUT TOKENS (CACHE MISS)</td><td>$0.27</td><td>$0.15</td></tr>
  <tr><td>1M OUTPUT TOKENS</td><td>$1.10</td><td>$0.60</td></tr>
  <tr><td>1M OUTPUT TOKENS (DISCOUNT OFF-PEAK)</td><td>$0.55</td><td>$0.30</td></tr>
</table>
`;

describe('multi-vendor pricing providers', () => {
  it('registers all 5 providers cleanly', () => {
    expect(pricingProviders).toHaveLength(5);
    expect(pricingProviderIds).toEqual(['moonshotai', 'openai', 'google', 'anthropic', 'deepseek']);
  });

  it('matches OpenAI models, validates Standard tables while ignoring Batch/Flex, and rejects disagreements', () => {
    expect(openaiPricingProvider.match('gpt-6.3-astra')).toEqual({ model: 'gpt-6.3-astra', exact: true });
    expect(openaiPricingProvider.match('openai/gpt-6.3-astra')).toEqual({ model: 'gpt-6.3-astra', exact: false });
    expect(openaiPricingProvider.match('gpt-6.3-astra-high')).toEqual({ model: 'gpt-6.3-astra', exact: false });
    expect(openaiPricingProvider.match('o3')).toEqual({ model: 'o3', exact: true });
    expect(openaiPricingProvider.match('gpt-oss-120b')).toBeUndefined();
    expect(openaiPricingProvider.match('gemini-4-neon')).toBeUndefined();

    const quotes = openaiPricingProvider.validate(mockModelsDevCatalog, mockOpenAiOfficial, observedAt);
    expect(quotes.get('gpt-6.3-astra')).toMatchObject({
      model: 'gpt-6.3-astra',
      provider: 'OpenAI',
      perMillion: { input: '10', output: '50', cacheRead: '1', reasoning: '50' },
      confirmedFrom: Date.parse('2026-12-02T00:00:00Z'),
    });
    expect(quotes.get('gpt-6.3-astra')?.cacheWriteTtl).toBeUndefined();
    expect(quotes.get('gpt-6.2-sol')?.perMillion).toEqual({
      input: '2',
      output: '10',
      cacheRead: '0.1',
      reasoning: '10',
    });
    expect(quotes.get('o3')?.perMillion).toEqual({
      input: '2',
      output: '8',
      cacheRead: '0.5',
      reasoning: '8',
    });

    const disagreedCatalog = {
      openai: {
        models: {
          'gpt-6.3-astra': { cost: { input: 12, output: 50, cache_read: 1 } },
        },
      },
    };
    expect(() => openaiPricingProvider.validate(disagreedCatalog, mockOpenAiOfficial, observedAt))
      .toThrow('PRICING_SOURCE_DISAGREEMENT');

    const conflictingOfficial = `
      | Model | Input | Cached input | Output |
      | --- | --- | --- | --- |
      | gpt-6.3-astra | $10 | $1 | $50 |
      | gpt-6.3-astra | $12 | $1 | $50 |
    `;
    expect(() => openaiPricingProvider.validate(mockModelsDevCatalog, conflictingOfficial, observedAt))
      .toThrow('OFFICIAL_PRICING_CONFLICT');
  });

  it('validates Google Gemini models from both per-model section tables and summary tables', () => {
    expect(googlePricingProvider.match('gemini-4-neon')).toEqual({ model: 'gemini-4-neon', exact: true });
    expect(googlePricingProvider.match('google/gemini-4-carbon')).toEqual({ model: 'gemini-4-carbon', exact: false });
    expect(googlePricingProvider.match('models/gemini-4-hydrogen-high')).toEqual({
      model: 'gemini-4-hydrogen',
      exact: false,
    });
    expect(googlePricingProvider.match('gpt-6.3-astra')).toBeUndefined();

    const sectionQuotes = googlePricingProvider.validate(
      mockModelsDevCatalog,
      mockGoogleSectionOfficial,
      observedAt,
    );
    expect(sectionQuotes.get('gemini-4-neon')).toMatchObject({
      model: 'gemini-4-neon',
      provider: 'Google',
      perMillion: { input: '3', output: '15', cacheRead: '0.15', reasoning: '15' },
      confirmedFrom: Date.parse('2026-12-06T00:00:00Z'),
    });
    expect(sectionQuotes.get('gemini-4-neon')?.cacheWriteTtl).toBeUndefined();
    expect(sectionQuotes.get('gemini-4-carbon')?.perMillion).toEqual({
      input: '4',
      output: '20',
      cacheRead: '0.2',
      reasoning: '20',
    });

    const summaryQuotes = googlePricingProvider.validate(
      mockModelsDevCatalog,
      mockGoogleSummaryOfficial,
      observedAt,
    );
    expect(summaryQuotes.get('gemini-4-hydrogen')?.perMillion).toEqual({
      input: '1.5',
      output: '7.5',
      cacheRead: '0.075',
      reasoning: '7.5',
    });
    expect(summaryQuotes.get('gemini-4-neon')?.perMillion).toEqual({
      input: '3',
      output: '15',
      cacheRead: '0.15',
      reasoning: '15',
    });
  });

  it('validates Anthropic models with 5m and 1h cacheWriteTtl tiers', () => {
    expect(anthropicPricingProvider.match('claude-opus-5-5')).toEqual({ model: 'claude-opus-5-5', exact: true });
    expect(anthropicPricingProvider.match('anthropic/claude-sonnet-5-5-high')).toEqual({
      model: 'claude-sonnet-5-5',
      exact: false,
    });

    const quotes = anthropicPricingProvider.validate(mockModelsDevCatalog, mockAnthropicOfficial, observedAt);
    expect(quotes.get('claude-opus-5-5')).toMatchObject({
      model: 'claude-opus-5-5',
      provider: 'Anthropic',
      perMillion: { input: '4', output: '20', cacheRead: '0.2', reasoning: '20' },
      cacheWriteTtl: { '5m': '5', '1h': '8' },
    });
    expect(quotes.get('claude-sonnet-5-5')?.cacheWriteTtl).toEqual({ '5m': '2.5', '1h': '4' });

    const badCacheWrite = {
      anthropic: {
        models: {
          'claude-opus-5-5': { cost: { input: 4, output: 20, cache_read: 0.2, cache_write: 6 } },
        },
      },
    };
    expect(() => anthropicPricingProvider.validate(badCacheWrite, mockAnthropicOfficial, observedAt))
      .toThrow('PRICING_SOURCE_DISAGREEMENT');
  });

  it('validates DeepSeek models from both row-per-model and transposed tables', () => {
    expect(deepseekPricingProvider.match('deepseek-flash')).toEqual({ model: 'deepseek-flash', exact: true });
    expect(deepseekPricingProvider.match('deepseek/deepseek-chat')).toEqual({
      model: 'deepseek-chat',
      exact: false,
    });

    const rowQuotes = deepseekPricingProvider.validate(mockModelsDevCatalog, mockDeepSeekRowOfficial, observedAt);
    expect(rowQuotes.get('deepseek-flash')).toMatchObject({
      model: 'deepseek-flash',
      provider: 'DeepSeek',
      perMillion: { input: '0.15', output: '0.6', cacheRead: '0.003', reasoning: '0.6' },
    });
    expect(rowQuotes.get('deepseek-flash')?.cacheWriteTtl).toBeUndefined();

    const transposedQuotes = deepseekPricingProvider.validate(
      mockModelsDevCatalog,
      mockDeepSeekTransposedOfficial,
      observedAt,
    );
    expect(transposedQuotes.get('deepseek-chat')?.perMillion).toEqual({
      input: '0.27',
      output: '1.1',
      cacheRead: '0.07',
      reasoning: '1.1',
    });
    expect(transposedQuotes.get('deepseek-flash')?.perMillion).toEqual({
      input: '0.15',
      output: '0.6',
      cacheRead: '0.003',
      reasoning: '0.6',
    });
  });

  it('discovers and publishes gpt-6.3-astra without cacheWriteTtl and isolates failing providers', async () => {
    const f = createFixture(['kimi-k3.1-pro', 'gpt-6.3-astra', 'gemini-4-neon']);
    await withPricingWriter(f.root, () =>
      publishPricingRules({ ...f, rules: emptyRules(), approval, algorithm: fakeAlgorithm, now }),
    );

    const fetcher = vi.fn(async (url: URL | RequestInfo) => {
      const target = String(url);
      if (target === modelsDevUrl) {
        return new Response(JSON.stringify(mockModelsDevCatalog));
      }
      if (target.includes('kimi.ai')) {
        return new Response(null, { status: 429 });
      }
      if (target.includes('openai.com')) {
        return new Response(mockOpenAiOfficial);
      }
      if (target.includes('aistudio.google.com')) {
        return new Response(mockGoogleSectionOfficial);
      }
      return new Response(null, { status: 404 });
    });

    const discovered = await withPricingWriter(f.root, () =>
      runPricingDiscovery({ ...f, algorithm: fakeAlgorithm, fetcher, now }),
    );
    expect(discovered).toEqual({ status: 'discovered', candidates: 2 });

    // models.dev fetched only once even though 3 providers matched missing models
    const modelsDevCalls = fetcher.mock.calls.filter(([url]) => String(url) === modelsDevUrl);
    expect(modelsDevCalls).toHaveLength(1);

    const report = readPricingDiscovery(f.root)!;
    expect(report.error).toBeUndefined();
    expect(report.candidates.map(candidate => candidate.rate.model)).toEqual([
      'gpt-6.3-astra',
      'gemini-4-neon',
    ]);

    const gptCandidate = report.candidates.find(candidate => candidate.rate.model === 'gpt-6.3-astra')!;
    expect(gptCandidate.exact).toBe(true);
    expect(gptCandidate.rate.cacheWriteTtl).toBeUndefined();

    await withPricingWriter(f.root, () =>
      approvePricingCandidate(f.root, gptCandidate.id, gptCandidate.verifiedFrom!, 'test'),
    );
    const published = await withPricingWriter(f.root, () =>
      runPricingDiscovery({ ...f, algorithm: fakeAlgorithm, fetcher, now }),
    );
    expect(published).toMatchObject({ status: 'published', impact: { filled: 1, otherChanges: 0 } });

    const active = readPricingRuntime(f.root, f.source)!;
    // 100k input ($1.00) + 20k output ($1.00) + 50k cacheRead ($0.05) = $2.05
    expect(readManagedBillingCheckpoint(active.input, 'all')).toMatchObject({
      estimatedCostUsd: '2.05',
      estimatedTokens: 170_000,
    });

    vi.stubEnv('INCEPT_BILLING_PRICING_ROOT', f.root);
    const visible = await readPublishedBilling('all', f.source);
    const gptRow = visible.breakdown?.models.find(row => row.model === 'gpt-6.3-astra');
    expect(gptRow).toMatchObject({
      estimatedCostUsd: '2.05',
      unitPricing: {
        inputPerMillion: 10,
        outputPerMillion: 50,
        cacheReadPerMillion: 1,
        basis: 'published',
      },
    });
  });

  it('preserves source-unavailable backoff when every attempted provider fails', async () => {
    const f = createFixture(['gpt-6.3-astra', 'gemini-4-neon']);
    await withPricingWriter(f.root, () =>
      publishPricingRules({ ...f, rules: emptyRules(), approval, algorithm: fakeAlgorithm, now }),
    );

    const failingFetcher = vi.fn(async (url: URL | RequestInfo) => {
      if (String(url) === modelsDevUrl) {
        return new Response(JSON.stringify(mockModelsDevCatalog));
      }
      return new Response(null, { status: 429 });
    });

    const result = await withPricingWriter(f.root, () =>
      runPricingDiscovery({ ...f, algorithm: fakeAlgorithm, fetcher: failingFetcher, now }),
    );
    expect(result).toEqual({ status: 'source-unavailable', error: 'PRICING_UPSTREAM_429' });
    expect(readPricingDiscovery(f.root)).toMatchObject({
      error: 'PRICING_UPSTREAM_429',
      failureCount: 1,
    });
  });

  it('parses real-world OpenAI markdown, Google Markdoc, Anthropic two-row thead, and DeepSeek rowSpan tables', () => {
    const liveCatalog = {
      openai: {
        models: {
          'gpt-6.3-astra': { name: 'GPT-6.3 Astra', cost: { input: 8, output: 40, cache_read: 0.4, cache_write: 10 } },
          'gpt-6.3-astra-healthcare': { cost: { input: 8, output: 40, cache_read: 0.4 } },
        },
      },
      google: {
        models: {
          'gemini-4-carbon': { name: 'Gemini 4 Carbon', cost: { input: 4, output: 20, cache_read: 0.2 } },
          'gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', cost: { input: 1.5, output: 7.5, cache_read: 0.075 } },
        },
      },
      anthropic: {
        models: {
          'claude-fable-5-2': { name: 'Claude Fable 5.2', cost: { input: 8, output: 40, cache_read: 0.2, cache_write: 10 } },
          'claude-haiku-5-5': { name: 'Claude Haiku 5.5', cost: { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125 } },
        },
      },
      deepseek: {
        models: {
          'deepseek-flash': { cost: { input: 0.15, output: 0.6, cache_read: 0.003 } },
          'deepseek-v4-pro': { cost: { input: 0.66, output: 1.98, cache_read: 0.022 } },
        },
      },
    };

    const liveOpenAiMd = `
### Standard pricing data
| Model | Short context input | Short context output | Short context cached input | Short context 30m write |
| --- | --- | --- | --- | --- |
| gpt-6.3-astra | $8.00 | $40.00 | $0.40 | $10.00 |

### Fast pricing data
| Model | Short context input | Short context output | Short context cached input |
| --- | --- | --- | --- |
| gpt-6.3-astra | $16.00 | $80.00 | $0.80 |

### Ultrafast pricing data
| Model | Short context input | Short context output | Short context cached input |
| --- | --- | --- | --- |
| gpt-6.3-astra | $24.00 | $120.00 | $1.20 |

### Grouped Pricing Table data
| Category | Model | Input | Output | Cached input |
| --- | --- | --- | --- | --- |
| Healthcare | gpt-6.3-astra-healthcare (short context) | $16.00 | $80.00 | $0.80 |
`;
    const oaiQuotes = openaiPricingProvider.validate(liveCatalog, liveOpenAiMd, observedAt);
    expect(oaiQuotes.get('gpt-6.3-astra')?.perMillion).toEqual({
      input: '8',
      output: '40',
      cacheRead: '0.4',
      reasoning: '40',
    });

    const liveGoogleMarkdoc = `
## Gemini 4 Carbon  {% id="gemini-4-carbon" %}
{% tabs %}
  {% tab title="Standard" %}
  {% table %}
  * Feature
  * Free Tier
  * Paid Tier, per 1M tokens in USD

  ---

  * Input price
  * Not available
  * $4.00

  ---

  * Output price (including thinking tokens)
  * Not available
  * $20.00

  ---

  * Context caching price
  * Not available
  * $0.20
  Implicit caching only (explicit caching is not supported).
  {% /table %}
  {% /tab %}
  {% tab title="Contributor" %}
  {% table %}
  * Feature
  * Free Tier
  * Paid Tier, per 1M tokens in USD

  ---

  * Input price
  * Not available
  * $2.00

  ---

  * Output price
  * Not available
  * $10.00

  ---

  * Context caching price
  * Not available
  * $0.10
  {% /table %}
  {% /tab %}
{% /tabs %}
`;
    const googleQuotes = googlePricingProvider.validate(liveCatalog, liveGoogleMarkdoc, observedAt);
    expect(googleQuotes.get('gemini-4-carbon')?.perMillion).toEqual({
      input: '4',
      output: '20',
      cacheRead: '0.2',
      reasoning: '20',
    });

    const liveAnthropicHtml = `
<table>
  <tr><th>Model</th><th colspan="2">Base tokens</th><th colspan="3">Prompt caching</th></tr>
  <tr><th>Name</th><th>Input</th><th>Output</th><th>5m writes</th><th>1h writes</th><th>Hits and refreshes</th></tr>
  <tr>
    <td><a href="#">Claude Fable 5.2</a> For demanding reasoning and long-horizon agentic work</td>
    <td>$8 / MTok</td><td>$40 / MTok</td><td>$10 / MTok</td><td>$16 / MTok</td><td>$0.20 / MTok</td>
  </tr>
  <tr>
    <td><a href="#">Claude Haiku 5.5</a> For high-volume tasks</td>
    <td>$0.10 / MTok for prompts up to 100,000 tokens</td><td>$0.50 / MTok</td><td>$0.125 / MTok</td><td>$0.20 / MTok</td><td>$0.01 / MTok</td>
  </tr>
</table>
`;
    const anthropicQuotes = anthropicPricingProvider.validate(liveCatalog, liveAnthropicHtml, observedAt);
    expect(anthropicQuotes.get('claude-fable-5-2')).toMatchObject({
      perMillion: { input: '8', output: '40', cacheRead: '0.2', reasoning: '40' },
      cacheWriteTtl: { '5m': '10', '1h': '16' },
    });
    expect(anthropicQuotes.get('claude-haiku-5-5')).toMatchObject({
      perMillion: { input: '0.1', output: '0.5', cacheRead: '0.01', reasoning: '0.5' },
      cacheWriteTtl: { '5m': '0.125', '1h': '0.2' },
    });

    const liveDeepSeekHtml = `
<table>
  <tr><th>MODEL</th><th>deepseek-flash (1)</th><th>deepseek-v4-pro</th></tr>
  <tr><td>MODEL VERSION</td><td>DeepSeek-V4.1-Flash-1017</td><td>DeepSeek-V4-Pro-0813</td></tr>
  <tr><td rowspan="6">PRICING (2)</td><td rowspan="2">1M INPUT TOKENS (CACHE HIT)</td><td>OFF-PEAK</td><td>$0.003</td><td>$0.022</td></tr>
  <tr><td>PEAK</td><td>$0.006</td><td>$0.044</td></tr>
  <tr><td rowspan="2">1M INPUT TOKENS (CACHE MISS)</td><td>OFF-PEAK</td><td>$0.15</td><td>$0.66</td></tr>
  <tr><td>PEAK</td><td>$0.3</td><td>$1.32</td></tr>
  <tr><td rowspan="2">1M OUTPUT TOKENS</td><td>OFF-PEAK</td><td>$0.6</td><td>$1.98</td></tr>
  <tr><td>PEAK</td><td>$1.2</td><td>$3.96</td></tr>
</table>
`;
    expect(deepseekPricingProvider.match('deepseek-v4-pro-0813')).toEqual({
      model: 'deepseek-v4-pro',
      exact: false,
    });
    const deepseekQuotes = deepseekPricingProvider.validate(liveCatalog, liveDeepSeekHtml, observedAt);
    expect(deepseekQuotes.get('deepseek-v4-pro')?.perMillion).toEqual({
      input: '0.66',
      output: '1.98',
      cacheRead: '0.022',
      reasoning: '1.98',
    });
  });
});
