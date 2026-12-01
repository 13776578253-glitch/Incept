import type { AppLocale } from '@/i18n/config/locales';
import type { SettingsSection } from '../shared/settings-types';

export function getDashboardSettingsSection(locale: AppLocale): SettingsSection {
  if (locale === 'zh') {
    return {
      id: 'dashboard',
      label: '仪表盘',
      description: '工作台模块、图表色彩与固化模型',
      visibility: 'public',
      rows: [],
    };
  }

  return {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Workbench modules, chart palette, and pinned models',
    visibility: 'public',
    rows: [],
  };
}
