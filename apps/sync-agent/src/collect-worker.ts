import { parentPort, workerData } from 'node:worker_threads';
import { captureHome } from '@incept/dashboard/capture';

captureHome(workerData.home, workerData.snapshot, workerData.allowed, workerData.parents, {
  tolerantIncomplete: workerData.tolerantIncomplete === true,
  recoveryRanges: workerData.recoveryRanges,
  autoReviewSessions: workerData.autoReviewSessions,
  independentRequests: workerData.independentRequests,
  independentRequestsAfterMs: workerData.independentRequestsAfterMs,
  requestUsageGapAfterMs: workerData.requestUsageGapAfterMs,
  minObservedAtMs: workerData.minObservedAtMs,
})
  .then(result => parentPort?.postMessage({ result }))
  .catch(() => parentPort?.postMessage({ error: 'SOURCE_CAPTURE_FAILED' }));
