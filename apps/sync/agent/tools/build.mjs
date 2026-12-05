import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const entries = [
  ['cli', 'agent'],
  ['collect-worker', 'collect-worker'],
  ['performance-worker', 'performance-worker'],
];
const sharedBuild = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  plugins: [
    {
      name: 'explicit-node-collector-entry',
      setup(b) {
        b.onResolve({ filter: /^server-only$/ }, () => ({ path: 'node-collector-marker', namespace: 'empty' }));
        b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
      },
    },
  ],
};

for (const [entry, out] of entries) {
  await build({
    ...sharedBuild,
    entryPoints: [join(root, 'src', `${entry}.ts`)],
    outfile: join(root, 'dist', `${out}.mjs`),
  });
}

await build({
  ...sharedBuild,
  stdin: {
    contents: [
      "export { SyncEngine, workerCollector, resumeReviewed, reconcileHeads, reconcileHeadLag, resumeHeld } from './src/sync';",
      "export { AgentState, scopeKey, localScopeKey, migrateStateDbToC1, ensureC1MigratedInPlace } from './src/state';",
      "export { AgentHttp, RemoteError, validateEndpoint } from './src/transport';",
      "export { storeToken, loadToken, protectDirectory, atomicJson } from './src/credentials';",
      "export { RemoteLink } from './src/remote';",
      "export { classifyIssues } from './src/issues';",
      "export { captureHome, buildCandidate } from '@incept/dashboard/capture';",
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  outfile: join(root, 'dist', 'library.mjs'),
});

console.log('Windows Sync Agent built (Node 24, no runtime npm install)');
