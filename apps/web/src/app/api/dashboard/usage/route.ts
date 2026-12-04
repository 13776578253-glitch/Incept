import { dashboardUsageGet } from '@incept/dashboard/next';
import { trustedDashboardEnabled } from '@incept/dashboard/adapters';
import { getCurrentViewer } from '@/server/auth';
import { traceNavigation } from '@/server/navigation-timing';
import { syncExecutor } from '@/server/sync/next';
import { syncUsageGet } from '@/server/sync/usage';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const syncEnabled = process.env.INCEPT_SYNC_ENABLED === '1';
  // Always wire the read-only projection executor in trusted V2 mode (including emergency write-stop).
  if (trustedDashboardEnabled()) {
    syncExecutor();
  }
  const viewer = await getCurrentViewer();
  const useSyncOwnerRoute = viewer.role === 'owner'
    && syncEnabled
    && (process.env.INCEPT_SYNC_REMOTE_ENABLED === '1' || process.env.INCEPT_SYNC_READ_MODE === 'v2');

  const response = useSyncOwnerRoute
    ? await traceNavigation('dashboard_sync_snapshot', () => syncUsageGet(request, viewer.sessionId, syncExecutor()))
    : await traceNavigation('dashboard_usage_snapshot', () =>
        dashboardUsageGet(request, viewer.role === 'owner' ? viewer.sessionId : undefined, viewer.role !== 'guest'),
      );
  response.headers.set('X-Incept-Dashboard-Role', viewer.role);
  return response;
}
