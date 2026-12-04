import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const safeRoot = /^\/data\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/;

function pricingRelative(configured) {
  if (!safeRoot.test(configured)) throw new Error('Invalid billing pricing directory');
  return configured.slice('/data/'.length);
}

export async function pricingBackupInputs(data, configured) {
  if (!configured) return undefined;
  const relative = pricingRelative(configured);
  const root = path.join(data, relative);
  let active;
  try { active = JSON.parse(await fs.readFile(path.join(root, 'active.json'), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  const canonicalRoot = path.join(await fs.realpath(data), relative);
  if (!hex(active.id) || !Number.isSafeInteger(active.generation) || active.generation < 1
    || await fs.realpath(root) !== canonicalRoot) throw new Error('Invalid billing pricing publication');
  const releases = await fs.readdir(path.join(root, 'releases'), { withFileTypes: true });
  const algorithms = new Set();
  for (const entry of releases) {
    const id = entry.name.replace(/\.json$/, '');
    if (!entry.isFile() || !entry.name.endsWith('.json') || !hex(id)) continue;
    const release = JSON.parse(await fs.readFile(path.join(root, 'releases', entry.name), 'utf8'));
    if (release.id !== id || !hex(release.algorithm) || !release.rules || !release.approval) throw new Error('Invalid billing pricing release');
    algorithms.add(release.algorithm);
  }
  if (!releases.some(entry => entry.isFile() && entry.name === active.id + '.json')) throw new Error('Active billing pricing release is missing');
  for (const algorithm of algorithms) {
    const file = path.join(root, 'algorithms', algorithm + '.mjs');
    if (!(await fs.lstat(file)).isFile() || createHash('sha256').update(await fs.readFile(file)).digest('hex') !== algorithm) {
      throw new Error('Invalid billing pricing algorithm');
    }
  }
  return { relative, active: active.id, generation: active.generation };
}

export function pricingArchiveExclusions(configured) {
  if (!configured) return [];
  const relative = pricingRelative(configured);
  return ['cache', 'upstream', 'writer.lock', 'discovery.json', 'shadow-*']
    .map(name => `--exclude=./${relative}/${name}`);
}

export async function verifyRestoredPricing(data, expected) {
  if (!expected) return;
  const actual = await pricingBackupInputs(data, '/data/' + expected.relative);
  if (!actual || actual.active !== expected.active || actual.generation !== expected.generation) throw new Error('Billing pricing publication did not restore');
}
