import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pricingArchiveExclusions, pricingBackupInputs, verifyRestoredPricing } from './production-pricing-backup.mjs';

// Back up only a quiescent deployment; database bytes never pass through a text shell pipe.
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
function option(name) { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; }
const envFile = option('--env-file');
if (!envFile) throw new Error('--env-file is required.');
process.loadEnvFile(path.resolve(envFile));
const project = option('--project') ?? 'incept';
const database = process.env.INCEPT_DATABASE_NAME ?? 'incept';
if (!/^[a-z][a-z0-9_]*$/.test(database)) throw new Error('Invalid database name.');
if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(project)) throw new Error('Invalid project name.');
const compose = ['compose', '--project-name', project, '--env-file', path.resolve(envFile), '-f', path.join(root, 'deployment/compose.production.yml')];
const proxy = process.env.INCEPT_PROXY ?? 'nginx';
if (!['caddy', 'nginx'].includes(proxy)) throw new Error('Invalid proxy selection.');
if (proxy === 'caddy') compose.push('-f', path.join(root, 'deployment/compose.caddy.yml'));
if (process.env.INCEPT_COMPOSE_OVERRIDE) {
  if (!path.isAbsolute(process.env.INCEPT_COMPOSE_OVERRIDE)) throw new Error('Override path must be absolute.');
  compose.push('-f', process.env.INCEPT_COMPOSE_OVERRIDE);
}
async function docker(arguments_, input, output) {
  const child = spawn('docker', [...compose, ...arguments_], { stdio: ['pipe', 'pipe', 'pipe'] });
  let text = '', errors = '';
  const exited = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.stderr.on('data', value => { errors += value; });
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`Docker operation failed (${code}); inspect the target deployment logs.`)));
  });
  const tasks = [exited];
  if (output) tasks.push(pipeline(child.stdout, createWriteStream(output, { flags: 'wx', mode: 0o600 })));
  else child.stdout.on('data', value => { text += value; });
  if (input) tasks.push(pipeline(createReadStream(input), child.stdin)); else child.stdin.end();
  await Promise.all(tasks);
  return text.trim();
}
async function checksum(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}
async function tar(arguments_) {
  const child = spawn('tar', arguments_, { stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  child.stdout.on('data', value => { text += value; });
  child.stderr.resume();
  await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', code => code === 0 ? resolve() : reject(new Error('Archive operation failed.'))); });
  return text;
}

async function main() {
  if (await docker(['ps', '--status', 'running', '--quiet', 'app'])) throw new Error('Stop the app and all authoring CLIs before backup or restore.');
  if (proxy === 'caddy' && await docker(['ps', '--status', 'running', '--quiet', 'proxy'])) throw new Error('Stop Caddy while archiving or restoring its state.');
  const data = path.resolve(process.env.INCEPT_DATA_DIR ?? '');
  if (!process.env.INCEPT_DATA_DIR || data === path.parse(data).root || (await fs.lstat(data)).isSymbolicLink()) throw new Error('Invalid persistent directory.');
  const caddy = proxy === 'caddy' ? process.env.INCEPT_CADDY_STATE_DIR : undefined;
  if (proxy === 'caddy' && (!caddy || !path.isAbsolute(caddy) || caddy === path.parse(caddy).root || (await fs.lstat(caddy)).isSymbolicLink())) throw new Error('Invalid Caddy state directory.');
  const within = (parent, child) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
  if (caddy && (within(data, caddy) || within(caddy, data))) throw new Error('Caddy and application state must use separate directories.');
  const names = ['database.dump', 'data.tar.gz', ...(caddy ? ['caddy.tar.gz'] : [])];
  if (args.includes('--restore')) {
    if (!args.includes('--confirm-empty-target')) throw new Error('Restore requires --confirm-empty-target.');
    const backup = path.resolve(option('--restore'));
    const manifest = JSON.parse(await fs.readFile(path.join(backup, 'manifest.json'), 'utf8'));
    if (manifest.version !== 1) throw new Error('Unsupported backup.');
    if (manifest.sha256['auth-key.json']) names.push('auth-key.json');
    for (const name of names) if (await checksum(path.join(backup, name)) !== manifest.sha256[name]) throw new Error('Backup checksum mismatch.');
    if (manifest.sha256['auth-key.json']) {
      const secret = JSON.parse(await fs.readFile(path.join(backup, 'auth-key.json'), 'utf8'));
      if (!/^[a-f\d]{64}$/i.test(secret.INCEPT_AUTH_ENCRYPTION_KEY ?? '')
        || secret.INCEPT_AUTH_ENCRYPTION_KEY !== process.env.INCEPT_AUTH_ENCRYPTION_KEY) throw new Error('Restore the backed-up authentication key in the private environment before restoring data.');
    }
    if ((await fs.readdir(data)).length) throw new Error('Restore data directory must be empty.');
    if (caddy && (await fs.readdir(caddy)).length) throw new Error('Restore Caddy directory must be empty.');
    const tables = await docker(['exec', '-T', 'postgres', 'psql', '-U', 'incept_migrator', '-d', database, '-Atc', "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"]);
    if (tables !== '0') throw new Error('Restore database must be empty.');
    const entries = (await tar(['-tzf', path.join(backup, 'data.tar.gz')])).split('\n').filter(Boolean);
    if (entries.some(entry => path.posix.isAbsolute(entry) || entry.split('/').includes('..') || entry.includes('\\'))) throw new Error('Unsafe archive path.');
    const verbose = await tar(['-tvzf', path.join(backup, 'data.tar.gz')]);
    if (verbose.split('\n').some(entry => /^[lh]/.test(entry))) throw new Error('Restore archive must not contain links.');
    let caddyStaging;
    if (caddy) {
      const archive = path.join(backup, 'caddy.tar.gz');
      const entries = (await tar(['-tzf', archive])).split('\n').filter(Boolean);
      if (entries.some(entry => path.posix.isAbsolute(entry) || entry.split('/').includes('..') || entry.includes('\\'))) throw new Error('Unsafe Caddy archive path.');
      if ((await tar(['-tvzf', archive])).split('\n').some(entry => /^[lh]/.test(entry))) throw new Error('Caddy archive must not contain links.');
      caddyStaging = `${caddy}.restore-${randomUUID()}`;
      await fs.mkdir(caddyStaging, { mode: 0o700 });
      await tar(['-xzf', archive, '-C', caddyStaging]);
    }
    const staging = `${data}.restore-${randomUUID()}`;
    await fs.mkdir(staging, { mode: 0o700 });
    await tar(['-xzf', path.join(backup, 'data.tar.gz'), '-C', staging]);
    await verifyRestoredPricing(staging, manifest.pricing);
    await docker(['exec', '-T', 'postgres', 'pg_restore', '-U', 'incept_migrator', '-d', database, '--no-owner', '--no-privileges', '--exit-on-error'], path.join(backup, 'database.dump'));
    await docker(['exec', '-T', 'postgres', 'psql', '-U', 'incept_migrator', '-d', database, '-v', 'ON_ERROR_STOP=1', '-c',
      'GRANT USAGE ON SCHEMA public TO incept_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO incept_app; GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO incept_app;']);
    await fs.rmdir(data);
    await fs.rename(staging, data);
    if (caddyStaging) { await fs.rmdir(caddy); await fs.rename(caddyStaging, caddy); }
    console.log(JSON.stringify({ event: 'restore_complete', image: manifest.image }));
    return;
  }
  const destination = path.resolve(option('--output') ?? path.join(root, 'output/backups'));
  const relative = path.relative(data, destination);
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) throw new Error('Backups must live outside the data directory.');
  if (caddy && within(caddy, destination)) throw new Error('Backups must live outside Caddy state.');
  const backup = path.join(destination, `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`);
  const pricingRoot = process.env.INCEPT_BILLING_PRICING_ROOT;
  const pricing = await pricingBackupInputs(data, pricingRoot);
  await fs.mkdir(backup, { recursive: true, mode: 0o700 });
  await docker(['exec', '-T', 'postgres', 'pg_dump', '-U', 'incept_migrator', '-d', database, '-Fc'], undefined, path.join(backup, 'database.dump'));
  await tar(['-czf', path.join(backup, 'data.tar.gz'), ...pricingArchiveExclusions(pricingRoot), '-C', data, '.']);
  if (caddy) await tar(['-czf', path.join(backup, 'caddy.tar.gz'), '-C', caddy, '.']);
  if (process.env.INCEPT_AUTH_ENCRYPTION_KEY) {
    if (!/^[a-f\d]{64}$/i.test(process.env.INCEPT_AUTH_ENCRYPTION_KEY)) throw new Error('Invalid authentication key.');
    names.push('auth-key.json');
    await fs.writeFile(path.join(backup, 'auth-key.json'), JSON.stringify({ INCEPT_AUTH_ENCRYPTION_KEY: process.env.INCEPT_AUTH_ENCRYPTION_KEY }), { flag: 'wx', mode: 0o600 });
  }
  const hashes = {};
  for (const name of names) hashes[name] = await checksum(path.join(backup, name));
  await fs.writeFile(path.join(backup, 'manifest.json'), JSON.stringify({ version: 1, createdAt: new Date().toISOString(), image: process.env.INCEPT_APP_IMAGE,
    sha256: hashes, ...(pricing ? { pricing } : {}) }, null, 2), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ event: 'backup_complete', directory: backup }));
}
main().catch(() => { console.error(JSON.stringify({ event: 'backup_or_restore_failed' })); process.exitCode = 1; });
