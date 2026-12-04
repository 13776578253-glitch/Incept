import { parentPort, workerData } from 'node:worker_threads';
import { collectLocalPerformance } from './local';
import { ingestPerformance } from './store';
import { isPerformanceObservation } from './types';

const { home, file, owner = 'owner' } = workerData as { home: string; file: string; owner?: string };
let previous = new Map<string, string>();

parentPort?.on('message', () => {
  try {
    const observations = collectLocalPerformance(home).filter(isPerformanceObservation);
    const next = new Map<string, string>();
    const changed = observations.filter(row => {
      const key = `${row.source}:${row.key}`;
      const evidence = JSON.stringify(row);
      next.set(key, evidence);
      return evidence !== previous.get(key);
    });
    // The first backfill is idempotent. Later cycles write only added or amended samples.
    const count = ingestPerformance(changed, 'local', owner, file);
    previous = next;
    parentPort?.postMessage({ count });
  } catch {
    parentPort?.postMessage({ error: true });
  }
});
