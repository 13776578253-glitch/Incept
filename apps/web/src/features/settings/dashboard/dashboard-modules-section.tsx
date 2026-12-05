'use client';

import type { DashboardWorkbenchModules } from '@incept/dashboard/react';
import { SettingsGroup, SettingsRow, Switch } from '@incept/ui';

export function DashboardModulesSection({
  isZh,
  modules,
  onUpdateModule,
}: {
  isZh: boolean;
  modules: DashboardWorkbenchModules;
  onUpdateModule: (key: keyof DashboardWorkbenchModules, checked: boolean) => void;
}) {
  return (
    <SettingsGroup title={isZh ? '工作台扩展模块' : 'Workbench modules'}>
      <SettingsRow
        id="dashboard-module-cache"
        title={isZh ? '缓存命中率' : 'Cache hit rate'}
        description={
          isZh
            ? '在近 7 天、近 30 天与全部视图中启用「缓存命中率」趋势标签页与模型缓存下钻'
            : 'Show the Cache Hit Rate trend tab and per-model cache drill-down in 7d, 30d, and All ranges'
        }
        control={
          <Switch
            checked={modules.cacheHitRate}
            onCheckedChange={(checked) => onUpdateModule('cacheHitRate', checked)}
            ariaLabel={isZh ? '启用缓存命中率模块' : 'Enable cache hit rate module'}
            stateLabel={modules.cacheHitRate ? (isZh ? '已启用' : 'On') : (isZh ? '已关闭' : 'Off')}
          />
        }
      />

      <SettingsRow
        id="dashboard-module-performance"
        title={isZh ? '性能' : 'Performance'}
        description={
          isZh
            ? '启用「性能」历史走势页，以及单日/按周的「性能视图」与底部模型表「性能」展开列'
            : 'Show the Performance history tab, single-day/weekly performance views, and the models table performance toggle'
        }
        control={
          <Switch
            checked={modules.performance}
            onCheckedChange={(checked) => onUpdateModule('performance', checked)}
            ariaLabel={isZh ? '启用性能模块' : 'Enable performance module'}
            stateLabel={modules.performance ? (isZh ? '已启用' : 'On') : (isZh ? '已关闭' : 'Off')}
          />
        }
      />

      <SettingsRow
        id="dashboard-module-cost"
        title={isZh ? '参考费用' : 'Reference cost'}
        description={
          isZh
            ? '在近 7 天、近 30 天与全部视图中启用「参考费用」趋势标签页'
            : 'Show the Reference Cost trend tab in 7d, 30d, and All ranges'
        }
        control={
          <Switch
            checked={modules.referenceCost}
            onCheckedChange={(checked) => onUpdateModule('referenceCost', checked)}
            ariaLabel={isZh ? '启用参考费用模块' : 'Enable reference cost module'}
            stateLabel={modules.referenceCost ? (isZh ? '已启用' : 'On') : (isZh ? '已关闭' : 'Off')}
          />
        }
      />
    </SettingsGroup>
  );
}
