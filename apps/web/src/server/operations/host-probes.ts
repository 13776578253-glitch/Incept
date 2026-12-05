import 'server-only';

import fs from 'node:fs/promises';
import os from 'node:os';
import type { OpsOwnerFullResponse } from '@/features/operations/types';
import type { HostTelemetryReadResult } from './host-telemetry';

export type StatfsResult = {
  blocks: number | bigint;
  bavail: number | bigint;
  bsize: number | bigint;
};

export const WARN_FREE_BYTES = 5 * 1024 ** 3;
export const REJECT_FREE_BYTES = 2 * 1024 ** 3;
export const DISK_MIN_FREE_PERCENT = 15;
export const MEMORY_WARN_PERCENT = 85;

export async function defaultReadText(filePath: string): Promise<string> {
  return fs.readFile(filePath, 'utf8');
}

export async function defaultStatFile(
  filePath: string,
): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const info = await fs.stat(filePath);
    if (!info.isFile()) return null;
    return { size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

function parseCgroupBytes(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

export async function readCgroupMemory(
  readText: (filePath: string) => Promise<string>,
): Promise<OpsOwnerFullResponse['runtime']['cgroupMemory']> {
  let currentBytes: number | null;
  let maximumBytes: number | null;
  try {
    currentBytes = parseCgroupBytes(await readText('/sys/fs/cgroup/memory.current'));
    maximumBytes = parseCgroupBytes(await readText('/sys/fs/cgroup/memory.max'));
  } catch {
    return null;
  }
  if (currentBytes === null || maximumBytes === null || maximumBytes <= 0) return null;

  let inactiveFileBytes: number | null = null;
  try {
    const statText = await readText('/sys/fs/cgroup/memory.stat');
    const match = /^inactive_file[ \t]+(\d+)[ \t]*\r?$/m.exec(statText);
    if (match) inactiveFileBytes = parseCgroupBytes(match[1]);
  } catch {
    // Fallback to raw cgroup charge.
  }

  if (inactiveFileBytes !== null && inactiveFileBytes > currentBytes) inactiveFileBytes = null;
  const workingSetBytes = inactiveFileBytes === null ? null : currentBytes - inactiveFileBytes;
  return {
    currentBytes,
    maximumBytes,
    percent: Math.round((currentBytes / maximumBytes) * 1000) / 10,
    workingSetBytes,
    workingSetPercent:
      workingSetBytes === null ? null : Math.round((workingSetBytes / maximumBytes) * 1000) / 10,
  };
}

export function evaluateDiskStatus(
  freeBytes: number | null,
  freePercent: number | null,
): 'ok' | 'warning' | 'critical' | 'unavailable' {
  if (freeBytes === null || freePercent === null) return 'unavailable';
  if (freeBytes < REJECT_FREE_BYTES || freePercent < 8) return 'critical';
  if (freeBytes < WARN_FREE_BYTES || freePercent < DISK_MIN_FREE_PERCENT) return 'warning';
  return 'ok';
}

export function resolveHostResources(hostSnapshot: HostTelemetryReadResult) {
  if (hostSnapshot.data) return hostSnapshot.data.host;

  const fallbackTotalMem = os.totalmem();
  const fallbackFreeMem = os.freemem();
  const [l1, l5, l15] = os.loadavg();
  return {
    cpuCount: os.cpus().length,
    loadAvg: [
      Math.round(l1 * 100) / 100,
      Math.round(l5 * 100) / 100,
      Math.round(l15 * 100) / 100,
    ] as [number, number, number],
    cpuUsagePercent: null,
    memTotalBytes: fallbackTotalMem,
    memAvailableBytes: fallbackFreeMem,
    memUsedPercent:
      fallbackTotalMem > 0
        ? Math.round(((fallbackTotalMem - fallbackFreeMem) / fallbackTotalMem) * 1000) / 10
        : 0,
    swapTotalBytes: 0,
    swapUsedBytes: 0,
    diskTotalBytes: null,
    diskFreeBytes: null,
    diskFreePercent: null,
  };
}

export function resolveDiskMetrics(
  hostResources: ReturnType<typeof resolveHostResources>,
  diskResult: StatfsResult | null,
) {
  let diskTotalBytes = hostResources.diskTotalBytes;
  let diskFreeBytes = hostResources.diskFreeBytes;
  let diskFreePercent = hostResources.diskFreePercent;
  if (diskResult && Number(diskResult.blocks) > 0) {
    const bsize = Number(diskResult.bsize);
    diskTotalBytes = Number(diskResult.blocks) * bsize;
    diskFreeBytes = Number(diskResult.bavail) * bsize;
    diskFreePercent = Math.round((Number(diskResult.bavail) / Number(diskResult.blocks)) * 1000) / 10;
  }
  const diskUsedBytes =
    diskTotalBytes !== null && diskFreeBytes !== null
      ? Math.max(0, diskTotalBytes - diskFreeBytes)
      : null;
  const diskStatus = evaluateDiskStatus(diskFreeBytes, diskFreePercent);

  return { diskTotalBytes, diskFreeBytes, diskUsedBytes, diskFreePercent, diskStatus };
}
