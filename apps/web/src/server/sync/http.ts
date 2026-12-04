import { randomUUID } from 'node:crypto';
import { SyncTransportError } from '@incept/dashboard/sync';

export const HTTP_LIMITS = {
  headerBytes: 144 * 1024,
  pageBytes: 544 * 1024,
  managementBytes: 4096,
  bodyTimeoutMs: 10_000,
} as const;

export async function boundedJson(
  request: Request,
  limit: number,
  allowEmpty = false,
): Promise<Record<string, unknown>> {
  const isJson = request.headers.get('content-type')?.split(';')[0] === 'application/json';
  if (!isJson && !allowEmpty) {
    throw new SyncTransportError('JSON_REQUIRED', 400, 0);
  }

  const declared = request.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
    throw new SyncTransportError('REQUEST_BODY_LIMIT', 413, 0);
  }

  if (!request.body) {
    if (allowEmpty) return {};
    throw new SyncTransportError('BODY_REQUIRED', 400, 0);
  }

  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel();
  }, HTTP_LIMITS.bodyTimeoutMs);

  try {
    while (true) {
      const row = await reader.read();
      if (row.done) break;
      size += row.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new SyncTransportError('REQUEST_BODY_LIMIT', 413, 0);
      }
      parts.push(row.value);
    }

    if (timedOut) throw new SyncTransportError('REQUEST_BODY_TIMEOUT', 408, 2);
    if (!size && allowEmpty) return {};
    if (!isJson) throw new SyncTransportError('JSON_REQUIRED', 400, 0);

    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts));
    const input: unknown = JSON.parse(decoded);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('json');
    }
    return input as Record<string, unknown>;
  } catch (error) {
    if (timedOut) throw new SyncTransportError('REQUEST_BODY_TIMEOUT', 408, 2);
    if (error instanceof SyncTransportError) throw error;
    throw new SyncTransportError('INVALID_JSON', 400, 0);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export function exactFields(value: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) {
    throw new SyncTransportError('UNEXPECTED_FIELD', 400, 0);
  }
}

export function safeId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
    throw new SyncTransportError('INVALID_ID', 400, 0);
  }
  return value;
}

export function response(
  value: unknown,
  status = 200,
  requestId: string = randomUUID(),
  retryAfter?: number,
): Response {
  return Response.json(
    { ...(value as object), requestId },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Request-ID': requestId,
        ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
      },
    },
  );
}

class FixedWindowLimiter {
  private readonly buckets = new Map<string, { count: number; until: number }>();

  constructor(
    readonly maximum: number,
    readonly windowMs = 60_000,
  ) {}

  check(key: string, now = Date.now()): void {
    for (const [bucketKey, row] of this.buckets) {
      if (row.until <= now) this.buckets.delete(bucketKey);
    }
    const row = this.buckets.get(key);
    if ((!row && this.buckets.size >= 10_000) || (row && row.count >= this.maximum)) {
      const retryAfter = Math.max(1, Math.ceil(((row?.until ?? now + this.windowMs) - now) / 1000));
      throw new SyncTransportError('RATE_LIMITED', 429, retryAfter);
    }
    this.buckets.set(key, {
      count: (row?.count ?? 0) + 1,
      until: row?.until ?? now + this.windowMs,
    });
  }
}

export class DeviceRequestLimiter extends FixedWindowLimiter {
  constructor(maximum = 180, windowMs = 60_000) {
    super(maximum, windowMs);
  }
}

export class PreAuthRequestLimiter extends FixedWindowLimiter {
  constructor(maximum = 600, windowMs = 60_000) {
    super(maximum, windowMs);
  }
}
