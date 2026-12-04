import 'server-only';
import { refreshDashboardSnapshot } from '../adapters';
import { usageRanges, type UsageRange } from '../domain';
import { attachPublishedBilling, dashboardViewRepresentation, loadDashboardView } from '../usage/publication';

const refreshes = new Map<string, number>();

export async function dashboardUsageGet(request: Request, ownerSessionId?: string, canViewDetails = !!ownerSessionId): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const range = query.get('range') ?? '30d';
  if (!usageRanges.includes(range as UsageRange)) {
    return Response.json({ error: 'Invalid usage range.' }, { status: 400 });
  }
  const force = query.get('refresh') === '1';
  if (!ownerSessionId) {
    if (force) return Response.json({ error: 'Owner access required.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    const view = await loadDashboardView({
      range: range as UsageRange,
      role: canViewDetails ? 'pro' : 'guest',
      waitForFresh: false,
    });
    const { body, validator } = dashboardViewRepresentation(view.data, canViewDetails, view.pricingGeneration, view.stamp);
    const headers = { 'Cache-Control': 'no-store', Vary: 'Cookie', ETag: validator };
    if (request.headers.get('if-none-match') === validator) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
  }
  if (force) {
    const now = Date.now();
    for (const [key, time] of refreshes) if (now - time >= 30_000) refreshes.delete(key);
    if (refreshes.has(ownerSessionId)) return Response.json({ error: 'Please wait before refreshing again.' }, {
      status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' },
    });
    refreshes.set(ownerSessionId, now);
  }
  try {
    const refreshed = await refreshDashboardSnapshot({ range: range as UsageRange, force });
    const attached = await attachPublishedBilling(refreshed);
    return Response.json(attached.data, {
      headers: { 'Cache-Control': 'no-store', Vary: 'Cookie' },
    });
  } catch {
    console.error(JSON.stringify({ event: 'usage_collection_failed' }));
    return Response.json({ error: 'Unable to load usage data.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
