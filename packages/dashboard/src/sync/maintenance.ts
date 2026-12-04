import {createHash} from 'node:crypto';
import {chmodSync,existsSync,mkdirSync,readFileSync,renameSync,rmSync,statSync,createReadStream,writeFileSync} from 'node:fs';
import {basename,dirname,isAbsolute,resolve} from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {CompatibleSyncService} from '../adapters/local/imports/sync/legacy';
import {makeManifest,syncScopeId,validateHeader,validateRecords,sequenceHash,SYNC_LIMITS,requireSync} from '../adapters/local/imports/sync/contract';
import {validateEvidence} from '../adapters/local/imports/sync/validation';
import {assertReviewAcceptanceAllowed} from '../adapters/local/imports/sync/store';
import {checkpointWal,capacityState} from './capacity';
import {DEFAULT_CAPACITY} from './protocol';
import {projection} from './projection';
import {loadTokenDashboardData} from '../adapters/local/loader';
import {hash} from '../adapters/local/imports/identity';
import {listReviewSummaries} from '../adapters/local/imports/sync/reviews';
import {auditAcceptedReviews,auditDigest,auditReport} from './review-audit';
import {backfillUsageIdentity} from './usage-identity-backfill';
import {buildBillingDetails,publishBillingCatalog} from './usage-billing-maintenance';
import {resolveIdentityConflict} from './usage-identity-resolution';
import {publishBillingRead,reviewBillingRead} from './usage-billing-publication';
import {managedInput,readBillingPublication} from '../adapters/runtime/billing-publication';
import {updateManagedBilling} from './managed-billing';
import {atomicPricingFile, pricingReleaseRoot, publishPricingRules, readPricingRelease, readPricingPointer, rebuildPricingState, withPricingWriter} from './billing-release';
import {exportReviewedBillingRules, loadBillingRules, type BillingRules} from './billing-rules';
import {runPricingDiscovery} from './pricing-discovery';
import {reconcileColdBaseline,type BaselineMode} from './cold-baseline-reconcile';
import {ingestColdBaselineWave1} from './cold-baseline-ingest';
import type {SyncActor} from '../domain/sync';
import type {TokenDashboardData,UsageRange} from '../domain';

const OWNER_CONFIRMATION='I_AM_THE_OWNER';
type Options=Record<string,string|boolean>;
class MaintenanceError extends Error{constructor(readonly code:string){super(code);}}

function parse(argv:string[]):{command:string;options:Options} {
  const [command,...rest]=argv;
  if(!command)throw new MaintenanceError('COMMAND_REQUIRED');
  const options:Options={};
  for(const item of rest){
    if(!item.startsWith('--'))throw new MaintenanceError('INVALID_ARGUMENT');
    const raw=item.slice(2),at=raw.indexOf('=');if(at<0){options[raw]=true;continue;}
    const key=raw.slice(0,at);if(!key)throw new MaintenanceError('INVALID_ARGUMENT');options[key]=raw.slice(at+1);
  }
  return {command,options};
}

function required(options:Options,key:string) {
  const value=options[key];
  if(typeof value!=='string'||!value.trim())throw new MaintenanceError('MISSING_'+key.toUpperCase().replaceAll('-','_'));
  return value;
}

function owner(options:Options):Extract<SyncActor,{role:'owner'}> {
  if(options['owner-confirm']!==OWNER_CONFIRMATION)throw new MaintenanceError('OWNER_CONFIRMATION_REQUIRED');
  const reason=required(options,'reason');
  if(reason.length>2000)throw new MaintenanceError('REASON_TOO_LONG');
  return {role:'owner',subject:'owner-maintenance-cli',reason};
}

function absolute(options:Options,key:string) {
  const value=required(options,key);
  if(!isAbsolute(value))throw new MaintenanceError('ABSOLUTE_PATH_REQUIRED');
  return resolve(value);
}

function integrity(db:DatabaseSync) {
  const row=db.prepare('PRAGMA integrity_check').get() as {integrity_check?:string}|undefined;
  if(String(row?.integrity_check??'')!=='ok')throw new MaintenanceError('SQLITE_INTEGRITY_FAILED');
}

