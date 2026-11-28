import { getCurrentViewer, hasSameOrigin } from '@/server/auth';
import {
  deleteQuotaReset,
  QuotaResetValidationError,
  updateQuotaReset,
} from '@/server/operations/quota-resets';

export const runtime = 'nodejs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', Vary: 'Cookie' };

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'FORBIDDEN_ORIGIN' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'INVALID_JSON' }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const { id } = await context.params;
  try {
    const result = await updateQuotaReset(id, body);
    return Response.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof QuotaResetValidationError) {
      return Response.json({ error: error.code }, { status: error.status, headers: NO_STORE_HEADERS });
    }
    return Response.json({ error: 'QUOTA_RESET_UPDATE_FAILED' }, { status: 503, headers: NO_STORE_HEADERS });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'FORBIDDEN_ORIGIN' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const { id } = await context.params;
  try {
    const result = await deleteQuotaReset(id);
    return Response.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof QuotaResetValidationError) {
      return Response.json({ error: error.code }, { status: error.status, headers: NO_STORE_HEADERS });
    }
    return Response.json({ error: 'QUOTA_RESET_DELETE_FAILED' }, { status: 503, headers: NO_STORE_HEADERS });
  }
}
