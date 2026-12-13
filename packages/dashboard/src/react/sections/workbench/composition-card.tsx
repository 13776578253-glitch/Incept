'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { IconLineChart } from './workbench-icons';

export const MIN_CURATED_HINT_SVG_WIDTH = 132;
export const CURATED_HINT_OUTER_OVERHANG = 30;
export const CURATED_HINT_MIN_LEFT_MARGIN = 140;

export function buildCuratedHintGeometry(anchorFromCardLeft: number): {
  svgWidth: number;
  curvePath: string;
  arrowPath: string;
} {
  const svgWidth = Math.max(
    MIN_CURATED_HINT_SVG_WIDTH,
    Math.round(anchorFromCardLeft + CURATED_HINT_OUTER_OVERHANG),
  );
  const startX = svgWidth - 6;
  const startY = 61;
  const endX = 6;
  const endY = 26;
  const span = startX - endX;
  const cp1X = Number((startX - span * 0.1).toFixed(1));
  const cp1Y = 14;
  const cp2X = Number((endX + span * 0.383).toFixed(1));
  const cp2Y = 4;

  const dx = endX - cp2X;
  const dy = endY - cp2Y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const tipX = Number((endX + ux * 0.45).toFixed(1));
  const tipY = Number((endY + uy * 0.45).toFixed(1));
  const wingBack = 9.5;
  const wingSpread = 6.2;
  const wing1X = Number((tipX - ux * wingBack + px * wingSpread).toFixed(1));
  const wing1Y = Number((tipY - uy * wingBack + py * wingSpread).toFixed(1));
  const wing2X = Number((tipX - ux * wingBack - px * wingSpread).toFixed(1));
  const wing2Y = Number((tipY - uy * wingBack - py * wingSpread).toFixed(1));

  return {
    svgWidth,
    curvePath: `M ${startX} ${startY} C ${cp1X} ${cp1Y}, ${cp2X} ${cp2Y}, ${endX} ${endY}`,
    arrowPath: `M ${wing1X} ${wing1Y} L ${tipX} ${tipY} L ${wing2X} ${wing2Y}`,
  };
}

