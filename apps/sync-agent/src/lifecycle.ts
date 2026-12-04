import { createConnection, createServer, type Server } from 'node:net';
import { join, resolve } from 'node:path';
import { existsSync, unlinkSync } from 'node:fs';
import { hash } from '@incept/dashboard/sync/wire';

export function lockPath(directory: string): string {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\incept-sync-agent-${hash(resolve(directory).toLowerCase())}`
    : join(directory, 'agent.sock');
}

export async function isRunning(directory: string): Promise<boolean> {
  return new Promise<boolean>(resolveRunning => {
    const socket = createConnection(lockPath(directory));
    const timer = setTimeout(() => {
      socket.destroy();
      resolveRunning(false);
    }, 500);

    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolveRunning(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      socket.destroy();
      resolveRunning(false);
    });
  });
}

export async function acquireInstance(directory: string): Promise<Server> {
  const path = lockPath(directory);
  if (process.platform !== 'win32' && existsSync(path)) {
    if (await isRunning(directory)) throw new Error('ALREADY_RUNNING');
    unlinkSync(path);
  }
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer(socket => socket.destroy());
    server.once('error', () => rejectServer(new Error('ALREADY_RUNNING')));
    server.listen(path, () => resolveServer(server));
  });
}
