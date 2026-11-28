import 'server-only';

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  computeNextResetAt,
  QUOTA_RESET_CYCLES,
  QUOTA_RESET_KINDS,
  type QuotaResetCreateInput,
  type QuotaResetCycle,
  type QuotaResetKind,
  type QuotaResetRecord,
  type QuotaResetStoreData,
  type QuotaResetUpdateInput,
} from '@/features/operations/types';

const MAX_RECORDS = 500;
const VALID_CYCLES = new Set<string>(QUOTA_RESET_CYCLES);
const VALID_KINDS = new Set<string>(QUOTA_RESET_KINDS);

export class QuotaResetValidationError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
  ) {
    super(code);
  }
}

export function resolveQuotaResetsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.INCEPT_OPS_QUOTA_RESETS_FILE?.trim();
  if (explicit && path.isAbsolute(explicit)) {
    return explicit;
  }
  const dashboardHome = env.INCEPT_DASHBOARD_HOME?.trim();
  if (dashboardHome && path.isAbsolute(dashboardHome)) {
    return path.join(dashboardHome, 'quota-resets.json');
  }
  return path.join(process.cwd(), '.data', 'ops', 'quota-resets.json');
}

function sanitizeText(value: unknown, maxLength: number, required: boolean, code: string): string {
  if (value === undefined || value === null) {
    if (required) throw new QuotaResetValidationError(code);
    return '';
  }
  if (typeof value !== 'string') throw new QuotaResetValidationError(code);
  const trimmed = value.trim();
  if (required && !trimmed) throw new QuotaResetValidationError(code);
  if (trimmed.length > maxLength || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) {
    throw new QuotaResetValidationError(code);
  }
  return trimmed;
}

function sanitizeIso(value: unknown, required: boolean, code: string): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw new QuotaResetValidationError(code);
    return null;
  }
  if (typeof value !== 'string' || value.length > 48) {
    throw new QuotaResetValidationError(code);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new QuotaResetValidationError(code);
  }
  return new Date(parsed).toISOString();
}

function sanitizeCycle(value: unknown): QuotaResetCycle {
  if (typeof value !== 'string' || !VALID_CYCLES.has(value)) {
    throw new QuotaResetValidationError('INVALID_CYCLE');
  }
  return value as QuotaResetCycle;
}

function sanitizeKind(value: unknown): QuotaResetKind {
  if (typeof value !== 'string' || !VALID_KINDS.has(value)) {
    throw new QuotaResetValidationError('INVALID_KIND');
  }
  return value as QuotaResetKind;
}

function sortRecords(records: QuotaResetRecord[]): QuotaResetRecord[] {
  return [...records].sort((a, b) => {
    const diff = Date.parse(b.resetAt) - Date.parse(a.resetAt);
    if (diff !== 0) return diff;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

function isValidStoredRecord(raw: unknown): raw is QuotaResetRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const row = raw as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    row.id.length > 0 &&
    typeof row.provider === 'string' &&
    row.provider.length > 0 &&
    typeof row.accountLabel === 'string' &&
    typeof row.modelScope === 'string' &&
    typeof row.cycle === 'string' &&
    VALID_CYCLES.has(row.cycle) &&
    typeof row.kind === 'string' &&
    VALID_KINDS.has(row.kind) &&
    typeof row.resetAt === 'string' &&
    Number.isFinite(Date.parse(row.resetAt)) &&
    (row.nextResetAt === null || (typeof row.nextResetAt === 'string' && Number.isFinite(Date.parse(row.nextResetAt)))) &&
    typeof row.quotaLabel === 'string' &&
    typeof row.note === 'string' &&
    typeof row.createdAt === 'string' &&
    typeof row.updatedAt === 'string'
  );
}

async function persistStoreAtomic(filePath: string, data: QuotaResetStoreData): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await fs.rename(tempPath, filePath);
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => {});
  }
}

export async function readQuotaResets(filePath = resolveQuotaResetsFilePath()): Promise<QuotaResetStoreData> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown; updatedAt?: unknown; records?: unknown };
    if (parsed?.version !== 1 || !Array.isArray(parsed.records)) {
      return { version: 1, updatedAt: null, records: [] };
    }
    const valid = parsed.records.filter(isValidStoredRecord).slice(0, MAX_RECORDS);
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      records: sortRecords(valid),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { version: 1, updatedAt: null, records: [] };
    }
    throw error;
  }
}

