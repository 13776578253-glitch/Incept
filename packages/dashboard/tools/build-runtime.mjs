import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const distDir = join(root, 'dist');

const serverOnlyStubPlugin = {
  name: 'server-only-marker',
  setup(builder) {
    builder.onResolve({ filter: /^server-only$/ }, () => ({
      path: 'server-only',
      namespace: 'empty',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({
      contents: '',
      loader: 'js',
    }));
  },
};

const bundles = [
  {
    entry: 'src/adapters/runtime/worker-entry.ts',
    out: 'dist/dashboard-usage-worker.mjs',
    label: 'Dashboard collection worker built',
    stubServerOnly: true,
  },
  {
    entry: 'src/sync/worker-entry.ts',
    out: 'dist/dashboard-sync-worker.mjs',
    label: 'Dashboard sync worker built',
    stubServerOnly: true,
  },
  {
    entry: 'src/performance/local-worker.ts',
    out: 'dist/dashboard-performance-worker.mjs',
    stubServerOnly: true,
  },
  {
    entry: 'src/sync/managed-billing-worker.ts',
    out: 'dist/dashboard-billing-worker.mjs',
  },
  {
    entry: 'src/sync/index.ts',
    out: 'dist/sync-executor.mjs',
  },
];

async function buildAtomicBundle(spec) {
  const output = join(root, spec.out);
  const result = await build({
    entryPoints: [join(root, spec.entry)],
    outfile: output,
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    ...(spec.stubServerOnly ? { plugins: [serverOnlyStubPlugin] } : {}),
  });

  const temporary = `${output}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, result.outputFiles[0].contents, { flag: 'wx' });
    await rename(temporary, output);
  } finally {
    await unlink(temporary).catch(() => {});
  }

  if (spec.label) {
    console.log(spec.label);
  }
}

await mkdir(distDir, { recursive: true });
for (const spec of bundles) {
  await buildAtomicBundle(spec);
}
