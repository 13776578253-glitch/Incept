import {Worker} from 'node:worker_threads';
import {resolve} from 'node:path';
import {rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {hash} from '../../../packages/dashboard/src/adapters/local/imports/identity';
import {buildCandidate,type Capture,type ParentCapture,type CaptureResult,type CaptureOptions,type SessionIsolation} from '../../../packages/dashboard/src/agent/capture';
import type {TransferSource} from '../../../packages/dashboard/src/domain';
import {AgentState,scopeKey,localScopeKey} from './state';
import {syncOriginId} from '../../../packages/dashboard/src/adapters/local/imports/sync/contract';
import {INDEPENDENT_REQUEST_STREAM,type CollectorSessionIssue,type ReportedUsageBucket,type RequestUsageGap,type RequestUsageSyncStatus,type SyncScope} from '../../../packages/dashboard/src/domain/sync';
import {AgentHttp,RemoteError} from './transport';
import {classifyIssues} from './issues';
import {resumeReviewed,reconcileHeadLag} from './review';
import {resumeHeld} from './resume';
export {AgentState,scopeKey} from './state';
export {AgentHttp,RemoteError,validateEndpoint} from './transport';
export {storeToken,loadToken,protectDirectory,atomicJson} from './credentials';
export {RemoteLink} from './remote';
export {resumeReviewed,reconcileHeads,reconcileHeadLag} from './review';
export {resumeHeld} from './resume';
export {classifyIssues} from './issues';
export {verifyLineage,V4_BASELINE} from './verify-lineage';
export {verifyR5ImageIdentity,classifyR5Digest,R5_IMAGE} from './image-identity';
export {captureHome,buildCandidate} from '../../../packages/dashboard/src/agent/capture';
export type Config={version:1;endpoint:string;deviceId:string;home:string;allowedSources:TransferSource[];allowLoopbackHttp?:boolean;remote?:boolean;allowIncomplete?:boolean;autoReviewSessions?:string[];independentRequests?:boolean;independentRequestsFrom?:string;performance?:boolean};
function captureScope(capture:Capture,deviceId:string):SyncScope {
  const {source,sessionId,stream}=capture;
  return {deviceId,source,sessionId,...(stream?{stream}:{}),originId:syncOriginId(capture)};
}
export type Collector=(home:string,allowed:TransferSource[],parents:ParentCapture[],signal?:AbortSignal,options?:CaptureOptions)=>Promise<CaptureResult>;
export function workerCollector(stateDirectory:string):Collector{return async(home,allowed,parents,signal,options)=>{
  const snapshot=resolve(stateDirectory,'capture-'+randomUUID());
  const worker=new Worker(fileURLToPath(new URL('./collect-worker.mjs',import.meta.url)),{workerData:{home,allowed,parents,snapshot,tolerantIncomplete:options?.tolerantIncomplete===true,recoveryRanges:options?.recoveryRanges,autoReviewSessions:options?.autoReviewSessions,independentRequests:options?.independentRequests,independentRequestsAfterMs:options?.independentRequestsAfterMs,requestUsageGapAfterMs:options?.requestUsageGapAfterMs},resourceLimits:{maxOldGenerationSizeMb:1024}});
  try{return await new Promise<CaptureResult>((yes,no)=>{const abort=()=>{clearTimeout(timer);void worker.terminate();no(Error('CAPTURE_STOPPED'));};const timer=setTimeout(abort,300_000);signal?.addEventListener('abort',abort,{once:true});
    const finish=(error?:Error,result?:CaptureResult)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error)no(error);else yes(result!);};
    worker.once('message',message=>message.error?finish(Error('SOURCE_CAPTURE_FAILED')):finish(undefined,message.result));worker.once('error',()=>finish(Error('SOURCE_CAPTURE_FAILED')));worker.once('exit',code=>{if(code)finish(Error('SOURCE_CAPTURE_FAILED'));});});
  }finally{await worker.terminate();if(snapshot.startsWith(resolve(stateDirectory)+ '/capture-')||snapshot.startsWith(resolve(stateDirectory)+'\\capture-'))rmSync(snapshot,{recursive:true,force:true});}
};}
export class SyncEngine {
  private running?:Promise<unknown>;
  constructor(readonly state:AgentState,readonly config:Config,readonly http:AgentHttp,readonly collect:Collector=workerCollector(state.directory)){}
  run(signal?:AbortSignal){if(this.running)return this.running;this.state.set('activity','collecting');this.running=this.cycle(signal).finally(()=>{this.running=undefined;this.state.set('activity','idle');});return this.running;}
  private async cycle(signal?:AbortSignal){
    // Only recover when the newest local candidate already names the server's
    // current head as its parent. Anything weaker remains a manual reconcile.
    try{const recovered=await reconcileHeadLag(this.state,this.http);if(recovered.reconciled.length)this.state.set('lastErrorCode',null);}catch{/* Network/head lookup is retried next cycle. */}
    // Capture one source at a time. This bounds the worker/snapshot to the
    // per-source limits and keeps one large source from marking all others
    // incomplete merely because an aggregate cap was reached.
    const captured={captures:[] as Capture[],issues:[] as string[],isolations:[] as SessionIsolation[],requestUsageGaps:[] as RequestUsageGap[],reportedUsageBuckets:[] as ReportedUsageBucket[]};let quarantineNew=0;
    const observed = new Map<TransferSource,number>();
    const historicalPolicies=this.state.historicalPolicies();
    const supersededScopes=this.state.supersededScopes();
    const policyFor=(source:string,sessionId:string)=>historicalPolicies.find(policy=>policy.source===source&&policy.sessionId===sessionId);
    const supersededFor=(source:string,sessionId:string)=>supersededScopes.find(item=>item.source===source&&item.sessionId===sessionId);
    const currentPolicies=this.state.parents().filter(parent=>this.state.isHistoricalPolicyCurrent(parent,this.config.deviceId));
    const sourceReports:Record<string,{capturedSessions:number;isolatedSessions:number;sealedSessions?:number;heldHistoricalSessions?:number;failed:boolean;changedSessions?:number;outcome?:string;captureMs?:number}>={};
    const collectStartedAt=Date.now();
    const requestUsageGapAfterMs = collectStartedAt - 30 * 24 * 60 * 60 * 1000;
    const independentRequestsAfterMs = Date.parse(this.config.independentRequestsFrom ?? '');
    const independentRequests = this.config.independentRequests === true && Number.isSafeInteger(independentRequestsAfterMs) && independentRequestsAfterMs > 0;
    for(const source of this.config.allowedSources){
      const sourceStartedAt=Date.now();
      try{const part=await this.collect(this.config.home,[source],this.state.parents(),signal,{tolerantIncomplete:false,recoveryRanges:this.state.recoveryRanges(),autoReviewSessions:this.config.autoReviewSessions,independentRequests,independentRequestsAfterMs,requestUsageGapAfterMs});
        const restricted=(sessionId:string)=>!!policyFor(source,sessionId)||!!supersededFor(source,sessionId);
        const healthy=part.captures.filter(c=>!restricted(c.sessionId));
        const isolations:SessionIsolation[]=[...part.isolations??[],...part.captures.filter(c=>restricted(c.sessionId)).map(c=>({source,sessionId:c.sessionId,
          ...(c.stream?{stream:c.stream}:{}),reason:policyFor(source,c.sessionId)?.disposition==='isolated'?'HISTORICAL_CONTINUATION_UNVERIFIED':'HISTORICAL_SCOPE_SEALED',affectedRecords:c.records.length,unattributedTokens:0,coverage:'session' as const}))];
        captured.captures.push(...healthy);captured.issues.push(...part.issues,...(isolations.length?[source+':SESSION_ISOLATED']:[]));captured.isolations.push(...isolations);
        captured.requestUsageGaps.push(...part.requestUsageGaps??[]);
        captured.reportedUsageBuckets.push(...part.reportedUsageBuckets??[]);
        observed.set(source,part.observedIndependentRequests??0);
        const fullScan=!classifyIssues(part.issues,[source]).blocking.length;
        quarantineNew+=this.state.observeSessionIsolations(source,isolations,healthy.filter(c=>!c.stream).map(c=>c.sessionId),{fullScan,independentRequests});
        sourceReports[source]={capturedSessions:healthy.length,isolatedSessions:new Set(isolations.map(item=>item.sessionId)).size,
          sealedSessions:currentPolicies.filter(parent=>parent.header.manifest.scope.source===source&&policyFor(source,parent.header.manifest.scope.sessionId)?.disposition!=='isolated').length,
          heldHistoricalSessions:currentPolicies.filter(parent=>parent.header.manifest.scope.source===source&&policyFor(source,parent.header.manifest.scope.sessionId)?.disposition==='isolated').length,
          failed:classifyIssues(part.issues,[source]).blocking.length>0||!healthy.length&&isolations.some(item=>!restricted(item.sessionId)),
          captureMs:Date.now()-sourceStartedAt};
      }
      catch{if(signal?.aborted)break;captured.issues.push(source+':COLLECTOR_FAILED');sourceReports[source]={capturedSessions:0,isolatedSessions:0,failed:true,captureMs:Date.now()-sourceStartedAt};}
    }
    const collectTotalMs=Date.now()-collectStartedAt;
    this.state.set('lastCollectedAt',new Date().toISOString());this.state.set('issues',[...new Set(captured.issues)]);
    const reviewBefore=new Set(this.state.reviewBatches());
    const seen=new Set<string>(),allSeen=new Set(captured.captures.map(localScopeKey)),oldParents=this.state.parents();
    const capacityBlocked=new Set<string>();
    const activeIsolated=this.state.sessionIsolations().filter(item=>item.active&&this.config.allowedSources.includes(item.source));
    for(const capture of captured.captures){if(capacityBlocked.has(capture.source))continue;const key=localScopeKey(capture);seen.add(key);const previous=this.state.tail(key);
      // An unavailable/empty source is not a zero baseline and must not create a scope.
      if(!capture.records.length)continue;
      const signature=hash([capture.reader,capture.records,capture.proofs.map(p=>[p.range.locatorHash,p.range.identityHash,p.range.root])]);
      if(previous?.signature===signature)continue;
      if(this.state.blocked(key)){
        // A reviewed scope must never advance its committed lineage. Keep the
        // new observation as a durable successor, but do not upload it.
        try{const scope=previous?.parent.header.manifest.scope??captureScope(capture,this.config.deviceId);
          this.state.hold(buildCandidate(capture,scope,previous?.parent,randomUUID()),signature);}
        catch(error){if(error instanceof Error&&error.message==='RUNNING_USAGE')continue;
          if(error instanceof Error&&error.message==='OUTBOX_CAPACITY'){capacityBlocked.add(capture.source);if(sourceReports[capture.source])sourceReports[capture.source].failed=true;
            this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),capture.source+':OUTBOX_CAPACITY']);continue;}
          this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),'HELD_WRITE_FAILED']);}
        continue;
      }
      // A native, session-anchored Codex or Antigravity log has its own identity.
      // Missing unrelated history cannot block it; reused old evidence still requires isolation.
      const independentSessionSource=!!capture.stream||capture.source==='codex'||capture.source==='antigravity';
      const independentSession=independentSessionSource&&capture.reader===capture.source&&capture.proofs.length>0
        &&capture.proofs.every(proof=>(capture.source==='antigravity'||proof.range.sessionAnchorHash===hash(capture.sessionId))
          &&!oldParents.some(parent=>parent.header.manifest.scope.source===capture.source&&parent.header.manifest.scope.sessionId!==capture.sessionId
            &&parent.proofs.some(old=>old.range.locatorHash===proof.range.locatorHash||old.range.identityHash===proof.range.identityHash||old.range.root===proof.range.root)));
      if(!previous&&!independentSessionSource&&oldParents.some(p=>p.header.manifest.scope.source===capture.source&&!p.header.manifest.scope.stream&&!allSeen.has(localScopeKey(p.header.manifest.scope))
        &&!this.state.isHistoricalPolicyCurrent(p,this.config.deviceId)
        &&!activeIsolated.some(item=>item.source===capture.source&&item.sessionId===p.header.manifest.scope.sessionId))){this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),capture.source+':ROTATION_UNVERIFIED']);continue;}
      try{
        if(!previous&&independentSessionSource&&!independentSession)throw Error('ROTATION_UNVERIFIED');
        const scope=previous?.parent.header.manifest.scope??captureScope(capture,this.config.deviceId);
        this.state.enqueue(buildCandidate(capture,scope,previous?.parent,randomUUID()),signature);
        if(sourceReports[capture.source])sourceReports[capture.source].changedSessions=(sourceReports[capture.source].changedSessions??0)+1;
      }catch(error){
        if(error instanceof Error&&error.message==='RUNNING_USAGE')continue;
        if(error instanceof Error&&error.message==='OUTBOX_CAPACITY'){capacityBlocked.add(capture.source);if(sourceReports[capture.source])sourceReports[capture.source].failed=true;
          this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),capture.source+':OUTBOX_CAPACITY']);continue;}
        const isolation:SessionIsolation={source:capture.source,sessionId:capture.sessionId,...(capture.stream?{stream:capture.stream}:{}),
          reason:error instanceof Error&&/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'CANDIDATE_VALIDATION_FAILED',
          affectedRecords:capture.records.length,
          unattributedTokens:capture.records.reduce((sum,r)=>sum+r.event.inputTokens+r.event.outputTokens+r.event.cacheReadTokens+r.event.cacheCreationTokens+r.event.reasoningTokens,0),
          models:[...new Set(capture.records.map(r=>r.event.modelName).filter(Boolean))].sort(),
          firstAffectedAtMs:capture.records.length?Math.min(...capture.records.map(r=>r.event.timestampMs)):undefined,
          lastAffectedAtMs:capture.records.length?Math.max(...capture.records.map(r=>r.event.timestampMs)):undefined,
          coverage:'session'};
        quarantineNew+=this.state.observeSessionIsolations(capture.source,[isolation],[]);captured.isolations.push(isolation);
        this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),capture.source+':SESSION_ISOLATED']);
        if(sourceReports[capture.source]){sourceReports[capture.source].isolatedSessions++;sourceReports[capture.source].capturedSessions--;}
      }
    }
    const missingParents=this.state.parents().filter(p=>this.config.allowedSources.includes(p.header.manifest.scope.source)
      &&(!p.header.manifest.scope.stream||independentRequests)&&!seen.has(localScopeKey(p.header.manifest.scope)));
    const policyMissing=missingParents.filter(parent=>this.state.isHistoricalPolicyCurrent(parent,this.config.deviceId));
    const missing=missingParents.filter(parent=>!policyMissing.includes(parent));
    if(policyMissing.length)this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),...new Set(policyMissing.map(parent=>parent.header.manifest.scope.source+(policyFor(parent.header.manifest.scope.source,parent.header.manifest.scope.sessionId)?.disposition==='isolated'?':HELD_ORIGIN_RETAINED':':SEALED_ORIGIN_RETAINED')))]);
    const isolated=this.state.sessionIsolations().filter(item=>item.active&&this.config.allowedSources.includes(item.source));
    const unexpectedMissing=missing.filter(parent=>!isolated.some(item=>localScopeKey(item)===localScopeKey(parent.header.manifest.scope)));
    // Retain the old head and receipt; quarantine only absent per-session origins
    // (Codex, Antigravity). Their own strict continuation can clear the quarantine on a later scan.
    const missingSessionScoped=unexpectedMissing.filter(parent=>parent.header.manifest.scope.stream||parent.header.manifest.scope.source==='codex'||parent.header.manifest.scope.source==='antigravity');
    if(missingSessionScoped.length){
      const bySource=new Map<string,SessionIsolation[]>();
      for(const parent of missingSessionScoped){
        const src=parent.header.manifest.scope.source;
        const list=bySource.get(src)??[];
        const {sessionId,stream}=parent.header.manifest.scope;
        list.push({source:src as typeof this.config.allowedSources[number],sessionId,...(stream?{stream}:{}),
          reason:'MISSING_ORIGIN_RETAINED',affectedRecords:parent.header.manifest.recordCount,unattributedTokens:0,coverage:'session',
          locatorHashes:parent.proofs.map(proof=>proof.range.locatorHash)});
        bySource.set(src,list);
      }
      for(const [src,items] of bySource)quarantineNew+=this.state.observeSessionIsolations(src as typeof this.config.allowedSources[number],items,[]);
    }
    const otherMissing=unexpectedMissing.filter(parent=>!missingSessionScoped.includes(parent));
    if(otherMissing.length)this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),...new Set(otherMissing.map(parent=>parent.header.manifest.scope.source+':MISSING_ORIGIN_RETAINED'))]);
    if(missingSessionScoped.length)this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),...new Set(missingSessionScoped.map(parent=>parent.header.manifest.scope.source+':ISOLATED_ORIGIN_RETAINED'))]);
    if(missing.length!==unexpectedMissing.length)this.state.set('issues',[...(this.state.get<string[]>('issues')??[]),...new Set(missing.filter(parent=>!unexpectedMissing.includes(parent)).map(parent=>parent.header.manifest.scope.source+':ISOLATED_ORIGIN_RETAINED'))]);
    // Offline captures above are durable BEFORE any network operation. Planned
    // outbox parents do not advance the separate confirmed lineage table.
    const uploadStartedAt=Date.now();
    const collectorSessionIssues: CollectorSessionIssue[] = this.state.sessionIsolations().flatMap(item =>
      item.active && (item.source==='claudeCode'||item.source==='kimiCode') && this.config.allowedSources.includes(item.source)
        ? [{source:item.source,sessionHash:localScopeKey(item).slice(0,12),reason:item.reason}] : []).slice(0,32);
    const priorDiagnostics = this.state.get<boolean>('reportedCollectorDiagnostics');
    const hasDiagnostics = captured.requestUsageGaps.length > 0 || captured.reportedUsageBuckets.length > 0 || collectorSessionIssues.length > 0 || [...observed.values()].some(Boolean);
    const capabilities = this.config.independentRequests || hasDiagnostics || priorDiagnostics ? await this.requestCapabilities() : undefined;
    const {sent,newTokens,uploadedTokens}=await this.upload(signal,capabilities?.independentRequestStream===INDEPENDENT_REQUEST_STREAM);
    const uploadMs=Date.now()-uploadStartedAt;
    const issues=this.state.get<string[]>('issues')??[],classified=classifyIssues(issues,this.config.allowedSources);
    for(const source of this.config.allowedSources)if(sourceReports[source])sourceReports[source].isolatedSessions=new Set([...captured.isolations,...this.state.sessionIsolations().filter(item=>item.active)].filter(item=>item.source===source).map(item=>item.sessionId)).size;
    const reviewTotal=this.state.reviewCount(),reviewNew=this.state.reviewBatches().filter(batch=>!reviewBefore.has(batch)).length;
    const lineage=Number(this.state.db.prepare("SELECT COUNT(*) n FROM outbox WHERE state='lineage'").get()!.n),quarantined=Number(this.state.db.prepare("SELECT COUNT(*) n FROM outbox WHERE state='quarantined'").get()!.n);
    const uploadIncomplete=!!this.state.db.prepare("SELECT 1 FROM outbox WHERE state IN ('pending','review','held','lineage','quarantined') LIMIT 1").get();
    for(const source of this.config.allowedSources){const report=sourceReports[source];if(!report)continue;
      const pending=!!this.state.db.prepare("SELECT 1 FROM outbox WHERE json_extract(header_json,'$.manifest.scope.source')=? AND state IN ('pending','review','held','lineage','quarantined') LIMIT 1").get(source);
      const blocked=classifyIssues(issues,[source]).blocking.length>0;
      report.outcome=report.failed||pending||blocked||!report.capturedSessions&&report.isolatedSessions>0&&!report.sealedSessions&&!report.heldHistoricalSessions?'source_failed':report.isolatedSessions||report.sealedSessions||report.heldHistoricalSessions?'partial_success':report.changedSessions?'complete_success':'no_change';
    }
    const failed=Object.values(sourceReports).some(report=>report.outcome==='source_failed'),healthy=Object.values(sourceReports).some(report=>report.capturedSessions>0);
    const outcome=failed&&!healthy||uploadIncomplete&&!sent?'source_failed':currentPolicies.some(parent=>this.config.allowedSources.includes(parent.header.manifest.scope.source))||this.state.sessionIsolations().some(item=>item.active&&this.config.allowedSources.includes(item.source))||failed||classified.blocking.length||reviewTotal||uploadIncomplete?'partial_success':sent?'complete_success':'no_change';
    let latestObservedAtMs:number|undefined;
    for(const capture of captured.captures){
      for(const record of capture.records){
        const ts=record.event.timestampMs;
        if(Number.isFinite(ts)&&(latestObservedAtMs===undefined||ts>latestObservedAtMs))latestObservedAtMs=ts;
      }
    }
    for(const iso of captured.isolations){
      const ts=iso.lastAffectedAtMs??iso.firstAffectedAtMs;
      if(typeof ts==='number'&&Number.isFinite(ts)&&(latestObservedAtMs===undefined||ts>latestObservedAtMs))latestObservedAtMs=ts;
    }
    const integrityReport=this.buildIntegrityReport(outcome,latestObservedAtMs);
    const requestUsageSync = this.requestUsageStatus(observed);
    this.state.set('requestUsageGaps',captured.requestUsageGaps);
    this.state.set('reportedUsageBuckets',captured.reportedUsageBuckets);
    this.state.set('collectorSessionIssues',collectorSessionIssues);
    this.state.set('requestUsageSync',requestUsageSync);
    this.state.set('lastIntegrityReport',integrityReport);
    this.state.set('lastCollectionReport',{outcome,sourceReports,quarantineNew,newTokens,uploadedTokens,tokenDeltaKnown:newTokens!==null,collectTotalMs,uploadMs});
    // Best-effort sanitized integrity push after every cycle (scheduled or manual);
    // never blocks or fails collection if an older server returns 404 or is unreachable.
    await this.http.request('/agent/integrity','POST',capabilities?.requestUsageDiagnostics
      ? {...integrityReport,requestUsageGaps:captured.requestUsageGaps,reportedUsageBuckets:captured.reportedUsageBuckets,collectorSessionIssues,requestUsageSync} : integrityReport,[200,204,404])
      .then(()=>{if(capabilities?.requestUsageDiagnostics)this.state.set('reportedCollectorDiagnostics',hasDiagnostics);}).catch(()=>{});
    return {sent,newTokens,uploadedTokens,tokenDeltaKnown:newTokens!==null,reviewTotal,reviewNew,held:this.state.heldCount(),warnings:classified.warnings.length,blockingIssues:classified.blocking.length+(failed?1:0)+(lineage||quarantined?1:0),
      outcome,quarantineNew,sourceReports,collectTotalMs,uploadMs,integrity:integrityReport,...this.state.status()};
  }
  private requestUsageStatus(observed:Map<TransferSource,number>):RequestUsageSyncStatus[]{
    const committed = this.state.db.prepare(`SELECT SUM(json_extract(parent_json,'$.header.manifest.recordCount')) count FROM lineage
      WHERE json_extract(parent_json,'$.header.manifest.scope.stream')=? AND json_extract(parent_json,'$.header.manifest.scope.source')=?`);
    const queued = this.state.db.prepare(`SELECT COUNT(DISTINCT scope) total, COUNT(DISTINCT CASE WHEN state!='pending' THEN scope END) review FROM outbox
      WHERE state!='superseded' AND json_extract(header_json,'$.manifest.scope.stream')=? AND json_extract(header_json,'$.manifest.scope.source')=?`);
    return (['codex','commandcode'] as const).filter(source=>this.config.allowedSources.includes(source)).map(source=>{
      const row=queued.get(INDEPENDENT_REQUEST_STREAM,source)!;
      return {source,observedRecords:observed.get(source)??0,pendingScopes:Number(row.total)-Number(row.review),reviewScopes:Number(row.review),
        committedRecords:Number(committed.get(INDEPENDENT_REQUEST_STREAM,source)?.count??0)};
    }).filter(row=>row.observedRecords||row.pendingScopes||row.reviewScopes||row.committedRecords);
  }
  private buildIntegrityReport(outcome:string,latestObservedAtMs?:number){
    const active=this.state.sessionIsolations().filter(item=>item.active&&this.config.allowedSources.includes(item.source));
    const policyScopes=new Set<string>([
      ...this.state.historicalPolicies().map(policy=>policy.scope),
      ...this.state.supersededScopes().map(item=>scopeKey(item.source,item.sessionId)),
    ]);
    const lineageMap=new Map<string,{records:number;tokens?:number;rev:number|null}>();
    for(const row of this.state.db.prepare('SELECT scope,parent_json,receipt_json FROM lineage').all() as Array<{scope:string;parent_json:string;receipt_json:string}>){
      try{
        const parent=JSON.parse(String(row.parent_json)) as ParentCapture;
        const receipt=JSON.parse(String(row.receipt_json)) as {dataRevision?:number};
        lineageMap.set(String(row.scope),{
          records:parent.header.manifest.recordCount,
          tokens:this.state.confirmedTokenTotal(String(row.scope)),
          rev:typeof receipt.dataRevision==='number'?receipt.dataRevision:null,
        });
      }catch{/* ignore malformed row */}
    }
    const frozenCutoffMs=typeof latestObservedAtMs==='number'&&Number.isFinite(latestObservedAtMs)?latestObservedAtMs-14*24*60*60*1000:undefined;
    const allItems=active.map(item=>{
      const key=localScopeKey(item);
      const confirmed=lineageMap.get(key);
      const observedTokens=Math.max(0,Math.round(Number(item.unattributedTokens??0)));
      const blockedRecords=confirmed?Math.max(0,item.affectedRecords-confirmed.records):Math.max(0,item.affectedRecords);
      const policyExcluded=item.coverage==='prefix'
        ||item.reason==='HISTORICAL_SCOPE_SEALED'
        ||item.reason==='HISTORICAL_CONTINUATION_UNVERIFIED'
        ||item.reason==='MISSING_ORIGIN_RETAINED'&&observedTokens===0
        ||policyScopes.has(key);
      const blockedTokens=policyExcluded
        ?0
        :confirmed
          ?confirmed.tokens!==undefined
            ?Math.max(0,observedTokens-confirmed.tokens)
            :blockedRecords>0?observedTokens:0
          :observedTokens;
      const itemLastMs=typeof item.lastAffectedAtMs==='number'&&Number.isFinite(item.lastAffectedAtMs)
        ?item.lastAffectedAtMs
        :typeof item.firstAffectedAtMs==='number'&&Number.isFinite(item.firstAffectedAtMs)?item.firstAffectedAtMs:undefined;
      const historicalFrozen=frozenCutoffMs!==undefined&&itemLastMs!==undefined&&itemLastMs<frozenCutoffMs;
      return {
        source:item.source,
        sessionHash:hash([item.source,item.sessionId]).slice(0,12),
        models:(item.models??[]).slice(0,12),
        reason:item.reason,
        affectedRecords:Math.max(0,item.affectedRecords),
        blockedRecords:policyExcluded?0:blockedRecords,
        blockedTokens,
        firstAffectedAt:typeof item.firstAffectedAtMs==='number'&&Number.isFinite(item.firstAffectedAtMs)?new Date(item.firstAffectedAtMs).toISOString():null,
        lastAffectedAt:typeof item.lastAffectedAtMs==='number'&&Number.isFinite(item.lastAffectedAtMs)?new Date(item.lastAffectedAtMs).toISOString():null,
        lastConfirmedRevision:confirmed?.rev??null,
        historicalFrozen,
      };
    });
    const actionable=allItems
      .filter(item=>item.blockedTokens>0&&!item.historicalFrozen)
      .map(({historicalFrozen:_frozen,...rest})=>rest);
    actionable.sort((a,b)=>b.blockedTokens-a.blockedTokens||b.blockedRecords-a.blockedRecords||a.sessionHash.localeCompare(b.sessionHash));
    const earliestMs=actionable.map(item=>item.firstAffectedAt?Date.parse(item.firstAffectedAt):NaN).filter(Number.isFinite);
    const dataRev=this.state.get<number>('dataRevision');
    return {
      version:1 as const,
      collectedAt:this.state.get<string>('lastCollectedAt')??new Date().toISOString(),
      outcome,
      lastConfirmedRevision:typeof dataRev==='number'&&Number.isSafeInteger(dataRev)?dataRev:null,
      totalIsolatedSessions:new Set(allItems.map(item=>`${item.source}:${item.sessionHash}`)).size,
      actionableSessions:new Set(actionable.map(item=>`${item.source}:${item.sessionHash}`)).size,
      totalBlockedRecords:actionable.reduce((sum,item)=>sum+item.blockedRecords,0),
      totalBlockedTokens:actionable.reduce((sum,item)=>sum+item.blockedTokens,0),
      earliestAffectedAt:earliestMs.length?new Date(Math.min(...earliestMs)).toISOString():null,
      items:actionable.slice(0,32),
    };
  }
  private async requestCapabilities(){
    return this.http.request<{independentRequestStream?:string;requestUsageDiagnostics?:boolean}>('/agent').catch(()=>undefined);
  }
  private async upload(signal?:AbortSignal,allowIndependent?:boolean){
    if(allowIndependent===undefined&&this.config.independentRequests)
      allowIndependent=(await this.requestCapabilities())?.independentRequestStream===INDEPENDENT_REQUEST_STREAM;
    this.state.set('activity','uploading');let sent=0,newTokens:number|null=0,uploadedTokens=0;
    try{const recovered=await reconcileHeadLag(this.state,this.http);if(recovered.reconciled.length)this.state.set('lastErrorCode',null);}catch{/* Keep durable lineage for the next cycle. */}
    for(const b of this.state.reviewBatches()){try{await resumeReviewed(this.state,this.http,b);this.state.set('lastErrorCode',null);}catch{}}
    const heldRows=this.state.db.prepare("SELECT batch,scope FROM outbox WHERE state='held'").all() as {batch:string;scope:string}[];
    for(const row of heldRows){if(!this.state.db.prepare("SELECT 1 FROM outbox WHERE scope=? AND state='review' LIMIT 1").get(row.scope)){try{await resumeHeld(this.state,this.http,this.config,row.batch);}catch{}}}
    for(let round=0;round<100&&!signal?.aborted;round++){
      const pending=this.state.pending();if(!pending.length)break;let progress=false;
      for(const row of pending){const header=JSON.parse(String(row.header_json)),batch=String(row.batch),base='/batches/'+batch;
        if(header.manifest.scope.stream&&(!this.config.independentRequests||!allowIndependent))continue;
        const acknowledgeCommitted=async(receipt:any,alreadyConfirmedFromStatus=false)=>{
          const confirmed=alreadyConfirmedFromStatus?{receipt}:await this.http.request(base);
          if(!confirmed.receipt||hash(confirmed.receipt)!==hash(receipt))throw Error('RECEIPT_MISMATCH');
          const tokens=this.state.batchTokens(batch),previousTokens=this.state.confirmedTokenTotal(String(row.scope))??(header.manifest.parent?undefined:0);
          this.state.acknowledge(batch,confirmed.receipt);uploadedTokens+=tokens;
          if(previousTokens===undefined)newTokens=null;else if(newTokens!==null)newTokens+=tokens-previousTokens;
          this.state.set('lastReportAt',new Date().toISOString());this.state.set('lastErrorCode',null);this.state.set('lastErrorDetail',null);sent++;progress=true;
        };
        try{
          if(!row.admitted){const {source,sessionId,stream}=header.manifest.scope;const admission=await this.http.request('/scopes/resolve','POST',{source,sessionId,...(stream?{stream}:{})});
            if(hash(admission.scope)!==hash(header.manifest.scope))throw new RemoteError('MANUAL_SCOPE_REVIEW_REQUIRED',409);
            if(!header.manifest.parent&&admission.headManifest&&admission.headManifest!==header.manifest.manifestHash)throw new RemoteError('LOCAL_LINEAGE_RECOVERY_REQUIRED',409);
            this.state.db.prepare('UPDATE outbox SET admitted=1 WHERE batch=?').run(batch);
          }
          let status=await this.http.request(base,'GET',undefined,[200,404]);
          if(status.state==='expired'){this.state.renewExpired(batch,randomUUID());progress=true;continue;}
          if(status.receipt){
            if(status.receipt.status==='review-required'){this.state.markReviewRequired(batch,status.receipt,status.receipt.code);progress=true;continue;}
            if(status.receipt.status!=='committed')throw new RemoteError('INVALID_RECEIPT_STATUS',502);
            await acknowledgeCommitted(status.receipt,true);continue;
          }
          // Resume staging directly from the server's nextOffset when the original batch is already open.
          if(status.state!=='staging'||typeof status.nextOffset!=='number'){
            status=await this.http.request('/batches','POST',{header});
            if(status.receipt){
              if(status.receipt.status==='review-required'){this.state.markReviewRequired(batch,status.receipt,status.receipt.code);progress=true;continue;}
              if(status.receipt.status!=='committed')throw new RemoteError('INVALID_RECEIPT_STATUS',502);
              await acknowledgeCommitted(status.receipt);continue;
            }
          }
          let offset=status.nextOffset??0;
          if(!Number.isSafeInteger(offset)||offset<0||offset>header.manifest.recordCount)throw Error('INVALID_REMOTE_OFFSET');
          while(offset<header.manifest.recordCount){const page=this.state.page(batch,offset);const next=await this.http.request(base+'/pages/'+offset,'PUT',{records:page});if(next.nextOffset!==offset+page.length)throw Error('INVALID_REMOTE_OFFSET');offset=next.nextOffset;}
          status=await this.http.request(base+'/commit','POST');
          const committed=status.receipt;if(!committed)throw new RemoteError('INVALID_RECEIPT_STATUS',502);
          if(committed.status==='review-required'){this.state.markReviewRequired(batch,committed,committed.code);progress=true;continue;}
          if(committed.status!=='committed')throw new RemoteError('INVALID_RECEIPT_STATUS',502);
          await acknowledgeCommitted(committed);
        }catch(error){const remote=error instanceof RemoteError?error:undefined,code=remote?.code??(error instanceof Error?error.message:'LOCAL_SYNC_FAILED');
          const retry=Math.max(remote?.retryMs??0,Math.min(300000,1000*2**Math.min(Number(row.attempts),8))*(1+Math.random()*.2));
          if(remote)this.state.set('lastErrorDetail',{code,status:remote.status,fromJson:remote.fromJson,stage:remote.stage??null,pathCategory:remote.pathCategory??null,durationMs:remote.durationMs??null,requestId:remote.requestId??null,retryMs:Math.round(retry),at:new Date().toISOString()});
          if(remote&&remote.fromJson&&[400,413].includes(remote.status)){this.state.quarantine(batch,code);progress=true;continue;}
          if(remote&&remote.fromJson&&remote.status===409){this.state.markLineageRecovery(batch,code);progress=true;continue;}
          if(code==='RECEIPT_MISMATCH'||code==='REVIEW_RECEIPT_MISMATCH'){this.state.quarantine(batch,code);progress=true;continue;}
          if(code==='LOCAL_PARENT_MISMATCH'||code==='LOCAL_LINEAGE_RECOVERY_REQUIRED'){this.state.markLineageRecovery(batch,code);progress=true;continue;}
          this.state.fail(batch,code,false,retry);if(remote?.status===401||remote?.status===403||remote?.status===429||remote?.status===502||remote?.status===503||remote?.status===504)break;
        }
      }if(!progress)break;
    }
    return {sent,newTokens,uploadedTokens};
  }
  async flush(signal?:AbortSignal){
    if(this.running)return this.running;
    this.running=this.upload(signal).finally(()=>{this.running=undefined;this.state.set('activity','idle');});
    return this.running;
  }
}
