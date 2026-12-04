import { homedir } from 'node:os';
import { requireSyncOwner } from '@incept/db/agent';
import { overlayDeviceReportedUsage, readDashboardSnapshot, trustedDashboardEnabled } from '@incept/dashboard/adapters';
import { usageRanges, type TokenDashboardData, type UsageRange } from '@incept/dashboard/domain';
import { attachPublishedBilling } from '@incept/dashboard/usage';
import type { SyncExecutor } from '@incept/dashboard/sync';

class SnapshotUpdatingError extends Error {
  constructor(
    readonly targetRevision: number,
    readonly publishedRevision: number,
    readonly retryAfterSeconds = 3,
  ) {
    super('SNAPSHOT_UPDATING');
  }
}

export async function syncUsageGet(
  request: Request,
  sessionId: string,
  executor: SyncExecutor,
) {
  await requireSyncOwner(sessionId);
  const params = new URL(request.url).searchParams;
  const range = params.get('range') ?? '30d';
  const minimum = Number(params.get('minRevision') ?? 0);

  if (!usageRanges.includes(range as UsageRange) || !Number.isSafeInteger(minimum) || minimum < 0) {
    return Response.json({ error: 'INVALID_SYNC_READ' }, { status: 400 });
  }

  const waitForFresh = minimum > 0 && params.get('wait') !== '0';
  const metadata = {
    remote: process.env.INCEPT_SYNC_REMOTE_ENABLED === '1',
    intervalMs: Math.max(300_000, Math.min(600_000, Number(process.env.INCEPT_SYNC_POLL_MS ?? 300_000))),
  };

  const loadV2 = async (): Promise<TokenDashboardData> => {
    if (trustedDashboardEnabled()) {
      const snapshot = await readDashboardSnapshot(range as UsageRange, { waitForFresh });
      if (!snapshot) throw new Error('REVISION_NOT_VISIBLE');
      const publishedRevision = snapshot.sync?.dataRevision ?? 0;
      if (publishedRevision < minimum) {
        throw new SnapshotUpdatingError(minimum, publishedRevision, 3);
      }
      return snapshot;
    }
    const projected = await executor.execute<TokenDashboardData>({
      op: 'projection',
      range: range as UsageRange,
      home: process.env.INCEPT_DASHBOARD_HOME ?? homedir(),
      minimumRevision: minimum,
      actor: { role: 'owner', subject: 'owner', reason: 'Controlled sync projection' },
    });
    return overlayDeviceReportedUsage(projected);
  };

  try {
    const raw = await loadV2();
    const attached = await attachPublishedBilling(raw);
    return Response.json(
      { ...attached.data, sync: { ...metadata, ...attached.data.sync } },
      { headers: { 'Cache-Control': 'no-store', Vary: 'Cookie' } },
    );
  } catch (error) {
    if (error instanceof SnapshotUpdatingError) {
      return Response.json(
        {
          error: 'SNAPSHOT_UPDATING',
          targetRevision: error.targetRevision,
          publishedRevision: error.publishedRevision,
          retryAfterSeconds: error.retryAfterSeconds,
        },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(error.retryAfterSeconds) } },
      );
    }
    return Response.json(
      { error: 'SYNC_PROJECTION_UNAVAILABLE' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' } },
    );
  }
}
