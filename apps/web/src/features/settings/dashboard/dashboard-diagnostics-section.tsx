'use client';

import {
  PricingMaintenance,
  getDiagnosticsSummary,
  useDashboardDiagnosticsData,
} from '@incept/dashboard/react';
import { SettingsGroup } from '@incept/ui';
import { useMemo } from 'react';

const MAX_INLINE_UNPRICED_PREVIEW = 4;

type DashboardDiagnosticsSectionProps = {
  isZh: boolean;
  showPricingMaintenance?: boolean;
};

function OwnerPricingMaintenanceSection({ isZh }: { isZh: boolean }) {
  const { data, billing, remoteInfo } = useDashboardDiagnosticsData('30d');

  const summary = useMemo(
    () => getDiagnosticsSummary(data, billing, remoteInfo),
    [data, billing, remoteInfo],
  );

  const previewModels = summary.unpricedModels.slice(0, MAX_INLINE_UNPRICED_PREVIEW);
  const remainingCount = Math.max(0, summary.unpricedCount - previewModels.length);

  return (
    <div id="diagnostics-pricing" className="scroll-mt-20">
      <SettingsGroup
        surface="flat"
        title={isZh ? '费率维护' : 'Pricing maintenance'}
        description={
          isZh
            ? '查看缺价模型并确认官方核验的参考费率候选'
            : 'Inspect unpriced models and confirm verified reference rate candidates'
        }
        bodyClassName="pt-3"
      >
        <div className="space-y-2.5">
          {summary.unpricedCount > 0 ? (
            <p className="text-[length:var(--text-xs)] leading-relaxed text-[var(--color-text-muted)]">
              {isZh ? `当前 ${summary.unpricedCount} 个缺价模型` : `${summary.unpricedCount} unpriced ${summary.unpricedCount === 1 ? 'model' : 'models'}`}
              {previewModels.length > 0 ? (
                <>
                  <span>{isZh ? '：' : ': '}</span>
                  <span className="font-mono text-[var(--color-text)]">
                    {previewModels.join(', ')}
                  </span>
                  {remainingCount > 0 ? (
                    <span className="font-mono text-[var(--color-text-soft)]">
                      {isZh ? ` 等 +${remainingCount}` : ` +${remainingCount} more`}
                    </span>
                  ) : null}
                </>
              ) : null}
            </p>
          ) : null}

          <PricingMaintenance defaultOpen />
        </div>
      </SettingsGroup>
    </div>
  );
}

export function DashboardDiagnosticsSection({
  isZh,
  showPricingMaintenance = false,
}: DashboardDiagnosticsSectionProps) {
  if (!showPricingMaintenance) {
    return null;
  }

  return <OwnerPricingMaintenanceSection isZh={isZh} />;
}
