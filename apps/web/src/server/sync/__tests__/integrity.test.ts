import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  readDeviceIntegrityMap,
  validateDeviceIntegrityPayload,
  writeDeviceIntegrityReport,
} from '../integrity';

describe('device pre-commit integrity report store', () => {
  it('validates sanitized integrity payloads and persists per-device reports atomically', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'incept-integrity-store-'));
    try {
      const file = path.join(dir, 'device-integrity.json');
      const report = validateDeviceIntegrityPayload({
        version: 1,
        collectedAt: '2026-11-28T10:00:00.000Z',
        outcome: 'partial_success',
        lastConfirmedRevision: 4633,
        totalIsolatedSessions: 116,
        actionableSessions: 2,
        totalBlockedRecords: 347,
        totalBlockedTokens: 88084618,
        earliestAffectedAt: '2026-11-26T08:00:00.000Z',
        requestUsageGaps: [{ source: 'commandcode', reason: 'SUBAGENT_USAGE_UNSTRUCTURED', records: 10, reportedTokens: 181374 }],
        reportedUsageBuckets: [{ source: 'commandcode', date: '2026-11-28', hour: 23, model: 'deepseek/deepseek-v4.1-flash', records: 10, reportedTokens: 181374 }],
        collectorSessionIssues: [{ source: 'kimiCode', sessionHash: 'ff12de346780', reason: 'INVALID_USAGE_RECORD' }],
        requestUsageSync: [{ source: 'codex', observedRecords: 4, pendingScopes: 1, reviewScopes: 0, committedRecords: 2 }],
        items: [
          {
            source: 'codex',
            sessionHash: '6a9be12c6ea0',
            models: ['gpt-6.2-sol'],
            reason: 'ROTATION_UNVERIFIED',
            affectedRecords: 426,
            blockedRecords: 277,
            blockedTokens: 67624768,
            firstAffectedAt: '2026-11-26T08:00:00.000Z',
            lastAffectedAt: '2026-11-28T09:50:00.000Z',
            lastConfirmedRevision: 4345,
          },
        ],
      }, '2026-11-28T10:00:05.000Z');

      writeDeviceIntegrityReport(file, 'device-a', report);
      const map = readDeviceIntegrityMap(file);
      expect(map['device-a']?.actionableSessions).toBe(2);
      expect(map['device-a']?.totalBlockedTokens).toBe(88084618);
      expect(map['device-a']?.items[0]?.models).toEqual(['gpt-6.2-sol']);
      expect(map['device-a']?.requestUsageGaps?.[0].reportedTokens).toBe(181374);
      expect(map['device-a']?.reportedUsageBuckets?.[0]).toEqual({
        source: 'commandcode',
        date: '2026-11-28',
        hour: 23,
        model: 'deepseek/deepseek-v4.1-flash',
        records: 10,
        reportedTokens: 181374,
      });
      expect(map['device-a']?.collectorSessionIssues?.[0].reason).toBe('INVALID_USAGE_RECORD');
      expect(map['device-a']?.requestUsageSync?.[0].committedRecords).toBe(2);
      writeDeviceIntegrityReport(file, 'device-a', { ...report, collectedAt: '2026-11-28T09:59:59.000Z', requestUsageGaps: [] });
      expect(readDeviceIntegrityMap(file)['device-a']?.requestUsageGaps).toHaveLength(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unexpected private fields or raw session identifiers', () => {
    expect(() =>
      validateDeviceIntegrityPayload({
        version: 1,
        collectedAt: '2026-11-28T10:00:00.000Z',
        outcome: 'partial_success',
        lastConfirmedRevision: 4633,
        totalIsolatedSessions: 1,
        actionableSessions: 1,
        totalBlockedRecords: 1,
        totalBlockedTokens: 100,
        earliestAffectedAt: null,
        items: [
          {
            source: 'codex',
            sessionHash: 'not-a-hex-hash-path',
            models: ['gpt-6.2-sol'],
            reason: 'ROTATION_UNVERIFIED',
            affectedRecords: 1,
            blockedRecords: 1,
            blockedTokens: 100,
            firstAffectedAt: null,
            lastAffectedAt: null,
            lastConfirmedRevision: null,
          },
        ],
      }),
    ).toThrow(/INVALID_INTEGRITY_SESSION_HASH/);

    expect(() =>
      validateDeviceIntegrityPayload({
        version: 1,
        collectedAt: '2026-11-28T10:00:00.000Z',
        outcome: 'partial_success',
        lastConfirmedRevision: 4633,
        totalIsolatedSessions: 0,
        actionableSessions: 0,
        totalBlockedRecords: 0,
        totalBlockedTokens: 0,
        earliestAffectedAt: null,
        items: [],
        reportedUsageBuckets: [{ source: 'commandcode', date: '2026-11-28', hour: 24, model: 'deepseek/deepseek-v4.1-flash', records: 1, reportedTokens: 100 }],
      }),
    ).toThrow(/INVALID_REPORTED_USAGE_BUCKETS/);
  });
});
