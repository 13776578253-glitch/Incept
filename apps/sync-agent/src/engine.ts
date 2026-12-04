export {
  SyncEngine,
  workerCollector,
  resumeReviewed,
  reconcileHeads,
  reconcileHeadLag,
  resumeHeld,
  type Config,
  type Collector,
  type ScanCoverage,
  type SourceReport,
} from './sync';
export { AgentState, scopeKey, localScopeKey, migrateStateDbToC1, ensureC1MigratedInPlace, type C1MigrationSummary } from './state';
export { AgentHttp, RemoteError, validateEndpoint } from './transport';
export { storeToken, loadToken, protectDirectory, atomicJson } from './credentials';
export { RemoteLink } from './remote';
export { classifyIssues } from './issues';
export { verifyLineage, V4_BASELINE } from './verify-lineage';
export { verifyR5ImageIdentity, classifyR5Digest, R5_IMAGE } from './image-identity';
export { captureHome, buildCandidate } from '@incept/dashboard/capture';
