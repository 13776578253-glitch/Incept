// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationsConsole } from '../operations-console';
import type { OpsOverviewResponse, QuotaResetRecord } from '../types';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const sampleOverview: OpsOverviewResponse = {
  collectedAt: '2026-11-28T12:00:00.000Z',
  overallStatus: 'degraded',
  alerts: [
    {
      id: 'disk-warning',
      severity: 'warning',
      category: 'disk',
      code: 'DISK_SPACE_LOW',
      detail: 'Free disk 12.4%',
    },
  ],
  runtime: {
    nodeVersion: 'v24.15.0',
    platform: 'linux',
    arch: 'x64',
    hostname: 'incept-prod',
    environment: 'production',
    uptimeSeconds: 86400 * 5,
    processMemory: {
      rssBytes: 280 * 1024 ** 2,
      heapUsedBytes: 120 * 1024 ** 2,
      heapTotalBytes: 180 * 1024 ** 2,
      externalBytes: 12 * 1024 ** 2,
    },
    cgroupMemory: {
      currentBytes: 420 * 1024 ** 2,
      maximumBytes: 960 * 1024 ** 2,
      percent: 43.8,
      inactiveFileBytes: 90 * 1024 ** 2,
      workingSetBytes: 330 * 1024 ** 2,
      workingSetPercent: 34.4,
    },
    hostResources: {
      cpuCount: 2,
      loadAvg1m: 0.24,
      loadAvg5m: 0.18,
      loadAvg15m: 0.12,
      totalMemBytes: 2048 * 1024 ** 2,
      freeMemBytes: 980 * 1024 ** 2,
      usedMemPercent: 52.1,
    },
  },
  database: {
    status: 'ready',
    latencyMs: 4,
    postgresVersion: 'PostgreSQL 16.13',
    databaseSizeBytes: 12 * 1024 ** 2,
    counts: { activeSessions: 2, activeGrants: 1, agentDevices: 1, syncJobs24h: 8, failedSyncJobs24h: 0 },
  },
  storage: {
    dataDirLabel: '/data',
    diskTotalBytes: 40 * 1024 ** 3,
    diskFreeBytes: 4.9 * 1024 ** 3,
    diskUsedBytes: 35.1 * 1024 ** 3,
    diskFreePercent: 12.4,
    diskStatus: 'warning',
    files: [
      {
        key: 'v4_db',
        label: 'V4 Ledger (v4.db)',
        exists: true,
        sizeBytes: 230 * 1024 ** 2,
        updatedAt: '2026-11-28T11:58:00.000Z',
      },
    ],
  },
  sync: {
    enabled: true,
    remoteEnabled: true,
    readMode: 'v2',
    trustedMode: true,
    ledgerRevision: 4527,
    snapshotRevision: 4527,
    snapshotUpdatedAt: '2026-11-28T11:59:00.000Z',
    snapshotLagRevisions: 0,
    snapshotLagSeconds: 0,
    isolation: {
      actionableSessions: 0,
      totalBlockedTokens: 0,
      totalBlockedRecords: 0,
      earliestAffectedAt: null,
      affectedDevices: 0,
    },
    devices: {
      total: 1,
      active: 1,
      revoked: 0,
      rows: [
        {
          id: 'dev-12345678',
          name: 'Work Desktop',
          revokedAt: null,
          lastUsedAt: '2026-11-28T11:55:00.000Z',
          allowedSources: ['codex', 'claudeCode'],
          latestJobStatus: 'completed',
          latestJobError: null,
          latestJobAt: '2026-11-28T11:55:00.000Z',
          latestDataRevision: 4527,
          integrityOutcome: 'complete_success',
          actionableSessions: 0,
          blockedTokens: 0,
          integrityReportedAt: '2026-11-28T11:55:00.000Z',
        },
      ],
    },
    recentJobs: [],
  },
  backupsAndProbes: {
    localBackup: {
      status: 'ok',
      createdAt: '2026-11-28T03:02:00.000Z',
      ageMinutes: 538,
      imageTag: 'incept-v4-release:20261126-5e531ca',
      filesCount: 4,
    },
    offsiteBackup: {
      status: 'ok',
      verifiedAt: '2026-11-28T03:05:00.000Z',
      backupCreatedAt: '2026-11-28T03:02:00.000Z',
      ageMinutes: 535,
      snapshotId: 'd5ef3171abcdef12',
    },
    proxy504: {
      status: 'ok',
      collectedAt: '2026-11-28T11:58:00.000Z',
      windowMinutes: 15,
      sync504Count: 0,
    },
    monitorState: {
      status: 'ok',
      lastStatus: 'ok',
      failingCheck: null,
      since: '2026-11-28T00:00:00.000Z',
      lastAlertAt: null,
    },
  },
  billing: {
    readMode: 'owner',
    publicationMode: 'managed',
    status: 'ready',
    run: 'owner-r4520',
    revision: 4527,
    liveRevision: 4527,
    asOf: '2026-11-28T11:59:00.000Z',
    window30d: {
      estimatedCostUsd: '88.50',
      estimatedTokens: 990_000,
      unpricedTokens: 10_000,
      excludedTokens: 0,
      totalTokens: 1_000_000,
      coveragePercent: 99.0,
    },
  },
};