function databaseFingerprint(path:string) {
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    integrity(db);
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>String(row.name));
    const counts=Object.fromEntries(tables.map(table=>[table,Number(db.prepare(`SELECT COUNT(*) n FROM "${table.replaceAll('"','""')}"`).get()!.n)]));
    return {schema:Number(db.prepare('PRAGMA user_version').get()!.user_version),tables:counts};
  } finally { db.close(); }
}

export async function backupSqlite(sourcePath:string,outputPath:string) {
  if(resolve(sourcePath)===resolve(outputPath))throw new MaintenanceError('DISTINCT_BACKUP_PATH_REQUIRED');
  if(!existsSync(sourcePath))throw new MaintenanceError('SOURCE_DATABASE_NOT_FOUND');
  if(existsSync(outputPath))throw new MaintenanceError('OUTPUT_ALREADY_EXISTS');
  mkdirSync(dirname(outputPath),{recursive:true,mode:0o700});
  const temporary=outputPath+'.partial-'+process.pid;
  rmSync(temporary,{force:true});
  const source=new DatabaseSync(sourcePath,{readOnly:true});
  try {
    integrity(source);
    await backup(source,temporary,{rate:100});
  } finally { source.close(); }
  try {
    chmodSync(temporary,0o600);
    renameSync(temporary,outputPath);
  } catch(error) {
    rmSync(temporary,{force:true});
    throw error;
  }
  const bytes=statSync(outputPath).size;
  const digest=createHash('sha256');for await(const chunk of createReadStream(outputPath))digest.update(chunk);const sha256=digest.digest('hex');
  return {ok:true,source:basename(sourcePath),backup:basename(outputPath),bytes,sha256,fingerprint:databaseFingerprint(outputPath)};
}

function comparable(data:TokenDashboardData){return {...data,updatedAt:undefined,sync:undefined,checkedAt:undefined,importsCheckedAt:undefined,importSignature:undefined,revalidating:undefined};}

function firstDifference(left:unknown,right:unknown,path='$'):string|null {
  if(Object.is(left,right))return null;
  if(Array.isArray(left)&&Array.isArray(right)){
    if(left.length!==right.length)return path+'.length';
    for(let i=0;i<left.length;i++){const found=firstDifference(left[i],right[i],path+'['+i+']');if(found)return found;}
    return null;
  }
  if(left&&right&&typeof left==='object'&&typeof right==='object'){
    const l=left as Record<string,unknown>,r=right as Record<string,unknown>;
    const keys=[...new Set([...Object.keys(l),...Object.keys(r)])];
    for(const key of keys){const found=firstDifference(l[key],r[key],path+'.'+key);if(found)return found;}
    return null;
  }
  return path;
}

async function compare(service:CompatibleSyncService,home:string,legacyPath:string,ranges:UsageRange[]) {
  const result=[];
  for(const range of ranges){
    const baseline=await loadTokenDashboardData({home,range,force:true}),now=Date.parse(baseline.checkedAt!),actual=projection(service,home,range,0,legacyPath,now);
    const difference=firstDifference(comparable(actual),comparable(baseline));
    result.push({range,equal:difference===null,difference,tokens:{baseline:baseline.totals.totalTokens,actual:actual.totals.totalTokens},cost:{baseline:baseline.totals.cost,actual:actual.totals.cost},dateRange:{baseline:baseline.dateRange,actual:actual.dateRange}});
  }
  return result;
}
function legacyState(path:string){if(!existsSync(path))return hash([]);const db=new DatabaseSync(path,{readOnly:true});try{return hash(db.prepare('SELECT id,checksum,receipt FROM batches ORDER BY id').all().map(row=>[row.id,row.checksum,JSON.parse(String(row.receipt)).status]));}finally{db.close();}}

