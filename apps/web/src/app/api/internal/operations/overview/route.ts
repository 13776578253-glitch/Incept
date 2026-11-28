import { getCurrentViewer } from '@/server/auth';
import { collectOpsOverview } from '@/server/operations/overview';

export const runtime = 'nodejs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', Vary: 'Cookie' };

export async function GET() {
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  try {
    const overview = await collectOpsOverview();
    return Response.json(overview, { headers: NO_STORE_HEADERS });
  } catch {
    return Response.json({ error: 'OPERATIONS_OVERVIEW_UNAVAILABLE' }, { status: 503, headers: NO_STORE_HEADERS });
  }
}
