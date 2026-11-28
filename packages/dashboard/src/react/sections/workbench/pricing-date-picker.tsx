'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { adjacentMonth, calendarMonth } from '../overview/calendar-month';
import { IconCalendar, IconChevronLeft, IconChevronRight } from './workbench-icons';

type PricingDatePickerProps = {
  id: string;
  value: string;
  max: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

function selectable(cell: { key: string; inMonth: boolean }, max: string) {
  return cell.inMonth && cell.key <= max;
}

export function PricingDatePicker({ id, value, max, disabled, onChange }: PricingDatePickerProps) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const calendarId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dayRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(value.slice(0, 7));
  const [focusDate, setFocusDate] = useState(value);
  const cells = useMemo(() => calendarMonth(month), [month]);
  const focusKey = cells.some(cell => cell.key === focusDate && selectable(cell, max))
    ? focusDate
    : cells.find(cell => selectable(cell, max))?.key;
  const monthLabel = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));
  const weekdays = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
    return Array.from({ length: 7 }, (_, index) => formatter.format(new Date(Date.UTC(2026, 5, 1 + index))));
  }, [locale]);

  useEffect(() => {
    if (!open || !focusKey) return;
    const index = cells.findIndex(cell => cell.key === focusKey);
    dayRefs.current[index]?.focus({ preventScroll: true });
  }, [cells, focusKey, open]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [open]);

  function closeAndRestoreFocus() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  return (
    <div ref={rootRef} className="relative" onKeyDownCapture={event => {
      if (event.key !== 'Escape' || !open) return;
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
    }}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={`${t('workbench.pricingMaintenance.effective')}: ${value}`}
        aria-describedby={`${id}-feedback`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${calendarId}-popover` : undefined}
        disabled={disabled}
        onClick={() => {
          if (!open) {
            setMonth(value.slice(0, 7));
            setFocusDate(value);
          }
          setOpen(current => !current);
        }}
        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--color-border-faint)] bg-[var(--color-surface-card)] px-2 font-mono text-[0.66rem] tabular-nums text-[var(--color-text)] transition-colors hover:bg-[var(--color-row-bg)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ring-focus,var(--color-accent))] disabled:cursor-default disabled:opacity-50"
      >
        <IconCalendar className="size-3 text-[var(--color-text-muted)]" />
        <span>{value}</span>
      </button>

      {open ? (
        <div
          id={`${calendarId}-popover`}
          role="dialog"
          aria-label={t('workbench.pricingMaintenance.effective')}
          className="absolute bottom-[calc(100%+6px)] right-0 z-40 w-60 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface-card)] p-2.5 shadow-[var(--shadow-nav-dropdown,0_12px_28px_rgba(15,23,42,0.14))] sm:right-auto sm:left-0"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span id={`${calendarId}-month`} className="text-[0.7rem] font-medium text-[var(--color-text)]">{monthLabel}</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label={t('overview.trend.previousMonth')}
                onClick={() => setMonth(adjacentMonth(month, -1))}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] focus-visible:outline-2 focus-visible:outline-[var(--color-ring-focus,var(--color-accent))]"
              >
                <IconChevronLeft className="size-3" />
              </button>
              <button
                type="button"
                aria-label={t('overview.trend.nextMonth')}
                disabled={month >= max.slice(0, 7)}
                onClick={() => setMonth(adjacentMonth(month, 1))}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] focus-visible:outline-2 focus-visible:outline-[var(--color-ring-focus,var(--color-accent))] disabled:cursor-default disabled:opacity-30"
              >
                <IconChevronRight className="size-3" />
              </button>
            </div>
          </div>

          <div role="grid" aria-labelledby={`${calendarId}-month`} className="space-y-0.5">
            <div role="row" className="grid grid-cols-7 gap-0.5 text-center text-[0.6rem] text-[var(--color-text-soft)]">
              {weekdays.map((weekday, index) => <span role="columnheader" key={`${weekday}-${index}`}>{weekday}</span>)}
            </div>
            {Array.from({ length: 6 }, (_, week) => (
              <div role="row" className="grid grid-cols-7 gap-0.5" key={week}>
                {cells.slice(week * 7, week * 7 + 7).map((cell, day) => {
                  const index = week * 7 + day;
                  if (!cell.inMonth) return <span role="gridcell" aria-disabled="true" key={cell.key} />;
                  const enabled = selectable(cell, max);
                  const selected = cell.key === value;
                  return (
                    <button
                      ref={element => { dayRefs.current[index] = element; }}
                      key={cell.key}
                      type="button"
                      role="gridcell"
                      data-date={cell.key}
                      aria-label={cell.key}
                      aria-selected={selected}
                      disabled={!enabled}
                      tabIndex={cell.key === focusKey ? 0 : -1}
                      onFocus={() => setFocusDate(cell.key)}
                      onClick={() => {
                        onChange(cell.key);
                        closeAndRestoreFocus();
                      }}
                      onKeyDown={event => {
                        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[event.key];
                        if (!step) return;
                        event.preventDefault();
                        let next = index + step;
                        while (next >= 0 && next < cells.length) {
                          if (selectable(cells[next], max)) {
                            setFocusDate(cells[next].key);
                            return;
                          }
                          next += step;
                        }
                      }}
                      className={`h-7 cursor-pointer rounded-[6px] border text-[0.64rem] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--color-ring-focus,var(--color-accent))] disabled:cursor-default disabled:opacity-30 ${
                        selected
                          ? 'border-[var(--color-accent-border,var(--color-accent))] bg-[var(--color-row-bg)] font-medium text-[var(--color-text)]'
                          : 'border-transparent text-[var(--color-text-muted)] hover:bg-[var(--color-row-bg)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      {cell.date.getUTCDate()}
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
