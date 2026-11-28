import { approvePricingCandidate, pricingReleaseRoot, readPricingDiscovery, withPricingWriter } from '@incept/dashboard/adapters/billing';
import { JobError, requireSyncOwner } from '@incept/db/agent';
import { getCurrentViewer } from '@/server/auth';
import { withSensitiveOwnerAction } from '@/server/auth/sensitive-action';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store', Vary: 'Cookie' };
const error = (code: string, status: number) => Response.json({ error: code }, { status, headers });
const enabled = () => process.env.INCEPT_BILLING_READ_MODE === 'owner' ? pricingReleaseRoot() : undefined;

export async function GET() {
  const root = enabled();
  if (!root) return error('PRICING_DISABLED', 404);
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') return error('FORBIDDEN', 403);
  try {
    await requireSyncOwner(viewer.sessionId);
    return Response.json(readPricingDiscovery(root) ?? null, { headers });
  } catch (err) {
    return err instanceof JobError ? error(err.code, err.status) : error('PRICING_UNAVAILABLE', 503);
  }
}

export const POST = withSensitiveOwnerAction('dashboard.billing.pricing.confirm', async (request: Request) => {
  const root = enabled();
  if (!root) return error('PRICING_DISABLED', 404);
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') return error('FORBIDDEN', 403);
  try {
    const owner = await requireSyncOwner(viewer.sessionId);
    const body = await request.json();
    if (!body || typeof body.id !== 'string' || typeof body.effectiveFrom !== 'number') return error('INVALID_PRICING_DECISION', 400);
    const result = await withPricingWriter(root, () => approvePricingCandidate(root, body.id, body.effectiveFrom, owner));
    return Response.json(result, { status: 202, headers });
  } catch (err) {
    if (err instanceof JobError) return error(err.code, err.status);
    if (err instanceof SyntaxError) return error('INVALID_PRICING_DECISION', 400);
    if (err instanceof Error && err.message === 'PRICING_CANDIDATE_CHANGED') return error(err.message, 409);
    if (err instanceof Error && err.message === 'INVALID_PRICING_DECISION') return error(err.message, 400);
    return error('PRICING_UNAVAILABLE', 503);
  }
});
