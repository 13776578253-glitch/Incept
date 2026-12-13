import { NextResponse } from 'next/server';
import { getCurrentViewer } from '@/server/auth';
import { listPendingDocsDrafts } from '@/server/settings/docs-drafts';

export async function GET(): Promise<Response> {
  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return NextResponse.json({ error: 'Owner authentication required' }, { status: 401 });
  }

  const drafts = listPendingDocsDrafts();
  return NextResponse.json({ ok: true, drafts });
}
