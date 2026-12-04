export type BillingBreakdown = Partial<Record<'peak' | 'offPeak' | 'standard', {
  totalTokens: number;
  cost: number;
  nominalCost: number;
  requests: number;
}>>;

export type TokenBreakdown = {
  missingPricing?: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  unstructuredTokens?: number;
  unstructuredRuns?: number;
  totalTokens: number;
  cost: number;
};

export type CcusageModelBreakdown = {
  billing?: BillingBreakdown;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  reasoningTokens?: number;
  unstructuredTokens?: number;
  unstructuredRuns?: number;
  totalTokens?: number;
  cost: number;
  missingPricing?: boolean;
};

export type DailyUsagePoint = TokenBreakdown & {
  date: string;
  modelsUsed: string[];
  modelBreakdowns: CcusageModelBreakdown[];
  hourlyTokens?: number[];
  hourlyMeasuredTokens?: number;
};

export type MonthlyUsagePoint = TokenBreakdown & {
  month: string;
  modelsUsed: string[];
  modelBreakdowns: CcusageModelBreakdown[];
};

export type ModelProviderFamily =
  | 'gemini'
  | 'kimi'
  | 'claude'
  | 'openai'
  | 'deepseek'
  | 'workbuddy'
  | 'xiaomi'
  | 'zhipu'
  | 'xai'
  | 'other';

export type ModelUnitPricing = {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
  cacheWriteTtlPerMillion?: { '5m': number; '1h': number };
  basis?: 'published' | 'published-base';
};

export type ModelUsageSummary = TokenBreakdown & {
  billing?: BillingBreakdown;
  modelName: string;
  displayName: string;
  canonicalModelId?: string;
  rawModels?: string[];
  providersUsed?: string[];
  provider: ModelProviderFamily;
  source: string;
  sourcesUsed?: string[];
  shareOfTokens: number;
  shareOfCost: number;
  cacheHitRate: number;
  missingPricing: boolean;
  slotStatus?: 'measured' | 'configured';
  sessionCount: number;
  activeDays: number;
  unitPricing?: ModelUnitPricing;
};

export type SourceDescriptionKey =
  | 'commandcode'
  | 'codex'
  | 'antigravity'
  | 'claudeCode'
  | 'opencode'
  | 'zcode'
  | 'geminiCli'
  | 'deepseekHarness'
  | 'kimiCode';

export type SourceUsageSummary = TokenBreakdown & {
  collectionMode?: 'native' | 'ccusage' | 'indexed' | 'imported' | 'mixed';
  sourceId: string;
  label: string;
  descriptionKey: SourceDescriptionKey;
  shareOfTokens: number;
  shareOfCost: number;
  sessionCount: number;
  modelsUsed: string[];
  status: 'active' | 'pending';
};

export type UnpricedModelSummary = {
  modelName: string;
  source: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  sessionCount: number;
};

export type CostCoverageSummary = {
  totalCost: number;
  avgDailyCost: number;
  peakDay: {
    date: string;
    cost: number;
    tokens: number;
  };
  blendedCostPerMillion: number;
  estimatedCacheSavings: number;
  pricedTokens: number;
  unpricedTokens: number;
  tokenCoverageRate: number;
  pricedModelCount: number;
  totalModelCount: number;
  modelCoverageRate: number;
  unpricedModels: UnpricedModelSummary[];
};

export type ProjectUsageSummary = TokenBreakdown & {
  projectKey: string;
  projectName: string;
  workspacePath?: string;
  sessionCount: number;
  shareOfTokens: number;
  shareOfCost: number;
  lastActivity: string;
  modelsUsed: string[];
};

export type SessionUsageItem = TokenBreakdown & {
  deviceLabel?: string;
  importBatchId?: string;
  timestampPrecision?: 'event' | 'day';
  historyIncomplete?: boolean;
  sessionKey?: string;
  sessionId: string;
  projectKey: string;
  projectName: string;
  workspacePath?: string;
  title?: string;
  source: string;
  firstActivity: string;
  lastActivity: string;
  durationMinutes: number;
  modelsUsed: string[];
  modelBreakdowns: CcusageModelBreakdown[];
};

export type TokenDashboardData = {
  sync?: {
    remote?: boolean;
    readMode: 'v1' | 'v2';
    dataRevision?: number;
    ledger?: string;
    intervalMs?: number;
    lastCommittedAt?: string;
    legacyImportedAt?: string;
  };
  collectionIssues?: string[];
  updatedAt: string;
  checkedAt?: string;
  /** Owner-only internals; the public summary allowlist never copies these. */
  importsCheckedAt?: string;
  importSignature?: string;
  revalidating?: boolean;
  range?: import('./window').UsageRange;
  dateRange: {
    from: string;
    to: string;
    activeDays: number;
    calendarDays?: number;
  };
  totals: TokenBreakdown & {
    cacheHitRate: number;
    outputToInputRatio: number;
    sessionCount: number;
    projectCount: number;
  };
  daily: DailyUsagePoint[];
  monthly: MonthlyUsagePoint[];
  models: ModelUsageSummary[];
  sources: SourceUsageSummary[];
  costs: CostCoverageSummary;
  projects: ProjectUsageSummary[];
  sessions: SessionUsageItem[];
};