export function ModelsCuratedFilterToggle({
  hideLowVolume,
  onToggle,
}: {
  hideLowVolume: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('dashboard');

  return (
    <button
      type="button"
      aria-pressed={hideLowVolume}
      onClick={onToggle}
      className="group relative inline-flex h-[28px] shrink-0 -rotate-[1.8deg] cursor-pointer items-center gap-1.5 rounded-[9px] bg-[var(--color-surface-card,var(--color-bg))] px-2.5 text-[0.71rem] font-medium text-[var(--color-text)] transition-transform duration-150 hover:rotate-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)]"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 120 38"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        fill="none"
      >
        <path
          d="M7 3.5 C34 1.8, 84 2.2, 113 4.2 C117.5 4.8, 118.2 12, 117.8 19.5 C117.4 28.5, 116.5 34.4, 110.5 34.8 C78 36.2, 32 35.6, 8.5 34.5 C3 34.1, 2.2 27, 2.6 18.5 C2.9 10, 3.2 4.1, 7 3.5 Z"
          stroke={
            hideLowVolume
              ? 'var(--color-accent)'
              : 'var(--color-border-strong, var(--color-border))'
          }
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={hideLowVolume ? undefined : '4 2.5'}
        />
      </svg>

      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="size-3 shrink-0"
        fill="none"
        stroke={hideLowVolume ? 'var(--color-accent)' : 'var(--color-nav-muted)'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {hideLowVolume ? (
          <path d="M8 1.8 L9.4 6.1 L13.8 7.5 L9.4 9 L8 13.6 L6.5 9 L2.2 7.5 L6.5 6.1 Z" />
        ) : (
          <path d="M3 5.2 Q8 4.4 13 5.4 M2.8 8.3 Q8 7.6 13.2 8.4 M3.4 11.4 Q8 10.8 12.6 11.5" />
        )}
      </svg>

      <span className="relative whitespace-nowrap leading-none">
        {hideLowVolume ? t('workbench.curatedFilterOn') : t('workbench.curatedFilterOff')}
      </span>
    </button>
  );
}

type CompositionCardProps = {
  hideLowVolume: boolean;
  onToggleHideLowVolume: () => void;
  canShowPerformance: boolean;
  performanceExpanded: boolean;
  onTogglePerformance: () => void;
  children: ReactNode;
};

export function CompositionCard({
  hideLowVolume,
  onToggleHideLowVolume,
  canShowPerformance,
  performanceExpanded,
  onTogglePerformance,
  children,
}: CompositionCardProps) {
  const t = useTranslations('dashboard');
  const [outerHintGeometry, setOuterHintGeometry] = useState<ReturnType<
    typeof buildCuratedHintGeometry
  > | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updateSpace = () => {
      const sectionRect = sectionRef.current?.getBoundingClientRect();
      const toggleRect = toggleRef.current?.getBoundingClientRect();
      if (!sectionRect || !toggleRect || sectionRect.left < CURATED_HINT_MIN_LEFT_MARGIN) {
        setOuterHintGeometry(null);
        return;
      }
      const anchorFromCardLeft =
        toggleRect.left - sectionRect.left + toggleRect.width * 0.52;
      setOuterHintGeometry(buildCuratedHintGeometry(anchorFromCardLeft));
    };

    updateSpace();
    window.addEventListener('resize', updateSpace);
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSpace) : null;
    if (observer && sectionRef.current) {
      observer.observe(sectionRef.current);
      if (toggleRef.current) {
        observer.observe(toggleRef.current);
      }
      observer.observe(document.documentElement);
    }
    return () => {
      window.removeEventListener('resize', updateSpace);
      observer?.disconnect();
    };
  }, [hideLowVolume, performanceExpanded, t]);

  return (
    <section ref={sectionRef} className="dashboard-wb-stage dashboard-models-card relative p-4 sm:p-5">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-faint)] pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[0.95rem] font-semibold text-[var(--color-text)]">
            {t('workbench.modelsTitle')}
          </h2>
          {!performanceExpanded ? (
            <div ref={toggleRef} className="relative inline-flex">
              <ModelsCuratedFilterToggle
                hideLowVolume={hideLowVolume}
                onToggle={onToggleHideLowVolume}
              />
              {outerHintGeometry ? (
                <div
                  aria-hidden="true"
                  data-testid="curated-filter-hint"
                  className="pointer-events-none absolute right-[48%] bottom-[calc(100%+5px)] z-20 flex items-start gap-1 select-none"
                >
                  <span
                    className="mt-[9px] w-[92px] shrink-0 -rotate-[2deg] text-center text-[13px] leading-[1.35] font-medium italic text-balance text-[var(--color-text)] opacity-85"
                    style={{ fontFamily: "'Segoe Script', 'KaiTi', 'STKaiti', Georgia, serif" }}
                  >
                    {hideLowVolume
                      ? t('workbench.curatedFilterHintOn')
                      : t('workbench.curatedFilterHintOff')}
                  </span>
                  <svg
                    viewBox={`0 0 ${outerHintGeometry.svgWidth} 64`}
                    style={{ width: `${outerHintGeometry.svgWidth}px`, height: '64px' }}
                    className="shrink-0 overflow-visible text-[var(--color-text)] opacity-75"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.65"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={outerHintGeometry.curvePath} />
                    <path d={outerHintGeometry.arrowPath} />
                  </svg>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {canShowPerformance ? (
          <div className="dashboard-wb-tabs">
            <button
              type="button"
              aria-pressed={performanceExpanded}
              onClick={onTogglePerformance}
              className="dashboard-wb-tab"
              data-active={performanceExpanded}
            >
              <IconLineChart className="size-3.5" />
              {t('workbench.sortPerformance')}
            </button>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}
