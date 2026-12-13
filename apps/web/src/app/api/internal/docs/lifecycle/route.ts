import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import {
  archiveDocsArticleLocale,
  deleteDocsArticleLocale,
  restoreDocsArticleLocale,
} from '@incept/db/docs';
import { writeSecurityAudit } from '@incept/db/owner';
import { getCurrentViewer, hasSameOrigin } from '@/server/auth';

type LifecycleAction = 'archive' | 'restore' | 'delete';

type LifecyclePostBody = {
  action?: unknown;
  locale?: unknown;
  slug?: unknown;
};

const VALID_ACTIONS = new Set<LifecycleAction>(['archive', 'restore', 'delete']);
const VALID_LOCALES = new Set(['zh', 'en']);

function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('No docs article locale was found');
}

export async function POST(request: Request): Promise<Response> {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  const viewer = await getCurrentViewer();
  if (viewer.role !== 'owner') {
    return NextResponse.json({ error: 'Owner authentication required' }, { status: 401 });
  }

  let body: LifecyclePostBody;
  try {
    body = (await request.json()) as LifecyclePostBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const { action, locale, slug } = body;
  const trimmedSlug = typeof slug === 'string' ? slug.trim() : '';
  if (
    typeof action !== 'string' ||
    !VALID_ACTIONS.has(action as LifecycleAction) ||
    typeof locale !== 'string' ||
    !VALID_LOCALES.has(locale) ||
    trimmedSlug.length === 0 ||
    trimmedSlug.length > 200
  ) {
    return NextResponse.json({ error: 'Invalid docs lifecycle payload' }, { status: 400 });
  }

  const typedAction = action as LifecycleAction;
  const typedLocale = locale as 'zh' | 'en';

  try {
    const result =
      typedAction === 'archive'
        ? await archiveDocsArticleLocale({ locale: typedLocale, slug: trimmedSlug })
        : typedAction === 'restore'
          ? await restoreDocsArticleLocale({ locale: typedLocale, slug: trimmedSlug })
          : await deleteDocsArticleLocale({ locale: typedLocale, slug: trimmedSlug });

    await writeSecurityAudit(
      `docs.${typedAction}`,
      'success',
      `${typedLocale}/${trimmedSlug}`,
      viewer.sessionId,
    );

    revalidatePath('/zh/docs', 'layout');
    revalidatePath('/en/docs', 'layout');
    revalidatePath('/zh/notes', 'layout');
    revalidatePath('/en/notes', 'layout');
    revalidatePath('/zh/settings');
    revalidatePath('/en/settings');

    return NextResponse.json({ ok: true, action: typedAction, result });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json({ error: 'Docs article not found' }, { status: 404 });
    }
    throw error;
  }
}
