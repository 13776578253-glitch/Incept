'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useScrollReveal } from './use-scroll-reveal';

export type LineSeriesItem = {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  values: ReadonlyArray<number | null>;
  summaryValue?: string;
  denominators?: ReadonlyArray<number>;
};

export type LineAxisLabel = {
  key: string;
  label: string;
  fullLabel: string;
};

type MultiLineChartProps = {
  xAxis: ReadonlyArray<LineAxisLabel>;
  series: ReadonlyArray<LineSeriesItem>;
  hiddenSeriesIds?: ReadonlySet<string>;
  onToggleSeries?: (seriesId: string) => void;
  hideSeriesChips?: boolean;
  hideReadoutBar?: boolean;
  onHoverIndexChange?: (index: number | null) => void;
  minColumnWidth?: number;
  yMin?: number;
  yMax?: number;
  showArea?: boolean;
  preferLatestMeasured?: boolean;
  referenceLine?: { value: number; label: string; color?: string };
  formatValue: (value: number) => string;
  formatDenominator?: (value: number) => string;
  emptyLabel: string;
  ariaLabel: string;
};

const SVG_HEIGHT = 200;
const PAD_LEFT = 8;
const PAD_RIGHT = 8;
const PAD_TOP = 12;
const PAD_BOTTOM = 12;

function buildContinuousSegments(
  points: ReadonlyArray<{ x: number; y: number; value: number } | null>,
): string[] {
  const paths: string[] = [];
  let current = '';

  for (const pt of points) {
    if (!pt) {
      if (current) {
        paths.push(current);
        current = '';
      }
      continue;
    }
    current += current
      ? ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`
      : `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }

  if (current) {
    paths.push(current);
  }
  return paths;
}

