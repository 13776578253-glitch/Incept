import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {validateSyncConfiguration, validateAuthoritativeLedgerGate} from './sync-config.mjs';

// Fail before accepting traffic when the production runtime contract is incomplete.
function requireConfiguration() {
  validateSyncConfiguration();
  validateAuthoritativeLedgerGate();
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 24 || minor < 15) throw new Error('Node 24.15 or later on the 24 line is required.');
  if (process.env.NODE_ENV !== 'production') throw new Error('NODE_ENV must be production.');
  const key = process.env.INCEPT_AUTH_ENCRYPTION_KEY ?? '';
  if (!/^[a-fA-F0-9]{64}$/.test(key) || /^(.)\1+$/.test(key)) throw new Error('Configure a random Owner encryption key.');
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.username === 'postgres'
    || decodeURIComponent(url.password).length < 32) throw new Error('Configure a dedicated application database credential.');
  for (const key of ['INCEPT_DOCS_MEDIA_DIR', 'INCEPT_DOCS_DRAFTS_DIR', 'INCEPT_MUSIC_MEDIA_DIR', 'INCEPT_DASHBOARD_HOME']) {
    const directory = process.env[key];
    if (!directory || !path.isAbsolute(directory)) throw new Error(`Configure an absolute ${key}.`);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  if (!process.env.INCEPT_DASHBOARD_CACHE_FILE || !path.isAbsolute(process.env.INCEPT_DASHBOARD_CACHE_FILE)) {
    throw new Error('Configure an absolute INCEPT_DASHBOARD_CACHE_FILE.');
  }
  const syncDbFile = (process.env.INCEPT_SYNC_DATABASE_FILE ?? '').trim();
  if (syncDbFile) {
    fs.mkdirSync(path.dirname(syncDbFile), { recursive: true, mode: 0o700 });
  }
}

try { requireConfiguration(); }
catch(err) {
  console.error(JSON.stringify({ event: 'production_configuration_invalid', error: err?.message }));
  process.exit(1);
}

const timing = Number(process.env.INCEPT_NAV_TRACE_SAMPLE_RATE) > 0 ? ['--require', './scripts/ops/navigation-timing.cjs'] : [];
const child = spawn(process.execPath, [...timing, 'apps/web/node_modules/next/dist/bin/next', 'start', 'apps/web',
  '--hostname', process.env.INCEPT_BIND_ADDRESS ?? '0.0.0.0', '--port', process.env.PORT ?? '3000'], { stdio: 'inherit' });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('error', () => { console.error(JSON.stringify({ event: 'web_process_start_failed' })); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = signal ? 0 : (code ?? 1); });
