'use client';

import { useTranslations } from 'next-intl';
import { CompactCalendarPicker } from '../../charts/compact-calendar-picker';
import type { WorkbenchTabContext } from './hover-inspector';
import { WorkbenchReadoutBar } from './workbench-primitives';

type CalendarTabProps = {
  ctx: WorkbenchTabContext;
  selectedDate: string | null;
};

export function CalendarTab({ ctx, selectedDate }: CalendarTabProps) {
  const { locale, sortedDaily, defaultSpan, onSelectDate } = ctx;
  const t = useTranslations('dashboard');

  return (
    <>
      <WorkbenchReadoutBar readout={{ kind: 'default', primary: defaultSpan }} />

      <div className="mt-2.5 flex flex-1 min-h-0 flex-col">
        <CompactCalendarPicker
          points={sortedDaily}
          selectedDate={selectedDate}
          onSelectDate={(date) => onSelectDate(date)}
          locale={locale}
          prevMonthLabel={t('overview.trend.previousMonth')}
          nextMonthLabel={t('overview.trend.nextMonth')}
          lessLabel={t('overview.trend.calendarLess')}
          moreLabel={t('overview.trend.calendarMore')}
        />
      </div>
    </>
  );
}
