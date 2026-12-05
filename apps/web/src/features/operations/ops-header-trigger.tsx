'use client';

import { Server } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '@/hooks/use-language';
import { useMounted } from '@/hooks/use-mounted';
import type { OpsHealthStatus } from './types';
import { formatDurationSeconds } from './format';
import { OpsDetailModal } from './components/ops-detail-modal';
import { OpsPopoverCard } from './components/ops-popover-card';
import { useOpsStatus } from './use-ops-status';

function dotColorClass(status: OpsHealthStatus | null): string {
  switch (status) {
    case 'critical':
      return 'bg-[var(--callout-warning-accent)]';
    case 'degraded':
      return 'bg-[var(--callout-attention-accent)]';
    case 'healthy':
      return 'bg-[var(--callout-tip-accent)]';
    default:
      return '';
  }
}

export function OpsHeaderTrigger({ onOpen }: { onOpen?: () => void } = {}) {
  const { language } = useLanguage();
  const mounted = useMounted();
  const searchParams = useSearchParams();
  const rawPreview = searchParams.get('opsPreview');
  const previewQuery =
    rawPreview === 'pro' || rawPreview === 'guest' ? `&previewTier=${rawPreview}` : '';
  const locale = language === 'zh' ? 'zh' : 'en';
  const t = (zh: string, en: string) => (locale === 'zh' ? zh : en);

  const containerRef = useRef<HTMLDivElement>(null);
  const {
    badgeStatus,
    badgeUptime,
    isGuestTier,
    guestTipOpen,
    setGuestTipOpen,
    popoverOpen,
    popoverData,
    popoverLoading,
    popoverError,
    modalOpen,
    setModalOpen,
    fullData,
    fullLoading,
    fullError,
    loadPopover,
    loadFull,
    handleTogglePopover,
    handleExpandModal,
  } = useOpsStatus({ locale, previewQuery, containerRef, onOpen });

  const triggerLabel = isGuestTier
    ? t('服务状态', 'Service status')
    : t('服务状态与运维', 'Service status & operations');
  const dotClass = dotColorClass(badgeStatus);
  const guestOneLine = (() => {
    const uptimeText = badgeUptime !== null ? formatDurationSeconds(badgeUptime, locale) : null;
    if (badgeStatus === 'critical') {
      return uptimeText
        ? t(`服务异常 · 已在线 ${uptimeText}`, `Service issue · Online ${uptimeText}`)
        : t('服务异常', 'Service issue');
    }
    if (badgeStatus === 'degraded') {
      return uptimeText
        ? t(`服务波动 · 已在线 ${uptimeText}`, `Degraded · Online ${uptimeText}`)
        : t('服务波动', 'Degraded');
    }
    return uptimeText ? t(`已在线 ${uptimeText}`, `Online ${uptimeText}`) : t('已在线', 'Online');
  })();

  const cardData =
    popoverData && (popoverData.tier === 'pro' || popoverData.tier === 'owner') ? popoverData : null;

  return (
    <div
      ref={containerRef}
      className="relative"
      onPointerEnter={() => {
        if (isGuestTier) setGuestTipOpen(true);
      }}
      onPointerLeave={() => {
        if (isGuestTier) setGuestTipOpen(false);
      }}
    >
      <button
        type="button"
        onClick={handleTogglePopover}
        onFocus={() => {
          if (isGuestTier) setGuestTipOpen(true);
        }}
        onBlur={() => {
          if (isGuestTier) setGuestTipOpen(false);
        }}
        title={isGuestTier ? undefined : triggerLabel}
        aria-label={triggerLabel}
        aria-expanded={isGuestTier ? undefined : popoverOpen}
        aria-haspopup={isGuestTier ? undefined : 'dialog'}
        className={`relative inline-flex size-8.5 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ring-focus)] ${
          isGuestTier ? 'cursor-default' : 'cursor-pointer'
        } ${
          popoverOpen || modalOpen
            ? 'bg-[var(--color-nav-item-active)] text-[var(--color-text)] ring-1 ring-[var(--color-border-faint)]'
            : 'text-[var(--color-nav-muted)] hover:bg-[var(--color-nav-item-hover)] hover:text-[var(--color-text)]'
        }`}
      >
        <Server aria-hidden="true" className="size-[0.98rem]" strokeWidth={1.7} />
        {dotClass && (
          <span
            aria-hidden="true"
            data-ops-status={badgeStatus}
            className={`absolute right-[7px] top-[7px] size-[5px] rounded-full ring-[1.5px] ring-[var(--color-navbar-bg)] ${dotClass}`}
          />
        )}
      </button>

      {isGuestTier && (
        <div
          role="tooltip"
          aria-hidden={!guestTipOpen}
          className={`pointer-events-none absolute left-1/2 top-full z-[var(--z-header,50)] mt-1.5 inline-flex w-max -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] px-2.5 py-1 text-[11px] leading-4 text-[var(--color-text-muted)] shadow-[var(--shadow-card-sm)] transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none ${
            guestTipOpen
              ? 'visible translate-y-0 opacity-100'
              : 'invisible -translate-y-0.5 opacity-0'
          }`}
        >
          {dotClass && (
            <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full opacity-85 ${dotClass}`} />
          )}
          <span className="tabular-nums">{guestOneLine}</span>
        </div>
      )}

      {!isGuestTier && popoverOpen && (
        <OpsPopoverCard
          data={cardData}
          loading={popoverLoading}
          error={popoverError}
          locale={locale}
          ariaLabel={triggerLabel}
          onRefresh={() => void loadPopover()}
          onExpandModal={handleExpandModal}
        />
      )}

      {mounted &&
        modalOpen &&
        createPortal(
          <OpsDetailModal
            open={modalOpen}
            data={fullData}
            loading={fullLoading}
            error={fullError}
            locale={locale}
            onClose={() => setModalOpen(false)}
            onRefresh={() => void loadFull()}
          />,
          document.body,
        )}
    </div>
  );
}
