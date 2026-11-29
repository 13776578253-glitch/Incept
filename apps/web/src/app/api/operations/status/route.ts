import { getCurrentViewer } from '@/server/auth';
import { readDevAutoOwnerToken } from '@/server/auth/dev-owner';
import { buildOpsStatusResponse } from '@/server/operations/status';
import type { OpsStatusView } from '@/features/operations/types';

export const runtime = 'nodejs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', Vary: 'Cookie' };
const VALID_VIEWS = new Set<OpsStatusView>(['badge', 'popover', 'full']);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawView = url.searchParams.get('view') ?? 'popover';
  if (!VALID_VIEWS.has(rawView as OpsStatusView)) {
    return Response.json({ error: 'INVALID_VIEW' }, { status: 400, headers: NO_STORE_HEADERS });
  }

  try {
    const viewer = await getCurrentViewer();
    const previewTier = url.searchParams.get('previewTier');
    // Strictly local-dev downgrade only: allows Owner to preview Pro/Guest UI without minting grants.
    const effectiveRole =
      viewer.role === 'owner' &&
      Boolean(readDevAutoOwnerToken()) &&
      (previewTier === 'pro' || previewTier === 'guest')
        ? previewTier
        : viewer.role;

    const payload = await buildOpsStatusResponse({
      role: effectiveRole,
      view: rawView as OpsStatusView,
    });
    return Response.json(payload, { headers: NO_STORE_HEADERS });
  } catch {
    return Response.json({ error: 'OPERATIONS_STATUS_UNAVAILABLE' }, { status: 503, headers: NO_STORE_HEADERS });
  }
}
