import { performanceWindow, readPerformanceSnapshot, startLocalPerformanceCollection } from '@incept/dashboard/performance';
import { JobError, requireSyncOwner } from '@incept/db/agent';
import { getCurrentViewer } from '@/server/auth';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };

export async function GET(request: Request) {
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return Response.json({ error: 'Owner access required.' }, { status: 403, headers });
  }
  const query = new URL(request.url).searchParams;
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  if (!performanceWindow(from, to)) {
    return Response.json({ error: 'Invalid performance range.' }, { status: 400, headers });
  }

  try {
    const ownerAccountId = await requireSyncOwner(viewer.sessionId);
    const collecting = startLocalPerformanceCollection(ownerAccountId);
    return Response.json({ ...readPerformanceSnapshot(from, to, ownerAccountId), collecting }, { headers });
  } catch (error) {
    if (error instanceof JobError) {
      return Response.json({ error: 'Owner access required.' }, { status: error.status, headers });
    }
    console.error(JSON.stringify({ event: 'performance_query_failed' }));
    return Response.json({ error: 'Unable to load performance data.' }, { status: 503, headers });
  }
}
