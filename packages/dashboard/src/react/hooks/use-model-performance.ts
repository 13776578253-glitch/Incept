import { useEffect, useState } from 'react';
import { dashboardEndpoints } from '../../endpoints';
import type { PerformanceSnapshot, PerformanceView } from '../../performance/types';

export function useModelPerformance(enabled: boolean, from: string | undefined, to: string | undefined): PerformanceView | undefined {
  const validDate = /^\d{4}-\d{2}-\d{2}$/;
  const query = enabled && from && to && validDate.test(from) && validDate.test(to) && from <= to
    ? new URLSearchParams({ from, to }).toString() : undefined;
  const [result, setResult] = useState<{ query: string; view: PerformanceView }>();

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    const fetchSnapshot = async () => {
      let delay = 60_000;
      try {
        if (document.visibilityState === 'hidden') return;
        const response = await fetch(`${dashboardEndpoints.performance}?${query}`, {
          cache: 'no-store', signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 403) {
          setResult({ query, view: { status: 'unavailable' } });
          return;
        }
        if (!response.ok) throw new Error('Performance request failed');
        const data = await response.json() as PerformanceSnapshot;
        if (controller.signal.aborted) return;
        if (data.from !== from || data.to !== to || !Array.isArray(data.models)) {
          throw new Error('Performance range mismatch');
        }
        if (data.collecting) delay = 1_500;
        setResult({ query, view: data.collecting && !data.models.length ? { status: 'loading' } : { status: 'ready', data } });
      } catch {
        if (!controller.signal.aborted) setResult(current => current?.query === query && current.view.status === 'ready'
          ? current : { query, view: { status: 'error' } });
      } finally {
        if (!controller.signal.aborted) next = setTimeout(() => void fetchSnapshot(), delay);
      }
    };
    void fetchSnapshot();
    return () => {
      controller.abort();
      clearTimeout(next);
    };
  }, [from, query, to]);

  if (!query) return undefined;
  return result?.query === query ? result.view : { status: 'loading' };
}
