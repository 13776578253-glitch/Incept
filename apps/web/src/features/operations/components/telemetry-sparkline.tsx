'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { OpsHistoryPoint } from '../types';
import { formatShortTime } from '../format';

export type SparklineSeries = {
  id: string;
  label: string;
  color: string;
  values: Array<number | null>;
};

type PlotDims = {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  fontSize: number;
};

const REGULAR_DIMS: PlotDims = {
  width: 760,
  height: 180,
  padLeft: 36,
  padRight: 12,
  padTop: 12,
  padBottom: 24,
  fontSize: 10,
};

const COMPACT_DIMS: PlotDims = {
  width: 500,
  height: 140,
  padLeft: 32,
  padRight: 10,
  padTop: 10,
  padBottom: 20,
  fontSize: 9.5,
};

function buildPaths(
  values: Array<number | null>,
  maxY: number,
  dims: PlotDims,
): { strokes: string[]; areas: string[] } {
  const count = values.length;
  if (count === 0) return { strokes: [], areas: [] };
  const plotW = dims.width - dims.padLeft - dims.padRight;
  const plotH = dims.height - dims.padTop - dims.padBottom;
  const baselineY = dims.padTop + plotH;

  const strokes: string[] = [];
  const areas: string[] = [];
  let currentCoords: Array<{ x: number; y: number }> = [];

  const flush = () => {
    if (currentCoords.length === 0) return;
    const stroke = currentCoords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    strokes.push(stroke);
    if (currentCoords.length >= 2) {
      const first = currentCoords[0];
      const last = currentCoords[currentCoords.length - 1];
      areas.push(`${stroke} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`);
    }
    currentCoords = [];
  };

  for (let i = 0; i < count; i += 1) {
    const val = values[i];
    if (val === null || !Number.isFinite(val)) {
      flush();
      continue;
    }
    const x = count === 1 ? dims.padLeft + plotW / 2 : dims.padLeft + (i / (count - 1)) * plotW;
    const clamped = Math.max(0, Math.min(maxY, val));
    const y = dims.padTop + plotH - (clamped / maxY) * plotH;
    currentCoords.push({ x, y });
  }
  flush();
  return { strokes, areas };
}