export async function createQuotaReset(
  input: unknown,
  filePath = resolveQuotaResetsFilePath(),
  nowIso = new Date().toISOString(),
): Promise<{ record: QuotaResetRecord; store: QuotaResetStoreData }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new QuotaResetValidationError('INVALID_PAYLOAD');
  }
  const body = input as Record<string, unknown>;
  const provider = sanitizeText(body.provider, 80, true, 'INVALID_PROVIDER');
  const accountLabel = sanitizeText(body.accountLabel, 80, false, 'INVALID_ACCOUNT_LABEL');
  const modelScope = sanitizeText(body.modelScope, 120, false, 'INVALID_MODEL_SCOPE');
  const cycle = sanitizeCycle(body.cycle);
  const kind = sanitizeKind(body.kind);
  const resetAt = sanitizeIso(body.resetAt, true, 'INVALID_RESET_AT')!;
  const explicitNext = body.nextResetAt === undefined
    ? computeNextResetAt(resetAt, cycle)
    : sanitizeIso(body.nextResetAt, false, 'INVALID_NEXT_RESET_AT');
  const quotaLabel = sanitizeText(body.quotaLabel, 80, false, 'INVALID_QUOTA_LABEL');
  const note = sanitizeText(body.note, 500, false, 'INVALID_NOTE');

  const current = await readQuotaResets(filePath);
  const record: QuotaResetRecord = {
    id: randomUUID(),
    provider,
    accountLabel,
    modelScope,
    cycle,
    kind,
    resetAt,
    nextResetAt: explicitNext,
    quotaLabel,
    note,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const records = sortRecords([record, ...current.records]).slice(0, MAX_RECORDS);
  const nextStore: QuotaResetStoreData = {
    version: 1,
    updatedAt: nowIso,
    records,
  };

  await persistStoreAtomic(filePath, nextStore);
  return { record, store: nextStore };
}

export async function updateQuotaReset(
  id: string,
  input: unknown,
  filePath = resolveQuotaResetsFilePath(),
  nowIso = new Date().toISOString(),
): Promise<{ record: QuotaResetRecord; store: QuotaResetStoreData }> {
  if (!id || !/^[a-zA-Z0-9-]{8,64}$/.test(id)) {
    throw new QuotaResetValidationError('INVALID_RECORD_ID');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new QuotaResetValidationError('INVALID_PAYLOAD');
  }
  const body = input as Record<string, unknown>;
  const current = await readQuotaResets(filePath);
  const index = current.records.findIndex((item) => item.id === id);
  if (index === -1) {
    throw new QuotaResetValidationError('RECORD_NOT_FOUND', 404);
  }

  const existing = current.records[index];
  const provider = body.provider !== undefined ? sanitizeText(body.provider, 80, true, 'INVALID_PROVIDER') : existing.provider;
  const accountLabel =
    body.accountLabel !== undefined ? sanitizeText(body.accountLabel, 80, false, 'INVALID_ACCOUNT_LABEL') : existing.accountLabel;
  const modelScope =
    body.modelScope !== undefined ? sanitizeText(body.modelScope, 120, false, 'INVALID_MODEL_SCOPE') : existing.modelScope;
  const cycle = body.cycle !== undefined ? sanitizeCycle(body.cycle) : existing.cycle;
  const kind = body.kind !== undefined ? sanitizeKind(body.kind) : existing.kind;
  const resetAt = body.resetAt !== undefined ? sanitizeIso(body.resetAt, true, 'INVALID_RESET_AT')! : existing.resetAt;
  const nextResetAt =
    body.nextResetAt !== undefined
      ? sanitizeIso(body.nextResetAt, false, 'INVALID_NEXT_RESET_AT')
      : body.resetAt !== undefined || body.cycle !== undefined
        ? computeNextResetAt(resetAt, cycle)
        : existing.nextResetAt;
  const quotaLabel =
    body.quotaLabel !== undefined ? sanitizeText(body.quotaLabel, 80, false, 'INVALID_QUOTA_LABEL') : existing.quotaLabel;
  const note = body.note !== undefined ? sanitizeText(body.note, 500, false, 'INVALID_NOTE') : existing.note;

  const updated: QuotaResetRecord = {
    ...existing,
    provider,
    accountLabel,
    modelScope,
    cycle,
    kind,
    resetAt,
    nextResetAt,
    quotaLabel,
    note,
    updatedAt: nowIso,
  };

  const nextRecords = sortRecords(current.records.map((item) => (item.id === id ? updated : item)));
  const nextStore: QuotaResetStoreData = {
    version: 1,
    updatedAt: nowIso,
    records: nextRecords,
  };

  await persistStoreAtomic(filePath, nextStore);
  return { record: updated, store: nextStore };
}

export async function deleteQuotaReset(
  id: string,
  filePath = resolveQuotaResetsFilePath(),
  nowIso = new Date().toISOString(),
): Promise<{ deletedId: string; store: QuotaResetStoreData }> {
  if (!id || !/^[a-zA-Z0-9-]{8,64}$/.test(id)) {
    throw new QuotaResetValidationError('INVALID_RECORD_ID');
  }
  const current = await readQuotaResets(filePath);
  const exists = current.records.some((item) => item.id === id);
  if (!exists) {
    throw new QuotaResetValidationError('RECORD_NOT_FOUND', 404);
  }
  const nextStore: QuotaResetStoreData = {
    version: 1,
    updatedAt: nowIso,
    records: current.records.filter((item) => item.id !== id),
  };
  await persistStoreAtomic(filePath, nextStore);
  return { deletedId: id, store: nextStore };
}

export type { QuotaResetCreateInput, QuotaResetUpdateInput };
