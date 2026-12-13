import type { AppLocale } from '@/i18n/config/locales';
import type { SettingsSection } from '../shared/settings-types';

export function getDashboardSettingsSection(locale: AppLocale): SettingsSection {
  if (locale === 'zh') {
    return {
      id: 'dashboard',
      label: '仪表盘',
      description: '工作台模块、图表色彩与固化模型',
      visibility: 'public',
      rows: [
        {
          id: 'diagnostics-pricing',
          label: '费率维护',
          description: '查看缺价模型并确认官方核验的参考费率候选',
          controlType: 'status',
          state: 'interactive',
          visibility: 'admin',
        },
      ],
    };
  }

  return {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Workbench modules, chart palette, and pinned models',
    visibility: 'public',
    rows: [
      {
        id: 'diagnostics-pricing',
        label: 'Pricing maintenance',
        description: 'Inspect unpriced models and confirm verified reference rate candidates',
        controlType: 'status',
        state: 'interactive',
        visibility: 'admin',
      },
    ],
  };
}
