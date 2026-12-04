import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../client';
import type { AgentIdentity } from './index';
import type { Prisma, SyncJob } from '../../generated/client/index.js';

export const activeJobStates = ['queued', 'dispatched', 'running'];
export const JOB_TTL_MS = 15 * 60_000;
export const JOB_RUNNING_GRACE_MS = 30 * 60_000;

const UUID_PATTERN = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const REASON_PATTERN = /^[A-Z][A-Z0-9_]{0,60}$/;

export function isSyncJobId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function policyHash(sources: string[]): string {
  return createHash('sha256').update(JSON.stringify([...sources].sort())).digest('hex');
}

export class JobError extends Error {
  constructor(
    readonly code: string,
    readonly status = 409,
  ) {
    super(code);
  }
}

function ensure(test: unknown, code: string, status = 409): asserts test {
  if (!test) {
    throw new JobError(code, status);
  }
}

export function publicJob(job: SyncJob) {
  return {
    ...job,
    startRevision: job.startRevision === null ? null : Number(job.startRevision),
    dataRevision: job.dataRevision === null ? null : Number(job.dataRevision),
  };
}

export async function requireSyncOwner(
  sessionId: string,
  tx: Prisma.TransactionClient = prisma,
): Promise<string> {
  const session = await tx.accessSession.findUnique({
    where: { id: sessionId },
    include: { ownerAccount: true },
  });
  ensure(
    session?.role === 'owner'
      && !session.revokedAt
      && session.expiresAt
      && session.expiresAt > new Date()
      && session.ownerAccount?.totpCiphertext
      && session.credentialVersion === session.ownerAccount.credentialVersion,
    'FORBIDDEN',
    403,
  );
  return session!.ownerAccountId!;
}

export async function expireJobs(deviceId?: string): Promise<void> {
  const now = new Date();
  const scope = deviceId ? { deviceId } : {};

  await prisma.syncJob.updateMany({
    where: { ...scope, status: { in: ['queued', 'dispatched'] }, expiresAt: { lte: now } },
    data: { status: 'expired', activeKey: null, finishedAt: now, errorCode: 'JOB_EXPIRED' },
  });

  await prisma.syncJob.updateMany({
    where: {
      ...scope,
      status: 'running',
      OR: [
        { expiresAt: { lte: now } },
        { startedAt: { lte: new Date(now.getTime() - JOB_RUNNING_GRACE_MS) } },
      ],
    },
    data: { status: 'expired', activeKey: null, finishedAt: now, errorCode: 'JOB_EXPIRED' },
  });
}

export async function createSyncJob(
  sessionId: string,
  deviceId: string,
  idempotencyKey: string,
  online: boolean,
) {
  ensure(isSyncJobId(deviceId) && isSyncJobId(idempotencyKey), 'INVALID_JOB_REQUEST', 400);

  return prisma.$transaction(async tx => {
    const owner = await requireSyncOwner(sessionId, tx);
    await tx.$queryRaw`SELECT id FROM agent_devices WHERE id=${deviceId} FOR UPDATE`;

    const device = await tx.agentDevice.findFirst({
      where: { id: deviceId, ownerAccountId: owner, revokedAt: null },
    });
    ensure(device, 'DEVICE_NOT_FOUND', 404);

    const previous = await tx.syncJob.findUnique({
      where: { ownerAccountId_idempotencyKey: { ownerAccountId: owner, idempotencyKey } },
    });
    if (previous) {
      ensure(previous.deviceId === deviceId, 'IDEMPOTENCY_CONFLICT');
      return publicJob(previous);
    }

    const now = new Date();
    await tx.syncJob.updateMany({
      where: { deviceId, status: { in: ['queued', 'dispatched'] }, expiresAt: { lte: now } },
      data: { status: 'expired', activeKey: null, finishedAt: now, errorCode: 'JOB_EXPIRED' },
    });
    await tx.syncJob.updateMany({
      where: { deviceId, status: 'running', startedAt: { lte: new Date(now.getTime() - JOB_RUNNING_GRACE_MS) } },
      data: { status: 'expired', activeKey: null, finishedAt: now, errorCode: 'JOB_EXPIRED' },
    });

    const pending = await tx.syncJob.findUnique({ where: { activeKey: deviceId } });
    if (pending) return publicJob(pending);

    const recent = await tx.syncJob.count({
      where: { deviceId, createdAt: { gt: new Date(Date.now() - 60_000) } },
    });
    ensure(recent < 12, 'JOB_RATE_LIMIT', 429);

    const job = await tx.syncJob.create({
      data: {
        id: randomUUID(),
        ownerAccountId: owner,
        deviceId,
        idempotencyKey,
        status: online ? 'queued' : 'offline',
        activeKey: online ? deviceId : null,
        credentialVersion: device!.credentialVersion,
        policyHash: policyHash(device!.allowedSources),
        expiresAt: new Date(Date.now() + JOB_TTL_MS),
        ...(online ? {} : { finishedAt: now, errorCode: 'DEVICE_OFFLINE' }),
      },
    });

    await tx.securityAudit.create({
      data: {
        actorId: owner,
        sessionId,
        action: 'sync.job.create',
        targetId: job.id,
        result: job.status,
      },
    });
    return publicJob(job);
  });
}

