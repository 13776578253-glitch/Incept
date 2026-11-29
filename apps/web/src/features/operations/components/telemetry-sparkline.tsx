'use client';

import { useMemo, useState } from 'react';
import type { OpsHistoryPoint } from '../types';
import { formatShortTime } from '../format';

export type SparklineSeries = {
  id: string;
  label: string;
  color: string;
  values: Array<number | null>;
};

const SVG_WIDTH = 560;
const SVG_HEIGHT = 128;
const PAD_LEFT = 32;
const PAD_RIGHT = 10;
const PAD_TOP = 10;
const PAD_BOTTOM = 22;

function buildPathSegments(
  values: Array<number | null>,
  maxY: number,
): string[] {
  const count = values.length;
  if (count === 0) return [];
  const plotW = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotH = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const segments: string[] = [];
  let current: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const val = values[i];
    if (val === null || !Number.isFinite(val)) {
      if (current.length > 0) {
        segments.push(current.join(' '));
        current = [];
      }
      continue;
    }
    const x = count === 1 ? PAD_LEFT + plotW / 2 : PAD_LEFT + (i / (count - 1)) * plotW;
    const clamped = Math.max(0, Math.min(maxY, val));
    const y = PAD_TOP + plotH - (clamped / maxY) * plotH;
    current.push(`${current.length === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  if (current.length > 0) segments.push(current.join(' '));
  return segments;
}

export function TelemetrySparkline({
  points,
  series,
  locale,
  maxY = 100,
  unit = '%',
}: {
  points: OpsHistoryPoint[];
  series: SparklineSeries[];
  locale: 'zh' | 'en';
  maxY?: number;
  unit?: string;
}) {
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const hasAnyNumericValue = useMemo(
    () => series.some((s) => s.values.some((v) => v !== null && Number.isFinite(v))),
    [series],
  );

  const plotW = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotH = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const yTicks = [0, Math.round(maxY / 2), maxY];
  const activeIdx =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < points.length
      ? hoverIndex
      : points.length > 0
        ? points.length - 1
        : null;

  const activePoint = activeIdx !== null ? points[activeIdx] : null;
  const activeX =
    activeIdx !== null && points.length > 1
      ? PAD_LEFT + (activeIdx / (points.length - 1)) * plotW
      : PAD_LEFT + plotW / 2;

  if (points.length === 0 || !hasAnyNumericValue) {
    return (
      <div className="flex h-[136px] items-center justify-center rounded-[10px] border border-dashed border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-4 text-center text-[11px] text-[var(--color-text-muted)]">
        {t('等待更多采样点以生成趋势曲线', 'Waiting for more samples to draw trend lines')}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Legend & Active Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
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
                <span className="font-mono font-medium tabular-nums text-[var(--color-text)]">
                  {val !== null && val !== undefined ? `${val.toFixed(1)}${unit}` : '—'}
                </span>
              </span>
            );
          })}
        </div>
        <span className="font-mono text-[10px] tabular-nums text-[var(--color-text-subtle)]">
          {activePoint ? formatShortTime(activePoint.ts, locale) : '—'} · {points.length}{' '}
          {t('个采样点', 'pts')}
        </span>
      </div>

      {/* SVG Plot */}
      <div className="relative overflow-hidden rounded-[10px] border border-[var(--color-border-faint)] bg-[var(--color-surface)] px-1 py-1">
        <svg
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          className="h-[128px] w-full select-none"
          role="img"
          aria-label={t('24 小时资源趋势曲线', '24h resource trend chart')}
          onMouseLeave={() => setHoverIndex(null)}
          onMouseMove={(event) => {
            if (points.length <= 1) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const relX = ((event.clientX - rect.left) / rect.width) * SVG_WIDTH;
            const ratio = Math.max(0, Math.min(1, (relX - PAD_LEFT) / plotW));
            setHoverIndex(Math.round(ratio * (points.length - 1)));
          }}
        >
          {/* Horizontal grid lines */}
          {yTicks.map((tick) => {
            const y = PAD_TOP + plotH - (tick / maxY) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={PAD_LEFT}
                  x2={SVG_WIDTH - PAD_RIGHT}
                  y1={y}
                  y2={y}
                  stroke="var(--chart-grid)"
                  strokeWidth="1"
                />
                <text
                  x={PAD_LEFT - 5}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="var(--color-text-subtle)"
                  className="font-mono"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Time axis labels (start / mid / end) */}
          {points.length > 0 && (
            <>
              <text
                x={PAD_LEFT}
                y={SVG_HEIGHT - 5}
                textAnchor="start"
                fontSize="9"
                fill="var(--color-text-subtle)"
                className="font-mono"
              >
                {formatShortTime(points[0]?.ts, locale)}
              </text>
              {points.length > 2 && (
                <text
                  x={PAD_LEFT + plotW / 2}
                  y={SVG_HEIGHT - 5}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--color-text-subtle)"
                  className="font-mono"
                >
                  {formatShortTime(points[Math.floor(points.length / 2)]?.ts, locale)}
                </text>
              )}
              {points.length > 1 && (
                <text
                  x={SVG_WIDTH - PAD_RIGHT}
                  y={SVG_HEIGHT - 5}
                  textAnchor="end"
                  fontSize="9"
                  fill="var(--color-text-subtle)"
                  className="font-mono"
                >
                  {formatShortTime(points.at(-1)?.ts, locale)}
                </text>
              )}
            </>
          )}

          {/* Hover vertical cursor */}
          {hoverIndex !== null && (
            <line
              x1={activeX}
              x2={activeX}
              y1={PAD_TOP}
              y2={PAD_TOP + plotH}
              stroke="var(--color-border-strong)"
              strokeDasharray="2 2"
              strokeWidth="1"
            />
          )}

          {/* Series paths */}
          {series.map((item) => {
            const segments = buildPathSegments(item.values, maxY);
            const activeVal = activeIdx !== null ? item.values[activeIdx] : null;
            const dotY =
              activeVal !== null && activeVal !== undefined && Number.isFinite(activeVal)
                ? PAD_TOP + plotH - (Math.max(0, Math.min(maxY, activeVal)) / maxY) * plotH
                : null;
            return (
              <g key={item.id}>
                {segments.map((d, idx) => (
                  <path
                    key={idx}
                    d={d}
                    fill="none"
                    stroke={item.color}
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
                {dotY !== null && (
                  <circle cx={activeX} cy={dotY} r="2.8" fill={item.color} />
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
