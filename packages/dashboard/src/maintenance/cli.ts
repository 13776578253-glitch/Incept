import {runMaintenance} from './index';
import { isMainThread, workerData } from 'node:worker_threads';
import { updateManagedBilling } from '../sync/managed-billing';

if (!isMainThread && workerData?.pricing === true) {
  updateManagedBilling(workerData.input, workerData.now, workerData.allowBootstrap);
} else {
  runMaintenance().then(result => {
    console.log(JSON.stringify(result));
    if ('ok' in result && !result.ok) process.exitCode = 2;
  }).catch(() => {
    console.error(JSON.stringify({ ok: false, error: 'MAINTENANCE_FAILED' }));
    process.exitCode = 1;
  });
}