const sampleResets: QuotaResetRecord[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    provider: 'Claude Code',
    accountLabel: 'Max 20x',
    modelScope: 'Opus / Sonnet',
    cycle: 'rolling_5h',
    kind: 'reset',
    resetAt: '2026-11-28T10:00:00.000Z',
    nextResetAt: '2026-11-28T15:00:00.000Z',
    quotaLabel: '100%',
    note: 'Clean 5h window',
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
  },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OperationsConsole', () => {
  it('renders telemetry alerts, infrastructure cards, sync status, and quota resets', () => {
    render(
      <OperationsConsole
        initialOverview={sampleOverview}
        initialQuotaResets={sampleResets}
        locale="zh"
      />,
    );

    expect(screen.getByText('服务器运维面板')).toBeTruthy();
    expect(screen.getByText('DISK_SPACE_LOW')).toBeTruthy();
    expect(screen.getByText('PostgreSQL 16.13')).toBeTruthy();
    expect(screen.getByText('$88.50')).toBeTruthy();
    expect(screen.getByText('Work Desktop')).toBeTruthy();
    expect(screen.getAllByText('Claude Code').length).toBeGreaterThan(0);
  });

  it('switches to quota resets tab and creates a new record via API', async () => {
    const newRecord: QuotaResetRecord = {
      id: '22222222-2222-4222-8222-222222222222',
      provider: 'Codex',
      accountLabel: 'Pro',
      modelScope: 'GPT-5',
      cycle: 'weekly',
      kind: 'exhausted',
      resetAt: '2026-11-28T12:00:00.000Z',
      nextResetAt: '2026-12-05T12:00:00.000Z',
      quotaLabel: '',
      note: 'Weekly cap hit',
      createdAt: '2026-11-28T12:00:00.000Z',
      updatedAt: '2026-11-28T12:00:00.000Z',
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        record: newRecord,
        store: { version: 1, updatedAt: newRecord.createdAt, records: [newRecord, ...sampleResets] },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <OperationsConsole
        initialOverview={sampleOverview}
        initialQuotaResets={sampleResets}
        locale="zh"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /额度重置记录/ }));
    fireEvent.click(screen.getByRole('button', { name: /新增重置记录/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
    fireEvent.change(screen.getByPlaceholderText(/触发 5h 限流/), {
      target: { value: 'Weekly cap hit' },
    });

    fireEvent.click(screen.getByRole('button', { name: '保存记录' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/internal/operations/quota-resets',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(screen.getAllByText('Codex').length).toBeGreaterThan(0);
    });
  });
});
