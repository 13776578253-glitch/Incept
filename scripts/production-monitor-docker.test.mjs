import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_MONITOR_CONTAINERS,
  parseContainerSpecs,
  parseDockerPercent,
  parseDockerSizeBytes,
  parseMemUsagePair,
  summarizeDockerContainers,
} from './production-monitor-docker.mjs';

test('parseContainerSpecs parses defaults, custom pairs, and rejects invalid names', () => {
  assert.deepEqual(parseContainerSpecs(''), DEFAULT_MONITOR_CONTAINERS);
  assert.deepEqual(parseContainerSpecs('app=incept-app-1,proxy=incept-proxy-1'), [
    { role: 'app', name: 'incept-app-1' },
    { role: 'proxy', name: 'incept-proxy-1' },
  ]);
  assert.throws(() => parseContainerSpecs('bad;rm=incept-app-1'), /Invalid monitor container/i);
});

test('parseDockerSizeBytes, parseDockerPercent, and parseMemUsagePair handle units cleanly', () => {
  assert.equal(parseDockerSizeBytes('320MiB'), 320 * 1024 ** 2);
  assert.equal(parseDockerSizeBytes('1.5GiB'), Math.round(1.5 * 1024 ** 3));
  assert.equal(parseDockerSizeBytes('0B'), 0);
  assert.equal(parseDockerPercent('12.34%'), 12.3);
  assert.equal(parseDockerPercent('--'), null);
  assert.deepEqual(parseMemUsagePair('256MiB / 960MiB'), {
    usageBytes: 256 * 1024 ** 2,
    limitBytes: 960 * 1024 ** 2,
  });
});

test('summarizeDockerContainers reports healthy, missing healthcheck as none, and absent containers honestly', () => {
  const nowMs = Date.parse('2026-11-29T04:00:00.000Z');
  const summary = summarizeDockerContainers({
    specs: DEFAULT_MONITOR_CONTAINERS,
    nowMs,
    inspectRows: [
      {
        Name: '/incept-app-1',
        RestartCount: 1,
        State: {
          Status: 'running',
          OOMKilled: false,
          StartedAt: '2026-11-28T03:02:00.000Z',
          Health: { Status: 'healthy' },
        },
        HostConfig: { Memory: 960 * 1024 ** 2 },
      },
      {
        Name: '/incept-proxy-1',
        RestartCount: 0,
        State: {
          Status: 'running',
          OOMKilled: false,
          StartedAt: '2026-11-28T03:02:05.000Z',
        },
        HostConfig: { Memory: 96 * 1024 ** 2 },
      },
      {
        Name: '/incept-postgres-1',
        RestartCount: 2,
        State: {
          Status: 'exited',
          OOMKilled: true,
          StartedAt: '2026-11-28T03:01:00.000Z',
          Health: { Status: 'unhealthy' },
        },
        HostConfig: { Memory: 384 * 1024 ** 2 },
      },
    ],
    statsRows: [
      { Name: 'incept-app-1', CPUPerc: '4.56%', MemUsage: '320MiB / 960MiB', MemPerc: '33.33%' },
      { Name: 'incept-proxy-1', CPUPerc: '0.20%', MemUsage: '24MiB / 96MiB', MemPerc: '25.00%' },
    ],
  });

  assert.equal(summary.version, 1);
  assert.equal(summary.containers.length, 4);

  const app = summary.containers.find((c) => c.role === 'app');
  assert.equal(app.state, 'running');
  assert.equal(app.health, 'healthy');
  assert.equal(app.restartCount, 1);
  assert.equal(app.cpuPercent, 4.6);
  assert.equal(app.memPercent, 33.3);

  // Proxy has no Docker healthcheck -> marked honestly as 'none'
  const proxy = summary.containers.find((c) => c.role === 'proxy');
  assert.equal(proxy.state, 'running');
  assert.equal(proxy.health, 'none');

  // Postgres exited with OOMKilled
  const pg = summary.containers.find((c) => c.role === 'postgres');
  assert.equal(pg.state, 'exited');
  assert.equal(pg.health, 'unhealthy');
  assert.equal(pg.oomKilled, true);
  assert.equal(pg.restartCount, 2);

  // sync-gateway absent from inspect -> marked 'missing' & 'unknown'
  const gw = summary.containers.find((c) => c.role === 'sync-gateway');
  assert.equal(gw.state, 'missing');
  assert.equal(gw.health, 'unknown');
  assert.equal(gw.restartCount, null);
});