export function TelemetrySparkline({
  points,
  series,
  locale,
  maxY = 100,
  unit = '%',
  precision = 1,
  compact = false,
  fillHeight = false,
  emptyLabel,
}: {
  points: OpsHistoryPoint[];
  series: SparklineSeries[];
  locale: 'zh' | 'en';
  maxY?: number;
  unit?: string;
  precision?: number;
  compact?: boolean;
  fillHeight?: boolean;
  emptyLabel?: string;
}) {
  const gradId = useId().replace(/:/g, '');
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const plotBoxRef = useRef<HTMLDivElement | null>(null);
  const [measuredBox, setMeasuredBox] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!fillHeight) return;
    const el = plotBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const update = () => {
      const nextW = Math.round(el.clientWidth - 12);
      const nextH = Math.round(el.clientHeight - 8);
      if (nextW >= 160 && nextH >= 80) {
        setMeasuredBox((prev) =>
          prev && prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
        );
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fillHeight]);

  const baseDims = compact ? COMPACT_DIMS : REGULAR_DIMS;
  const dims: PlotDims =
    fillHeight && measuredBox
      ? { ...baseDims, width: measuredBox.width, height: measuredBox.height }
      : baseDims;

  const hasAnyNumericValue = useMemo(
    () => series.some((s) => s.values.some((v) => v !== null && Number.isFinite(v))),
    [series],
  );

  const plotW = dims.width - dims.padLeft - dims.padRight;
  const plotH = dims.height - dims.padTop - dims.padBottom;
  const safeMaxY = maxY > 0 ? maxY : 100;
  const midTick = precision === 0 ? Math.round(safeMaxY / 2) : Math.round((safeMaxY / 2) * 10) / 10;
  const yTicks = [0, midTick, safeMaxY];

  const activeIdx =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < points.length
      ? hoverIndex
      : points.length > 0
        ? points.length - 1
        : null;

  const activePoint = activeIdx !== null ? points[activeIdx] : null;
  const activeX =
    activeIdx !== null && points.length > 1
      ? dims.padLeft + (activeIdx / (points.length - 1)) * plotW
      : dims.padLeft + plotW / 2;

  const formatReadout = (val: number) =>
    precision === 0 ? `${Math.round(val)}${unit}` : `${val.toFixed(precision)}${unit}`;

  if (points.length === 0 || !hasAnyNumericValue) {
    return (
      <div
        className={`flex items-center justify-center rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] px-4 text-center text-[11px] text-[var(--color-text-soft)] ${
          fillHeight ? 'min-h-[120px] flex-1' : compact ? 'h-[124px]' : 'h-[156px]'
        }`}
      >
        {emptyLabel ?? t('等待更多采样点以生成趋势曲线', 'Waiting for more samples to render trend')}
      </div>
    );
  }

  return (
    <div className={fillHeight ? `flex min-h-0 flex-1 flex-col ${compact ? 'gap-1.5' : 'gap-2'}` : compact ? 'space-y-1.5' : 'space-y-2'}>
      {/* Legend & Active Readout */}
      <div className={`flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 ${compact ? 'text-[10.5px]' : 'text-[11px]'}`}>
        <div className={`flex flex-wrap items-center ${compact ? 'gap-2.5' : 'gap-3'}`}>
          {series.map((item) => {
            const val = activeIdx !== null ? item.values[activeIdx] : null;
            return (
              <span key={item.id} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                <span className="text-[var(--color-text-muted)]">{item.label}</span>
                <span className="font-medium tabular-nums text-[var(--color-text)]">
                  {val !== null && val !== undefined ? formatReadout(val) : '—'}
                </span>
              </span>
            );
          })}
        </div>
        <span className="text-[10px] tabular-nums text-[var(--color-text-soft)]">
          {activePoint ? formatShortTime(activePoint.ts, locale) : '—'}
          {!compact && ` · ${points.length} ${t('个采样点', 'pts')}`}
        </span>
      </div>

      {/* Full-Width / Flex-Fill SVG Area Plot (absolute SVG prevents ResizeObserver height feedback loop) */}
      <div
        ref={plotBoxRef}
        className={`relative overflow-hidden rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] ${
          fillHeight ? 'min-h-[100px] flex-1' : 'px-1.5 py-1'
        }`}
      >
        <svg
          viewBox={`0 0 ${dims.width} ${dims.height}`}
          className={
            fillHeight
              ? 'absolute inset-x-1.5 inset-y-1 block h-[calc(100%-8px)] w-[calc(100%-12px)] select-none'
              : 'block h-auto w-full select-none'
          }
          role="img"
          aria-label={t('24 小时资源趋势曲线', '24h resource trend chart')}
          onMouseLeave={() => setHoverIndex(null)}
          onMouseMove={(event) => {
            if (points.length <= 1) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const relX = ((event.clientX - rect.left) / rect.width) * dims.width;
            const ratio = Math.max(0, Math.min(1, (relX - dims.padLeft) / plotW));
            setHoverIndex(Math.round(ratio * (points.length - 1)));
          }}
        >
          <defs>
            {series.map((item, idx) => (
              <linearGradient
                key={item.id}
                id={`${gradId}-${idx}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={item.color} stopOpacity={idx === 0 ? 0.22 : 0.1} />
                <stop offset="100%" stopColor={item.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>

          {/* Horizontal grid lines */}
          {yTicks.map((tick, idx) => {
            const y = dims.padTop + plotH - (tick / safeMaxY) * plotH;
            return (
              <g key={`${idx}-${tick}`}>
                <line
                  x1={dims.padLeft}
                  x2={dims.width - dims.padRight}
                  y1={y}
                  y2={y}
                  stroke="var(--chart-grid)"
                  strokeWidth="1"
                />
                <text
                  x={dims.padLeft - 6}
                  y={y + 3.2}
                  textAnchor="end"
                  fontSize={dims.fontSize}
                  fill="var(--color-text-soft)"
                  className="font-mono"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Time axis labels */}
          {points.length > 0 && (
            <>
              <text
                x={dims.padLeft}
                y={dims.height - 5}
                textAnchor="start"
                fontSize={dims.fontSize}
                fill="var(--color-text-soft)"
                className="font-mono"
              >
                {formatShortTime(points[0]?.ts, locale)}
              </text>
              {points.length > 2 && (
                <text
                  x={dims.padLeft + plotW / 2}
                  y={dims.height - 5}
                  textAnchor="middle"
                  fontSize={dims.fontSize}
                  fill="var(--color-text-soft)"
                  className="font-mono"
                >
                  {formatShortTime(points[Math.floor(points.length / 2)]?.ts, locale)}
                </text>
              )}
              {points.length > 1 && (
                <text
                  x={dims.width - dims.padRight}
                  y={dims.height - 5}
                  textAnchor="end"
                  fontSize={dims.fontSize}
                  fill="var(--color-text-soft)"
                  className="font-mono"
                >
                  {formatShortTime(points.at(-1)?.ts, locale)}
                </text>
              )}
            </>
          )}

          {/* Hover vertical guide */}
          {hoverIndex !== null && (
            <line
              x1={activeX}
              x2={activeX}
              y1={dims.padTop}
              y2={dims.padTop + plotH}
              stroke="var(--color-border-strong)"
              strokeDasharray="2 2"
              strokeWidth="1"
            />
          )}

          {/* Gradient Areas + Lines */}
          {series.map((item, idx) => {
            const { strokes, areas } = buildPaths(item.values, safeMaxY, dims);
            const activeVal = activeIdx !== null ? item.values[activeIdx] : null;
            const dotY =
              activeVal !== null && activeVal !== undefined && Number.isFinite(activeVal)
                ? dims.padTop + plotH - (Math.max(0, Math.min(safeMaxY, activeVal)) / safeMaxY) * plotH
                : null;
            return (
              <g key={item.id}>
                {areas.map((d, areaIdx) => (
                  <path key={`a-${areaIdx}`} d={d} fill={`url(#${gradId}-${idx})`} />
                ))}
                {strokes.map((d, strokeIdx) => (
                  <path
                    key={`s-${strokeIdx}`}
                    d={d}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={idx === 0 ? '1.85' : '1.45'}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
                {dotY !== null && <circle cx={activeX} cy={dotY} r="2.8" fill={item.color} />}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