export async function getSyncJob(id: string, owner: string) {
  await expireJobs();
  const job = await prisma.syncJob.findFirst({ where: { id, ownerAccountId: owner } });
  ensure(job, 'JOB_NOT_FOUND', 404);
  return publicJob(job!);
}

export async function deviceJob(
  id: string,
  identity: AgentIdentity,
  tx: Prisma.TransactionClient = prisma,
) {
  const job = await tx.syncJob.findFirst({
    where: { id, deviceId: identity.deviceId, ownerAccountId: identity.ownerAccountId },
  });
  ensure(job, 'JOB_NOT_FOUND', 404);
  ensure(
    job!.credentialVersion === identity.version && job!.policyHash === policyHash(identity.allowedSources),
    'JOB_AUTH_CHANGED',
    403,
  );
  return job!;
}

export async function beginSyncJob(id: string, identity: AgentIdentity, revision: number) {
  await expireJobs(identity.deviceId);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM sync_jobs WHERE id=${id}::uuid FOR UPDATE`;
    const job = await deviceJob(id, identity, tx);
    ensure(activeJobStates.includes(job.status) && job.expiresAt > new Date(), 'JOB_TERMINAL');
    if (job.status === 'running') return publicJob(job);

    const startedAt = new Date();
    // Align the running deadline returned to the Agent with the server's running grace window.
    const runningExpiresAt = new Date(Math.max(job.expiresAt.getTime(), startedAt.getTime() + JOB_RUNNING_GRACE_MS));
    const updated = await tx.syncJob.update({
      where: { id },
      data: {
        status: 'running',
        startedAt,
        startRevision: BigInt(revision),
        expiresAt: runningExpiresAt,
      },
    });
    return publicJob(updated);
  });
}

export async function abandonSyncJob(id: string, identity: AgentIdentity, reason = 'JOB_EXPIRED') {
  const safeReason = REASON_PATTERN.test(reason) ? reason : 'JOB_EXPIRED';
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM sync_jobs WHERE id=${id}::uuid FOR UPDATE`;
    const job = await deviceJob(id, identity, tx);
    const device = await tx.agentDevice.findUnique({ where: { id: identity.deviceId } });
    ensure(
      device
        && !device.revokedAt
        && device.credentialVersion === identity.version
        && policyHash(device.allowedSources) === job.policyHash,
      'JOB_AUTH_CHANGED',
      403,
    );

    if (!activeJobStates.includes(job.status)) return publicJob(job);

    const status = safeReason === 'JOB_EXPIRED' ? 'expired' : 'failed';
    const updated = await tx.syncJob.update({
      where: { id },
      data: { status, activeKey: null, finishedAt: new Date(), errorCode: safeReason },
    });
    await tx.securityAudit.create({
      data: {
        actorId: identity.deviceId,
        action: 'sync.job.abandon',
        targetId: id,
        result: status,
      },
    });
    return publicJob(updated);
  });
}

