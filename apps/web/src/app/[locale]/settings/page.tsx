import { loadDocsSettings } from '@/server/settings/docs';
import { SettingsShell } from '@/components/layouts/containers/settings-shell';
import {
  SettingsPageContent,
  SettingsPageSidebar,
} from '@/features/settings';
import { loadSettingsSectionContributionData } from '@/mount/registry';
import { settingsSectionServerLoaders } from '@/mount/server';
import { getCurrentViewer } from '@/server/auth';
import { loadRoadmapProjects } from '@/server/roadmap/assembly';
import { getLocale } from 'next-intl/server';
import type { AppLocale } from '@/i18n/config/locales';
import { getDocumentLanguage } from '@/server/docs/reading-language';

export default async function SettingsPage() {
  const viewer = await getCurrentViewer();
  const documentLanguage = await getDocumentLanguage(await getLocale() as AppLocale);
  // 曲目与曲库管理只对 owner 渲染
  // 注册表贡献分区的 server loader 数据流：owner 门控在收集器内执行
  const settingsContributionData = await loadSettingsSectionContributionData(
    settingsSectionServerLoaders,
    viewer.role === 'owner',
  );
  const [projects, docs] = await Promise.all([
    viewer.role === 'owner' ? loadRoadmapProjects() : Promise.resolve([]),
    loadDocsSettings(),
  ]);

  const dashboardPricingMaintenanceEnabled =
    viewer.role === 'owner' && Boolean(process.env.INCEPT_BILLING_PRICING_ROOT);

  return (
    <SettingsShell sidebar={<SettingsPageSidebar viewerRole={viewer.role} />}>
      <SettingsPageContent
        viewerRole={viewer.role}
        documentLanguage={documentLanguage}
        settingsContributionData={settingsContributionData}
        projects={projects}
        docs={docs}
        dashboardPricingMaintenanceEnabled={dashboardPricingMaintenanceEnabled}
      />
    </SettingsShell>
  );
}
