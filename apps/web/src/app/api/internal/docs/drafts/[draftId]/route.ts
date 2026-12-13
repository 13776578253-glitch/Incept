import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { writeSecurityAudit } from '@incept/db/owner';
import { getCurrentViewer, hasSameOrigin } from '@/server/auth';
import { discardPendingDocsDraft, isValidDocsDraftId } from '@/server/settings/docs-drafts';

export async function DELETE(
  request: Request,
  context: {
    params: Promise<{
      draftId: string;
    }>;
  },
): Promise<Response> {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return NextResponse.json({ error: 'Owner authentication required' }, { status: 401 });
  }

  const { draftId } = await context.params;
  if (!isValidDocsDraftId(draftId)) {
    return NextResponse.json({ error: 'Invalid draft identifier' }, { status: 400 });
  }

  const discarded = discardPendingDocsDraft(draftId);
  if (!discarded) {
    return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  }

  await writeSecurityAudit('docs.draft.discard', 'success', draftId, viewer.sessionId);

  revalidatePath('/zh/settings');
  revalidatePath('/en/settings');

  return NextResponse.json({ ok: true, draftId });
}
