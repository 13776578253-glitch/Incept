'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useScrollReveal } from '../../charts/use-scroll-reveal';
import type { HoverReadout } from './hover-inspector';
import { IconChevronDown } from './workbench-icons';

export type AnimatedBarRow = {
  id: string;
  label: string;
  color: string;
  pct: number;
  rightText: string;
  mutedLabel?: boolean;
  rightTitle?: string;
};

export function AnimatedUsageBarList({
  rows,
  className = 'min-h-0 flex-1 space-y-2.5 overflow-hidden',
}: {
  rows: ReadonlyArray<AnimatedBarRow>;
  className?: string;
}) {
  const [barsReady, setBarsReady] = useState(false);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => setBarsReady(true));
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className={className}>
      {rows.map((row) => {
        const clampedPct = Math.max(2, Math.min(100, row.pct));
        return (
          <div key={row.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[0.74rem] leading-[18px]">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: row.color }}
                />
                <span
                  className={`truncate ${
                    row.mutedLabel ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text)]'
                  }`}
                >
                  {row.label}
                </span>
              </span>
              <span
                title={row.rightTitle}
                className="shrink-0 font-mono text-[0.71rem] tabular-nums text-[var(--color-text-muted)]"
              >
                {row.rightText}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-recessed-bg,var(--color-row-bg))]">
              <div
                className="h-full rounded-full transition-[width] duration-500 ease-out"
                style={{
                  width: `${barsReady ? clampedPct : 0}%`,
                  backgroundColor: row.color,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function WorkbenchReadoutBar({
  left,
  readout,
}: {
  left?: ReactNode;
  readout: HoverReadout;
}) {
  return (
    <div className="mt-1.5 flex h-[26px] shrink-0 flex-nowrap items-center justify-between gap-2">
      <div className="flex shrink-0 items-center gap-2">{left}</div>
      <div className="min-w-0 flex-1 overflow-hidden text-right">
        {readout.kind === 'active' ? (
          <span className="block truncate font-mono text-[0.7rem] tabular-nums text-[var(--color-text)]">
            {readout.primary}
            {readout.strong ? <strong>{readout.strong}</strong> : null}
            {readout.trailing ?? null}
            {readout.secondary ? (
              <span className="ml-2 text-[var(--color-text-muted)]">{readout.secondary}</span>
            ) : null}
          </span>
        ) : (
          <span className="block truncate font-mono text-[0.68rem] tabular-nums text-[var(--color-text-soft)]">
            {readout.primary}
          </span>
        )}
      </div>
    </div>
  );
}

export type ModelFilterPickerGroup = {
  key: string;
  label: string;
  items: ReadonlyArray<{
    id: string;
    label: string;
    metricText: string;
    color: string;
  }>;
};

type ModelFilterPickerProps = {
  selectedColors: ReadonlyArray<{ id: string; color: string }>;
  selectedCount: number;
  totalCount: number;
  groups: ReadonlyArray<ModelFilterPickerGroup>;
  selectedIds: ReadonlySet<string>;
  onReset: () => void;
  onSelectAll: () => void;
  onClear: () => void;
  onToggle: (id: string) => void;
  monoLabel?: boolean;
};

export function ModelFilterPicker({
  selectedColors,
  selectedCount,
  totalCount,
  groups,
  selectedIds,
  onReset,
  onSelectAll,
  onClear,
  onToggle,
  monoLabel = false,
}: ModelFilterPickerProps) {
  const t = useTranslations('dashboard');
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const handleScrollReveal = useScrollReveal();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={pickerRef} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('workbench.cachePickerTitle')}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--color-border-subtle)] bg-[var(--color-surface)] px-2.5 text-[0.72rem] font-medium text-[var(--color-text)] transition-colors hover:border-[var(--color-border-strong)]"
      >
        {selectedColors.slice(0, 3).map((item) => (
          <span
            key={item.id}
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: item.color }}
          />
        ))}
        <span>{t('workbench.cachePickerTitle')}</span>
        <span className="font-mono text-[0.67rem] tabular-nums text-[var(--color-text-muted)]">
          {t('workbench.cachePickerSelectedCount', {
            selected: selectedCount,
            total: totalCount,
          })}
        </span>
        <IconChevronDown className="size-3 shrink-0 text-[var(--color-text-soft)]" />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={t('workbench.cachePickerTitle')}
          className="absolute top-[calc(100%+6px)] left-0 z-30 w-[min(360px,calc(100vw-48px))] rounded-[12px] border border-[var(--color-border)] bg-[var(--color-surface-card,var(--color-bg))] shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-faint)] px-3.5 py-2.5 text-[0.72rem]">
            <span className="font-semibold text-[var(--color-text)]">
              {t('workbench.cachePickerTitle')}
            </span>
            <div className="flex items-center gap-2.5 text-[0.69rem]">
              <button
                type="button"
                onClick={onReset}
                className="cursor-pointer text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
              >
                {t('workbench.cachePickerReset')}
              </button>
              <button
                type="button"
                onClick={onSelectAll}
                className="cursor-pointer text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
              >
                {t('workbench.cachePickerSelectAll')}
              </button>
              <button
                type="button"
                onClick={onClear}
                className="cursor-pointer text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)]"
              >
                {t('workbench.cachePickerClear')}
              </button>
              <span className="font-mono tabular-nums text-[var(--color-text-soft)]">
                {selectedCount} / {totalCount}
              </span>
            </div>
          </div>

          <div
            onScroll={handleScrollReveal}
            className="dashboard-subtle-scrollbar max-h-[260px] space-y-2.5 overflow-y-auto px-2.5 py-2"
          >
            {groups.map((group) => (
              <div key={group.key} className="space-y-0.5">
                <div className="px-1.5 py-0.5 text-[0.65rem] font-medium text-[var(--color-text-soft)]">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const isChecked = selectedIds.has(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      onClick={() => onToggle(item.id)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2 py-1.5 text-left text-[0.72rem] transition-colors ${
                        isChecked
                          ? 'bg-[var(--color-row-bg)] text-[var(--color-text)]'
                          : 'text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className={monoLabel ? 'truncate font-mono' : 'truncate'}>
                          {item.label}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 font-mono text-[0.68rem] tabular-nums">
                        <span className="text-[var(--color-text-muted)]">{item.metricText}</span>
                        <span
                          aria-hidden="true"
                          className={`inline-block w-3 text-center ${
                            isChecked ? 'text-[var(--color-accent)]' : 'opacity-0'
                          }`}
                        >
                          ✓
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
