import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist/dashboard-usage-worker.mjs');
const result = await build({ entryPoints: [join(root, 'src/adapters/runtime/worker-entry.ts')], outfile: output, write: false,
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  plugins: [{ name: 'server-only-marker', setup(builder) {
    builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server-only', namespace: 'empty' }));
    builder.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
  } }] });
await mkdir(join(root, 'dist'), { recursive: true });
const temporary = output + '.' + randomUUID() + '.tmp';
try {
  await writeFile(temporary, result.outputFiles[0].contents, { flag: 'wx' });
  await rename(temporary, output);
} finally { await unlink(temporary).catch(() => {}); }
console.log('Dashboard collection worker built');
const syncOutput=join(root,'dist/dashboard-sync-worker.mjs');
const syncResult=await build({entryPoints:[join(root,'src/sync/worker-entry.ts')],outfile:syncOutput,write:false,
  bundle:true,platform:'node',format:'esm',target:'node22',plugins:[{name:'sync-node-only-entry',setup(b){b.onResolve({filter:/^server-only$/},()=>({path:'marker',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'',loader:'js'}));}}]});
const syncTemporary=syncOutput+'.'+randomUUID()+'.tmp';
try {await writeFile(syncTemporary,syncResult.outputFiles[0].contents,{flag:'wx'});await rename(syncTemporary,syncOutput);}
finally {await unlink(syncTemporary).catch(()=>{});}
console.log('Dashboard sync worker built');
const performanceOutput = join(root, 'dist/dashboard-performance-worker.mjs');
const performanceResult = await build({ entryPoints: [join(root, 'src/performance/local-worker.ts')],
  outfile: performanceOutput, write: false, bundle: true, platform: 'node', format: 'esm', target: 'node24',
  plugins: [{ name: 'performance-node-only-entry', setup(builder) {
    builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server-only', namespace: 'empty' }));
    builder.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
  } }] });
const performanceTemporary = performanceOutput + '.' + randomUUID() + '.tmp';
try {
  await writeFile(performanceTemporary, performanceResult.outputFiles[0].contents, { flag: 'wx' });
  await rename(performanceTemporary, performanceOutput);
} finally { await unlink(performanceTemporary).catch(() => {}); }
await build({entryPoints:[join(root,'src/sync/managed-billing-worker.ts')],
  outfile:join(root,'dist/dashboard-billing-worker.mjs'),bundle:true,platform:'node',format:'esm',target:'node24'});
await build({entryPoints:[join(root,'src/sync/index.ts')],outfile:join(root,'dist/sync-executor.mjs'),bundle:true,platform:'node',format:'esm',target:'node22'});