function sliceSyncPages<T>(records: readonly T[]): Array<{ offset: number; page: T[] }> {
  const pages: Array<{ offset: number; page: T[] }> = [];
  let offset = 0;
  while (offset < records.length) {
    const page: T[] = [];
    let bytes = 2;
    while (offset + page.length < records.length && page.length < SYNC_LIMITS.pageRecords) {
      const record = records[offset + page.length];
      const size = Buffer.byteLength(JSON.stringify(record)) + (page.length ? 1 : 0);
      if (bytes + size > SYNC_LIMITS.pageBytes) break;
      page.push(record);
      bytes += size;
    }
    requireSync(page.length > 0, 'PAGE_BYTE_LIMIT');
    pages.push({ offset, page });
    offset += page.length;
  }
  return pages;
}

function ranges(option:Options):UsageRange[]{
  const selected=typeof option.range==='string'?option.range:'all-windows';
  if(selected==='all-windows')return ['7d','30d','all'];
  if(!['7d','30d','all'].includes(selected))throw new MaintenanceError('INVALID_RANGE');
  return [selected as UsageRange];
}

export async function runMaintenance(argv=process.argv.slice(2),env=process.env) {
  const {command,options}=parse(argv),syncPath=env.INCEPT_SYNC_DATABASE_FILE,legacyPath=env.INCEPT_DASHBOARD_IMPORTS_FILE,home=env.INCEPT_DASHBOARD_HOME;
  if(['pricing-run','pricing-bootstrap','pricing-rebuild','pricing-rollback','pricing-publish','pricing-policy'].includes(command)){
    const root=options.root===undefined?pricingReleaseRoot(env):absolute(options,'root');
    const source=options.source===undefined?syncPath:absolute(options,'source');
    if(!root||!source||!isAbsolute(root)||!isAbsolute(source))throw new MaintenanceError('PRICING_NOT_CONFIGURED');
    const now=options['as-of']===undefined?Date.now():Date.parse(required(options,'as-of'));
    if(!Number.isSafeInteger(now)||now<=0)throw new MaintenanceError('INVALID_PRICING_TIME');
    return withPricingWriter(root,async()=>{
      const algorithm=readFileSync(resolve(process.argv[1]));
      if(command==='pricing-rebuild')return rebuildPricingState(root,source,now,algorithm);
      if(command==='pricing-run')return runPricingDiscovery({root,source,algorithm,now});
      const actor=owner(options);
      const approval={kind:'owner' as const,actor:actor.subject,evidence:actor.reason,at:new Date(now).toISOString()};
      if(command==='pricing-policy'){
        const file=resolve(root,'policy.json');
        if(options.disable===true){atomicPricingFile(file,JSON.stringify({actor:actor.subject,providers:[],expiresAt:approval.at,maxBackfillDays:0}));return {enabled:false};}
        const maxBackfillDays=Number(required(options,'max-backfill-days'));
        const expiresAt=required(options,'expires-at');
        if(!Number.isSafeInteger(maxBackfillDays)||maxBackfillDays<0||maxBackfillDays>365||!(Date.parse(expiresAt)>now))throw new MaintenanceError('INVALID_PRICING_POLICY');
        atomicPricingFile(file,JSON.stringify({actor:actor.subject,providers:['moonshotai'],expiresAt,maxBackfillDays,evidence:actor.reason}));
        return {enabled:true,provider:'moonshotai',expiresAt,maxBackfillDays};
      }
      let rules:BillingRules;
      let rollbackAlgorithm:string|undefined;
      if(command==='pricing-bootstrap'){
        if(readPricingPointer(root))throw new MaintenanceError('PRICING_RELEASE_ALREADY_EXISTS');
        const publication=await readBillingPublication(absolute(options,'publication'));
        const catalog=new DatabaseSync(absolute(options,'catalog-sidecar'),{readOnly:true});
        try{
          catalog.exec('PRAGMA query_only=ON; BEGIN');
          rules=exportReviewedBillingRules(catalog,publication.run);
          const snapshot=loadBillingRules(rules);
          if(snapshot.rates.version!==publication.catalog||snapshot.mappingDigest!==publication.mappings)throw new MaintenanceError('BILLING_RULES_CHANGED');
        }finally{catalog.close();}
      }else if(command==='pricing-rollback'){
        const target=readPricingRelease(root,required(options,'release'));
        rules=target.rules;
        rollbackAlgorithm=target.algorithm;
      }else{
        rules=JSON.parse(readFileSync(absolute(options,'rules'),'utf8')) as BillingRules;
      }
      return publishPricingRules({root,source,rules,approval,algorithm,now,preview:options.preview===true,
        reviewedDigest:typeof options['review-digest']==='string'?options['review-digest']:undefined,
        rollback:command==='pricing-rollback',rollbackAlgorithm});
    });
  }
  if(command==='backup'){
    return backupSqlite(absolute(options,'source'),absolute(options,'output'));
  }
  if(command==='backfill-usage-identity'){
    const limit=options.limit===undefined?1000:Number(required(options,'limit'));
    return backfillUsageIdentity(absolute(options,'source'),absolute(options,'output'),limit);
  }
  if(command==='publish-usage-rates'){
    return publishBillingCatalog(absolute(options,'sidecar'),absolute(options,'catalog'));
  }
  if(command==='build-usage-billing'){
    return buildBillingDetails(absolute(options,'source'),absolute(options,'sidecar'),
      absolute(options,'baseline'),required(options,'run'),
      options['channel-mappings']===undefined?undefined:absolute(options,'channel-mappings'));
  }
  if(command==='refresh-managed-billing'){
    const source = absolute(options, 'source');
    const publication = await readBillingPublication(absolute(options, 'publication'));
    return updateManagedBilling(managedInput(source, publication, {
      INCEPT_BILLING_MANAGED_STATE: absolute(options, 'state'),
      INCEPT_BILLING_APPROVED_CATALOG: absolute(options, 'catalog-sidecar'),
      INCEPT_BILLING_APPROVED_MAPPINGS: options['channel-mappings'] === undefined
        ? undefined : absolute(options, 'channel-mappings'),
    }));
  }
  if(command==='resolve-usage-identity-conflict'){
    const actor=owner(options);
    return resolveIdentityConflict(absolute(options,'sidecar'),absolute(options,'decision'),actor.subject,actor.reason);
  }
  if(command==='review-usage-billing-read'){
    return reviewBillingRead(absolute(options,'sidecar'),required(options,'run'),absolute(options,'report'));
  }
  if(command==='publish-usage-billing-read'){
    const actor={...owner(options),subject:required(options,'actor')};
    if(actor.subject.length>200)throw new MaintenanceError('ACTOR_TOO_LONG');
    return publishBillingRead(absolute(options,'sidecar'),required(options,'run'),
      absolute(options,'approval'),absolute(options,'output'),actor);
  }
  if(command==='audit-accepted-reviews'){
    const source=absolute(options,'source'),id=options.id===undefined?undefined:Number(options.id);
    if(id!==undefined&&(!Number.isSafeInteger(id)||id<1))throw new MaintenanceError('INVALID_REVIEW_ID');
    const db=new DatabaseSync(source,{readOnly:true});
    try{
      db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');integrity(db);
      const rows=auditAcceptedReviews(db,{id,includeDismissed:options['include-dismissed']===true}),report=auditReport(rows),result={...report,digest:auditDigest(rows)};
      if(options.report)writeFileSync(absolute(options,'report'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
      return result;
    }finally{db.close();}
  }
  if(command==='reconcile-cold-baseline'){
    const cutoff=required(options,'cutoff');
    const mode=options['baseline-mode'];
    if(mode!==undefined&&(typeof mode!=='string'||!['prod-v4','local-native','archive'].includes(mode))){
      throw new MaintenanceError('INVALID_BASELINE_MODE');
    }
    const optionalAbsolute=(key:string)=>options[key]===undefined?undefined:absolute(options,key);
    const splitAbsoluteList=(key:string)=>typeof options[key]==='string'&&options[key].trim()
      ?options[key].split(',').map(item=>item.trim()).filter(Boolean).map(item=>{
        if(!isAbsolute(item))throw new MaintenanceError('ABSOLUTE_PATH_REQUIRED');
        return resolve(item);
      }):undefined;
    const explicitActiveSessions=typeof options['active-sessions']==='string'&&options['active-sessions'].trim()
      ?options['active-sessions'].split(',').map(item=>item.trim()).filter(Boolean):undefined;
    return reconcileColdBaseline({
      cutoff,
      baselineMode:mode as BaselineMode|undefined,
      excludeActiveSessions:options['include-active-sessions']===true?false:true,
      baselineV4Path:optionalAbsolute('baseline-v4'),
      baselineArchivePath:optionalAbsolute('baseline-archive'),
      localHome:optionalAbsolute('local-home'),
      localV1ImportsPath:optionalAbsolute('local-v1-imports'),
      prodV1ImportsPath:optionalAbsolute('prod-v1-imports'),
      deviceBundlePaths:splitAbsoluteList('device-bundles'),
      agentStateDir:optionalAbsolute('agent-state-dir'),
      explicitActiveSessions,
      outputArchivePath:optionalAbsolute('output-archive'),
      reportPath:optionalAbsolute('report'),
    });
  }
  if(command==='ingest-cold-baseline-v1'){
    const actor=owner(options);
    const targetV4Path=absolute(options,'target-v4');
    const cutoff=required(options,'cutoff');
    const rawV1=required(options,'v1-imports');
    const v1ImportPaths=rawV1.split(',').map(item=>item.trim()).filter(Boolean).map(item=>{
      if(!isAbsolute(item))throw new MaintenanceError('ABSOLUTE_PATH_REQUIRED');
      return resolve(item);
    });
    const parseOptionalInt=(key:string)=>{
      if(options[key]===undefined)return undefined;
      const value=Number(required(options,key));
      if(!Number.isSafeInteger(value)||value<0)throw new MaintenanceError('INVALID_'+key.toUpperCase().replaceAll('-','_'));
      return value;
    };
    const result=ingestColdBaselineWave1({
      targetV4Path,
      v1ImportPaths,
      cutoff,
      actor,
      apply:options.apply===true,
      expectedRecords:parseOptionalInt('expected-records'),
      expectedTokens:parseOptionalInt('expected-tokens'),
    });
    if(options.report)writeFileSync(absolute(options,'report'),JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
    return result;
  }
  if(!syncPath||!isAbsolute(syncPath))throw new MaintenanceError('SYNC_DATABASE_NOT_CONFIGURED');
  if(!legacyPath||!isAbsolute(legacyPath))throw new MaintenanceError('V1_DATABASE_NOT_CONFIGURED');
  if(!home||!isAbsolute(home))throw new MaintenanceError('DASHBOARD_HOME_NOT_CONFIGURED');
  if(command==='status'){
    const db=new DatabaseSync(syncPath,{readOnly:true});try{return {ok:true,...capacityState(syncPath,db,DEFAULT_CAPACITY),revision:Number(db.prepare('SELECT data_revision FROM sync_meta').get()!.data_revision),receipts:Number(db.prepare('SELECT COUNT(*) n FROM sync_receipts').get()!.n),reviews:listReviewSummaries(db).length};}finally{db.close();}
  }
  if(command==='legacy-status'){
    const service=new CompatibleSyncService(syncPath);try{return {ok:true,batches:service.db.prepare('SELECT COUNT(*) n FROM sync_legacy_batches').get()!.n,members:service.db.prepare('SELECT COUNT(*) n FROM sync_legacy_members').get()!.n,quarantine:service.db.prepare('SELECT COUNT(*) n FROM sync_legacy_quarantine').get()!.n,adoptions:service.db.prepare('SELECT COUNT(*) n FROM sync_adoptions').get()!.n,revision:service.revision()};}finally{service.close();}
  }
  if(command==='migrate-v1'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath),limit=Number(options['max-batches']??10);
    try{
      if(!Number.isInteger(limit)||limit<1||limit>100)throw new MaintenanceError('INVALID_MIGRATION_CHUNK');
      let total=0,processed=0;do{processed=service.migrateV1(legacyPath,actor,limit);total+=processed;}while(processed===limit);
      return {ok:true,processed:total,revision:service.revision()};
    }finally{service.close();}
  }
  if(command==='compare'){
    const service=new CompatibleSyncService(syncPath);try{
      const before=service.revision(),state=legacyState(legacyPath),comparison=await compare(service,home,legacyPath,ranges(options));
      if(before!==service.revision()||state!==legacyState(legacyPath))throw new MaintenanceError('COMPARISON_INPUT_CHANGED');
      const result={ok:comparison.every(row=>row.equal),ranges:comparison,revision:before,v1StateHash:state,generatedAt:new Date().toISOString()};
      if(options.report){const file=absolute(options,'report');writeFileSync(file,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});}
      return result;
    }finally{service.close();}
  }
  if(command==='shadow-check'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath);
    try{
      const limit=Number(options['max-batches']??10);if(!Number.isInteger(limit)||limit<1||limit>100)throw new MaintenanceError('INVALID_MIGRATION_CHUNK');
      let processed=0;do{processed=service.migrateV1(legacyPath,actor,limit);}while(processed===limit);
      const comparison=await compare(service,home,legacyPath,['7d','30d','all']);
      return {ok:comparison.every(row=>row.equal),ranges:comparison,revision:service.revision()};
    }finally{service.close();}
  }
  if(command==='reviews'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath);try{service.owner(actor);return {ok:true,reviews:listReviewSummaries(service.db)};}finally{service.close();}
  }
  if(command==='adopt-exact'||command==='adopt-reviewed'){
    const actor=owner(options),file=absolute(options,'candidate');
    if(statSync(file).size>64*1024*1024)throw new MaintenanceError('CANDIDATE_LIMIT');
    const candidate=JSON.parse(readFileSync(file,'utf8')) as {header:import('../domain/sync').SyncHeader;records:import('../domain/sync').SyncRecord[]};
    if(!Array.isArray(candidate.records)||candidate.records.length>SYNC_LIMITS.largeBatchRecords||candidate.header.manifest.intent!=='observe')throw new MaintenanceError('CANDIDATE_LIMIT');
    if(candidate.header.manifest.scope.deviceId!==required(options,'device')||candidate.header.manifest.manifestHash!==required(options,'manifest'))throw new MaintenanceError('EXPLICIT_SCOPE_CONFIRMATION_REQUIRED');
    if(command==='adopt-reviewed'&&required(options,'accept-reviewed-manifest')!==candidate.header.manifest.manifestHash)throw new MaintenanceError('REVIEWED_MANIFEST_CONFIRMATION_REQUIRED');
    const batches=required(options,'legacy-batches').split(',');if(batches.length>100||batches.some(id=>!/^[a-zA-Z0-9_-]{1,128}$/.test(id)))throw new MaintenanceError('LEGACY_BATCH_LIMIT');
    const service=new CompatibleSyncService(syncPath);
    try{
      const scope=candidate.header.manifest.scope;
      const admit=()=>service.transaction(()=>{
        service.db.exec('CREATE TABLE IF NOT EXISTS sync_admissions(id TEXT PRIMARY KEY,device_id TEXT NOT NULL,source TEXT NOT NULL,session_id TEXT NOT NULL,receipt_json TEXT NOT NULL,created_at INTEGER NOT NULL)');
        const id=hash(['admission/1',scope]),admission={scope,status:'registered',admissionId:id};
        service.db.prepare('INSERT OR IGNORE INTO sync_admissions VALUES(?,?,?,?,?,?)').run(id,scope.deviceId,scope.source,scope.sessionId,JSON.stringify(admission),Date.now());
        service.audit('owner-adoption-admission',syncScopeId(scope),id,actor);
      });
      const prior=service.receipt(scope.deviceId,candidate.header.batchId);
      if(prior){const current=service.db.prepare('SELECT head_manifest,fenced FROM sync_scopes WHERE scope_id=?').get(syncScopeId(scope));
        if(prior.status!=='committed'||prior.payloadHash!==hash(candidate.header)||current?.head_manifest!==candidate.header.manifest.manifestHash||current.fenced)throw new MaintenanceError('ADOPTION_PLAN_NO_LONGER_CURRENT');
        admit();return {ok:true,receipt:prior};
      }
      const claims=service.db.prepare("SELECT scope_json FROM sync_origins WHERE json_extract(scope_json,'$.source')=? AND json_extract(scope_json,'$.sessionId')=? AND json_extract(scope_json,'$.stream') IS ?").all(scope.source,scope.sessionId,scope.stream??null);
      if(claims.some(row=>JSON.parse(String(row.scope_json)).deviceId!==scope.deviceId))throw new MaintenanceError('ORIGIN_OWNERSHIP_CONFLICT');
      service.register(candidate.header.manifest.scope,'Owner-approved historical origin',actor);service.begin(candidate.header,actor);
      let offset=Number(service.db.prepare('SELECT next_offset FROM sync_staging WHERE device_id=? AND batch_id=?').get(candidate.header.manifest.scope.deviceId,candidate.header.batchId)?.next_offset??0);
      for(const chunk of sliceSyncPages(candidate.records.slice(offset))){
        service.stage(candidate.header.manifest.scope.deviceId,candidate.header.batchId,offset+chunk.offset,chunk.page,actor);
      }
      for(const batch of batches)service.adopt(candidate.header,batch,actor,command==='adopt-reviewed'?'owner-reviewed':'exact');
      const receipt=service.commit(candidate.header.manifest.scope.deviceId,candidate.header.batchId,actor);
      if(receipt.status==='committed')admit();
      return {ok:receipt.status==='committed',receipt};
    }finally{service.close();}
  }
  if(command==='rebase-scope'){
    const actor=owner(options),file=absolute(options,'candidate');
    if(statSync(file).size>64*1024*1024)throw new MaintenanceError('CANDIDATE_LIMIT');
    const candidate=JSON.parse(readFileSync(file,'utf8')) as {header:import('../domain/sync').SyncHeader;records:import('../domain/sync').SyncRecord[]};
    if(!candidate.header||!Array.isArray(candidate.records)||candidate.records.length>SYNC_LIMITS.largeBatchRecords||candidate.header.manifest.intent!=='observe')throw new MaintenanceError('INVALID_REBASE_CANDIDATE');
    const device=required(options,'device'),source=required(options,'source'),sessionId=required(options,'session'),candidateManifest=required(options,'manifest');
    if(candidate.header.manifest.manifestHash!==candidateManifest)throw new MaintenanceError('REBASE_MANIFEST_MISMATCH');
    const service=new CompatibleSyncService(syncPath);
    try{
      const origin=service.db.prepare("SELECT scope_json FROM sync_origins WHERE json_extract(scope_json,'$.deviceId')=? AND json_extract(scope_json,'$.source')=? AND json_extract(scope_json,'$.sessionId')=? AND json_extract(scope_json,'$.stream') IS ?").get(device,source,sessionId,candidate.header.manifest.scope.stream??null) as {scope_json:string}|undefined;
      requireSync(origin,'REBASE_SCOPE_NOT_FOUND');
      const scope=JSON.parse(String(origin!.scope_json)) as import('../domain/sync').SyncScope,id=syncScopeId(scope),head=service.parent(id);
      requireSync(head,'REBASE_HEAD_REQUIRED');
      if(required(options,'expect-head')!==head!.manifestHash)throw new MaintenanceError('REBASE_HEAD_CHANGED');
      const candidateScope=candidate.header.manifest.scope;
      if(candidateScope.deviceId!==scope.deviceId||candidateScope.source!==scope.source||candidateScope.sessionId!==scope.sessionId||candidateScope.stream!==scope.stream)throw new MaintenanceError('REBASE_SCOPE_MISMATCH');
      if(candidate.records.length!==candidate.header.manifest.recordCount||sequenceHash(candidate.records)!==candidate.header.manifest.sequenceHash)throw new MaintenanceError('REBASE_RECORD_MISMATCH');
      const headHeader=JSON.parse(String(service.db.prepare('SELECT header_json FROM sync_manifests WHERE id=?').get(head!.manifestHash)!.header_json)) as import('../domain/sync').SyncHeader;
      const {generationId:_generation,manifestHash:_manifest,...body}=candidate.header.manifest;
      const ranges=body.ranges.map(({previous:_previous,...range})=>range);
      const basis=headHeader.basis,mappings=headHeader.mappings;
      const manifest=makeManifest({...body,scope,ranges,basisHash:hash(basis),mappingsHash:hash(mappings),epoch:head!.epoch+1,
        parent:{generationId:head!.generationId,manifestHash:head!.manifestHash},intent:'rebase'});
      const header={batchId:candidate.header.batchId,basis,mappings,manifest};
      const stagedPages = sliceSyncPages(candidate.records);
      validateHeader(header);
      for (const chunk of stagedPages) validateRecords(chunk.page, header);
      const state=service.db.prepare('SELECT fenced FROM sync_scopes WHERE scope_id=?').get(id) as {fenced:number}|undefined;
      const others=Number(service.db.prepare('SELECT TOTAL(token_total) n FROM sync_scopes WHERE scope_id!=?').get(id)!.n);
      const evidence=validateEvidence({manifest,records:candidate.records,current:service.current(id),parent:service.parent(id),fenced:!!state?.fenced,
        otherScopeTokenTotal:others,beforeVisible:()=>service.beforeVisible?.(header,actor)});
      const plan={ok:true,dryRun:options.apply!==true,scopeId:id,oldHead:head!.manifestHash,newHead:manifest.manifestHash,newGeneration:manifest.generationId,records:candidate.records.length,tokenTotal:evidence.tokenTotal,commitment:ranges.map(range=>range.commitment??null)};
      if(options.apply!==true)return plan;
      service.begin(header,actor);
      for (const chunk of stagedPages) service.stage(scope.deviceId, header.batchId, chunk.offset, chunk.page, actor);
      const receipt=service.commit(scope.deviceId,header.batchId,actor);
      if(receipt.status!=='committed')throw new MaintenanceError('REBASE_REVIEW_REQUIRED:'+receipt.code);
      service.audit('owner-repair-rebase',id,manifest.manifestHash,actor);
      return {...plan,dryRun:false,receipt,revision:service.revision()};
    }finally{service.close();}
  }
  if(command==='review'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath),id=Number(required(options,'id'));
    try{
      if(!Number.isSafeInteger(id)||id<1)throw new MaintenanceError('INVALID_REVIEW_ID');
      const page=service.reviewPage(id,0,500,actor);
      const totalRecords=Number(page.header.manifest.recordCount);
      return {ok:true,id,source:page.header.manifest.scope.source,sessionSummary:hash([page.header.manifest.scope.source,page.header.manifest.scope.sessionId]).slice(0,12),code:page.code,recordCount:totalRecords,pageCount:page.records.length,hasMore:page.nextOffset<totalRecords};
    }finally{service.close();}
  }
  if(command==='resolve-review'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath),id=Number(required(options,'id')),successor=typeof options.successor==='string'?options.successor:undefined,accept=options.accept===true||options['accept-proposal']===true;
    try{
      if(accept){
        const page=service.reviewPage(id,0,1,actor);
        try{assertReviewAcceptanceAllowed(page.code);}catch{throw new MaintenanceError('REVIEW_ACCEPTANCE_FROZEN:'+page.code);}
        const res=service.acceptReview(id,actor);
        return {ok:true,id,disposition:'accepted-successor',committedSuccessor:res.committedSuccessor,revision:service.revision()};
      }
      service.resolveReview(id,actor,successor);
      return {ok:true,id,disposition:successor?'accepted-successor':'dismissed',committedSuccessor:successor,revision:service.revision()};
    }finally{service.close();}
  }
  if(command==='maintain'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath);
    try{service.owner(actor);const checkpoint=checkpointWal(service.db);return {ok:true,checkpoint,revision:service.revision()};}finally{service.close();}
  }
  if(command==='rollback'){
    const actor=owner(options),service=new CompatibleSyncService(syncPath),generation=required(options,'generation');
    try{service.rollback(generation,actor);return {ok:true,generation,revision:service.revision()};}finally{service.close();}
  }
  throw new MaintenanceError('UNKNOWN_COMMAND');
}
