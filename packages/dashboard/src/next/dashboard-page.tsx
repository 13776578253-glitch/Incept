import 'server-only';

import { pricingReleaseRoot } from '../adapters/runtime/billing-publication';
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
  const visibleData = canImport && process.env.INCEPT_SYNC_REMOTE_ENABLED === '1'
    ? {
        ...view.data,
        sync: {
          ...view.data.sync,
          remote: true,
          readMode: 'v2' as const,
          intervalMs: Math.max(300000, Math.min(600000, Number(process.env.INCEPT_SYNC_POLL_MS ?? 300000))),
        },
      }
    : view.data;
  const initialValidator = view.hasSnapshot && !canImport
    ? dashboardViewRepresentation(visibleData, canViewDetails, view.pricingGeneration, view.stamp).validator
    : undefined;
  const billingEnabled = canImport && !!pricingReleaseRoot();

  return (
    <TokenDashboardFeature
      key={role}
      data={visibleData}
      canImport={canImport}
      canViewDetails={canViewDetails}
      initialStatus={view.hasSnapshot ? 'live' : 'empty'}
      initialValidator={initialValidator}
      billingPreviewEnabled={billingEnabled}
      pricingMaintenanceEnabled={billingEnabled}
    />
  );
}
