import 'server-only';

import { readPublishedBilling } from '../adapters/runtime/billing-publication';
import { publicDashboardSummary, type TokenDashboardData } from '../domain';
import { reconcileDashboardWithBilling } from '../react/reconcile-billing-models';

/** Apply the approved release before the public allowlist, never expose the Billing breakdown. */
export async function publicDashboardWithBilling(
  data: TokenDashboardData,
  canViewDetails = false,
): Promise<{ data: TokenDashboardData; pricingGeneration?: number }> {
  if (process.env.INCEPT_BILLING_READ_MODE !== 'owner') {
    return { data: publicDashboardSummary(data, canViewDetails) };
  }
  try {
    const billing = await readPublishedBilling(
      data.range ?? '30d',
      process.env.INCEPT_SYNC_DATABASE_FILE ?? '',
      process.env.INCEPT_BILLING_PUBLICATION_FILE ?? '',
    );
    const reconciled = reconcileDashboardWithBilling(data, { status: 'ready', data: billing });
    return {
      data: publicDashboardSummary(reconciled.data, canViewDetails),
      pricingGeneration: billing.pricingGeneration,
    };
  } catch {
    // Pricing is an enhancement to the public usage snapshot; never take the page down with it.
    return { data: publicDashboardSummary(data, canViewDetails) };
  }
}
