import 'server-only';

import { TokenDashboardFeature } from '../react';
import { dashboardViewRepresentation, loadDashboardView } from '../usage/publication';

export async function TokenDashboardPage({
  canImport = false,
  canViewDetails = canImport,
}: {
  canImport?: boolean;
  canViewDetails?: boolean;
} = {}) {
  const role = canImport ? 'owner' : canViewDetails ? 'pro' : 'guest';
  const view = await loadDashboardView({ range: '30d', role, waitForFresh: false });
  const mode = process.env.INCEPT_SYNC_READ_MODE === 'v2' ? 'v2' : 'v1';
  const visibleData = canImport && process.env.INCEPT_SYNC_REMOTE_ENABLED === '1'
    ? {
        ...view.data,
        sync: {
          ...view.data.sync,
          remote: true,
          readMode: mode as 'v1' | 'v2',
          intervalMs: Math.max(300000, Math.min(600000, Number(process.env.INCEPT_SYNC_POLL_MS ?? 300000))),
        },
      }
    : view.data;
  const initialValidator = view.hasSnapshot && !canImport
    ? dashboardViewRepresentation(visibleData, canViewDetails, view.pricingGeneration, view.stamp).validator
    : undefined;
  const billingPreviewEnabled = canImport
    && process.env.INCEPT_BILLING_READ_MODE === 'owner'
    && process.env.INCEPT_BILLING_UI_MODE === 'owner';

  return (
    <TokenDashboardFeature
      key={role}
      data={visibleData}
      canImport={canImport}
      canViewDetails={canViewDetails}
      initialStatus={view.hasSnapshot ? 'live' : 'empty'}
      initialValidator={initialValidator}
      billingPreviewEnabled={billingPreviewEnabled}
      pricingMaintenanceEnabled={billingPreviewEnabled && !!process.env.INCEPT_BILLING_PRICING_ROOT}
    />
  );
}
