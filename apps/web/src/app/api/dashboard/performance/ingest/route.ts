import { createHash } from 'node:crypto';
import { AgentAuthError, authenticateAgent } from '@incept/db/agent';
import { isSyncTransportError, SyncTransportError } from '@incept/dashboard/sync';
import { ingestPerformance, isPerformanceObservation } from '@incept/dashboard/performance';
import { boundedJson, DeviceRequestLimiter, exactFields, PreAuthRequestLimiter, response } from '@/server/sync/http';

export const runtime = 'nodejs';
const limiter = new DeviceRequestLimiter(180, 60_000);
const preAuth = new PreAuthRequestLimiter();
const maxBatchSize = 200;

async function handle(request: Request) {
  try {
    if (new URL(request.url).search) throw new SyncTransportError('QUERY_NOT_ALLOWED', 400, 0);
    const client = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || request.headers.get('x-real-ip') || 'unknown';
    preAuth.check(client);
    const authorization = request.headers.get('authorization');
    const identity = await authenticateAgent(authorization);
    limiter.check(identity.deviceId);
    const devices = (process.env.INCEPT_PERFORMANCE_DEVICES ?? '').split(',').map(value => value.trim());
    if (!devices.includes(identity.deviceId)) throw new SyncTransportError('FORBIDDEN', 403, 0);

    if (request.method === 'GET') {
      return response({ enabled: true, allowedSources: identity.allowedSources, maxBatchSize });
    }
    const body = await boundedJson(request, 256 * 1024);
    exactFields(body, ['batchId', 'observations']);
    if (typeof body.batchId !== 'string' || !/^[a-f0-9]{64}$/.test(body.batchId)
      || !Array.isArray(body.observations) || body.observations.length < 1 || body.observations.length > maxBatchSize
      || !body.observations.every(isPerformanceObservation)) {
      throw new SyncTransportError('INVALID_PERFORMANCE_BATCH', 400, 0);
    }
    const expected = createHash('sha256').update(JSON.stringify(body.observations)).digest('hex');
    if (body.batchId !== expected) throw new SyncTransportError('PERFORMANCE_DIGEST_MISMATCH', 400, 0);
    const current = await authenticateAgent(authorization);
    if (current.deviceId !== identity.deviceId || current.ownerAccountId !== identity.ownerAccountId
      || current.version !== identity.version
      || body.observations.some(observation => !current.allowedSources.includes(observation.source))) {
      throw new SyncTransportError('FORBIDDEN', 403, 0);
    }
    const changed = await ingestPerformance(body.observations, identity.deviceId, identity.ownerAccountId);
    return response({ batchId: body.batchId, received: body.observations.length, changed });
  } catch (error) {
    if (isSyncTransportError(error) || error instanceof AgentAuthError) {
      return response({ error: error.status === 403 ? 'FORBIDDEN' : error.code }, error.status,
        undefined, isSyncTransportError(error) ? error.retryAfter : undefined);
    }
    return response({ error: 'BACKEND_UNAVAILABLE' }, 503, undefined, 2);
  }
}

export const GET = handle;
export const POST = handle;
