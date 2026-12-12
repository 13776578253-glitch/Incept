import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  parseDockerImagesOutput,
  parseDockerTimestampMs,
  pruneProductionReleases,
  selectImagesToPrune,
  selectReleasesToPrune,
} from './production-release-prune.mjs';

test('parseDockerTimestampMs parses Docker CreatedAt format with timezone abbreviation', () => {
  const parsed = parseDockerTimestampMs('2026-12-06 16:43:56 +0800 CST');
  assert.equal(parsed, Date.parse('2026-12-06T16:43:56+08:00'));
});

test('selectImagesToPrune keeps active image plus newest managed images and ignores third-party images', () => {
  const raw = [
    'incept-release\t186fc86\tsha256:aaa\t2026-12-06 16:43:56 +0800 CST',
    'incept-release\t515d345\tsha256:bbb\t2026-12-06 15:30:46 +0800 CST',
    'incept-release\t96f4808\tsha256:ccc\t2026-12-05 20:46:45 +0800 CST',
    'incept-v4-release\t20261202-19080fd\tsha256:ddd\t2026-12-02 01:47:32 +0800 CST',
    'caddy\t2.11.7-alpine\tsha256:eee\t2026-10-06 02:46:32 +0800 CST',
    'postgres\t16-alpine\tsha256:fff\t2026-04-22 07:10:13 +0800 CST',
  ].join('\n');

  const images = parseDockerImagesOutput(raw);
  const plan = selectImagesToPrune(images, {
    keep: 2,
    protectedImageIds: new Set(['sha256:aaa']),
    protectedRefs: new Set(['incept-release:186fc86']),
  });

  assert.deepEqual(
    plan.kept.map((item) => item.ref),
    ['incept-release:186fc86', 'incept-release:515d345'],
  );
  assert.deepEqual(
    plan.removed.map((item) => item.ref),
    ['incept-release:96f4808', 'incept-v4-release:20261202-19080fd'],
  );
});

test('selectImagesToPrune fails closed when no managed image matches active containers or config', () => {
  const images = parseDockerImagesOutput(
    'incept-release\t186fc86\tsha256:aaa\t2026-12-06 16:43:56 +0800 CST',
  );
  assert.throws(
    () => selectImagesToPrune(images, { keep: 2 }),
    /NO_ACTIVE_MANAGED_IMAGE/,
  );
});

test('selectImagesToPrune preserves older active image even when newer images exist', () => {
  const images = parseDockerImagesOutput([
    'incept-release\tnewest\tsha256:333\t2026-12-07 10:00:00 +0800 CST',
    'incept-release\tmiddle\tsha256:222\t2026-12-06 10:00:00 +0800 CST',
    'incept-release\tactive-old\tsha256:111\t2026-12-05 10:00:00 +0800 CST',
  ].join('\n'));

  const plan = selectImagesToPrune(images, {
    keep: 2,
    protectedImageIds: new Set(['sha256:111']),
  });

  assert.deepEqual(
    plan.kept.map((item) => item.ref),
    ['incept-release:active-old', 'incept-release:newest'],
  );
  assert.deepEqual(
    plan.removed.map((item) => item.ref),
    ['incept-release:middle'],
  );
});

test('selectReleasesToPrune protects active release and releases matching kept image tags', () => {
  const entries = [
    { name: '186fc86', mtimeMs: 400 },
    { name: '515d345', mtimeMs: 300 },
    { name: '96f4808', mtimeMs: 200 },
    { name: '20261202-19080fd', mtimeMs: 100 },
  ];

  const plan = selectReleasesToPrune(entries, {
    keep: 2,
    activeReleaseName: '186fc86',
    protectedTags: new Set(['186fc86', '515d345']),
  });

  assert.deepEqual(plan.kept.map((entry) => entry.name), ['186fc86', '515d345']);
  assert.deepEqual(plan.removed.map((entry) => entry.name), ['96f4808', '20261202-19080fd']);
});