export function MultiLineChart({
  xAxis,
  series,
  hiddenSeriesIds,
  onToggleSeries,
  hideSeriesChips = false,
  hideReadoutBar = false,
  onHoverIndexChange,
  minColumnWidth,
  yMin = 0,
  yMax = 1,
  showArea = false,
  preferLatestMeasured = false,
  referenceLine,
  formatValue,
  formatDenominator,
  emptyLabel,
  ariaLabel,
}: MultiLineChartProps) {
  const gradientPrefix = useId().replace(/:/g, '');
  const [hoveredCol, setHoveredCol] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const handleScrollReveal = useScrollReveal();

  const shouldScroll = Boolean(minColumnWidth && minColumnWidth > 0 && xAxis.length > 0);
  const minTrackWidth = shouldScroll ? xAxis.length * (minColumnWidth as number) : undefined;
  const svgWidth = Math.max(720, minTrackWidth ?? 720);

  useEffect(() => {
    if (shouldScroll && scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [shouldScroll, xAxis.length]);

  const setHovered = (idx: number | null) => {
    setHoveredCol(idx);
    onHoverIndexChange?.(idx);
  };

  if (xAxis.length === 0 || series.length === 0) {
    return (
      <div className="flex flex-1 min-h-[210px] items-center justify-center rounded-[10px] border border-dashed border-[var(--color-border-subtle)] text-[0.78rem] text-[var(--color-text-soft)]">
        {emptyLabel}
      </div>
    );
  }

  const visibleSeries = series.filter((s) => !hiddenSeriesIds?.has(s.id));
  if (visibleSeries.length === 0) {
    return (
      <div className="flex flex-1 min-h-[210px] items-center justify-center rounded-[10px] border border-dashed border-[var(--color-border-subtle)] text-[0.78rem] text-[var(--color-text-soft)]">
        {emptyLabel}
      </div>
    );
  }
  const span = Math.max(0.0001, yMax - yMin);
  const plotW = svgWidth - PAD_LEFT - PAD_RIGHT;
  const plotH = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const xForIndex = (idx: number) => {
    if (xAxis.length === 1) return PAD_LEFT + plotW / 2;
    return PAD_LEFT + (idx / (xAxis.length - 1)) * plotW;
  };

  const yForValue = (val: number) => {
    const ratio = Math.min(1, Math.max(0, (val - yMin) / span));
    return PAD_TOP + (1 - ratio) * plotH;
  };

  let defaultCol = xAxis.length - 1;
  if (preferLatestMeasured) {
    while (defaultCol > 0 && !visibleSeries.some(series => series.values[defaultCol] != null)) defaultCol--;
  }
  const activeCol =
    hoveredCol !== null && hoveredCol >= 0 && hoveredCol < xAxis.length
      ? hoveredCol
      : defaultCol;
  const activeAxis = xAxis[activeCol];

  const tickStep = shouldScroll
    ? 2
    : xAxis.length <= 8
      ? 1
      : xAxis.length <= 18
        ? 2
        : xAxis.length <= 31
          ? 5
          : 6;

  return (
    <div
      className="flex flex-1 min-h-0 flex-col justify-between gap-2"
      aria-label={ariaLabel}
      role="region"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const next = event.key === 'ArrowLeft' ? Math.max(0, activeCol - 1)
          : event.key === 'ArrowRight' ? Math.min(xAxis.length - 1, activeCol + 1)
            : event.key === 'Home' ? 0 : event.key === 'End' ? xAxis.length - 1 : null;
        if (next === null) return;
        event.preventDefault();
        setHovered(next);
      }}
    >
      {/* Interactive model chips (when more than 1 series or toggleable) */}
      {!hideSeriesChips && (series.length > 1 || onToggleSeries) ? (
        <div className="dashboard-subtle-scrollbar flex h-7 shrink-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden whitespace-nowrap">
          {series.map((item) => {
            const isHidden = hiddenSeriesIds?.has(item.id) ?? false;
            const content = (
              <>
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: isHidden ? 'var(--color-border-strong)' : item.color }}
                />
                <span className="max-w-[140px] truncate">{item.label}</span>
                {item.summaryValue ? (
                  <span className="font-mono text-[var(--color-text)]">
                    {item.summaryValue}
                  </span>
                ) : null}
              </>
            );

            if (onToggleSeries) {
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={!isHidden}
                  onClick={() => onToggleSeries(item.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.7rem] transition-colors ${
                    isHidden
                      ? 'border-[var(--color-border-faint)] bg-transparent text-[var(--color-text-soft)] opacity-60 hover:opacity-90'
                      : 'border-[var(--color-border-subtle)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]'
                  }`}
                >
                  {content}
                </button>
              );
            }

            return (
              <span
                key={item.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-2.5 py-0.5 text-[0.7rem] text-[var(--color-text-muted)]"
              >
                {content}
              </span>
            );
          })}
        </div>
      ) : null}

      {!hideReadoutBar ? (
        <div className="dashboard-subtle-scrollbar flex h-7 shrink-0 items-center justify-between gap-3 overflow-x-auto overflow-y-hidden whitespace-nowrap rounded-[8px] bg-[var(--surface-recessed-bg,var(--color-row-bg))] px-2.5 text-[0.72rem] tabular-nums">
          <span className="shrink-0 font-mono font-medium text-[var(--color-text)]">
            {activeAxis?.fullLabel}
          </span>
          <div className="flex shrink-0 items-center gap-3">
            {visibleSeries.map((item) => {
              const val = item.values[activeCol];
              const denom = item.denominators?.[activeCol];
              return (
                <span key={item.id} className="inline-flex shrink-0 items-center gap-1.5 text-[0.7rem]">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="max-w-[120px] truncate text-[var(--color-text-muted)]">
                    {item.label}
                  </span>
                  <span className="font-mono font-semibold text-[var(--color-text)]">
                    {val !== null && Number.isFinite(val) ? formatValue(val) : '—'}
                  </span>
                  {formatDenominator && typeof denom === 'number' && denom > 0 ? (
                    <span className="font-mono text-[0.65rem] text-[var(--color-text-soft)]">
                      ({formatDenominator(denom)})
                    </span>
                  ) : null}
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* SVG line canvas with pinned Y-axis + optional horizontal scroll */}
      <div className="flex flex-1 min-h-0 gap-2.5">
        <div
          aria-hidden="true"
          className={`flex h-full min-h-[165px] min-w-12 shrink-0 flex-col justify-between pt-0.5 text-right font-mono text-[0.65rem] leading-none tabular-nums whitespace-nowrap text-[var(--color-text-soft)] ${
            shouldScroll ? 'pb-[30px]' : 'pb-[22px]'
          }`}
        >
          <span>{formatValue(yMax)}</span>
          <span>{formatValue(yMin + span * 0.5)}</span>
          <span>{formatValue(yMin)}</span>
        </div>

        <div
          ref={scrollRef}
          onScroll={shouldScroll ? handleScrollReveal : undefined}
          className={`flex min-w-0 flex-1 flex-col ${
            shouldScroll ? 'dashboard-subtle-scrollbar overflow-x-auto overflow-y-hidden' : ''
          }`}
        >
          <div
            className={`flex flex-1 min-h-0 flex-col ${shouldScroll ? 'px-1.5 pb-2' : ''}`}
            style={minTrackWidth ? { minWidth: `${minTrackWidth}px` } : undefined}
          >
            <div className="relative flex-1 min-h-[150px]">
              <svg
                viewBox={`0 0 ${svgWidth} ${SVG_HEIGHT}`}
                preserveAspectRatio="none"
                className="h-full w-full overflow-visible"
              >
                {showArea ? (
                  <defs>
                    {visibleSeries.map((item, seriesIdx) => (
                      <linearGradient
                        key={item.id}
                        id={`${gradientPrefix}-${seriesIdx}`}
                        gradientUnits="userSpaceOnUse"
                        x1="0"
                        y1={PAD_TOP}
                        x2="0"
                        y2={SVG_HEIGHT - PAD_BOTTOM}
                      >
                        <stop
                          offset="0%"
                          stopColor={item.color}
                          stopOpacity={visibleSeries.length === 1 ? '0.22' : '0.16'}
                        />
                        <stop offset="100%" stopColor={item.color} stopOpacity="0.01" />
                      </linearGradient>
                    ))}
                  </defs>
                ) : null}
                {[yMin, yMin + span * 0.5, yMax].map((tickVal, idx) => {
                  const y = yForValue(tickVal);
                  return (
                    <line
                      key={idx}
                      x1={PAD_LEFT}
                      x2={svgWidth - PAD_RIGHT}
                      y1={y}
                      y2={y}
                      stroke="var(--chart-grid, rgba(120,120,120,0.12))"
                      strokeDasharray={idx === 0 ? undefined : '4 4'}
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}

                {referenceLine && Number.isFinite(referenceLine.value) ? (
                  <line
                    x1={PAD_LEFT}
                    x2={svgWidth - PAD_RIGHT}
                    y1={yForValue(referenceLine.value)}
                    y2={yForValue(referenceLine.value)}
                    stroke={referenceLine.color ?? 'var(--color-text-soft)'}
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                    strokeOpacity={0.75}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}

                {activeCol >= 0 ? (
                  <line
                    x1={xForIndex(activeCol)}
                    x2={xForIndex(activeCol)}
                    y1={PAD_TOP}
                    y2={SVG_HEIGHT - PAD_BOTTOM}
                    stroke="var(--color-border-strong)"
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}

                {visibleSeries.map((item, seriesIdx) => {
                  const coords = item.values.map((val, idx) => {
                    if (val === null || !Number.isFinite(val)) return null;
                    return { x: xForIndex(idx), y: yForValue(val), value: val };
                  });
                  const segments = buildContinuousSegments(coords);

                  return (
                    <g key={item.id}>
                      {showArea ? (
                        (() => {
                          const groups: Array<Array<NonNullable<(typeof coords)[number]>>> = [];
                          for (const point of coords) {
                            if (!point) {
                              if (groups.at(-1)?.length) groups.push([]);
                            } else {
                              if (!groups.length) groups.push([]);
                              groups[groups.length - 1].push(point);
                            }
                          }
                          const baselineY = yForValue(yMin);
                          const gradientId = `${gradientPrefix}-${seriesIdx}`;
                          return groups.filter((group) => group.length > 1).map((group, groupIndex) => {
                            const line = group.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
                            const first = group[0];
                            const last = group[group.length - 1];
                            return (
                              <path
                                key={groupIndex}
                                d={`${line} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`}
                                fill={`url(#${gradientId})`}
                              />
                            );
                          });
                        })()
                      ) : null}
                      {segments.map((d, segIdx) => (
                        <path
                          key={segIdx}
                          d={d}
                          fill="none"
                          stroke={item.color}
                          strokeWidth={item.dashed ? '1.6' : '2'}
                          strokeDasharray={item.dashed ? '5 4' : undefined}
                          strokeOpacity={item.dashed ? 0.72 : 1}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </g>
                  );
                })}

                {xAxis.map((axisItem, idx) => {
                  const midpoint = plotW / Math.max(1, xAxis.length - 1) / 2;
                  const xStart = idx === 0 ? PAD_LEFT : xForIndex(idx) - midpoint;
                  const xEnd = idx === xAxis.length - 1 ? PAD_LEFT + plotW : xForIndex(idx) + midpoint;
                  return (
                    <rect
                      key={axisItem.key}
                      x={xStart}
                      y={0}
                      width={xEnd - xStart}
                      height={SVG_HEIGHT}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHovered(idx)}
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => setHovered(idx)}
                    />
                  );
                })}
              </svg>

              {/* Circular point markers outside SVG so preserveAspectRatio="none" never stretches dots into ovals */}
              {visibleSeries.map((item) => {
                const coords = item.values.map((val, idx) => {
                  if (val === null || !Number.isFinite(val)) return null;
                  return { x: xForIndex(idx), y: yForValue(val) };
                });
                const singleDots = coords.filter((pt, idx) => {
                  if (!pt) return false;
                  const prevNull = idx === 0 || coords[idx - 1] === null;
                  const nextNull = idx === coords.length - 1 || coords[idx + 1] === null;
                  return prevNull && nextNull;
                });
                const activePt = coords[activeCol];

                return (
                  <div key={`${item.id}-dots`} aria-hidden="true" className="pointer-events-none absolute inset-0">
                    {singleDots.map((pt, dotIdx) =>
                      pt ? (
                        <span
                          key={dotIdx}
                          className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
                          style={{
                            left: `${(pt.x / svgWidth) * 100}%`,
                            top: `${(pt.y / SVG_HEIGHT) * 100}%`,
                            width: item.dashed ? 5 : 7,
                            height: item.dashed ? 5 : 7,
                            backgroundColor: item.color,
                            opacity: item.dashed ? 0.72 : 1,
                          }}
                        />
                      ) : null,
                    )}
                    {activePt ? (
                      <span
                        className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--color-surface-card,var(--color-bg))]"
                        style={{
                          left: `${(activePt.x / svgWidth) * 100}%`,
                          top: `${(activePt.y / SVG_HEIGHT) * 100}%`,
                          width: item.dashed ? 8 : 10,
                          height: item.dashed ? 8 : 10,
                          backgroundColor: item.color,
                          opacity: item.dashed ? 0.75 : 1,
                        }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="mt-1.5 flex h-4 shrink-0 items-center justify-between gap-1">
              {xAxis.map((axisItem, idx) => {
                const showTick =
                  idx === 0 || idx === xAxis.length - 1 || idx % tickStep === 0;
                return (
                  <div
                    key={axisItem.key}
                    className="min-w-0 flex-1 text-center font-mono text-[0.62rem] tabular-nums text-[var(--color-text-soft)]"
                  >
                    {showTick ? (
                      <span className="inline-block max-w-full truncate">
                        {axisItem.label}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
