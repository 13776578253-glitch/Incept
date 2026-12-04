import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { CompatibleSyncService, listReviewSummaries, resolveScope } from './ledger';
import { SyncError, requireSync } from './wire';
import { ImportError } from '../adapters/local/imports/validation';
import { capacityState, checkpointWal, guardCapacity } from './capacity';
import { DEFAULT_CAPACITY, SyncTransportError, type SyncWork } from './protocol';
import { projection, projectionAllRanges } from '../usage/read';
import { hash } from '../adapters/local/imports/identity';
import { readSyncDatabaseVersion, syncDatabaseFileIdentity } from './database-version';
import { usageRanges } from '../domain';
import type { SyncActor } from '../domain/sync';

if (!parentPort) throw new Error('WORKER_REQUIRED');

const readOnlyMode = workerData.readOnly === true;
const trusted = workerData.trusted === true;

function formatWorkerError(error: unknown) {
  const code = error instanceof ImportError
    ? 'INVALID_TRANSFER'
    : error instanceof SyncError || error instanceof SyncTransportError
      ? error.code
      : 'BACKEND_UNAVAILABLE';
  return {
    code,
    status: error instanceof ImportError
      ? 400
      : error instanceof SyncTransportError
        ? error.status
        : undefined,
    retryAfter: error instanceof SyncTransportError ? error.retryAfter : undefined,
  };
}

function buildMetrics(started: number, cpu: NodeJS.CpuUsage, busyRetries: number) {
  const used = process.cpuUsage(cpu);
  return {
    wallMs: performance.now() - started,
    cpuMs: (used.user + used.system) / 1000,
    rssBytes: process.memoryUsage().rss,
    heapBytes: process.memoryUsage().heapUsed,
    busyRetries,
  };
}

function startReadOnlyProjectionWorker(): void {
  // Dedicated read-only projection worker: never acquires SQLite write locks or
  // blocks begin/stage/commit uploads, and computes all 4 windows in one read.
  const db = new DatabaseSync(workerData.path, { readOnly: true });
  const serviceFileIdentity = syncDatabaseFileIdentity(workerData.path);
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; PRAGMA cache_size=-8192;');

  const readService = {
    db,
    revision: () =>
      Number((db.prepare('SELECT data_revision r FROM sync_meta WHERE id=1').get() as { r?: number } | undefined)?.r ?? 0),
    owner: (actor: SyncActor) => {
      requireSync(actor.role === 'owner' && !!actor.subject && !!actor.reason, 'EXPLICIT_OWNER_REQUIRED');
    },
  };

  parentPort!.on('message', ({ id, work }: { id: number; work: SyncWork }) => {
    const started = performance.now();
    const cpu = process.cpuUsage();
    try {
      if (work.op !== 'projection-snapshots') {
        throw new SyncTransportError('UNKNOWN_OPERATION', 400, 0);
      }
      readService.owner(work.actor);
      requireSync(trusted, 'TRUSTED_PROJECTION_REQUIRED');

      const before = readSyncDatabaseVersion(workerData.path);
      requireSync(
        serviceFileIdentity === syncDatabaseFileIdentity(workerData.path)
          && before.identity === work.identity
          && before.revision === work.revision
          && readService.revision() === work.revision,
        'SNAPSHOT_VERSION_CHANGED',
      );

      const snapshots = projectionAllRanges(readService, work.home, usageRanges, work.revision, undefined, work.now);
      for (const range of usageRanges) {
        requireSync(snapshots[range]?.sync?.dataRevision === work.revision, 'SNAPSHOT_VERSION_CHANGED');
      }

      const after = readSyncDatabaseVersion(workerData.path);
      requireSync(after.identity === before.identity && after.revision === before.revision, 'SNAPSHOT_VERSION_CHANGED');

      parentPort!.postMessage({ id, result: snapshots, metrics: buildMetrics(started, cpu, 0) });
    } catch (error) {
      parentPort!.postMessage({ id, error: formatWorkerError(error) });
    }
  });
}