test('pruneProductionReleases orchestrates dry-run and actual pruning safely', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'incept-release-prune-test-'));
  try {
    const releasesDir = path.join(root, 'releases');
    const envFile = path.join(root, '.env.production');
    await fs.mkdir(releasesDir, { recursive: true });
    await fs.writeFile(envFile, 'INCEPT_APP_IMAGE=incept-release:186fc86\n', 'utf8');

    const releaseNames = ['old-1', 'old-2', '515d345', '186fc86'];
    let stamp = 1_700_000_000;
    for (const name of releaseNames) {
      const dir = path.join(releasesDir, name);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'marker.txt'), name, 'utf8');
      stamp += 60;
      await fs.utimes(dir, stamp, stamp);
    }

    const currentLink = path.join(root, 'current');
    await fs.symlink(path.join(releasesDir, '186fc86'), currentLink, 'junction');

    const dockerCommands = [];
    const dockerRun = async (args) => {
      dockerCommands.push(args);
      if (args[0] === 'ps') return 'container-1\ncontainer-2\n';
      if (args[0] === 'inspect') {
        return [
          'sha256:aaa\tincept-release:186fc86',
          'sha256:eee\tcaddy:2.11.7-alpine',
        ].join('\n');
      }
      if (args[0] === 'image' && args[1] === 'ls') {
        return [
          'incept-release\t186fc86\tsha256:aaa\t2026-12-06 16:43:56 +0800 CST',
          'incept-release\t515d345\tsha256:bbb\t2026-12-06 15:30:46 +0800 CST',
          'incept-release\told-2\tsha256:ccc\t2026-12-05 20:46:45 +0800 CST',
          'incept-v4-release\told-1\tsha256:ddd\t2026-12-02 01:47:32 +0800 CST',
          'caddy\t2.11.7-alpine\tsha256:eee\t2026-10-06 02:46:32 +0800 CST',
        ].join('\n');
      }
      if (args[0] === 'image' && args[1] === 'rm') return '';
      throw new Error(`Unexpected docker command: ${args.join(' ')}`);
    };

    const dry = await pruneProductionReleases({
      envFile,
      releasesDir,
      currentLink,
      keepImages: 2,
      keepReleases: 2,
      dryRun: true,
      dockerRun,
    });
    assert.deepEqual(dry.images.kept, ['incept-release:186fc86', 'incept-release:515d345']);
    assert.deepEqual(dry.images.removed, ['incept-release:old-2', 'incept-v4-release:old-1']);
    assert.deepEqual(dry.releases.kept, ['186fc86', '515d345']);
    assert.deepEqual(dry.releases.removed, ['old-2', 'old-1']);
    assert.equal(dockerCommands.some((cmd) => cmd[0] === 'image' && cmd[1] === 'rm'), false);
    assert.equal(await fs.readFile(path.join(releasesDir, 'old-1', 'marker.txt'), 'utf8'), 'old-1');

    const applied = await pruneProductionReleases({
      envFile,
      releasesDir,
      currentLink,
      keepImages: 2,
      keepReleases: 2,
      dryRun: false,
      dockerRun,
    });
    assert.deepEqual(applied.images.removed, ['incept-release:old-2', 'incept-v4-release:old-1']);
    assert.deepEqual(applied.releases.removed, ['old-2', 'old-1']);
    assert.deepEqual(
      dockerCommands.filter((cmd) => cmd[0] === 'image' && cmd[1] === 'rm'),
      [
        ['image', 'rm', 'incept-release:old-2'],
        ['image', 'rm', 'incept-v4-release:old-1'],
      ],
    );
    await assert.rejects(fs.stat(path.join(releasesDir, 'old-1')));
    await assert.rejects(fs.stat(path.join(releasesDir, 'old-2')));
    assert.equal(await fs.readFile(path.join(releasesDir, '186fc86', 'marker.txt'), 'utf8'), '186fc86');
    assert.equal(await fs.readFile(path.join(releasesDir, '515d345', 'marker.txt'), 'utf8'), '515d345');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('pruneProductionReleases rejects currentLink pointing outside releasesDir', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'incept-release-prune-outside-'));
  try {
    const releasesDir = path.join(root, 'releases');
    const outsideDir = path.join(root, 'outside');
    await fs.mkdir(releasesDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });

    const dockerRun = async (args) => {
      if (args[0] === 'ps') return 'container-1\n';
      if (args[0] === 'inspect') return 'sha256:aaa\tincept-release:186fc86\n';
      if (args[0] === 'image' && args[1] === 'ls') {
        return 'incept-release\t186fc86\tsha256:aaa\t2026-12-06 16:43:56 +0800 CST\n';
      }
      throw new Error(`Unexpected docker command: ${args.join(' ')}`);
    };

    await assert.rejects(
      pruneProductionReleases({
        releasesDir,
        currentLink: outsideDir,
        keepImages: 2,
        keepReleases: 2,
        dryRun: true,
        dockerRun,
      }),
      /CURRENT_LINK_OUTSIDE_RELEASES_DIR/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
