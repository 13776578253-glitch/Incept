import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syncStage} from './sync-stage.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
test('rollout dry run preserves existing secrets; apply requires Owner and v2 requires a fresh exact comparison',()=>{
  const dir=mkdtempSync(join(tmpdir(),'phase5-stage-')),envFile=join(dir,'env');writeFileSync(envFile,'EXISTING_SECRET=synthetic-private\n');
  try{
    const options={envFile,stage:'upload',device:'00000000-0000-4000-8000-000000000005,00000000-0000-4000-8000-000000000006'};
    assert.equal(syncStage(options).applied,false);assert.equal(readFileSync(envFile,'utf8'),'EXISTING_SECRET=synthetic-private\n');
    assert.throws(()=>syncStage({...options,apply:true}),/OWNER/);
    syncStage({...options,apply:true,ownerConfirmed:true});assert.match(readFileSync(envFile,'utf8'),/INCEPT_SYNC_READ_MODE=v1/);assert.match(readFileSync(envFile,'utf8'),/EXISTING_SECRET=synthetic-private/);
    assert.throws(()=>syncStage({...options,stage:'v2'}),/COMPARISON/);
    syncStage({envFile,stage:'write-stop',apply:true,ownerConfirmed:true});assert.match(readFileSync(envFile,'utf8'),/INCEPT_SYNC_ENABLED=0/);assert.match(readFileSync(envFile,'utf8'),/INCEPT_SYNC_READ_MODE=v2/);
    assert.throws(()=>syncStage({...options,stage:'shadow'}),/STAGE_INVALID/);
    syncStage({envFile,stage:'disabled',apply:true,ownerConfirmed:true});assert.match(readFileSync(envFile,'utf8'),/INCEPT_SYNC_ENABLED=0/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('v2 gate accepts a fresh zero-difference report and refuses later v1 rollback or v2 commits',()=>{
  const dir=mkdtempSync(join(tmpdir(),'phase5-v2-gate-')),envFile=join(dir,'env'),v1=join(dir,'v1.db'),v2=join(dir,'v2.db'),report=join(dir,'report.json');
  writeFileSync(envFile,`INCEPT_SYNC_READ_MODE=v1\nINCEPT_DASHBOARD_IMPORTS_FILE=${v1}\nINCEPT_SYNC_DATABASE_FILE=${v2}\n`);
  const a=new DatabaseSync(v1),b=new DatabaseSync(v2);a.exec(`CREATE TABLE batches(id TEXT,checksum TEXT,receipt TEXT);INSERT INTO batches VALUES('b','checksum','{"status":"committed"}')`);b.exec('CREATE TABLE sync_meta(data_revision INTEGER);INSERT INTO sync_meta VALUES(7)');
  const v1StateHash=createHash('sha256').update(JSON.stringify([['b','checksum','committed']])).digest('hex');
  writeFileSync(report,JSON.stringify({ok:true,revision:7,v1StateHash,generatedAt:new Date().toISOString(),ranges:['7d','30d','all'].map(range=>({range,equal:true,difference:null}))}));
  const options={envFile,stage:'v2',device:'00000000-0000-4000-8000-000000000005',report,v1,v2};
  try{
    assert.equal(syncStage(options).readMode,'v2');
    const correct=readFileSync(envFile,'utf8');writeFileSync(envFile,correct.replace(v2,join(dir,'different-v2.db')));assert.throws(()=>syncStage(options),/ENV_COMPARISON_PATH_MISMATCH/);writeFileSync(envFile,correct);
    b.exec('UPDATE sync_meta SET data_revision=8');assert.throws(()=>syncStage(options),/STALE/);b.exec('UPDATE sync_meta SET data_revision=7');a.exec(`UPDATE batches SET receipt='{"status":"rolled-back"}'`);assert.throws(()=>syncStage(options),/STALE/);
  }
  finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});

test('pure V2 write-stop -> v2 recovery succeeds without V1 database or legacy comparison report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wave24-pure-v2-'));
  const envFile = join(dir, 'env');
  const v2 = join(dir, 'v4.db');
  const watermarkPath = join(dir, 'ledger-watermark.json');
  const device = '00000000-0000-4000-8000-000000000009';
  try {
    const db = new DatabaseSync(v2);
    db.exec(`
      CREATE TABLE sync_meta (id INTEGER PRIMARY KEY, data_revision INTEGER NOT NULL);
      CREATE TABLE sync_receipts (batch_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL);
      CREATE TABLE sync_scopes (scope_id TEXT PRIMARY KEY, token_total INTEGER NOT NULL);
      CREATE TABLE sync_current (scope_id TEXT, observation_id TEXT);
      INSERT INTO sync_meta VALUES (1, 120);
      INSERT INTO sync_receipts VALUES ('batch-120', 'hash-120');
      INSERT INTO sync_scopes VALUES ('scope-1', 5000);
      INSERT INTO sync_current VALUES ('scope-1', 'obs-1');
    `);
    db.close();

    writeFileSync(watermarkPath, JSON.stringify({
      canonicalLedger: 'v4.db',
      minRevision: 120,
      anchorBatchId: 'batch-120',
      anchorPayloadHash: 'hash-120',
      minScopes: 1,
      minTokens: 5000,
      minVisibleRecords: 1,
    }));

    writeFileSync(
      envFile,
      [
        'EXISTING_SECRET=keep-me',
        'INCEPT_SYNC_TRUSTED_MODE=1',
        'INCEPT_SYNC_ENABLED=1',
        'INCEPT_SYNC_REMOTE_ENABLED=1',
        'INCEPT_SYNC_READ_MODE=v2',
        `INCEPT_SYNC_DATABASE_FILE=${v2}`,
        `INCEPT_SYNC_DEVICE_ALLOWLIST=${device}`,
        '',
      ].join('\n'),
    );

    // 1. Enter write-stop cleanly
    const stopped = syncStage({ envFile, stage: 'write-stop', apply: true, ownerConfirmed: true });
    assert.equal(stopped.syncEnabled, '0');
    assert.equal(stopped.remoteEnabled, '0');
    assert.equal(stopped.readMode, 'v2');
    assert.match(readFileSync(envFile, 'utf8'), /INCEPT_SYNC_ENABLED=0/);
    assert.match(readFileSync(envFile, 'utf8'), /INCEPT_SYNC_READ_MODE=v2/);

    // 2. Recover directly to v2 without --v1 or --report, reusing existing allowlist from env
    const dryRun = syncStage({ envFile, stage: 'v2' });
    assert.equal(dryRun.applied, false);
    assert.equal(dryRun.syncEnabled, '1');
    assert.equal(dryRun.readMode, 'v2');

    const recovered = syncStage({ envFile, stage: 'v2', apply: true, ownerConfirmed: true });
    assert.equal(recovered.applied, true);
    assert.equal(recovered.syncEnabled, '1');
    assert.equal(recovered.remoteEnabled, '1');
    assert.equal(recovered.readMode, 'v2');
    const finalEnv = readFileSync(envFile, 'utf8');
    assert.match(finalEnv, /EXISTING_SECRET=keep-me/);
    assert.match(finalEnv, /INCEPT_SYNC_ENABLED=1/);
    assert.match(finalEnv, /INCEPT_SYNC_READ_MODE=v2/);

    // 3. Reject recovery when V2 ledger regresses below watermark
    const regressed = new DatabaseSync(v2);
    regressed.exec('UPDATE sync_meta SET data_revision = 10 WHERE id = 1');
    regressed.close();
    assert.throws(() => syncStage({ envFile, stage: 'v2' }), /REVISION_BELOW_WATERMARK/);
    assert.throws(() => syncStage({ envFile, stage: 'write-stop' }), /REVISION_BELOW_WATERMARK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('first-time v1 -> v2 cutover cannot bypass zero-difference comparison gate even when INCEPT_SYNC_TRUSTED_MODE=1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wave24-v1-trusted-gate-'));
  const envFile = join(dir, 'env');
  const v2 = join(dir, 'v4.db');
  const device = '00000000-0000-4000-8000-000000000009';
  try {
    const db = new DatabaseSync(v2);
    db.exec(`
      CREATE TABLE sync_meta (id INTEGER PRIMARY KEY, data_revision INTEGER NOT NULL);
      INSERT INTO sync_meta VALUES (1, 10);
    `);
    db.close();

    writeFileSync(
      envFile,
      [
        'INCEPT_SYNC_TRUSTED_MODE=1',
        'INCEPT_SYNC_ENABLED=1',
        'INCEPT_SYNC_REMOTE_ENABLED=1',
        'INCEPT_SYNC_READ_MODE=v1',
        `INCEPT_SYNC_DATABASE_FILE=${v2}`,
        `INCEPT_SYNC_DEVICE_ALLOWLIST=${device}`,
        '',
      ].join('\n'),
    );

    // Must refuse cutover from v1 -> v2 without --v1 and --report despite INCEPT_SYNC_TRUSTED_MODE=1.
    assert.throws(() => syncStage({ envFile, stage: 'v2' }), /COMPARISON_PATHS_REQUIRED/);
    assert.throws(() => syncStage({ envFile, stage: 'v2', apply: true, ownerConfirmed: true }), /COMPARISON_PATHS_REQUIRED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
