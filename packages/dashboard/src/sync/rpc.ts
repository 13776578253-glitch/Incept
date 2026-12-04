import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

const HEX_SECRET_PATTERN = /^[a-f0-9]{64,128}$/i;
const REPEATED_CHAR_PATTERN = /^(.)\1+$/;
const MAX_RPC_REQUEST_BYTES = 32_768;
const MAX_RPC_RESPONSE_BYTES = 65_536;
const RPC_TIMESTAMP_WINDOW_MS = 30_000;
const MAX_TRACKED_NONCES = 4_096;

export class RpcError extends Error {
  constructor(
    readonly code: string,
    readonly status = 503,
  ) {
    super(code);
  }
}

export function rpcDigest(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}

export function readRpcSecret(env: NodeJS.ProcessEnv = process.env): string {
  const file = env.INCEPT_SYNC_RPC_KEY_FILE;
  if (file && !isAbsolute(file)) {
    throw new Error('RPC_SECRET_FILE_REQUIRED');
  }
  const value = file ? readFileSync(file, 'utf8').trim() : (env.INCEPT_SYNC_RPC_KEY ?? '');
  if (!HEX_SECRET_PATTERN.test(value) || REPEATED_CHAR_PATTERN.test(value)) {
    throw new Error('RPC_SECRET_INVALID');
  }
  return value;
}

function assertRpcKey(value: string): string {
  if (!HEX_SECRET_PATTERN.test(value)) {
    throw new RpcError('RPC_NOT_CONFIGURED');
  }
  return value;
}

function signRpc(
  secret: string,
  method: string,
  path: string,
  timestamp: string,
  nonce: string,
  body: string,
): string {
  return createHmac('sha256', assertRpcKey(secret))
    .update([method, path, timestamp, nonce, rpcDigest(body)].join('\n'))
    .digest('hex');
}

export function rpcHeaders(secret: string, path: string, body: string): Record<string, string> {
  const at = String(Date.now());
  const nonce = randomUUID();
  return {
    'content-type': 'application/json',
    'x-incept-at': at,
    'x-incept-nonce': nonce,
    'x-incept-signature': signRpc(secret, 'POST', path, at, nonce, body),
  };
}

export class RpcVerifier {
  private readonly nonces = new Map<string, number>();

  constructor(readonly secret: string) {
    assertRpcKey(secret);
  }

  verify(request: Request, body: string): void {
    const url = new URL(request.url);
    const at = request.headers.get('x-incept-at') ?? '';
    const nonce = request.headers.get('x-incept-nonce') ?? '';
    const supplied = request.headers.get('x-incept-signature') ?? '';

    const validEnvelope = request.method === 'POST'
      && !url.search
      && body.length <= MAX_RPC_REQUEST_BYTES
      && /^\d{13}$/.test(at)
      && Math.abs(Date.now() - Number(at)) <= RPC_TIMESTAMP_WINDOW_MS
      && /^[a-f0-9-]{36}$/.test(nonce)
      && /^[a-f0-9]{64}$/.test(supplied);

    if (!validEnvelope) {
      throw new RpcError('RPC_FORBIDDEN', 403);
    }

    const expected = signRpc(this.secret, 'POST', url.pathname, at, nonce, body);
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
      throw new RpcError('RPC_FORBIDDEN', 403);
    }

    const cutoff = Date.now() - RPC_TIMESTAMP_WINDOW_MS;
    for (const [id, time] of this.nonces) {
      if (time < cutoff) this.nonces.delete(id);
    }

    if (this.nonces.has(nonce)) {
      throw new RpcError('RPC_REPLAY', 409);
    }
    if (this.nonces.size >= MAX_TRACKED_NONCES) {
      throw new RpcError('RPC_BUSY', 429);
    }
    this.nonces.set(nonce, Number(at));
  }
}

export async function rpcCall<T>(base: string, path: string, secret: string, value: unknown): Promise<T> {
  const url = new URL(base);
  const validBase = !url.username
    && !url.password
    && !url.search
    && !url.hash
    && url.pathname === '/'
    && (url.protocol === 'http:' || url.protocol === 'https:');

  if (!validBase) {
    throw new RpcError('INVALID_RPC_ENDPOINT');
  }

  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > MAX_RPC_REQUEST_BYTES) {
    throw new RpcError('RPC_BODY_LIMIT', 413);
  }

  const result = await fetch(url.origin + path, {
    method: 'POST',
    redirect: 'error',
    headers: rpcHeaders(secret, path, body),
    body,
    signal: AbortSignal.timeout(5_000),
  }).catch(() => {
    throw new RpcError('RPC_UNAVAILABLE');
  });

  if (!result.ok) {
    throw new RpcError('RPC_REJECTED', result.status);
  }

  const text = await result.text();
  if (Buffer.byteLength(text) > MAX_RPC_RESPONSE_BYTES) {
    throw new RpcError('RPC_BODY_LIMIT');
  }

  return JSON.parse(text) as T;
}
