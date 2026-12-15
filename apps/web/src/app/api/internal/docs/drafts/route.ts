import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { writeSecurityAudit } from '@incept/db/owner';
import { getCurrentViewer, hasSameOrigin } from '@/server/auth';
import {
  discardAllPendingDocsDrafts,
  listPendingDocsDrafts,
} from '@/server/settings/docs-drafts';

export async function GET(): Promise<Response> {
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return NextResponse.json({ error: 'Owner authentication required' }, { status: 401 });
  }

  const drafts = listPendingDocsDrafts();
  return NextResponse.json({ ok: true, drafts });
}

export async function DELETE(request: Request): Promise<Response> {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return NextResponse.json({ error: 'Owner authentication required' }, { status: 401 });
  }

  const discardedCount = discardAllPendingDocsDrafts();
  await writeSecurityAudit(
    'docs.draft.discard_all',
    'success',
    String(discardedCount),
    viewer.sessionId,
  );

  revalidatePath('/zh/settings');
  revalidatePath('/en/settings');

  return NextResponse.json({ ok: true, discardedCount });
}
