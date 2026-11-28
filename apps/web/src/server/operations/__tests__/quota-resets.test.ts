import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  createQuotaReset,
  deleteQuotaReset,
  QuotaResetValidationError,
  readQuotaResets,
  updateQuotaReset,
} from '../quota-resets';

let tempDir: string;
let storeFile: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'incept-quota-resets-'));
  storeFile = path.join(tempDir, 'quota-resets.json');
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe('quota-resets store', () => {
  it('returns empty store when file does not exist', async () => {
    const store = await readQuotaResets(storeFile);
    expect(store).toEqual({ version: 1, updatedAt: null, records: [] });
  });

  it('creates, auto-calculates nextResetAt, sorts, updates, and deletes records', async () => {
    const first = await createQuotaReset(
      {
        provider: 'Claude Code',
        accountLabel: 'Max 20x',
        modelScope: 'Opus / Sonnet',
        cycle: 'rolling_5h',
        kind: 'reset',
        resetAt: '2026-11-28T10:00:00.000Z',
        quotaLabel: '100%',
        note: 'Morning window',
      },
      storeFile,
      '2026-11-28T10:01:00.000Z',
    );

    expect(first.record.nextResetAt).toBe('2026-11-28T15:00:00.000Z');
    expect(first.store.records).toHaveLength(1);

    const second = await createQuotaReset(
      {
        provider: 'Codex',
        accountLabel: 'Pro',
        modelScope: 'GPT-5',
        cycle: 'weekly',
        kind: 'exhausted',
        resetAt: '2026-11-28T12:00:00.000Z',
      },
      storeFile,
      '2026-11-28T12:01:00.000Z',
    );

    expect(second.record.nextResetAt).toBe('2026-12-05T12:00:00.000Z');
    // Newer resetAt comes first
    expect(second.store.records.map((r) => r.provider)).toEqual(['Codex', 'Claude Code']);

    const updated = await updateQuotaReset(
      first.record.id,
      { cycle: 'manual', nextResetAt: null, note: 'Updated note' },
      storeFile,
      '2026-11-28T13:00:00.000Z',
    );
    expect(updated.record.cycle).toBe('manual');
    expect(updated.record.nextResetAt).toBeNull();
    expect(updated.record.note).toBe('Updated note');

    const deleted = await deleteQuotaReset(first.record.id, storeFile, '2026-11-28T14:00:00.000Z');
    expect(deleted.deletedId).toBe(first.record.id);
    expect(deleted.store.records).toHaveLength(1);
    expect(deleted.store.records[0]?.provider).toBe('Codex');
  });

  it('rejects invalid payloads and missing ids', async () => {
    await expect(
      createQuotaReset({ provider: '', cycle: 'daily', kind: 'reset', resetAt: '2026-11-28T10:00:00.000Z' }, storeFile),
    ).rejects.toMatchObject({ code: 'INVALID_PROVIDER', status: 400 });

    await expect(
      createQuotaReset({ provider: 'Kimi', cycle: 'yearly', kind: 'reset', resetAt: '2026-11-28T10:00:00.000Z' }, storeFile),
    ).rejects.toBeInstanceOf(QuotaResetValidationError);

    await expect(
      createQuotaReset({ provider: 'Kimi', cycle: 'daily', kind: 'reset', resetAt: 'not-a-date' }, storeFile),
    ).rejects.toMatchObject({ code: 'INVALID_RESET_AT', status: 400 });

    await expect(
      deleteQuotaReset('00000000-0000-4000-8000-000000000000', storeFile),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
  });
});
