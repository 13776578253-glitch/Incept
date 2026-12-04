import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const output = new URL(`../dist/test-fixtures-${process.pid}.mjs`, import.meta.url);

await build({
  stdin: {
    contents: [
      "export * from '@incept/dashboard/testing';",
      "export { hash, makeManifest } from '@incept/dashboard/sync/wire';",
    ].join('\n'),
    resolveDir: appRoot,
    loader: 'ts',
  },
  outfile: fileURLToPath(output),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  plugins: [
    {
      name: 'test-node',
      setup(b) {
        b.onResolve({ filter: /^server-only$/ }, () => ({ path: 'marker', namespace: 'empty' }));
        b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
      },
    },
  ],
});

export const fixtures = await import(output);
