// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- Explicit Node vendor declaration; the pinned bundled WS module has no .d.ts.
/// <reference path="./ws.d.ts" />
import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { randomUUID } from 'node:crypto';
import ws, { type Socket } from 'next/dist/compiled/ws';
import { RpcError, RpcVerifier, rpcCall } from '@incept/dashboard/sync/rpc';

type Identity = {
  deviceId: string;
  version: number;
  policyHash: string;
  job?: { id: string; expiresAt: string };
};

type ReportedStatus = {
  lastCollectedAt?: string;
  lastReportAt?: string;
  activity?: 'idle' | 'collecting' | 'uploading';
};

type Connection = {
  socket: Socket;
  identity: Identity;
  alive: boolean;
  id: string;
  reported?: ReportedStatus;
};

export type GatewayOptions = {
  webBase: string;
  secret: string;
  heartbeatMs?: number;
  maxConnections?: number;
  tls?: { key: Buffer; cert: Buffer };
};

const UUID_PATTERN = /^[\da-f-]{36}$/i;
const TOKEN_PATTERN = /^isync_[A-Za-z0-9_-]{43}$/;
const ALLOWED_RPC_PATHS = new Set(['/rpc/status', '/rpc/dispatch', '/rpc/kick']);
const ALLOWED_PONG_KEYS = new Set(['type', 'status']);
const ALLOWED_STATUS_KEYS = new Set(['lastCollectedAt', 'lastReportAt', 'activity']);
const ALLOWED_ACTIVITIES = new Set(['idle', 'collecting', 'uploading']);

function isValidStatusPayload(status: unknown): status is ReportedStatus {
  if (!status || typeof status !== 'object' || Array.isArray(status)) return false;
  for (const [key, value] of Object.entries(status)) {
    if (!ALLOWED_STATUS_KEYS.has(key)) return false;
    if (key === 'activity') {
      if (!ALLOWED_ACTIVITIES.has(String(value))) return false;
    } else if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) {
      return false;
    }
  }
  return true;
}

