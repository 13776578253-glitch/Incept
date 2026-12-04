import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const localRequire = createRequire(import.meta.url);
const banner = {
  js: "import {createRequire as createNodeRequire} from 'node:module';const require=createNodeRequire(import.meta.url);const __dirname=require('node:path').dirname(require('node:url').fileURLToPath(import.meta.url));",
};
const wsPlugin = {
  name: 'locked-websocket-implementation',
  setup(b) {
    b.onResolve({ filter: /^next\/dist\/compiled\/ws$/ }, () => ({
      path: localRequire.resolve('next/dist/compiled/ws'),
    }));
  },
};

for (const [entry, out] of [
  ['../src/main.ts', '../dist/gateway.mjs'],
  ['../src/gateway.ts', '../dist/library.mjs'],
]) {
  await build({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    outfile: fileURLToPath(new URL(out, import.meta.url)),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    banner,
    plugins: [wsPlugin],
  });
}

console.log('Sync gateway built with the existing locked Next WebSocket implementation');
