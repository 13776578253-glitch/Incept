import { getCurrentViewer, hasSameOrigin } from '@/server/auth';
import {
  createQuotaReset,
  QuotaResetValidationError,
  readQuotaResets,
} from '@/server/operations/quota-resets';

export const runtime = 'nodejs';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', Vary: 'Cookie' };

export async function GET() {
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE_HEADERS });
  }

  try {
    const store = await readQuotaResets();
    return Response.json(store, { headers: NO_STORE_HEADERS });
  } catch {
    return Response.json({ error: 'QUOTA_RESETS_UNAVAILABLE' }, { status: 503, headers: NO_STORE_HEADERS });
  }
}

export async function POST(request: Request) {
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

  try {
    const result = await createQuotaReset(body);
    return Response.json(result, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof QuotaResetValidationError) {
      return Response.json({ error: error.code }, { status: error.status, headers: NO_STORE_HEADERS });
    }
    return Response.json({ error: 'QUOTA_RESET_WRITE_FAILED' }, { status: 503, headers: NO_STORE_HEADERS });
  }
}
