import 'server-only';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { performanceDatabaseFile } from './store';

type Scheduler = { file: string; home: string; owner: string; entry: { file: string; modifiedAt: number }; worker?: Worker; pending: boolean;
  next?: ReturnType<typeof setTimeout>; deadline?: ReturnType<typeof setTimeout> };
const stateKey = Symbol.for('incept.dashboard.performance.scheduler');
const host = globalThis as Record<PropertyKey, unknown>;

function workerFile() {
  for (let directory = process.cwd();;) {
    const candidate = join(directory, 'packages/dashboard/dist/dashboard-performance-worker.mjs');
    try {
      return { file: candidate, modifiedAt: statSync(candidate).mtimeMs };
    } catch { /* The worker bundle lives at the monorepo root. */ }
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function closeWorker(state: Scheduler) {
  const worker = state.worker;
  state.worker = undefined;
  clearTimeout(state.deadline);
  void worker?.terminate();
}

function collect(state: Scheduler) {
  if (!state.worker) {
    const worker = Reflect.construct(Worker, [state.entry.file, {
      workerData: { home: state.home, file: state.file, owner: state.owner },
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    }]) as Worker;
    state.worker = worker;
    worker.on('message', (message: { error?: boolean }) => {
      if (state.worker !== worker) return;
      if (message.error) console.warn(JSON.stringify({ event: 'performance_local_collection_failed' }));
      scheduleNext(state);
    });
    worker.on('error', () => recover());
    worker.on('exit', () => recover());
    worker.unref();
    function recover() {
      if (state.worker !== worker) return;
      console.warn(JSON.stringify({ event: 'performance_local_worker_stopped' }));
      closeWorker(state);
      scheduleNext(state);
    }
  }
  state.pending = true;
  state.deadline = setTimeout(() => {
    closeWorker(state);
    scheduleNext(state);
  }, 120_000);
  state.deadline.unref();
  state.worker.postMessage('collect');
}

function scheduleNext(state: Scheduler) {
  clearTimeout(state.deadline);
  state.pending = false;
  if (host[stateKey] !== state) return;
  state.next = setTimeout(() => collect(state), 60_000);
  state.next.unref();
}

export function startLocalPerformanceCollection(owner = 'owner') {
  const config = process.env.INCEPT_PERFORMANCE_LOCAL_COLLECTION;
  if (config !== '1' && (config === '0' || process.env.NODE_ENV !== 'development')) return false;
  const home = resolve(process.env.INCEPT_PERFORMANCE_LOCAL_HOME ?? process.env.INCEPT_DASHBOARD_HOME ?? homedir());
  const file = performanceDatabaseFile();
  const entry = workerFile();
  if (!entry) return false;
  const previous = host[stateKey] as Scheduler | undefined;
  if (previous?.file === file && previous.home === home && previous.owner === owner && previous.entry?.modifiedAt === entry.modifiedAt) {
    return previous.pending;
  }
  if (previous) {
    clearTimeout(previous.next);
    closeWorker(previous);
  }
  const state: Scheduler = { home, file, owner, entry, pending: false };
  host[stateKey] = state;
  collect(state);
  return state.pending;
}
