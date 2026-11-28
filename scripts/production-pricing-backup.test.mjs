import { deepEqual, rejects } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pricingArchiveExclusions, pricingBackupInputs, verifyRestoredPricing } from './production-pricing-backup.mjs';

test('restores durable pricing inputs independently of all derived state files', async () => {
  const data = await fs.mkdtemp(path.join(tmpdir(), 'incept-pricing-archive-'));
  try {
    const relative = 'dashboard/pricing';
    const root = path.join(data, relative);
    const id = 'a'.repeat(64);
    const algorithm = createHash('sha256').update('fixture').digest('hex');
    await fs.mkdir(path.join(root, 'releases'), { recursive: true });
    await fs.mkdir(path.join(root, 'algorithms'));
    await fs.writeFile(path.join(root, 'active.json'), JSON.stringify({ id, generation: 2 }));
    await fs.writeFile(path.join(root, 'releases', id + '.json'), JSON.stringify({ id, algorithm, rules: {}, approval: {} }));
    const artifact = path.join(root, 'algorithms', algorithm + '.mjs');
    await fs.writeFile(artifact, 'fixture');
    const expected = { relative, active: id, generation: 2 };
    deepEqual(await pricingBackupInputs(data, '/data/' + relative), expected);
    await verifyRestoredPricing(data, expected);
    deepEqual(pricingArchiveExclusions('/data/' + relative), ['cache', 'upstream', 'writer.lock', 'discovery.json', 'shadow-*']
      .map(name => '--exclude=./dashboard/pricing/' + name));
    await fs.writeFile(artifact, 'different');
    await rejects(verifyRestoredPricing(data, expected), /Invalid billing pricing algorithm/);
  } finally { await fs.rm(data, { recursive: true, force: true }); }
});
