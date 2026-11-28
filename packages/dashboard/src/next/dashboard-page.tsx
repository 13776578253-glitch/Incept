import 'server-only';

import { readDashboardSnapshot } from '../adapters';
import { emptyDashboard } from '../domain';
import { TokenDashboardFeature } from '../react';
import { publicDashboardWithBilling } from './public-dashboard';
import { dashboardUsageRepresentation } from './usage-validator';

export async function TokenDashboardPage({ canImport = false, canViewDetails = canImport }: { canImport?: boolean; canViewDetails?: boolean } = {}) {
  const history = await readDashboardSnapshot('30d', { waitForFresh: false });

  const original = history ?? emptyDashboard();
  const mode=process.env.INCEPT_SYNC_READ_MODE==='v2'?'v2':process.env.INCEPT_SYNC_READ_MODE==='shadow'?'shadow':'v1';
  const data=canImport&&process.env.INCEPT_SYNC_REMOTE_ENABLED==='1'?{...original,sync:{remote:true,readMode:mode as 'v1'|'shadow'|'v2',intervalMs:Math.max(300000,Math.min(600000,Number(process.env.INCEPT_SYNC_POLL_MS??300000)))}}:original;
  const projection = canImport ? undefined : await publicDashboardWithBilling(data, canViewDetails);
  const visibleData = projection?.data ?? data;
  const initialValidator = history && !canImport
    ? dashboardUsageRepresentation(visibleData, canViewDetails, projection?.pricingGeneration).validator
    : undefined;
  const billingPreviewEnabled = canImport && process.env.INCEPT_BILLING_READ_MODE === 'owner'
    && process.env.INCEPT_BILLING_UI_MODE === 'owner';
  return <TokenDashboardFeature key={canImport ? 'owner' : canViewDetails ? 'pro' : 'public'}
    data={visibleData} canImport={canImport} canViewDetails={canViewDetails}
    initialStatus={history ? 'live' : 'empty'} initialValidator={initialValidator}
    billingPreviewEnabled={billingPreviewEnabled}
    pricingMaintenanceEnabled={billingPreviewEnabled && !!process.env.INCEPT_BILLING_PRICING_ROOT} />;
}
