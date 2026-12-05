'use client';

import { useCallback, useEffect, useState, type RefObject } from 'react';
import type {
  OpsAccessTier,
  OpsBadgeStatusResponse,
  OpsHealthStatus,
  OpsOwnerFullResponse,
  OpsOwnerPopoverResponse,
  OpsProStatusResponse,
  OpsPublicStatusResponse,
} from './types';

export type OpsPopoverPayload =
  | OpsPublicStatusResponse
  | OpsProStatusResponse
  | OpsOwnerPopoverResponse;

export function useOpsStatus({
  locale,
  previewQuery,
  containerRef,
  onOpen,
}: {
  locale: 'zh' | 'en';
  previewQuery: string;
  containerRef: RefObject<HTMLDivElement | null>;
  onOpen?: () => void;
}) {
  const [badgeTier, setBadgeTier] = useState<OpsAccessTier | null>(null);
  const [badgeStatus, setBadgeStatus] = useState<OpsHealthStatus | null>(null);
  const [badgeUptime, setBadgeUptime] = useState<number | null>(null);
  const [guestTipOpen, setGuestTipOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverData, setPopoverData] = useState<OpsPopoverPayload | null>(null);
  const [popoverLoading, setPopoverLoading] = useState(false);
  const [popoverError, setPopoverError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [fullData, setFullData] = useState<OpsOwnerFullResponse | null>(null);
  const [fullLoading, setFullLoading] = useState(false);
  const [fullError, setFullError] = useState<string | null>(null);

  // One-shot lightweight badge probe on mount; zero background polling while closed
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/operations/status?view=badge${previewQuery}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<OpsBadgeStatusResponse>) : null))
      .then((data) => {
        if (data?.overallStatus) {
          setBadgeTier(data.tier);
          setBadgeStatus(data.overallStatus);
          if (typeof data.uptimeSeconds === 'number') setBadgeUptime(data.uptimeSeconds);
        }
      })
      .catch(() => {
        // Stay quiet when offline or aborted.
      });
    return () => controller.abort();
  }, [previewQuery]);

  const loadPopover = useCallback(async () => {
    setPopoverLoading(true);
    setPopoverError(null);
    try {
      const res = await fetch(`/api/operations/status?view=popover${previewQuery}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as OpsPopoverPayload;
      setBadgeTier(payload.tier);
      setBadgeStatus(payload.overallStatus);
      setBadgeUptime(payload.uptimeSeconds);
      if (payload.tier === 'public') {
        setPopoverOpen(false);
        setGuestTipOpen(true);
        return;
      }
      setPopoverData(payload);
    } catch {
      setPopoverError(locale === 'zh' ? '状态获取失败，请稍后重试' : 'Unable to fetch status');
    } finally {
      setPopoverLoading(false);
    }
  }, [locale, previewQuery]);

  const loadFull = useCallback(async () => {
    setFullLoading(true);
    setFullError(null);
    try {
      const res = await fetch(`/api/operations/status?view=full${previewQuery}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as OpsOwnerFullResponse;
      if (payload.tier === 'owner' && payload.view === 'full') {
        setFullData(payload);
        setBadgeStatus(payload.overallStatus);
      }
    } catch {
      setFullError(
        locale === 'zh'
          ? '刷新详细运维指标失败，已保留上一次数据'
          : 'Failed to refresh telemetry; keeping previous snapshot',
      );
    } finally {
      setFullLoading(false);
    }
  }, [locale, previewQuery]);

  useEffect(() => {
    if (!popoverOpen && !guestTipOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setPopoverOpen(false);
        setGuestTipOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        setGuestTipOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen, guestTipOpen, containerRef]);

  const isGuestTier = badgeTier === 'public';

  const handleTogglePopover = () => {
    if (isGuestTier) return;
    const next = !popoverOpen;
    setPopoverOpen(next);
    if (next) {
      onOpen?.();
      void loadPopover();
    }
  };

  const handleExpandModal = () => {
    setPopoverOpen(false);
    setModalOpen(true);
    void loadFull();
  };

  return {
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
  };
}