export function createGateway(options: GatewayOptions) {
  const verifier = new RpcVerifier(options.secret);
  const connections = new Map<string, Connection>();
  const sockets = new Set<Socket>();
  const maxConnections = options.maxConnections ?? 100;
  const heartbeatMs = options.heartbeatMs ?? 30_000;
  let stopping = false;

  const remote = <T>(op: string, value: unknown) =>
    rpcCall<T>(options.webBase, `/api/internal/sync/${op}`, options.secret, value);

  async function validateConnection(connection: Connection): Promise<boolean> {
    try {
      await remote('check', {
        deviceId: connection.identity.deviceId,
        version: connection.identity.version,
        policyHash: connection.identity.policyHash,
      });
      return connections.get(connection.identity.deviceId) === connection && connection.socket.readyState === 1;
    } catch {
      connection.socket.close(4003, 'authorization unavailable');
      connections.delete(connection.identity.deviceId);
      return false;
    }
  }

  function dispatchJob(connection: Connection, job: { id: string; expiresAt: string }): void {
    if (Date.parse(job.expiresAt) <= Date.now() || connection.socket.bufferedAmount > 16_384) {
      throw new RpcError('DISPATCH_UNAVAILABLE');
    }
    connection.socket.send(
      JSON.stringify({
        type: 'sync_now',
        jobId: job.id,
        expiresAt: job.expiresAt,
        connectionId: connection.id,
      }),
    );
  }

  async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (req.method === 'GET' && req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ready":true}');
        return;
      }
      if (req.method !== 'POST' || !ALLOWED_RPC_PATHS.has(req.url ?? '')) {
        res.writeHead(404).end();
        return;
      }

      let text = '';
      for await (const chunk of req) {
        text += chunk.toString();
        if (Buffer.byteLength(text) > 32_768) {
          throw new RpcError('RPC_BODY_LIMIT', 413);
        }
      }

      const request = new Request(`http://gateway${req.url}`, {
        method: 'POST',
        headers: req.headers as HeadersInit,
      });
      verifier.verify(request, text);

      const body = JSON.parse(text) as { devices?: unknown; job?: { id?: string; expiresAt?: string } };
      if (
        !Array.isArray(body.devices)
        || body.devices.length > 100
        || body.devices.some((id: unknown) => typeof id !== 'string' || !UUID_PATTERN.test(id))
      ) {
        throw new RpcError('INVALID_RPC', 400);
      }

      const onlineResult: Record<string, boolean> = {};
      const reported: Record<string, ReportedStatus> = {};

      for (const id of body.devices as string[]) {
        const connection = connections.get(id);
        if (req.url === '/rpc/kick') {
          connection?.socket.close(4003, 'credentials changed');
          connections.delete(id);
          onlineResult[id] = false;
          continue;
        }

        const online = !!connection && await validateConnection(connection);
        onlineResult[id] = online;
        if (online && connection?.reported) {
          reported[id] = connection.reported;
        }

        if (req.url === '/rpc/dispatch' && online) {
          if (
            !body.job
            || typeof body.job.id !== 'string'
            || !UUID_PATTERN.test(body.job.id)
            || typeof body.job.expiresAt !== 'string'
            || !Number.isFinite(Date.parse(body.job.expiresAt))
          ) {
            throw new RpcError('INVALID_RPC', 400);
          }
          dispatchJob(connection!, { id: body.job.id, expiresAt: body.job.expiresAt });
        }
      }

      res
        .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ online: onlineResult, reported }));
    } catch (error) {
      const status = error instanceof RpcError ? error.status : 503;
      const code = error instanceof RpcError ? error.code : 'GATEWAY_UNAVAILABLE';
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: code }));
    }
  }

  const server = options.tls
    ? httpsServer(options.tls, (req, res) => {
        void handleHttpRequest(req, res);
      })
    : httpServer((req, res) => {
        void handleHttpRequest(req, res);
      });

  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.maxConnections = maxConnections + 28;

  const wss = new ws.Server({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    const rejected = stopping
      || req.url !== '/api/sync/ws'
      || req.headers['sec-websocket-protocol']
      || req.headers.authorization
      || sockets.size >= maxConnections;

    if (rejected) {
      socket.destroy();
      return;
    }

    try {
      wss.handleUpgrade(req, socket, head, peer => {
        sockets.add(peer);
        let connection: Connection | undefined;
        let authenticating = false;
        let messages = 0;
        let windowAt = Date.now();
        const timeout = setTimeout(() => peer.close(4003, 'authentication timeout'), 5_000);

        peer.on('error', () => {});
        peer.on('close', () => {
          clearTimeout(timeout);
          sockets.delete(peer);
          if (connection && connections.get(connection.identity.deviceId) === connection) {
            connections.delete(connection.identity.deviceId);
          }
        });
        peer.on('pong', () => {
          if (connection) connection.alive = true;
        });

        peer.on('message', (bytes: Buffer, binary: boolean) => {
          void (async () => {
            try {
              if (Date.now() - windowAt >= 60_000) {
                windowAt = Date.now();
                messages = 0;
              }
              if (++messages > 120 || binary) throw new Error('protocol');

              const value = JSON.parse(bytes.toString()) as Record<string, unknown>;
              if (connection) {
                if (value.type !== 'pong' || Object.keys(value).some(key => !ALLOWED_PONG_KEYS.has(key))) {
                  throw new Error('protocol');
                }
                if (value.status !== undefined) {
                  if (!isValidStatusPayload(value.status)) throw new Error('protocol');
                  connection.reported = value.status;
                }
                connection.alive = true;
                return;
              }

              const validAuth = !authenticating
                && value.type === 'auth'
                && typeof value.token === 'string'
                && TOKEN_PATTERN.test(value.token)
                && Object.keys(value).length === 2;
              if (!validAuth) throw new Error('protocol');

              authenticating = true;
              const identity = await remote<Identity>('auth', { token: value.token });
              if (peer.readyState !== 1) return;

              connections.get(identity.deviceId)?.socket.close(4001, 'connection replaced');
              connection = { socket: peer, identity, alive: true, id: randomUUID() };
              connections.set(identity.deviceId, connection);
              clearTimeout(timeout);

              peer.send(
                JSON.stringify({
                  type: 'ready',
                  deviceId: identity.deviceId,
                  connectionId: connection.id,
                  heartbeatMs,
                }),
              );
              if (identity.job) {
                dispatchJob(connection, identity.job);
              }
            } catch {
              peer.close(4003, 'authentication or protocol rejected');
            }
          })();
        });
      });
    } catch {
      socket.destroy();
    }
  });

  const timer = setInterval(() => {
    for (const connection of connections.values()) {
      void (async () => {
        try {
          if (!connection.alive || !(await validateConnection(connection))) {
            connection.socket.terminate();
            return;
          }
          connection.alive = false;
          connection.socket.ping();
          connection.socket.send('{"type":"ping"}');
        } catch {
          connection.socket.terminate();
        }
      })();
    }
  }, heartbeatMs);
  timer.unref();

  return {
    server,
    stats: () => ({
      connections: connections.size,
      unauthenticated: sockets.size - connections.size,
      rssBytes: process.memoryUsage().rss,
    }),
    close: async () => {
      stopping = true;
      clearInterval(timer);
      for (const peer of sockets) peer.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise<void>(resolveClose => server.close(() => resolveClose()));
    },
  };
}