function startWriteWorker(): void {
  const service = new CompatibleSyncService(workerData.path, {
    externalLegacyPath: trusted ? undefined : workerData.legacyPath,
  });
  const serviceFileIdentity = syncDatabaseFileIdentity(workerData.path);
  service.db.exec('PRAGMA cache_size=-8192; PRAGMA wal_autocheckpoint=512;');

  const policy = workerData.policy ?? DEFAULT_CAPACITY;
  let lastCheckpoint = 0;

  function maintain() {
    lastCheckpoint = Date.now();
    return checkpointWal(service.db);
  }

  const idleMaintenance = setInterval(() => {
    if (Date.now() - lastCheckpoint >= 30_000) maintain();
  }, 30_000);
  idleMaintenance.unref();

  function verifyDeviceBatchPermission(work: SyncWork): void {
    if (work.actor.role !== 'device' || !work.allowedSources || !('batch' in work)) return;

    const staged = service.db
      .prepare('SELECT header_json FROM sync_staging WHERE device_id=? AND batch_id=?')
      .get(work.actor.deviceId, work.batch);
    const receipt = service.receipt(work.actor.deviceId, work.batch);
    const prior = staged ?? (
      receipt
        ? (service.db.prepare('SELECT header_json FROM sync_manifests WHERE id=?').get(receipt.manifestHash)
          ?? service.db.prepare('SELECT header_json FROM sync_reviews WHERE manifest_id=?').get(receipt.manifestHash))
        : undefined
    );

    if (!prior) return;
    const scope = JSON.parse(String(prior.header_json)).manifest.scope;
    if (!work.allowedSources.includes(scope.source) || (work.op !== 'status' && scope.stream && !work.independentRequests)) {
      throw new SyncTransportError('FORBIDDEN', 403, 0);
    }
  }

  function handleBatchStatus(work: Extract<SyncWork, { op: 'status' }>) {
    requireSync(work.actor.role === 'device' && work.actor.deviceId === work.device, 'DEVICE_MISMATCH');
    const receipt = service.receipt(work.device, work.batch);

    if (receipt) {
      const linked = service.db.prepare(`
        SELECT reference FROM sync_audit
        WHERE operation = 'review-receipt-link/1'
          AND json_extract(reference, '$.device') = ?
          AND json_extract(reference, '$.batch') = ?
        ORDER BY id DESC LIMIT 1
      `).get(work.device, work.batch) as { reference?: string } | undefined;

      const linkedReviewId = linked?.reference ? Number(JSON.parse(linked.reference).reviewId) : null;
      const review = (linkedReviewId
        ? service.db
            .prepare('SELECT r.id, x.resolution_json FROM sync_reviews r LEFT JOIN sync_review_resolutions x ON x.review_id=r.id WHERE r.id=? LIMIT 1')
            .get(linkedReviewId)
        : undefined)
        ?? service.db
          .prepare('SELECT r.id, x.resolution_json FROM sync_reviews r LEFT JOIN sync_review_resolutions x ON x.review_id=r.id WHERE r.manifest_id=? LIMIT 1')
          .get(receipt.manifestHash)
        ?? service.db
          .prepare("SELECT r.id, x.resolution_json FROM sync_reviews r LEFT JOIN sync_review_resolutions x ON x.review_id=r.id WHERE json_extract(r.header_json,'$.batchId')=? LIMIT 1")
          .get(work.batch);

      return {
        state: receipt.status,
        receipt,
        dataRevision: service.revision(),
        review: review
          ? {
              id: Number(review.id),
              resolution: review.resolution_json ? JSON.parse(String(review.resolution_json)) : null,
            }
          : null,
      };
    }

    const row = service.db
      .prepare('SELECT next_offset, expires_at FROM sync_staging WHERE device_id=? AND batch_id=?')
      .get(work.device, work.batch);
    if (!row) throw new SyncTransportError('BATCH_NOT_FOUND', 404, 0);

    return {
      state: Number(row.expires_at) <= Date.now() ? 'expired' : 'staging',
      nextOffset: Number(row.next_offset),
      expiresAt: Number(row.expires_at),
      dataRevision: service.revision(),
    };
  }

  function dispatchWork(work: SyncWork): unknown {
    verifyDeviceBatchPermission(work);

    switch (work.op) {
      case 'checkpoint':
        return { dataRevision: service.revision() };

      case 'verify-job': {
        requireSync(work.actor.role === 'device' && work.device === work.actor.deviceId, 'DEVICE_MISMATCH');
        let changed = false;
        let revision = service.revision();

        for (const batch of work.batches) {
          const receipt = service.receipt(work.device, batch);
          requireSync(receipt?.status === 'committed', 'UNCONFIRMED_JOB_RECEIPT');
          const manifestRow = service.db
            .prepare('SELECT header_json FROM sync_manifests WHERE id=?')
            .get(receipt.manifestHash);
          requireSync(manifestRow, 'UNCONFIRMED_JOB_RECEIPT');
          if (work.allowedSources) {
            requireSync(
              work.allowedSources.includes(JSON.parse(String(manifestRow.header_json)).manifest.scope.source),
              'DEVICE_MISMATCH',
            );
          }
          changed ||= receipt.dataRevision > work.since && receipt.outcome !== 'unchanged';
          revision = Math.max(revision, receipt.dataRevision);
        }

        const heads = service.db.prepare(`
          SELECT s.scope_id, s.head_manifest, s.visible_generation, s.fenced
          FROM sync_scopes s
          JOIN sync_origins o ON o.scope_id = s.scope_id
          WHERE json_extract(o.scope_json, '$.deviceId') = ?
            AND s.head_manifest IS NOT NULL
          ORDER BY s.scope_id
        `).all(work.device).map(r => [r.scope_id, r.head_manifest, r.visible_generation, r.fenced]);

        return { dataRevision: revision, changed, lineageHash: hash(heads) };
      }

      case 'projection':
        service.owner(work.actor);
        return projection(service, work.home, work.range, work.minimumRevision, trusted ? undefined : workerData.legacyPath);

      case 'projection-snapshots': {
        service.owner(work.actor);
        requireSync(trusted, 'TRUSTED_PROJECTION_REQUIRED');
        const before = readSyncDatabaseVersion(workerData.path);
        requireSync(
          serviceFileIdentity === syncDatabaseFileIdentity(workerData.path)
            && before.identity === work.identity
            && before.revision === work.revision
            && service.revision() === work.revision,
          'SNAPSHOT_VERSION_CHANGED',
        );
        const snapshots = projectionAllRanges(service, work.home, usageRanges, work.revision, undefined, work.now);
        for (const range of usageRanges) {
          requireSync(snapshots[range]?.sync?.dataRevision === work.revision, 'SNAPSHOT_VERSION_CHANGED');
        }
        const after = readSyncDatabaseVersion(workerData.path);
        requireSync(after.identity === before.identity && after.revision === before.revision, 'SNAPSHOT_VERSION_CHANGED');
        return snapshots;
      }

      case 'resolve':
        if (work.stream && !work.independentRequests) {
          throw new SyncTransportError('FORBIDDEN', 403, 0);
        }
        return resolveScope(
          service,
          { source: work.source, sessionId: work.sessionId, stream: work.stream },
          work.actor,
          trusted ? undefined : workerData.legacyPath,
        );

      case 'begin': {
        if (work.header.manifest.scope.stream && !work.independentRequests) {
          throw new SyncTransportError('FORBIDDEN', 403, 0);
        }
        requireSync(
          work.actor.role === 'device' && work.header.manifest.scope.deviceId === work.actor.deviceId,
          'DEVICE_MISMATCH',
        );
        // A device may reclaim only its own expired staging.
        const device = work.actor.deviceId;
        service.transaction(() => {
          const expired = service.db
            .prepare('SELECT batch_id FROM sync_staging WHERE device_id=? AND expires_at<=?')
            .all(device, Date.now());
          for (const row of expired) {
            service.clearStage(device, String(row.batch_id));
          }
        });

        const existing = service.db
          .prepare('SELECT 1 FROM sync_staging WHERE device_id=? AND batch_id=?')
          .get(device, work.header.batchId);
        if (!existing && !service.receipt(device, work.header.batchId)) {
          if (work.header.manifest.recordCount > (policy.maxBatchRecords ?? 100_000)) {
            throw new SyncTransportError('LARGE_BATCH_DEFERRED', 429, 300);
          }
          guardCapacity(capacityState(service.path, service.db, policy));
          const active = service.db
            .prepare('SELECT COUNT(*) n FROM sync_staging WHERE device_id=? AND expires_at>?')
            .get(device, Date.now())!;
          if (Number(active.n) >= 4) {
            throw new SyncTransportError('DEVICE_BATCH_LIMIT', 429, 60);
          }
        }
        return service.begin(work.header, work.actor);
      }

      case 'stage':
        guardCapacity(capacityState(service.path, service.db, policy));
        return { nextOffset: service.stage(work.device, work.batch, work.offset, work.records, work.actor) };

      case 'commit': {
        const receipt = service.commit(work.device, work.batch, work.actor);
        if (Date.now() - lastCheckpoint >= 30_000) maintain();
        return { receipt };
      }

      case 'status':
        return handleBatchStatus(work);

      case 'register':
        service.register(work.scope, work.label, work.actor);
        return { registered: true };

      case 'capacity':
        service.owner(work.actor);
        return {
          ...capacityState(service.path, service.db, policy),
          dataRevision: service.revision(),
          busyRetries: service.busyRetryCount,
          recent: service.db
            .prepare('SELECT device_id, COUNT(*) receipts FROM sync_receipts GROUP BY device_id LIMIT 1000')
            .all(),
        };

      case 'cleanup':
        service.owner(work.actor);
        return { removed: service.cleanup() };

      case 'maintain':
        service.owner(work.actor);
        return { ...maintain(), dataRevision: service.revision() };

      case 'reviews':
        service.owner(work.actor);
        return { reviews: listReviewSummaries(service.db) };

      default:
        throw new SyncTransportError('UNKNOWN_OPERATION', 400, 0);
    }
  }

  parentPort!.on('message', ({ id, work }: { id: number; work: SyncWork }) => {
    const started = performance.now();
    const cpu = process.cpuUsage();
    try {
      const result = dispatchWork(work);
      parentPort!.postMessage({ id, result, metrics: buildMetrics(started, cpu, service.busyRetryCount) });
    } catch (error) {
      parentPort!.postMessage({ id, error: formatWorkerError(error) });
    }
  });
}

if (readOnlyMode) {
  startReadOnlyProjectionWorker();
} else {
  startWriteWorker();
}
