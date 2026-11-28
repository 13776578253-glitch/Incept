import { getLocale } from 'next-intl/server';
import type { AppLocale } from '@/i18n/config/locales';
import { WorkspaceShell } from '@/components/layouts/containers/workspace-shell';
import { OperationsConsole } from '@/features/operations';
import { requireOwner } from '@/server/auth';
import { collectOpsOverview } from '@/server/operations/overview';
import { readQuotaResets } from '@/server/operations/quota-resets';

export const dynamic = 'force-dynamic';

export default async function OperationsPage() {
  await requireOwner();
  const locale = (await getLocale()) as AppLocale;
  const [overview, quotaStore] = await Promise.all([
    collectOpsOverview(),
    readQuotaResets().catch(() => ({ version: 1 as const, updatedAt: null, records: [] })),
  ]);

  return (
    <WorkspaceShell>
      <OperationsConsole
        initialOverview={overview}
        initialQuotaResets={quotaStore.records}
        locale={locale}
      />
    </WorkspaceShell>
  );
}