export type JobCompletion = {
  scanId: string;
  collectedAt: string;
  issues: number;
  pending: number;
  review: number;
  batches: string[];
  lineageHash: string;
  reviewTotal?: number;
  reviewNew?: number;
  held?: number;
  warnings?: number;
  blockingIssues?: number;
  newTokens?: number;
};

export type NormalizedJobStatus = {
  status: 'completed' | 'completed_no_change' | 'partial' | 'review_required';
  reviewTotal: number;
  reviewNew: number;
  held: number;
  warnings: number;
  blockingIssues: number;
  newTokens: number;
};

export function jobStatus(
  completion: JobCompletion,
  verified: { changed: boolean; lineageHash: string },
  priorReviewTotal = 0,
): NormalizedJobStatus {
  const reviewTotal = completion.reviewTotal ?? completion.review;
  const reviewNew = Math.min(reviewTotal, completion.reviewNew ?? Math.max(0, reviewTotal - priorReviewTotal));
  const held = completion.held ?? 0;
  const warnings = completion.warnings ?? 0;
  const newTokens = completion.newTokens ?? 0;
  // Old Agents only sent total collector issues; treat them as blocking unless split explicitly.
  const blockingIssues = completion.blockingIssues ?? completion.issues;

  const status = completion.lineageHash !== verified.lineageHash || reviewNew > 0 || held > 0
    ? 'review_required'
    : blockingIssues > 0 || completion.pending > 0
      ? 'partial'
      : verified.changed
        ? 'completed'
        : 'completed_no_change';

  return { status, reviewTotal, reviewNew, held, warnings, blockingIssues, newTokens };
}

export async function finishSyncJob(
  id: string,
  identity: AgentIdentity,
  completion: JobCompletion,
  verified: { dataRevision: number; changed: boolean; lineageHash: string },
  completionHash: string,
) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM sync_jobs WHERE id=${id}::uuid FOR UPDATE`;
    const job = await deviceJob(id, identity, tx);
    const device = await tx.agentDevice.findUnique({ where: { id: identity.deviceId } });
    ensure(
      device
        && !device.revokedAt
        && device.credentialVersion === identity.version
        && policyHash(device.allowedSources) === job.policyHash,
      'JOB_AUTH_CHANGED',
      403,
    );

    if (job.completionHash) {
      ensure(job.completionHash === completionHash, 'COMPLETION_REPLAY_CONFLICT');
      return publicJob(job);
    }

    ensure(job.status === 'running', 'JOB_TERMINAL');
    const collectedMs = Date.parse(completion.collectedAt);
    ensure(
      collectedMs >= job.startedAt!.getTime() - 1000 && collectedMs <= Date.now() + 30_000,
      'INVALID_SCAN_TIME',
      400,
    );

    const prior = await tx.syncJob.findFirst({
      where: {
        deviceId: identity.deviceId,
        ownerAccountId: identity.ownerAccountId,
        finishedAt: { lt: job.startedAt! },
        status: { notIn: activeJobStates },
      },
      orderBy: { finishedAt: 'desc' },
      select: { result: true },
    });

    const priorResult = prior?.result as Partial<JobCompletion> | null | undefined;
    const normalized = jobStatus(completion, verified, Number(priorResult?.reviewTotal ?? priorResult?.review ?? 0));
    const result = { ...completion, ...normalized };
    const status = normalized.status;

    const updated = await tx.syncJob.update({
      where: { id },
      data: {
        status,
        activeKey: null,
        finishedAt: new Date(),
        dataRevision: BigInt(verified.dataRevision),
        completionHash,
        result: result as unknown as Prisma.InputJsonValue,
        errorCode: status === 'partial'
          ? 'SOURCE_OR_UPLOAD_INCOMPLETE'
          : status === 'review_required'
            ? 'REVIEW_REQUIRED'
            : null,
      },
    });

    await tx.securityAudit.create({
      data: {
        actorId: identity.deviceId,
        action: 'sync.job.complete',
        targetId: id,
        result: status,
      },
    });
    return publicJob(updated);
  });
}
