import 'server-only';
import {
  SyncExecutor,
  SyncTransportError,
  importStorePath,
  readRpcSecret,
  readSyncRuntimeConfig,
} from '@incept/dashboard/sync';
import { finishSecurityAudit, requireRecentOwnerSession, writeSecurityAudit } from '@incept/db/owner';
import { configureTrustedDashboardExecutor, trustedDashboardEnabled } from '@incept/dashboard/adapters';
import { scheduleManagedRefresh } from '@incept/dashboard/adapters/billing';
import { getCurrentViewer } from '../auth/viewer';
import { hasSameOrigin } from '../auth/request-origin';
import { createSyncHandler } from './controller';
import { DeviceRequestLimiter, PreAuthRequestLimiter, response } from './http';
import { RemoteSync } from './remote';

const limiter = new DeviceRequestLimiter();
const preAuthLimiter = new PreAuthRequestLimiter();

declare global {
  var __inceptSyncExecutor: { path: string; readOnly: boolean; executor: SyncExecutor } | undefined;
  var __inceptRemoteSync: RemoteSync | undefined;
}

export function syncExecutor(): SyncExecutor {
  const legacyPath = importStorePath(process.env.INCEPT_DASHBOARD_HOME);
  const config = readSyncRuntimeConfig(process.env, legacyPath);
  const readOnly = !config.enabled;

  if (globalThis.__inceptSyncExecutor && globalThis.__inceptSyncExecutor.path !== config.databaseFile) {
    throw new SyncTransportError('SYNC_CONFIG_CHANGED');
  }

  // If transitioning between write-stop (readOnly) and active write mode in-process, recreate executor cleanly.
  if (globalThis.__inceptSyncExecutor && globalThis.__inceptSyncExecutor.readOnly !== readOnly) {
    void globalThis.__inceptSyncExecutor.executor.close();
    globalThis.__inceptSyncExecutor = undefined;
  }

  if (!globalThis.__inceptSyncExecutor) {
    const executor = new SyncExecutor(config.databaseFile, {
      legacyPath: config.trusted ? undefined : legacyPath,
      trusted: config.trusted,
      readOnly,
      policy: config.policy,
      maxQueue: config.maxQueue,
      timeoutMs: config.timeoutMs,
    });
    globalThis.__inceptSyncExecutor = { path: config.databaseFile, readOnly, executor };

    if (config.trusted && !readOnly) {
      executor.onCommitted(() => {
        scheduleManagedRefresh(config.databaseFile, config.billingPublicationFile, 1500);
      });
    }
  }

  if (trustedDashboardEnabled()) {
    configureTrustedDashboardExecutor(globalThis.__inceptSyncExecutor.executor);
  }
  return globalThis.__inceptSyncExecutor.executor;
}

export async function handleSyncRequest(request: Request): Promise<Response> {
  if (process.env.INCEPT_SYNC_ENABLED !== '1') {
    return response({ error: 'SYNC_DISABLED' }, 404);
  }

  let auditId: string | undefined;
  try {
    const owner = async (req: Request, mutating: boolean) => {
      if (mutating && !hasSameOrigin(req)) {
        throw new SyncTransportError('FORBIDDEN', 403, 0);
      }
      const viewer = await getCurrentViewer();
      if (viewer.role !== 'owner') {
        throw new SyncTransportError('FORBIDDEN', 403, 0);
      }
      if (mutating) {
        await requireRecentOwnerSession(viewer.sessionId);
        auditId = (await writeSecurityAudit('sync.owner.manage', 'started', undefined, viewer.sessionId)).id;
      }
      return { sessionId: viewer.sessionId, ownerId: 'owner' };
    };

    const handler = createSyncHandler({
      enabled: () => true,
      executor: syncExecutor(),
      limiter,
      preAuth: preAuthLimiter,
      owner,
      remote: remoteSync(),
    });
    const result = await handler(request);
    if (auditId) {
      await finishSecurityAudit(auditId, result.ok ? 'success' : 'failure').catch(() => {});
    }
    return result;
  } catch (error) {
    if (auditId) {
      await finishSecurityAudit(auditId, 'failure').catch(() => {});
    }
    // Keep the client error generic, but record why so 503s are diagnosable.
    const name = error instanceof Error ? error.name : 'unknown';
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    console.error(JSON.stringify({ event: 'sync_request_failed', name, message }));
    return response({ error: 'BACKEND_UNAVAILABLE' }, 503, undefined, 2);
  }
}

export function remoteSync(): RemoteSync | undefined {
  if (process.env.INCEPT_SYNC_REMOTE_ENABLED !== '1') return undefined;
  if (!globalThis.__inceptRemoteSync) {
    const config = readSyncRuntimeConfig(process.env, importStorePath(process.env.INCEPT_DASHBOARD_HOME));
    globalThis.__inceptRemoteSync = new RemoteSync({
      executor: syncExecutor(),
      secret: readRpcSecret(),
      gatewayBase: config.gatewayInternalUrl,
      readMode: () => process.env.INCEPT_SYNC_READ_MODE ?? 'v1',
      pollMs: config.pollMs,
      owner: async (req, mutating) => {
        if (mutating && !hasSameOrigin(req)) {
          throw new SyncTransportError('FORBIDDEN', 403);
        }
        const viewer = await getCurrentViewer();
        if (viewer.role !== 'owner') {
          throw new SyncTransportError('FORBIDDEN', 403);
        }
        if (mutating) {
          await writeSecurityAudit('sync.remote.owner.manage', 'started', undefined, viewer.sessionId);
        }
        return { sessionId: viewer.sessionId, ownerId: 'owner' };
      },
    });
  }
  return globalThis.__inceptRemoteSync;
}
