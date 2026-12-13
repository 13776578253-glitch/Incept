'use client';

import {
  normalizeModelColorKey,
  recordKnownDashboardModels,
  resolveColorSchemeForTheme,
  useDashboardPreferences,
  useDocumentThemeMode,
  useKnownDashboardModels,
  type DashboardColorScheme,
  type DashboardThemeMode,
  type DashboardWorkbenchModules,
} from '@incept/dashboard/react';
import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '@/hooks/use-language';
import {
  SETTINGS_NAVIGATE_EVENT,
  type SettingsNavigateDetail,
} from '../shared/settings-search-index';
import { ChartPaletteSection } from './chart-palette-section';
import { DashboardDiagnosticsSection } from './dashboard-diagnostics-section';
import { DashboardModulesSection } from './dashboard-modules-section';
import {
  CHART_VAR_NAMES,
  MAX_PINNED_MODELS,
  isColorSchemeCustomized,
} from './dashboard-palette-config';
import { PinnedModelsSection } from './pinned-models-section';

const ADVANCED_ANCHOR_IDS = new Set([
  'dashboard-advanced-colors',
  'dashboard-family-colors',
  'dashboard-pinned-models',
]);

export function DashboardSettingsPanel({
  showPricingMaintenance = false,
}: {
  showPricingMaintenance?: boolean;
} = {}) {
  const { language } = useLanguage();
  const isZh = language === 'zh';
  const { preferences, updatePreferences, resetPreferences } = useDashboardPreferences();
  const activeDocumentTheme = useDocumentThemeMode();
  const [editingTheme, setEditingTheme] = useState<DashboardThemeMode>(activeDocumentTheme);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const prevDocThemeRef = useRef<DashboardThemeMode>(activeDocumentTheme);
  const knownModels = useKnownDashboardModels();
  const probeRef = useRef<HTMLDivElement>(null);
  const [resolvedChartVars, setResolvedChartVars] = useState<Record<string, string>>({});

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncHash = () => {
      const hash = window.location.hash.slice(1);
      if (ADVANCED_ANCHOR_IDS.has(hash)) {
        setAdvancedOpen(true);
      }
    };
    const handleNavigate = (event: Event) => {
      const detail = (event as CustomEvent<SettingsNavigateDetail>).detail;
      if (detail?.anchorId && ADVANCED_ANCHOR_IDS.has(detail.anchorId)) {
        setAdvancedOpen(true);
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    window.addEventListener(SETTINGS_NAVIGATE_EVENT, handleNavigate);
    return () => {
      window.removeEventListener('hashchange', syncHash);
      window.removeEventListener(SETTINGS_NAVIGATE_EVENT, handleNavigate);
    };
  }, []);

  useEffect(() => {
    if (prevDocThemeRef.current !== activeDocumentTheme) {
      prevDocThemeRef.current = activeDocumentTheme;
      setEditingTheme(activeDocumentTheme);
    }
  }, [activeDocumentTheme]);

  const activeScheme = resolveColorSchemeForTheme(preferences, editingTheme);

  const updateActiveScheme = (
    updater: (scheme: DashboardColorScheme) => DashboardColorScheme,
  ) => {
    updatePreferences((prev) => ({
      ...prev,
      [editingTheme]: updater(prev[editingTheme]),
    }));
  };

  useEffect(() => {
    if (knownModels.length > 0 || typeof fetch !== 'function') {
      return;
    }

    let cancelled = false;
    void fetch('/api/dashboard/usage?range=all')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (cancelled || !payload || !Array.isArray(payload.models)) return;
        const observed = payload.models
          .filter(
            (m: { modelName?: string; slotStatus?: string; totalTokens?: number }) =>
              typeof m?.modelName === 'string' && m.slotStatus !== 'configured',
          )
          .map((m: { modelName: string; displayName?: string; provider?: string }) => ({
            modelName: m.modelName,
            displayName: m.displayName || m.modelName,
            provider: m.provider || 'other',
          }));
        if (observed.length > 0) {
          recordKnownDashboardModels(observed);
        }
      })
      .catch(() => {
        // Offline / unauthenticated fallback stays silent
      });

    return () => {
      cancelled = true;
    };
  }, [knownModels.length]);

  useEffect(() => {
    const syncResolvedVars = () => {
      const el = probeRef.current;
      if (!el || typeof window === 'undefined') return;
      const styles = window.getComputedStyle(el);
      const next: Record<string, string> = {};
      for (const name of CHART_VAR_NAMES) {
        const val = styles.getPropertyValue(name).trim();
        if (/^#[0-9a-f]{6}$/i.test(val)) {
          next[name] = val.toLowerCase();
        }
      }
      setResolvedChartVars(next);
    };

    const rafId = typeof window !== 'undefined' ? window.requestAnimationFrame(syncResolvedVars) : 0;
    const observer =
      typeof MutationObserver !== 'undefined' && typeof document !== 'undefined'
        ? new MutationObserver(() => syncResolvedVars())
        : null;
    if (observer && typeof document !== 'undefined') {
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'data-theme-preset', 'data-accent', 'data-accent-contrast'],
      });
    }
    return () => {
      if (rafId && typeof window !== 'undefined') window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [activeScheme.paletteStyle, editingTheme]);

  const hasCustomizations =
    isColorSchemeCustomized(preferences.light) ||
    isColorSchemeCustomized(preferences.dark) ||
    preferences.pinnedModels.length > 0 ||
    preferences.modules.cacheHitRate ||
    preferences.modules.performance ||
    preferences.modules.referenceCost;

  const updateModule = (key: keyof DashboardWorkbenchModules, checked: boolean) => {
    updatePreferences((prev) => ({
      ...prev,
      modules: { ...prev.modules, [key]: checked },
    }));
  };

  const handleTogglePin = (modelName: string) => {
    const norm = normalizeModelColorKey(modelName);
    updatePreferences((prev) => {
      const exists = prev.pinnedModels.some((m) => normalizeModelColorKey(m) === norm);
      if (exists) {
        return {
          ...prev,
          pinnedModels: prev.pinnedModels.filter((m) => normalizeModelColorKey(m) !== norm),
        };
      }
      if (prev.pinnedModels.length >= MAX_PINNED_MODELS) {
        return prev;
      }
      return { ...prev, pinnedModels: [...prev.pinnedModels, modelName] };
    });
  };

  const handleAddManualModel = (trimmed: string) => {
    recordKnownDashboardModels([{ modelName: trimmed, displayName: trimmed, provider: 'other' }]);
    updatePreferences((prev) => {
      const norm = normalizeModelColorKey(trimmed);
      if (prev.pinnedModels.some((m) => normalizeModelColorKey(m) === norm)) {
        return prev;
      }
      if (prev.pinnedModels.length >= MAX_PINNED_MODELS) {
        return prev;
      }
      return { ...prev, pinnedModels: [...prev.pinnedModels, trimmed] };
    });
  };

  const editingBadgeLabel =
    editingTheme === 'dark'
      ? isZh
        ? '暗色模式配色'
        : 'Dark theme'
      : isZh
        ? '亮色模式配色'
        : 'Light theme';

  const customColorCount =
    Object.keys(preferences.light.familyColors).length +
    Object.keys(preferences.dark.familyColors).length +
    Object.keys(preferences.light.modelColors).length +
    Object.keys(preferences.dark.modelColors).length;
  const pinnedCount = preferences.pinnedModels.length;
  const advancedSummary =
    customColorCount === 0 && pinnedCount === 0
      ? isZh
        ? '默认'
        : 'Default'
      : [
          customColorCount > 0
            ? isZh
              ? `已自定义 ${customColorCount} 项`
              : `${customColorCount} custom`
            : null,
          pinnedCount > 0
            ? isZh
              ? `固化 ${pinnedCount} 个`
              : `${pinnedCount} pinned`
            : null,
        ]
          .filter(Boolean)
          .join(' · ');

  return (
    <div data-dashboard-palette={activeScheme.paletteStyle} className="space-y-8">
      {/* Hidden theme probe so color inputs reflect the edited Light/Dark theme CSS variables */}
      <div
        ref={probeRef}
        aria-hidden="true"
        className={editingTheme === 'dark' ? 'dark sr-only' : 'sr-only'}
        data-dashboard-palette={activeScheme.paletteStyle}
      />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[length:var(--text-xl)] font-semibold tracking-tight text-[var(--color-text)]">
            {isZh ? '仪表盘' : 'Dashboard'}
          </h1>
          <p className="mt-1 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
            {isZh
              ? '按需开启工作台扩展模块，并按亮暗模式独立配置图表色彩与固化模型'
              : 'Enable optional workbench modules and configure Light/Dark chart palettes and pinned models'}
          </p>
        </div>

        {hasCustomizations ? (
          <button
            type="button"
            onClick={() => resetPreferences()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]"
          >
            <RotateCcw className="size-3" strokeWidth={1.75} />
            <span>{isZh ? '恢复默认设置' : 'Reset defaults'}</span>
          </button>
        ) : null}
      </header>

      <DashboardModulesSection
        isZh={isZh}
        modules={preferences.modules}
        onUpdateModule={updateModule}
      />

      <ChartPaletteSection
        isZh={isZh}
        editingTheme={editingTheme}
        editingBadgeLabel={editingBadgeLabel}
        activeScheme={activeScheme}
        resolvedChartVars={resolvedChartVars}
        advancedOpen={advancedOpen}
        advancedSummary={advancedSummary}
        onToggleAdvanced={() => setAdvancedOpen((prev) => !prev)}
        onEditingThemeChange={setEditingTheme}
        onUpdateActiveScheme={updateActiveScheme}
        pinnedSection={
          <PinnedModelsSection
            embedded
            isZh={isZh}
            editingTheme={editingTheme}
            editingBadgeLabel={editingBadgeLabel}
            activeScheme={activeScheme}
            lightModelColors={preferences.light.modelColors}
            darkModelColors={preferences.dark.modelColors}
            pinnedModels={preferences.pinnedModels}
            knownModels={knownModels}
            resolvedChartVars={resolvedChartVars}
            onTogglePin={handleTogglePin}
            onAddManualModel={handleAddManualModel}
            onUpdateActiveScheme={updateActiveScheme}
          />
        }
      />

      {showPricingMaintenance ? (
        <DashboardDiagnosticsSection
          isZh={isZh}
          showPricingMaintenance={showPricingMaintenance}
        />
      ) : null}
    </div>
  );
}
