// ACE v8: diff-bounded change manifest planner within strict UTF-8 byte budget.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildGitCatalog, computeAnalyzerRulesDigest } from './context-catalog.mjs';
import { plan as v7BudgetPlan } from './context-budget.mjs';
import { CATALOG_FORMAT_VERSION, TOOL_VERSION } from './context-relations.mjs';

const SHA_RE = /^[a-f0-9]{40}$/;

function gitDiffNameStatus(baseSha, headSha, repoDir = process.cwd()) {
  if (!SHA_RE.test(baseSha) || !SHA_RE.test(headSha)) {
    throw new Error(`Invalid base/head 40-hex SHA: ${baseSha} -> ${headSha}`);
  }
  const raw = execFileSync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--name-status', '--no-renames', baseSha, headSha],
    {
      cwd: repoDir,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    },
  );
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      const [status, ...rest] = line.split('\t');
      return { status, path: rest.join('\t') };
    });
}

export function validateV8Catalog(catalog) {
  if (
    !catalog ||
    typeof catalog !== 'object' ||
    catalog.formatVersion !== CATALOG_FORMAT_VERSION ||
    !Array.isArray(catalog.entries) ||
    !Array.isArray(catalog.relations) ||
    !Array.isArray(catalog.unresolved) ||
    !catalog.negatives ||
    !catalog.wms ||
    !catalog.summary
  ) {
    throw new Error(
      `Unsupported ACE catalog format: expected formatVersion ${CATALOG_FORMAT_VERSION} with entries, relations, unresolved, negatives, wms, and summary`,
    );
  }
  if (catalog.wms.verificationStatus === 'unverified' && catalog.wms.e2DefaultOff !== null) {
    throw new Error('Invalid unverified WMS state: e2DefaultOff must be null when verificationStatus is unverified');
  }
}

function isInModuleScope(entry, targetModule) {
  if (!targetModule) return entry.kind !== 'demo' && entry.area !== 'demo';
  if (entry.kind === 'demo' || entry.area === 'demo') return false;
  return entry.module === targetModule || entry.module === 'shared';
}

export function serializeManifest(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

function bytesOf(value) {
  return Buffer.byteLength(serializeManifest(value), 'utf8');
}

const navigationComparisonFailure = reason => ({status:'incomparable',reason,contracts:[]});
const navigationRule = r => (r.rule === 'R14 native-entry' && r.kind === 'native-navigation')
  || (r.rule === 'R15 pwa-entry' && ['manifest-reference','pwa-start-navigation'].includes(r.kind));
const navigationKey = r => JSON.stringify([r.rule,r.kind,r.from,r.to]);

// A loss is loss of static confirmation, not evidence of a runtime outage.
function lostNavigationContracts({baseSha,headSha,base,head,diffEntries,targetModule=null,rulesDigest}) {
  if (base?.sha!==baseSha || head?.sha!==headSha || baseSha===headSha
      || base.formatVersion!==head.formatVersion || !/^[a-f0-9]{16}$/.test(rulesDigest || '')) {
    return navigationComparisonFailure('snapshot-identity-mismatch');
  }
  validateV8Catalog(base);
  validateV8Catalog(head);
  const idx = new Map(base.entries.map(e=>[e.id,e]));
  const affected = new Set(diffEntries.map(x=>x.path));
  const mapped = new Set(head.relations.filter(r=>navigationRule(r)&&r.status==='mapped').map(navigationKey));
  const groups = new Map();
  for (const r of base.relations) {
    if (!navigationRule(r) || r.status!=='mapped' || mapped.has(navigationKey(r))) continue;
    const ends = [idx.get(r.from),idx.get(r.to)];
    if (ends.some(e=>!e)) return navigationComparisonFailure('missing-base-endpoint');
    if (ends.some(e=>e.kind==='demo'||e.area==='demo') || !ends.some(e=>isInModuleScope(e,targetModule))) continue;
    if (!Array.isArray(r.evidence) || !r.evidence.length || r.evidence.some(e=>!e.path || !SHA_RE.test(e.blob || '') || !Number.isSafeInteger(e.line) || e.line<1)) {
      return navigationComparisonFailure('invalid-base-evidence');
    }
    const cited = [...new Set([...ends.map(e=>e.path),...r.evidence.map(e=>e.path)])].filter(p=>affected.has(p)).sort();
    if (!cited.length) continue;
    const key = navigationKey(r);
    const rec = groups.get(key) || {rule:r.rule,kind:r.kind,from:r.from,to:r.to,changedEvidence:[],status:'not-confirmed-at-head',baseEvidence:[]};
    rec.changedEvidence = [...new Set([...rec.changedEvidence,...cited])].sort();
    for (const ev of r.evidence) {
      const row = {path:ev.path,blob:ev.blob,line:ev.line,role:ev.role};
      if (!rec.baseEvidence.some(x=>isDeepStrictEqual(x,row))) rec.baseEvidence.push(row);
    }
    groups.set(key,rec);
  }
  for (const row of groups.values()) row.baseEvidence.sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||a.blob.localeCompare(b.blob)||String(a.role).localeCompare(String(b.role)));
  return {status:'comparable',rulesDigest,contracts:[...groups.values()].sort((a,b)=>navigationKey(a).localeCompare(navigationKey(b)))};
}

// Compare only the static contracts that carry explicit Storage/REST/dispatch proof.
// A lost relation or changed SQL definition is review evidence, not a runtime failure.
function compareDataEvidence(base,head,diffEntries,targetModule=null) {
  const relevant = new Set(diffEntries.map(x=>x.path));
  const bidx=new Map(base.entries.map(e=>[e.id,e])),hidx=new Map(head.entries.map(e=>[e.id,e]));
  const selected=r=>{
    return r.rule==='R7 data'&&r.kind==='data'&&(
      (r.status==='mapped'&&(r.from.startsWith('bucket:')||r.to.startsWith('bucket:')))
      ||(['mapped','partial'].includes(r.status)&&['supabase-rest-rpc','supabase-rest-rpc-dispatch'].includes(r.via))
    );
  };
  const key=r=>JSON.stringify([r.from,r.to,r.rule,r.via??null,r.dispatchKey??null,
    Array.isArray(r.namedArguments)?[...r.namedArguments].sort():null]);
  const validEv=e=>e&&typeof e.path==='string'&&SHA_RE.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0;
  const compact=e=>({path:e.path,blob:e.blob,line:e.line,...(typeof e.role==='string'?{role:e.role}:{})});
  const result={status:'comparable',reason:null,contracts:[],sqlStatus:'not-available',sqlChanges:[]};
  const group=relations=>{
    const groups=new Map();
    for(const r of relations.filter(selected)){
      if(!groups.has(key(r)))groups.set(key(r),[]);
      groups.get(key(r)).push(r);
    }
    return groups;
  };
  const bGroups=group(base.relations),hGroups=group(head.relations);
  for(const [id,rows] of bGroups){
    const r=rows[0],ends=[bidx.get(r.from),bidx.get(r.to)];
    if(ends.some(e=>!e)){result.status='incomparable';result.reason='missing-base-data-endpoint';result.contracts=[];break;}
    if(ends.some(e=>e.kind==='demo'||e.area==='demo')||!ends.some(e=>isInModuleScope(e,targetModule)))continue;
    const changed=[...new Set([...ends.map(e=>e.path),...rows.flatMap(x=>(x.evidence||[]).map(e=>e.path))])].filter(p=>relevant.has(p)).sort();
    if(!changed.length)continue;
    if(rows.some(x=>!Array.isArray(x.evidence)||!x.evidence.length||x.evidence.some(e=>!validEv(e)))){
      result.status='incomparable';result.reason='invalid-base-data-evidence';result.contracts=[];break;
    }
    const matches=hGroups.get(id)||[];
    if(matches.some(x=>!hidx.has(x.from)||!hidx.has(x.to)||!Array.isArray(x.evidence)||!x.evidence.length||x.evidence.some(e=>!validEv(e)))){
      result.status='incomparable';result.reason='invalid-head-data-evidence';result.contracts=[];break;
    }
    const baseMapped=rows.filter(x=>x.status==='mapped').length,headMapped=matches.filter(x=>x.status==='mapped').length;
    const lostMappedCount=Math.max(0,baseMapped-headMapped),lostCandidateCount=Math.max(0,rows.length-matches.length);
    // Compare cardinality rather than guessing which changed callsite disappeared.
    // A surviving call may have moved lines; count alone does not assert identical callsite coverage.
    if(!lostMappedCount&&!lostCandidateCount)continue;
    const ev=[];
    for(const x of rows)for(const e of x.evidence.map(compact))if(!ev.some(v=>isDeepStrictEqual(v,e)))ev.push(e);
    result.contracts.push({from:r.from,to:r.to,rule:r.rule,via:r.via??null,dispatchKey:r.dispatchKey??null,
      namedArguments:r.namedArguments??null,status:'reduced-static-evidence-at-head',baseCount:rows.length,headCount:matches.length,
      lostMappedCount,lostCandidateCount,changedEvidence:changed,baseEvidence:ev});
  }
  result.contracts.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  // Routine version comparisons are head/base static declaration evidence only.
  const sides=[base.sqlLineage,head.sqlLineage];
  if(sides.some(x=>!x))return result;
  const good=obj=>obj.scope==='explicit-top-level-only'&&obj.databaseState==='not-verified'&&obj.explicitOrderComparable===true&&Array.isArray(obj.routines)&&
    obj.routines.every(g=>typeof g.identity==='string'&&Array.isArray(g.history)&&g.history.every(validEv)&&
      (g.latestExplicitDefinition===null||(validEv(g.latestExplicitDefinition)&&g.latestExplicitDefinition.kind==='definition'&&
        g.history.some(e=>isDeepStrictEqual(e,g.latestExplicitDefinition)))));
  if(sides.some(x=>!good(x))){result.sqlStatus='incomparable';return result;}
  const [before,after]=sides.map(x=>new Map(x.routines.map(g=>[g.identity,g])));
  if(before.size!==sides[0].routines.length||after.size!==sides[1].routines.length){result.sqlStatus='incomparable';return result;}
  result.sqlStatus='explicit-order-only';
  for(const identity of [...new Set([...before.keys(),...after.keys()])].sort()){
    const b=before.get(identity),h=after.get(identity),old=b?.latestExplicitDefinition??null,now=h?.latestExplicitDefinition??null;
    const changed=[...new Set([...(b?.history||[]),...(h?.history||[])].map(e=>e.path))].filter(p=>relevant.has(p)).sort();
    if(!changed.length||isDeepStrictEqual(old,now))continue;
    result.sqlChanges.push({identity,status:!old?'explicit-definition-added':!now?'explicit-definition-not-present-at-head':'latest-explicit-evidence-changed',
      changedEvidence:changed,baseDefinition:old?compact(old):null,headDefinition:now?compact(now):null,databaseState:'not-verified'});
  }
  return result;
}

// Compare observed HTTP contracts, not actual traffic. Unproven imports and form diagnostics are excluded.
function compareHttpLedger(base,head,diffEntries,targetModule=null) {
  const out={status:'not-available',reason:null,losses:[],newUnresolved:[]};
  const b=base.httpCallsiteLedger,h=head.httpCallsiteLedger;
  if(!b||!h)return out;
  const validEv=r=>r&&typeof r.path==='string'&&SHA_RE.test(r.blob||'')&&Number.isSafeInteger(r.line)&&r.line>0;
  const good=x=>x.scope==='direct-wrapper-browser-and-form-static-observations'&&x.coverageComplete===false&&x.invalidObservationCount===0&&
    Array.isArray(x.observations)&&x.observationCount===x.observations.length&&x.observations.every(r=>validEv(r)&&
      typeof r.kind==='string'&&typeof r.sourceScope==='string'&&typeof r.status==='string'&&typeof r.reason==='string'&&
      Array.isArray(r.sourceIds)&&Array.isArray(r.targetIds)&&[...r.sourceIds,...r.targetIds].every(s=>typeof s==='string')&&
      (!r.wrapperEvidence||validEv(r.wrapperEvidence)));
  if(!good(b)||!good(h)){out.status='incomparable';out.reason='invalid-or-incompatible-http-ledger';return out;}
  const affected=new Set(diffEntries.map(x=>x.path)),bidx=new Map(base.entries.map(e=>[e.id,e])),hidx=new Map(head.entries.map(e=>[e.id,e]));
  const sourceScope=(r,idx)=>{
    if(!targetModule)return true;
    return [...r.sourceIds,...r.targetIds].some(id=>{const e=idx.get(id);return e&&isInModuleScope(e,targetModule);})||
      !r.sourceIds.length&&[...idx.values()].some(e=>e.path===r.path&&isInModuleScope(e,targetModule));
  };
  const kinds=new Set(['direct-fetch-variant','wrapper-fetch-variant','browser-get-variant']);
  const proved=r=>kinds.has(r.kind)&&['mapped','partial'].includes(r.status)&&r.targetIds.length>0;
  const unresolved=r=>r.status==='unresolved'&&(kinds.has(r.kind)||r.kind==='fetch-url-observation');
  const key=(r,unresolvedMode=false)=>JSON.stringify([r.kind,r.sourceScope,r.path,r.method??null,
    r.targetPath??null,r.via??null,Boolean(r.conditionalMethod),[...r.sourceIds].sort(),unresolvedMode?r.reason:[...r.targetIds].sort()]);
  const groups=(ledger,predicate,unresolvedMode,idx)=>{
    const map=new Map();
    for(const r of ledger.observations) if(predicate(r)&&sourceScope(r,idx)){
      const k=key(r,unresolvedMode);if(!map.has(k))map.set(k,[]);map.get(k).push(r);
    }
    return map;
  };
  const changedPaths=(rows,idx)=>[...new Set(rows.flatMap(r=>[r.path,r.wrapperEvidence?.path,
    ...r.sourceIds.map(id=>idx.get(id)?.path),...r.targetIds.map(id=>idx.get(id)?.path)]))].filter(p=>affected.has(p)).sort();
  const compact=r=>({path:r.path,line:r.line,blob:r.blob,kind:r.kind,sourceScope:r.sourceScope,
    method:r.method??null,status:r.status,reason:r.reason,...(r.wrapperEvidence?{wrapperEvidence:r.wrapperEvidence}:{})});
  const bg=groups(b,proved,false,bidx),hg=groups(h,proved,false,hidx);
  out.status='comparable';
  for(const [k,rows] of bg){
    const matches=hg.get(k)||[],changed=changedPaths(rows,bidx);
    if(!changed.length)continue;
    const mapped=rows.filter(r=>r.status==='mapped').length,headMapped=matches.filter(r=>r.status==='mapped').length;
    const lostMappedCount=Math.max(0,mapped-headMapped),lostCandidateCount=Math.max(0,rows.length-matches.length);
    if(!lostMappedCount&&!lostCandidateCount)continue;
    const r=rows[0];out.losses.push({kind:r.kind,sourceScope:r.sourceScope,method:r.method??null,
      targetPath:r.targetPath??null,sourceIds:r.sourceIds,targetIds:r.targetIds,baseCount:rows.length,headCount:matches.length,
      lostMappedCount,lostCandidateCount,changedEvidence:changed,baseObservations:rows.map(compact)});
  }
  const bu=groups(b,unresolved,true,bidx),hu=groups(h,unresolved,true,hidx);
  for(const [k,rows] of hu){
    const old=bu.get(k)||[],changed=changedPaths(rows,hidx),increase=rows.length-old.length;
    if(increase<=0||!changed.length)continue;
    const r=rows[0];out.newUnresolved.push({kind:r.kind,sourceScope:r.sourceScope,method:r.method??null,
      targetPath:r.targetPath??null,reason:r.reason,baseCount:old.length,headCount:rows.length,increase,
      changedEvidence:changed,headObservations:rows.map(compact)});
  }
  out.losses.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  out.newUnresolved.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return out;
}

// Rebuild both exact Git trees using this process's analyzer, no network fetch.
// A caller-provided digest alone is not proof of comparable catalogs.
export function compareNavigationAtRevisions({baseSha,headSha,catalog,diffEntries,targetModule=null,
  build=buildGitCatalog,digest=computeAnalyzerRulesDigest}) {
  try {
    if (!SHA_RE.test(baseSha)||!SHA_RE.test(headSha)||baseSha===headSha||catalog?.sha!==headSha) return navigationComparisonFailure('snapshot-identity-mismatch');
    const before = digest();
    if (!/^[a-f0-9]{16}$/.test(before || '')) return navigationComparisonFailure('invalid-analyzer-digest');
    const base=build({sha:baseSha,wmsMode:'diagnostic'});
    const head=build({sha:headSha,wmsMode:'diagnostic'});
    if (before!==digest()) return navigationComparisonFailure('analyzer-changed');
    const stripCache = value => { const {cache, ...rest}=value; return rest; };
    if (!isDeepStrictEqual(stripCache(head),stripCache(catalog))) return navigationComparisonFailure('head-catalog-mismatch');
    const navigation=lostNavigationContracts({baseSha,headSha,base,head,diffEntries,targetModule,rulesDigest:before});
    return {...navigation,dataComparison:compareDataEvidence(base,head,diffEntries,targetModule),httpComparison:compareHttpLedger(base,head,diffEntries,targetModule)};
  } catch {
    return navigationComparisonFailure('catalog-build-or-validation-failed');
  }
}

// The lineage is head-only static evidence, never a resolved RPC signature or live DB state.
function relevantSqlLineage(catalog, diffByPath, selected) {
  const sqlPath = p => /^supabase\/migrations\/(?:rollback\/)?[^/]+\.sql$/.test(p);
  const changed = new Set([...diffByPath].filter(([p,s])=>sqlPath(p)&&s!=='D').map(([p])=>p));
  const deleted = [...diffByPath].filter(([p,s])=>sqlPath(p)&&s==='D').length;
  const rpcNames = new Set([...selected.values()].map(x=>x.entry.id).filter(x=>x.startsWith('rpc:')).map(x=>x.slice(4)));
  if (!changed.size && !deleted && !rpcNames.size) return null;
  const sidecar=catalog.sqlLineage;
  const result={status:'unavailable',scope:'explicit-top-level-only',databaseState:'not-verified',changedMigrationCount:changed.size,
    deletedMigrationCountRequiringBase:deleted,selectedRpcNameCount:rpcNames.size,opaqueStatementCount:null,
    unsupportedStatementCount:null,unmatchedRpcNameCount:rpcNames.size,rows:[]};
  if(!sidecar || sidecar.scope!=='explicit-top-level-only' || sidecar.databaseState!=='not-verified' ||
      typeof sidecar.explicitOrderComparable!=='boolean'|| !Array.isArray(sidecar.routines)||!Array.isArray(sidecar.rollback)||
      !Array.isArray(sidecar.opaqueStatements)||!Array.isArray(sidecar.issues))return result;
  result.status=sidecar.explicitOrderComparable?'explicit-order-only':'order-incomparable';
  result.opaqueStatementCount=sidecar.opaqueStatements.length;
  result.unsupportedStatementCount=sidecar.issues.length;
  const validEvidence=e=>e&&typeof e.path==='string'&&sqlPath(e.path)&&SHA_RE.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0
    &&['definition','modifier','drop'].includes(e.kind);
  const ids=new Set(),counts=new Map(),matched=new Set();
  for(const g of sidecar.routines){
    if(!g||typeof g.identity!=='string'||typeof g.name!=='string'||typeof g.schema!=='string'||!Array.isArray(g.signature)||
       g.signature.some(t=>typeof t!=='string')||g.identity!==g.schema+'.'+g.name+'('+g.signature.join(',')+')'||ids.has(g.identity)||
       !Array.isArray(g.history)||!g.history.length||g.history.some(e=>!validEvidence(e)||e.path.includes('/rollback/'))||
       (g.latestExplicitDefinition!==null&&(!sidecar.explicitOrderComparable||g.latestExplicitDefinition.kind!=='definition'||
       !g.history.some(e=>isDeepStrictEqual(e,g.latestExplicitDefinition))))){
      result.status='invalid-evidence';result.rows=[];return result;
    }
    ids.add(g.identity);counts.set(g.name,(counts.get(g.name)||0)+1);
  }
  if(sidecar.rollback.some(e=>!validEvidence(e)||!e.path.includes('/rollback/')||typeof e.identity!=='string')){
    result.status='invalid-evidence';return result;
  }
  for(const g of sidecar.routines){
    const rb=sidecar.rollback.filter(r=>r.identity===g.identity);
    const changedEvidence=[...new Set([...g.history,...rb].filter(e=>changed.has(e.path)).map(e=>e.path))].sort();
    const nameCandidate=rpcNames.has(g.name);
    if(!nameCandidate&&!changedEvidence.length)continue;
    if(nameCandidate)matched.add(g.name);
    result.rows.push({identity:g.identity,changedEvidence,
      rpcNameMatch:nameCandidate?(counts.get(g.name)>1?'ambiguous-bare-name-candidates':'bare-name-candidate'):null,
      latestExplicitDefinition:g.latestExplicitDefinition,history:g.history,rollback:rb});
  }
  // A rollback-only identity can still be changed; don't treat it as an active routine.
  for(const rb of sidecar.rollback){
    if(ids.has(rb.identity)||!changed.has(rb.path))continue;
    let row=result.rows.find(x=>x.identity===rb.identity);
    if(!row){row={identity:rb.identity,changedEvidence:[],rpcNameMatch:null,latestExplicitDefinition:null,history:[],rollback:[]};result.rows.push(row);}
    if(!row.changedEvidence.includes(rb.path))row.changedEvidence.push(rb.path);
    row.rollback.push(rb);
  }
  result.unmatchedRpcNameCount=rpcNames.size-matched.size;
  result.rows.sort((a,b)=>Number(b.changedEvidence.length>0)-Number(a.changedEvidence.length>0)||a.identity.localeCompare(b.identity));
  return result;
}

export function planChange({ baseSha, headSha, diffEntries, catalog, budget, module: targetModule = null, contractComparison = null }) {
  validateV8Catalog(catalog);
  if (!Number.isSafeInteger(budget) || budget < 1024 || budget > 1048576) {
    throw new Error(`Invalid byte budget: ${String(budget)}`);
  }
  if (!SHA_RE.test(baseSha) || !SHA_RE.test(headSha)) {
    throw new Error('Invalid baseSha or headSha (expected 40-hex)');
  }
  if (typeof catalog.sha !== 'string' || !SHA_RE.test(catalog.sha)) {
    throw new Error(`Invalid or missing catalog.sha (expected 40-hex): ${String(catalog.sha)}`);
  }
  if (catalog.sha !== headSha) {
    throw new Error(`Catalog SHA mismatch: catalog has ${catalog.sha}, expected headSha ${headSha}`);
  }

  const byId = new Map();
  const byPath = new Map();
  for (const e of catalog.entries) {
    byId.set(e.id, e);
    if (e.path) {
      if (!byPath.has(e.path)) byPath.set(e.path, []);
      byPath.get(e.path).push(e);
    }
  }

  const diffByPath = new Map();
  for (const d of diffEntries) {
    if (d && d.path) diffByPath.set(d.path, d.status || 'M');
  }

  const inScopeIds = new Set(
    catalog.entries.filter(e => isInModuleScope(e, targetModule)).map(e => e.id),
  );
  // Cross-module entry contracts are reviewed only when this diff touches their
  // endpoints or exact evidence. Never pull the neighboring module's whole graph.
  const normalScope = new Set(inScopeIds);
  const contractEdges = new Set(catalog.relations.filter(r => {
    const allowed = r.status === 'mapped' && (
      (r.rule === 'R14 native-entry' && r.kind === 'native-navigation')
      || (r.rule === 'R15 pwa-entry' && ['manifest-reference','pwa-start-navigation'].includes(r.kind))
    );
    const ends = [byId.get(r.from),byId.get(r.to)];
    if (!allowed || ends.some(e => !e || e.area === 'demo' || e.kind === 'demo')
        || !ends.some(e=>normalScope.has(e.id))) return false;
    return [...ends.map(e=>e.path),...r.evidence.map(e=>e.path)].some(p=>diffByPath.has(p)&&diffByPath.get(p)!=='D');
  }));
  for (const r of contractEdges) {
    inScopeIds.add(r.from);
    inScopeIds.add(r.to);
  }
  const eligibleEdge = r => (normalScope.has(r.from)&&normalScope.has(r.to)) || contractEdges.has(r);

  // Track reasons and earliest tier for each selected entry id.
  const selected = new Map(); // id -> { entry, tier, priorityOrder, reasons: [] }
  const addSelection = (id, tier, priorityOrder, reason) => {
    if (!inScopeIds.has(id)) return false;
    const entry = byId.get(id);
    if (!entry) return false;
    let rec = selected.get(id);
    if (!rec) {
      rec = { entry, tier, priorityOrder, reasons: [] };
      selected.set(id, rec);
    }
    if (priorityOrder < rec.priorityOrder) {
      rec.priorityOrder = priorityOrder;
      rec.tier = tier;
    }
    if (!rec.reasons.includes(reason)) rec.reasons.push(reason);
    return true;
  };

  // Adjacency lists within module scope.
  const outRels = new Map();
  const inRels = new Map();
  for (const r of catalog.relations) {
    if (!eligibleEdge(r)) continue;
    if (!outRels.has(r.from)) outRels.set(r.from, []);
    outRels.get(r.from).push(r);
    if (!inRels.has(r.to)) inRels.set(r.to, []);
    inRels.get(r.to).push(r);
  }

  // Tier 1: changed nodes.
  const changedPathsDeleted = [];
  const changedPathsOutsideScope = [];
  const tier1Ids = [];
  for (const [path, diffStatus] of [...diffByPath.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (diffStatus === 'D') {
      changedPathsDeleted.push(path);
      continue;
    }
    const matches = byPath.get(path) || [];
    let addedAny = false;
    for (const e of matches) {
      if (isInModuleScope(e, targetModule)) {
        addSelection(e.id, 'changed', 1, `changed in diff (${diffStatus}): ${e.module}`);
        tier1Ids.push(e.id);
        addedAny = true;
      }
    }
    if (!addedAny && matches.length > 0) {
      changedPathsOutsideScope.push(path);
    }
  }

  // Tier 2: direct 1-hop relations in both directions.
  const tier2Ids = new Set();
  for (const id of tier1Ids) {
    const srcLabel = byId.get(id)?.path || id;
    for (const r of outRels.get(id) || []) {
      if (!selected.has(r.to) && addSelection(r.to, 'hop1', 2, `hop1 outgoing (${r.rule}) from ${srcLabel}`)) {
        tier2Ids.add(r.to);
      }
    }
    for (const r of inRels.get(id) || []) {
      if (!selected.has(r.from) && addSelection(r.from, 'hop1', 2, `hop1 incoming (${r.rule}) to ${srcLabel}`)) {
        tier2Ids.add(r.from);
      }
    }
  }

  for (const r of contractEdges) {
    for (const id of [r.from,r.to]) {
      if (!selected.has(id) && addSelection(id, 'hop1', 2, `changed contract evidence (${r.rule})`)) tier2Ids.add(id);
    }
  }

  // Tier 3: covering tests, CI workflows, data, and policies for Tier 1 + Tier 2.
  const coverageAnchors = new Set([...tier1Ids, ...tier2Ids]);
  const tier3Ids = new Set();
  for (const id of [...coverageAnchors].sort()) {
    const anchorLabel = byId.get(id)?.path || id;
    for (const r of inRels.get(id) || []) {
      if (r.kind === 'test' || r.kind === 'ci' || r.kind === 'policy' || r.kind === 'data') {
        if (!selected.has(r.from) && addSelection(r.from, 'coverage', 3, `coverage (${r.rule}) for ${anchorLabel}`)) {
          tier3Ids.add(r.from);
        }
      }
    }
    for (const r of outRels.get(id) || []) {
      if (r.kind === 'policy' || r.kind === 'data' || r.kind === 'ci') {
        if (!selected.has(r.to) && addSelection(r.to, 'coverage', 3, `policy/data (${r.rule}) from ${anchorLabel}`)) {
          tier3Ids.add(r.to);
        }
        // Pull data->policy one step further when anchor uses a table/rpc.
        if (r.kind === 'data') {
          for (const pr of outRels.get(r.to) || []) {
            if (pr.kind === 'policy' && !selected.has(pr.to)) {
              if (addSelection(pr.to, 'coverage', 3, `policy (${pr.rule}) defining ${r.to}`)) {
                tier3Ids.add(pr.to);
              }
            }
          }
        }
      }
    }
  }

  // Tier 4: 2-hop relations in both directions from Tier 2 / Tier 3, plus tests/CI/policies covering hop2 nodes.
  const hop2Anchors = new Set([...tier2Ids, ...tier3Ids]);
  const tier4Ids = new Set();
  for (const id of [...hop2Anchors].sort()) {
    const anchorLabel = byId.get(id)?.path || id;
    for (const r of outRels.get(id) || []) {
      if (!selected.has(r.to) && addSelection(r.to, 'hop2', 4, `hop2 outgoing (${r.rule}) from ${anchorLabel}`)) {
        tier4Ids.add(r.to);
      }
    }
    for (const r of inRels.get(id) || []) {
      if (!selected.has(r.from) && addSelection(r.from, 'hop2', 4, `hop2 incoming (${r.rule}) to ${anchorLabel}`)) {
        tier4Ids.add(r.from);
      }
    }
  }
  for (const id of [...tier4Ids].sort()) {
    const anchorLabel = byId.get(id)?.path || id;
    for (const r of inRels.get(id) || []) {
      if (r.kind === 'test' || r.kind === 'ci' || r.kind === 'policy') {
        addSelection(r.from, 'hop2', 4, `hop2 coverage (${r.rule}) for ${anchorLabel}`);
      }
    }
    for (const r of outRels.get(id) || []) {
      if (r.kind === 'policy' || r.kind === 'data') {
        addSelection(r.to, 'hop2', 4, `hop2 policy/data (${r.rule}) from ${anchorLabel}`);
      }
    }
  }

  // Deterministic ordering: priority tier ascending, target-module before shared, domain/core kinds before ancillary data/assets, then id.
  const kindWeight = entry => {
    if (entry.kind === 'handler' || entry.kind === 'action' || entry.kind === 'page') return 0;
    if (entry.kind === 'policy') return 1;
    if (entry.kind === 'script' && entry.path?.includes('/verify-')) return 2;
    if (entry.kind === 'code') return 3;
    if (entry.kind === 'test' || entry.kind === 'ci') return 4;
    if (entry.kind === 'script') return 5;
    if (entry.kind === 'data') return 6;
    return 7;
  };
  const orderedRecords = [...selected.values()].sort((a, b) => {
    if (a.priorityOrder !== b.priorityOrder) return a.priorityOrder - b.priorityOrder;
    if (targetModule) {
      const aMod = a.entry.module === targetModule ? 0 : 1;
      const bMod = b.entry.module === targetModule ? 0 : 1;
      if (aMod !== bMod) return aMod - bMod;
    }
    const aAudit = a.entry.path?.includes('scripts/audit/') || a.entry.path?.includes('supabase-audit') ? 1 : 0;
    const bAudit = b.entry.path?.includes('scripts/audit/') || b.entry.path?.includes('supabase-audit') ? 1 : 0;
    if (aAudit !== bAudit) return aAudit - bAudit;
    const aW = kindWeight(a.entry);
    const bW = kindWeight(b.entry);
    if (aW !== bW) return aW - bW;
    return a.entry.id.localeCompare(b.entry.id);
  });

  const formatEntry = rec => ({
    id: rec.entry.id,
    kind: rec.entry.kind,
    path: rec.entry.path,
    module: rec.entry.module,
    status: rec.entry.status,
    operationId: rec.entry.operationId,
    tier: rec.tier,
    reasons: rec.reasons,
  });

  const formatRelation = r => ({
    from: r.from,
    to: r.to,
    kind: r.kind,
    rule: r.rule,
    status: r.status,
    ...(r.rule==='R7 data'&&r.via==='supabase-rest-rpc'&&Array.isArray(r.namedArguments)
      ? {via:r.via,namedArguments:r.namedArguments} : {}),
    ...(r.rule==='R7 data'&&r.via==='supabase-rest-rpc-dispatch'&&typeof r.dispatchKey==='string'
      ? {via:r.via,dispatchKey:r.dispatchKey} : {}),
    evidence: r.evidence.map(ev => ({ path: ev.path, line: ev.line,
      ...(r.rule === 'R14 native-entry' || r.rule === 'R15 pwa-entry' ? { blob: ev.blob, role: ev.role } :
          r.rule === 'R7 data' && (r.from.startsWith('bucket:') || r.to.startsWith('bucket:') || ['supabase-rest-rpc','supabase-rest-rpc-dispatch'].includes(r.via)) && SHA_RE.test(ev.blob || '')
            ? { blob: ev.blob, ...(typeof ev.role === 'string' ? {role:ev.role} : {}) } : {}),
    })),
  });

  const tier1Items = orderedRecords.filter(r => r.priorityOrder === 1).map(formatEntry);
  const optionalRecords = orderedRecords.filter(r => r.priorityOrder > 1);

  const tier1IdSet = new Set(tier1Items.map(i => i.id));
  const allRelevantRels = catalog.relations
    .filter(r => selected.has(r.from) && selected.has(r.to) && eligibleEdge(r))
    .map(formatRelation);

  const lossRows = contractComparison?.status === 'comparable' ? contractComparison.contracts : [];
  const selectedLossRows = [];
  const lineage = relevantSqlLineage(catalog,diffByPath,selected);
  const selectedLineageRows = [];
  const dataComparison=contractComparison?.dataComparison??null;
  const dataLossRows=dataComparison?.status==='comparable'?dataComparison.contracts:[];
  const sqlChangeRows=dataComparison?.sqlStatus==='explicit-order-only'?dataComparison.sqlChanges:[];
  const dataRows=[...dataLossRows.map(row=>({kind:'data-contract',row})),...sqlChangeRows.map(row=>({kind:'sql-declaration',row}))];
  const selectedDataRows=[];
  const httpComparison=contractComparison?.httpComparison??null;
  const httpLossRows=httpComparison?.status==='comparable'?httpComparison.losses:[];
  const httpNewRows=httpComparison?.status==='comparable'?httpComparison.newUnresolved:[];
  const httpRows=[...httpLossRows.map(row=>({kind:'http-reduced',row})),...httpNewRows.map(row=>({kind:'http-new-unresolved',row}))];
  const selectedHttpRows=[];
  const buildManifest = (items, rels, omittedList, status, extra = {}) => {
    const wmsUnverified = catalog.wms.verificationStatus === 'unverified';
    const unresolvedCount = catalog.coverage?.unresolved?.count ?? catalog.unresolved.length;
    const partialCount = catalog.coverage?.unresolved?.partialCount ?? 0;
    const notAnalyzedCount = catalog.coverage?.notAnalyzed?.count ?? (Array.isArray(catalog.skipped) ? catalog.skipped.length : 0);
    const warning = wmsUnverified
      ? `Diagnostic change manifest with UNVERIFIED WMS (${catalog.wms.unverifiedReason || 'verification failed'}). Do not infer E2 OFF or complete coverage; SQL/RLS, authorization, and manual diff inspection remain mandatory.`
      : 'Static candidate change manifest only. SQL/RLS, authorization, and manual diff inspection remain mandatory.';
    const draft = {
      formatVersion: CATALOG_FORMAT_VERSION,
      toolVersion: TOOL_VERSION,
      sha: headSha,
      baseSha,
      headSha,
      module: targetModule || 'all',
      unit: 'UTF-8 manifest bytes (not tokens or source bytes)',
      budget,
      status,
      warning,
      wms: structuredClone(catalog.wms),
      coverage: {
        complete: false,
        notAnalyzedCount,
        unresolvedCount,
        partialCount,
        wmsVerified: !wmsUnverified,
        ...(wmsUnverified ? { wmsUnverifiedReason: catalog.wms.unverifiedReason || 'WMS verification failed' } : {}),
      },
      diff: {
        totalFiles: diffEntries.length,
        inScopeChanged: tier1Items.length,
        deletedFiles: changedPathsDeleted,
        excludedOutsideScopeCount: changedPathsOutsideScope.length,
      },
      manualChecks: [
        'Full git diff by commit SHA',
        'SQL/RLS and migration ordering',
        'Authorization and tenant isolation',
        wmsUnverified
          ? 'WMS release phase & runtime flags verification (UNVERIFIED in diagnostic catalog)'
          : 'Runtime flags default OFF verification',
      ],
      contractComparison: {
        status: contractComparison?.status || 'not-compared',
        reason: contractComparison?.reason || null,
        rulesDigest: contractComparison?.rulesDigest || null,
        lostConfirmationCount: lossRows.length,
        omittedEvidenceCount: lossRows.length - selectedLossRows.length,
        evidence: [...selectedLossRows],
      },
      ...(httpComparison ? {httpComparison:{
        status:httpComparison.status,reason:httpComparison.reason,reducedContractCount:httpLossRows.length,
        lostMappedCount:httpLossRows.reduce((n,r)=>n+r.lostMappedCount,0),lostCandidateCount:httpLossRows.reduce((n,r)=>n+r.lostCandidateCount,0),
        newUnresolvedGroupCount:httpNewRows.length,newUnresolvedObservationCount:httpNewRows.reduce((n,r)=>n+r.increase,0),
        omittedEvidenceCount:httpRows.length-selectedHttpRows.length,evidence:selectedHttpRows,
      }} : {}),
      ...(dataComparison ? {dataComparison:{
        status:dataComparison.status,reason:dataComparison.reason,sqlStatus:dataComparison.sqlStatus,
        reducedContractCount:dataLossRows.length,lostMappedCount:dataLossRows.reduce((n,r)=>n+r.lostMappedCount,0),
        lostCandidateCount:dataLossRows.reduce((n,r)=>n+r.lostCandidateCount,0),
        changedSqlDefinitionCount:sqlChangeRows.length,omittedEvidenceCount:dataRows.length-selectedDataRows.length,
        evidence:selectedDataRows,
      }} : {}),
      ...(lineage ? {sqlLineage:{
        status:lineage.status,scope:lineage.scope,databaseState:lineage.databaseState,
        changedMigrationCount:lineage.changedMigrationCount,deletedMigrationCountRequiringBase:lineage.deletedMigrationCountRequiringBase,
        selectedRpcNameCount:lineage.selectedRpcNameCount,unmatchedRpcNameCount:lineage.unmatchedRpcNameCount,
        opaqueStatementCount:lineage.opaqueStatementCount,unsupportedStatementCount:lineage.unsupportedStatementCount,
        relevantRoutineCount:lineage.rows.length,omittedEvidenceCount:lineage.rows.length-selectedLineageRows.length,
        evidence:[...selectedLineageRows],
      }} : {}),
      items,
      relations: rels,
      omitted: omittedList,
      degraded: Boolean(httpComparison&&(httpComparison.status==='incomparable'||httpRows.length>selectedHttpRows.length)) || Boolean(dataComparison&&(dataComparison.status!=='comparable'||dataComparison.sqlStatus==='incomparable'||dataRows.length>selectedDataRows.length)) || Boolean(lineage&&(lineage.status!=='explicit-order-only'||lineage.deletedMigrationCountRequiringBase>0||lineage.unmatchedRpcNameCount>0||lineage.rows.length>selectedLineageRows.length)) || contractComparison?.status === 'incomparable' || lossRows.length > selectedLossRows.length || omittedList.length > 0 || (status === 'candidate-only' && rels.length < allRelevantRels.filter(r => {
        const ids = new Set(items.map(i => i.id));
        return ids.has(r.from) && ids.has(r.to);
      }).length),
      counts: {
        included: items.length,
        relations: rels.length,
        omitted: omittedList.length,
      },
      ...extra,
      bytes: 0,
    };
    let finalBytes = bytesOf(draft);
    draft.bytes = finalBytes;
    const adjusted = bytesOf(draft);
    if (adjusted !== finalBytes) {
      draft.bytes = adjusted;
      // Handle rare decimal digit length carry when bytes crosses a power of 10.
      const again = bytesOf(draft);
      if (again !== draft.bytes) draft.bytes = again;
    }
    return draft;
  };

  // Mandatory minimum manifest: Tier 1 items (+ Tier 1 internal relations only if they fit or omit relations on tight floor).
  const tier1InternalRels = allRelevantRels.filter(r => tier1IdSet.has(r.from) && tier1IdSet.has(r.to));
  const minWithRels = buildManifest(tier1Items, tier1InternalRels, optionalRecords.map(r => r.entry.id), 'candidate-only');
  const minNoRels = buildManifest(tier1Items, [], optionalRecords.map(r => r.entry.id), 'candidate-only');

  const baseMandatory = !lossRows.length && minWithRels.bytes <= budget ? minWithRels : minNoRels;
  if (baseMandatory.bytes > budget) {
    const insuff = buildManifest([], [], [], 'budget-insufficient', {
      minimumBytes: minNoRels.bytes,
      requiredChangedIds: tier1Items.map(i => i.id),
      reason: `Budget ${budget} bytes cannot hold mandatory Tier-1 changed items (${minNoRels.bytes} bytes needed)`,
    });
    const insuffSerialized = serializeManifest(insuff);
    assert.equal(Buffer.byteLength(insuffSerialized, 'utf8'), insuff.bytes);
    return { manifest: insuff, serialized: insuffSerialized, exitCode: 2 };
  }

  // Mandatory count stays visible even when individual evidence cannot fit.
  // Prioritize loss evidence over optional items and current relations.
  for (const row of lossRows) {
    selectedLossRows.push(row);
    const probe = buildManifest(tier1Items, baseMandatory.relations, optionalRecords.map(r => r.entry.id), 'candidate-only');
    if (probe.bytes > budget) selectedLossRows.pop();
  }
  // Pack HTTP loss/new unresolved evidence before other optional context.
  for(const row of httpRows){
    selectedHttpRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedHttpRows.pop();
  }
  // Pack change evidence before static lineage and other optional context.
  for(const row of dataRows){
    selectedDataRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget) selectedDataRows.pop();
  }
  // Pack relevant lineage before other optional graph context; counts survive tight budgets.
  for (const row of lineage?.rows || []) {
    selectedLineageRows.push(row);
    const probe = buildManifest(tier1Items, baseMandatory.relations, optionalRecords.map(r => r.entry.id), 'candidate-only');
    if (probe.bytes > budget) selectedLineageRows.pop();
  }
  const chosenItems = [...tier1Items];
  const chosenIds = new Set(tier1IdSet);
  const allOptionalIds = optionalRecords.map(r => r.entry.id);

  // When probing adding candidateItem, include all remaining unchosen optional IDs inside omitted[]
  // so final manifest.bytes never creeps above budget after omittedIds finishes assembling.
  for (const rec of optionalRecords) {
    const candidateItem = formatEntry(rec);
    const nextItems = [...chosenItems, candidateItem];
    const nextChosenSet = new Set([...chosenIds, candidateItem.id]);
    const remainingOmitted = allOptionalIds.filter(id => !nextChosenSet.has(id));
    const probe = buildManifest(nextItems, baseMandatory.relations, remainingOmitted, 'candidate-only');
    if (probe.bytes <= budget) {
      chosenItems.push(candidateItem);
      chosenIds.add(candidateItem.id);
    }
  }
  const omittedIds = allOptionalIds.filter(id => !chosenIds.has(id));

  // Now pack relations joining chosenIds in priority order.
  const chosenRels = [];
  const candidateRels = allRelevantRels
    .filter(r => chosenIds.has(r.from) && chosenIds.has(r.to))
    .sort((a, b) => {
      const aP = Math.min(selected.get(a.from)?.priorityOrder ?? 9, selected.get(a.to)?.priorityOrder ?? 9);
      const bP = Math.min(selected.get(b.from)?.priorityOrder ?? 9, selected.get(b.to)?.priorityOrder ?? 9);
      if (aP !== bP) return aP - bP;
      return `${a.from}|${a.to}|${a.rule}`.localeCompare(`${b.from}|${b.to}|${b.rule}`);
    });

  for (const rel of candidateRels) {
    const nextRels = [...chosenRels, rel];
    const probe = buildManifest(chosenItems, nextRels, omittedIds, 'candidate-only');
    if (probe.bytes <= budget) {
      chosenRels.push(rel);
    }
  }

  const manifest = buildManifest(chosenItems, chosenRels, omittedIds, 'candidate-only');
  const serialized = serializeManifest(manifest);
  const actualBytes = Buffer.byteLength(serialized, 'utf8');
  assert.equal(actualBytes, manifest.bytes, `Serialized byte mismatch: ${actualBytes} !== ${manifest.bytes}`);
  assert.ok(actualBytes <= budget, `Internal budget invariant violated: ${actualBytes} > ${budget}`);
  return { manifest, serialized, exitCode: 0 };
}

function selfTest() {
  const baseSha = 'a'.repeat(40);
  const headSha = 'b'.repeat(40);

  // 1. Unidirectional incompatibility checks (v7 <-> v8) and strict catalog.sha validation (QA-1700).
  assert.throws(
    () => v7BudgetPlan({ formatVersion: CATALOG_FORMAT_VERSION, sha: headSha, nodes: [], seeds: [], tests: [] }, 32768),
    /Unsupported ACE graph format/,
  );
  assert.throws(
    () => planChange({
      baseSha,
      headSha,
      diffEntries: [],
      catalog: { formatVersion: 7, sha: headSha, nodes: [], seeds: [], tests: [] },
      budget: 32768,
    }),
    /Unsupported ACE catalog format/,
  );
  const validShell = {
    formatVersion: CATALOG_FORMAT_VERSION,
    sha: headSha,
    entries: [],
    relations: [],
    unresolved: [],
    negatives: { count: 0, sample: [] },
    wms: { schemaPhase: 'pre-wms', runtimeGates: [] },
    summary: {},
  };
  for (const badSha of [undefined, null, '', 'not-a-sha', 'z'.repeat(40), '1234', 'c'.repeat(40)]) {
    const expectedRe = badSha === 'c'.repeat(40) ? /Catalog SHA mismatch/ : /Invalid or missing catalog\.sha/;
    assert.throws(
      () => planChange({
        baseSha,
        headSha,
        diffEntries: [],
        catalog: { ...validShell, sha: badSha },
        budget: 32768,
      }),
      expectedRe,
    );
  }

  // 2. Priority tiers, module filtering (no mobile in wms), degraded omission, and exit 2 floor.
  const syntheticCatalog = {
    formatVersion: CATALOG_FORMAT_VERSION,
    sha: headSha,
    tree: 'c'.repeat(40),
    toolVersion: TOOL_VERSION,
    wms: {
      schemaPhase: 'wms-e2',
      runtimeGates: [{ kind: 'env', path: 'lib/wms-e2-rollout.ts', line: 3, defaultEnabled: false }],
    },
    entries: [
      { id: 'asset:app/dashboard/almacenes/wms.module.css', kind: 'asset', path: 'app/dashboard/almacenes/wms.module.css', module: 'wms', status: 'mapped', operationId: 'op.v1:asset:app/dashboard/almacenes/wms.module.css' },
      { id: 'code:app/layout.tsx', kind: 'code', path: 'app/layout.tsx', module: 'shared', status: 'mapped', operationId: 'op.v1:code:app/layout.tsx' },
      { id: 'config:vercel.json', kind: 'config', path: 'vercel.json', module: 'shared', status: 'unresolved', operationId: 'op.v1:config:vercel.json' },
      { id: 'code:lib/wms.ts', kind: 'code', path: 'lib/wms.ts', module: 'wms', status: 'mapped', operationId: 'op.v1:code:lib/wms.ts' },
      { id: 'api:GET /api/wms', kind: 'handler', path: 'app/api/wms/route.ts', module: 'wms', status: 'mapped', method: 'GET', methods: ['GET'], operationId: 'op.v1:GET /api/wms' },
      { id: 'api:POST /api/wms', kind: 'handler', path: 'app/api/wms/route.ts', module: 'wms', status: 'mapped', method: 'POST', methods: ['POST'], operationId: 'op.v1:POST /api/wms' },
      { id: 'code:lib/wms-e2-rollout.ts', kind: 'code', path: 'lib/wms-e2-rollout.ts', module: 'wms', status: 'mapped', operationId: 'op.v1:code:lib/wms-e2-rollout.ts' },
      { id: 'test:tests/wms-e2-rollout.test.ts', kind: 'test', path: 'tests/wms-e2-rollout.test.ts', module: 'wms', status: 'mapped', operationId: 'op.v1:test:tests/wms-e2-rollout.test.ts' },
      { id: 'policy:supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql', kind: 'policy', path: 'supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql', module: 'wms', status: 'mapped', operationId: 'op.v1:policy:20261208120000_wms_e2_replenishment_atomic.sql' },
      { id: 'mobile:mobile-driver/TripApp.tsx', kind: 'mobile', path: 'mobile-driver/TripApp.tsx', module: 'mobile', status: 'mapped', operationId: 'op.v1:mobile:mobile-driver/TripApp.tsx' },
      { id: 'api:POST /api/mobile/trips/current', kind: 'handler', path: 'app/api/mobile/trips/current/route.ts', module: 'mobile', status: 'mapped', method: 'POST', methods: ['POST'], operationId: 'op.v1:POST /api/mobile/trips/current' },
    ],
    relations: [
      { from: 'api:POST /api/wms', to: 'code:lib/wms.ts', kind: 'import', rule: 'R1 import', status: 'mapped', evidence: [{ path: 'app/api/wms/route.ts', line: 1 }] },
      { from: 'api:POST /api/wms', to: 'code:lib/wms-e2-rollout.ts', kind: 'import', rule: 'R1 import', status: 'mapped', evidence: [{ path: 'app/api/wms/route.ts', line: 2 }] },
      { from: 'test:tests/wms-e2-rollout.test.ts', to: 'code:lib/wms-e2-rollout.ts', kind: 'test', rule: 'R8 test', status: 'mapped', evidence: [{ path: 'tests/wms-e2-rollout.test.ts', line: 1 }] },
      { from: 'mobile:mobile-driver/TripApp.tsx', to: 'api:POST /api/mobile/trips/current', kind: 'call', rule: 'R5 api-base', status: 'mapped', evidence: [{ path: 'mobile-driver/TripApp.tsx', line: 129 }] },
    ],
    unresolved: [],
    negatives: { count: 0, sample: [] },
    summary: {},
  };

  const diffEntries = [
    { status: 'M', path: 'app/dashboard/almacenes/wms.module.css' },
    { status: 'M', path: 'app/layout.tsx' },
    { status: 'A', path: 'vercel.json' },
    { status: 'M', path: 'lib/wms.ts' },
    { status: 'M', path: 'mobile-driver/TripApp.tsx' },
  ];

  // Generous budget fits Tier 1 + hop1 + coverage + hop2 cleanly, without mobile!
  const fullRun = planChange({ baseSha, headSha, diffEntries, catalog: syntheticCatalog, budget: 32768, module: 'wms' });
  assert.equal(fullRun.exitCode, 0);
  assert.equal(fullRun.manifest.status, 'candidate-only');
  assert.ok(fullRun.manifest.bytes <= 32768);
  const fullIds = new Set(fullRun.manifest.items.map(i => i.id));
  assert.ok(fullIds.has('asset:app/dashboard/almacenes/wms.module.css'));
  assert.ok(fullIds.has('code:app/layout.tsx'));
  assert.ok(fullIds.has('config:vercel.json'));
  assert.ok(fullIds.has('api:POST /api/wms'));
  assert.ok(fullIds.has('code:lib/wms-e2-rollout.ts'));
  assert.ok(fullIds.has('test:tests/wms-e2-rollout.test.ts'));
  assert.ok(!fullIds.has('mobile:mobile-driver/TripApp.tsx'));
  assert.ok(!fullRun.manifest.relations.some(r => r.from.startsWith('mobile:')));

  // Tight budget just below fullRun size degrades cleanly (retaining all Tier 1 changed).
  const tightBudget = Math.max(2048, fullRun.manifest.bytes - 350);
  const tightRun = planChange({ baseSha, headSha, diffEntries, catalog: syntheticCatalog, budget: tightBudget, module: 'wms' });
  assert.equal(tightRun.exitCode, 0);
  assert.ok(tightRun.manifest.bytes <= tightBudget);
  const tightIds = new Set(tightRun.manifest.items.map(i => i.id));
  assert.ok(tightIds.has('asset:app/dashboard/almacenes/wms.module.css'));
  assert.ok(tightIds.has('code:app/layout.tsx'));
  assert.ok(tightIds.has('config:vercel.json'));

  // Insufficient budget returns exit code 2 and exact minimumBytes.
  const tooSmall = planChange({ baseSha, headSha, diffEntries, catalog: syntheticCatalog, budget: 1024, module: 'wms' });
  assert.equal(tooSmall.exitCode, 2);
  assert.equal(tooSmall.manifest.status, 'budget-insufficient');
  assert.ok(tooSmall.manifest.minimumBytes > 1024);

  // QA-1800: single changed file at 1024 B must measure the exact emitted stdout (indented + LF),
  // never report candidate-only under 1024 when indented stdout exceeds 1024 bytes.
  const singleFileCatalog = {
    ...validShell,
    entries: [
      { id: 'code:lib/wms.ts', kind: 'code', path: 'lib/wms.ts', module: 'wms', status: 'mapped', operationId: 'op.v1:code:lib/wms.ts' },
    ],
  };
  const singleAt1024 = planChange({
    baseSha,
    headSha,
    diffEntries: [{ status: 'M', path: 'lib/wms.ts' }],
    catalog: singleFileCatalog,
    budget: 1024,
    module: 'wms',
  });
  assert.equal(singleAt1024.exitCode, 2);
  assert.equal(singleAt1024.manifest.status, 'budget-insufficient');
  assert.ok(singleAt1024.manifest.minimumBytes > 1024);

  // When minimumBytes IS given as budget, actual emitted output (with indent + trailing LF) fits exactly.
  const singleExact = planChange({
    baseSha,
    headSha,
    diffEntries: [{ status: 'M', path: 'lib/wms.ts' }],
    catalog: singleFileCatalog,
    budget: singleAt1024.manifest.minimumBytes,
    module: 'wms',
  });
  assert.equal(singleExact.exitCode, 0);
  assert.equal(singleExact.manifest.status, 'candidate-only');
  assert.equal(Buffer.byteLength(singleExact.serialized, 'utf8'), singleExact.manifest.bytes);
  assert.ok(Buffer.byteLength(singleExact.serialized, 'utf8') <= singleAt1024.manifest.minimumBytes);

  // Verify real fullRun emitted output byte length === manifest.bytes <= budget.
  assert.equal(Buffer.byteLength(fullRun.serialized, 'utf8'), fullRun.manifest.bytes);
  assert.ok(Buffer.byteLength(fullRun.serialized, 'utf8') <= 32768);
  assert.equal(Buffer.byteLength(tightRun.serialized, 'utf8'), tightRun.manifest.bytes);
  assert.ok(Buffer.byteLength(tightRun.serialized, 'utf8') <= tightBudget);
  assert.equal(fullRun.manifest.coverage.complete, false);

  // 3. Diagnostic unverified WMS propagation (never infers E2 OFF or complete coverage).
  const unverifiedWmsCatalog = {
    formatVersion: CATALOG_FORMAT_VERSION,
    sha: headSha,
    tree: 'c'.repeat(40),
    toolVersion: TOOL_VERSION,
    wms: {
      verificationStatus: 'unverified',
      wmsMode: 'diagnostic',
      schemaPhase: 'unverified',
      phaseSource: 'unverified',
      profile: 'wms:unverified',
      e2DefaultOff: null,
      e2DefaultOffVerified: false,
      unverifiedReason: 'Duplicate active migration version: 20260812 (supabase/migrations/20260812_fornexa_operational_core.sql, supabase/migrations/20260812_local_storage_import.sql)',
      e2OffIssues: ['Duplicate active migration version: 20260812'],
      runtimeGates: [],
    },
    coverage: {
      complete: false,
      status: 'incomplete-diagnostic',
      mode: 'diagnostic',
      notAnalyzed: { count: 1, paths: ['lib/huge.ts'] },
      unresolved: { count: 3, relationListCount: 2, partialCount: 1 },
      verified: { wms: false, wmsStatus: 'unverified', schemaPhase: 'unverified', e2DefaultOff: null, mappedEntries: 4, runtimeExecution: false, sqlDatabase: false },
    },
    negatives: { count: 0, sample: [] },
    unresolved: [
      { id: 'api:GET /api/customs/health', reason: 'no-internal-caller' },
      { id: 'api:GET /api/telematics/health', reason: 'no-internal-caller' },
    ],
    skipped: ['lib/huge.ts'],
    summary: { page: { total: 2, mapped: 2, partial: 0, unresolved: 0 } },
    entries: [
      { id: 'page:/dashboard/clientes', kind: 'page', path: 'app/dashboard/clientes/page.tsx', module: 'customers', status: 'mapped', operationId: 'op.v1:page:/dashboard/clientes' },
      { id: 'api:GET /api/customers', kind: 'handler', path: 'app/api/customers/route.ts', module: 'customers', status: 'mapped', operationId: 'op.v1:GET /api/customers' },
    ],
    relations: [
      { from: 'page:/dashboard/clientes', to: 'api:GET /api/customers', kind: 'call', rule: 'R2 fetch', status: 'mapped', evidence: [{ path: 'app/dashboard/clientes/page.tsx', line: 4 }] },
    ],
  };

  assert.throws(
    () => planChange({
      baseSha,
      headSha,
      diffEntries: [],
      catalog: { ...unverifiedWmsCatalog, wms: { ...unverifiedWmsCatalog.wms, e2DefaultOff: true } },
      budget: 16384,
    }),
    /e2DefaultOff must be null/,
  );

  const diagRun = planChange({
    baseSha,
    headSha,
    diffEntries: [{ status: 'M', path: 'app/dashboard/clientes/page.tsx' }],
    catalog: unverifiedWmsCatalog,
    budget: 16384,
    module: 'customers',
  });
  assert.equal(diagRun.exitCode, 0);
  assert.equal(diagRun.manifest.wms.verificationStatus, 'unverified');
  assert.equal(diagRun.manifest.wms.schemaPhase, 'unverified');
  assert.equal(diagRun.manifest.wms.e2DefaultOff, null);
  assert.match(diagRun.manifest.wms.unverifiedReason, /Duplicate active migration version: 20260812/);
  assert.equal(diagRun.manifest.coverage.complete, false);
  assert.equal(diagRun.manifest.coverage.wmsVerified, false);
  assert.equal(diagRun.manifest.coverage.notAnalyzedCount, 1);
  assert.equal(diagRun.manifest.coverage.unresolvedCount, 3);
  assert.equal(diagRun.manifest.coverage.partialCount, 1);
  assert.match(diagRun.manifest.warning, /UNVERIFIED WMS/);
  assert.match(diagRun.manifest.manualChecks.join('\n'), /UNVERIFIED in diagnostic catalog/);

  // Preserve the bounded cross-module web/mobile contract and its evidence.
  {
    const web = 'code:app/dashboard/viajes/[id]/MobileAccessPanel.tsx';
    const native = 'mobile:mobile-driver/RootApp.tsx';
    const config = 'config:mobile-driver/app.json';
    const trip = 'mobile:mobile-driver/TripApp.tsx';
    const other = 'code:lib/wms.ts';
    const unrelated = 'code:lib/tms-local.ts';
    const manifestId = 'config:public/manifest.webmanifest';
    const layout = 'code:app/layout.tsx';
    const page = 'page:/';
    const entry = (id,path,module,kind) => ({id,path,module,kind,status:'mapped',operationId:id});
    const entries = [
      entry(web,'app/dashboard/viajes/[id]/MobileAccessPanel.tsx','tms','code'),
      entry(native,'mobile-driver/RootApp.tsx','mobile','mobile'),
      entry(config,'mobile-driver/app.json','mobile','config'),
      entry(trip,'mobile-driver/TripApp.tsx','mobile','mobile'),
      entry(other,'lib/wms.ts','wms','code'),
      entry(unrelated,'lib/tms-local.ts','tms','code'),
      entry(manifestId,'public/manifest.webmanifest','shared','config'),
      entry(layout,'app/layout.tsx','shared','code'),
      entry(page,'app/page.tsx','shared','page'),
    ];
    const evidence = [{path:entries[0].path,line:20,blob:'1'.repeat(40),role:'qr'},
      {path:entries[1].path,line:10,blob:'2'.repeat(40),role:'listen'},
      {path:entries[2].path,line:9,blob:'3'.repeat(40),role:'scheme'}];
    const qr = {from:web,to:native,kind:'native-navigation',rule:'R14 native-entry',status:'mapped',evidence};
    const pwa = {from:manifestId,to:page,kind:'pwa-start-navigation',rule:'R15 pwa-entry',status:'mapped',
      evidence:[{path:entries[6].path,line:5,blob:'4'.repeat(40),role:'start-url'}]};
    const link = {from:layout,to:manifestId,kind:'manifest-reference',rule:'R15 pwa-entry',status:'mapped',
      evidence:[{path:entries[7].path,line:5,blob:'5'.repeat(40),role:'metadata'}]};
    const normal = {from:native,to:trip,kind:'import',rule:'R1 import',status:'mapped',evidence:[{path:entries[1].path,line:1}]};
    const tmsEdge = {from:web,to:unrelated,kind:'import',rule:'R1 import',status:'mapped',evidence:[{path:entries[0].path,line:1}]};
    const catalog = {...validShell,entries,relations:[qr,normal,tmsEdge,pwa,link]};
    const run = (path,module='tms',status='M',budget=65536,rels=catalog.relations) =>
      planChange({baseSha,headSha,diffEntries:[{path,status}],catalog:{...catalog,relations:rels},module,budget});
    const ids = result => new Set(result.manifest.items.map(x=>x.id));
    const hasQr = result => result.manifest.relations.some(x=>x.rule==='R14 native-entry');
    const configOnly = run(entries[2].path);
    assert.ok(hasQr(configOnly));
    assert.ok(ids(configOnly).has(web) && ids(configOnly).has(native));
    assert.ok(!ids(configOnly).has(trip));
    assert.ok(!ids(configOnly).has(other));
    assert.deepEqual(configOnly.manifest.relations.find(x=>x.rule==='R14 native-entry').evidence,evidence);
    const webChanged = run(entries[0].path);
    assert.ok(hasQr(webChanged));
    assert.ok(ids(webChanged).has(web) && ids(webChanged).has(native));
    assert.ok(!ids(webChanged).has(trip));
    const mobileChanged = run(entries[1].path,'mobile');
    assert.ok(hasQr(mobileChanged));
    assert.ok(ids(mobileChanged).has(web) && ids(mobileChanged).has(native));
    assert.ok(ids(mobileChanged).has(trip));
    assert.ok(!ids(mobileChanged).has(unrelated));
    assert.ok(!hasQr(run(entries[5].path)));
    assert.ok(!hasQr(run(entries[2].path,'wms')));
    assert.ok(!hasQr(run(entries[2].path,'tms','D')));
    assert.ok(!hasQr(run(entries[2].path,'tms','M',65536,[{...qr,status:'partial'}])));
    const pwaChanged = run(entries[6].path,'mobile');
    assert.equal(pwaChanged.manifest.relations.filter(r=>r.rule==='R15 pwa-entry').length,2);
    assert.ok(!hasQr(pwaChanged));
    const constrained = run(entries[0].path,'tms','M',Math.max(2048,webChanged.manifest.bytes-400));
    assert.ok(constrained.exitCode===2 || constrained.manifest.bytes<=constrained.manifest.budget);
    assert.equal(Buffer.byteLength(webChanged.serialized,'utf8'),webChanged.manifest.bytes);
    assert.equal(webChanged.manifest.coverage.complete,false);
  }

  // SQL lineage and Storage evidence: preserve proof without claiming a bound RPC signature.
  {
    const m1='supabase/migrations/20260101000000_a.sql',m2='supabase/migrations/20260102000000_b.sql';
    const rb='supabase/migrations/rollback/20260102000000_r.sql';
    const route='app/api/example/route.ts',helper='lib/regulatory-documents.ts',other='lib/other.ts';
    const handler='api:GET /api/example',rpc='rpc:f',bucket='bucket:regulatory-documents';
    const entry=(id,path,kind,module='shared')=>({id,path,kind,module,status:'mapped',operationId:id});
    const old={kind:'definition',path:m1,blob:'1'.repeat(40),line:10,replace:true,trigger:false};
    const latest={...old,path:m2,blob:'2'.repeat(40),line:20};
    const privateDef={...latest,line:3};
    const rollback={...old,path:rb,blob:'3'.repeat(40),identity:'public.f(uuid)'};
    const g=(schema,name,signature,history)=>({schema,name,signature,identity:schema+'.'+name+'('+signature.join(',')+')',history,latestExplicitDefinition:history.at(-1)});
    const sqlLineage={scope:'explicit-top-level-only',databaseState:'not-verified',explicitOrderComparable:true,
      routines:[g('public','f',['uuid'],[old,latest]),g('private','f',['uuid'],[privateDef]),g('public','other',['text'],[{...old,path:'supabase/migrations/20260103000000_c.sql'}])],
      rollback:[rollback],opaqueStatements:[{path:m1,line:1,blob:old.blob}],issues:[]};
    const proof=[{path:route,line:25,blob:'4'.repeat(40)},{path:helper,line:5,blob:'5'.repeat(40),role:'bucket-constant'},
      {path:helper,line:94,blob:'5'.repeat(40),role:'helper-return'},{path:m1,line:1,blob:old.blob}];
    const rpcRelation={from:handler,to:rpc,kind:'data',rule:'R7 data',status:'partial',evidence:[{path:route,line:4,blob:'4'.repeat(40)}]};
    const bucketRelation={from:handler,to:bucket,kind:'data',rule:'R7 data',status:'mapped',evidence:proof};
    const catalog={...validShell,entries:[entry(handler,route,'handler'),entry(rpc,m1,'data'),entry(bucket,m1,'data'),entry('code:'+other,other,'code')],
      relations:[rpcRelation,bucketRelation],sqlLineage};
    const run=(diffEntries,budget=65536,cat=catalog)=>planChange({baseSha,headSha,diffEntries,budget,catalog:cat});
    const full=run([{path:route,status:'M'}]);
    const l=full.manifest.sqlLineage;
    assert.equal(full.exitCode,0);
    assert.equal(l.status,'explicit-order-only');
    assert.equal(l.databaseState,'not-verified');
    assert.equal(l.relevantRoutineCount,2);
    assert.equal(l.opaqueStatementCount,1);
    assert.equal(l.omittedEvidenceCount,0);
    assert.ok(l.evidence.every(x=>x.rpcNameMatch==='ambiguous-bare-name-candidates'));
    assert.equal(l.evidence.find(x=>x.identity==='public.f(uuid)').latestExplicitDefinition.blob,latest.blob);
    assert.deepEqual(l.evidence.find(x=>x.identity==='public.f(uuid)').rollback,[rollback]);
    assert.deepEqual(full.manifest.relations.find(x=>x.to===bucket).evidence,proof);
    assert.equal(full.manifest.relations.find(x=>x.to===rpc).status,'partial');
    const rpcProof=[{path:route,line:4,blob:'4'.repeat(40)},{path:route,line:2,blob:'4'.repeat(40),role:'supabase-origin'}];
    const restRpc={...rpcRelation,via:'supabase-rest-rpc',namedArguments:['p_token'],evidence:rpcProof};
    const restPlan=run([{path:route,status:'M'}],65536,{...catalog,relations:[restRpc,bucketRelation]});
    const restEdge=restPlan.manifest.relations.find(x=>x.to===rpc);
    assert.equal(restEdge.via,'supabase-rest-rpc');
    assert.equal(restEdge.status,'partial');
    assert.deepEqual(restEdge.namedArguments,['p_token']);
    assert.deepEqual(restEdge.evidence,rpcProof);
    const dispatchProof=[...rpcProof,{path:helper,line:7,blob:'5'.repeat(40),role:'rpc-dispatch-map'}];
    const dispatchEdge={...rpcRelation,via:'supabase-rest-rpc-dispatch',dispatchKey:'auth',evidence:dispatchProof};
    const dispatchPlan=run([{path:route,status:'M'}],65536,{...catalog,relations:[dispatchEdge,bucketRelation]});
    const dispatchResult=dispatchPlan.manifest.relations.find(x=>x.to===rpc);
    assert.equal(dispatchResult.dispatchKey,'auth');
    assert.equal(dispatchResult.via,'supabase-rest-rpc-dispatch');
    assert.equal(dispatchResult.status,'partial');
    assert.deepEqual(dispatchResult.evidence,dispatchProof);
    assert.equal(dispatchResult.namedArguments,undefined);
    assert.ok(!l.evidence.some(x=>x.identity==='public.other(text)'));
    assert.equal(run([{path:other,status:'M'}]).manifest.sqlLineage,undefined);
    const sql=run([{path:m2,status:'M'}]).manifest.sqlLineage;
    assert.equal(sql.relevantRoutineCount,2);
    assert.ok(sql.evidence.every(x=>x.changedEvidence.includes(m2)));
    const roll=run([{path:rb,status:'M'}]).manifest.sqlLineage;
    assert.equal(roll.relevantRoutineCount,1);
    assert.equal(roll.evidence[0].identity,'public.f(uuid)');
    assert.deepEqual(roll.evidence[0].changedEvidence,[rb]);
    const deleted=run([{path:m2,status:'D'}]).manifest;
    assert.equal(deleted.sqlLineage.deletedMigrationCountRequiringBase,1);
    assert.equal(deleted.degraded,true);
    const invalid=run([{path:route,status:'M'}],65536,{...catalog,sqlLineage:{...sqlLineage,routines:[{...sqlLineage.routines[0],history:[{...old,blob:'bad'}]}]}}).manifest;
    assert.equal(invalid.sqlLineage.status,'invalid-evidence');
    assert.equal(invalid.sqlLineage.evidence.length,0);
    assert.equal(invalid.degraded,true);
    const unmatched=run([{path:route,status:'M'}],65536,{...catalog,sqlLineage:{...sqlLineage,routines:[]}}).manifest;
    assert.equal(unmatched.sqlLineage.unmatchedRpcNameCount,1);
    assert.equal(unmatched.degraded,true);
    const noSidecar=run([{path:route,status:'M'}],65536,{...catalog,sqlLineage:undefined}).manifest;
    assert.equal(noSidecar.sqlLineage.status,'unavailable');
    const orderUnknown=run([{path:route,status:'M'}],65536,{...catalog,sqlLineage:{...sqlLineage,explicitOrderComparable:false,
      routines:sqlLineage.routines.map(g=>({...g,latestExplicitDefinition:null}))}}).manifest;
    assert.equal(orderUnknown.sqlLineage.status,'order-incomparable');
    assert.ok(orderUnknown.sqlLineage.evidence.every(x=>x.latestExplicitDefinition===null));
    const floor=run([{path:route,status:'M'}],1024);
    assert.equal(floor.exitCode,2);
    const tight=run([{path:route,status:'M'}],floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.sqlLineage.relevantRoutineCount,2);
    assert.equal(tight.manifest.sqlLineage.omittedEvidenceCount,2);
    assert.equal(tight.manifest.degraded,true);
    assert.ok(tight.manifest.bytes<=tight.manifest.budget);
    assert.equal(Buffer.byteLength(tight.serialized,'utf8'),tight.manifest.bytes);
  }

  // A deleted or modified navigation proof must not silently disappear from the plan.
  {
    const web = {id:'code:app/dashboard/viajes/[id]/MobileAccessPanel.tsx',path:'app/dashboard/viajes/[id]/MobileAccessPanel.tsx',module:'tms',kind:'code',status:'mapped'};
    const mobile = {id:'mobile:mobile-driver/RootApp.tsx',path:'mobile-driver/RootApp.tsx',module:'mobile',kind:'mobile',status:'mapped'};
    const cfg = {id:'config:mobile-driver/app.json',path:'mobile-driver/app.json',module:'mobile',kind:'config',status:'mapped'};
    const root = {id:'page:/',path:'app/page.tsx',module:'shared',kind:'page',status:'mapped'};
    const manifest = {id:'config:public/manifest.webmanifest',path:'public/manifest.webmanifest',module:'shared',kind:'config',status:'mapped'};
    const proof = [{path:cfg.path,blob:'1'.repeat(40),line:9,role:'scheme'}];
    const qr = {from:web.id,to:mobile.id,kind:'native-navigation',rule:'R14 native-entry',status:'mapped',evidence:proof};
    const pwa = {from:manifest.id,to:root.id,kind:'pwa-start-navigation',rule:'R15 pwa-entry',status:'mapped',evidence:[{path:manifest.path,blob:'2'.repeat(40),line:5,role:'start-url'}]};
    const entries=[web,mobile,cfg,root,manifest];
    const base={...validShell,sha:baseSha,entries,relations:[qr,pwa]};
    const head={...validShell,sha:headSha,entries,relations:[]};
    const lossDiff=[{path:cfg.path,status:'D'},{path:manifest.path,status:'M'}];
    const digest=()=> '3'.repeat(16);
    const build=({sha,wmsMode})=>{assert.equal(wmsMode,'diagnostic'); return sha===baseSha?base:head;};
    const compare=(overrides={})=>compareNavigationAtRevisions({baseSha,headSha,catalog:head,diffEntries:lossDiff,build,digest,...overrides});
    const result=compare();
    assert.equal(result.status,'comparable');
    assert.equal(result.contracts.length,2);
    assert.deepEqual(result.contracts.find(r=>r.rule==='R14 native-entry').baseEvidence,proof);
    assert.deepEqual(result.contracts.find(r=>r.rule==='R14 native-entry').changedEvidence,[cfg.path]);
    assert.equal(result.contracts.find(r=>r.rule==='R14 native-entry').status,'not-confirmed-at-head');
    assert.equal(compare({targetModule:'wms',diffEntries:[lossDiff[0]]}).contracts.length,0);
    assert.equal(compare({diffEntries:[{path:'lib/unrelated.ts',status:'M'}]}).contracts.length,0);
    const kept={...head,relations:[{...qr,evidence:[{...proof[0],line:10,blob:'4'.repeat(40)}]}]};
    assert.equal(compare({catalog:kept,build:({sha})=>sha===baseSha?base:kept}).contracts.length,1);
    const partial={...head,relations:[{...qr,status:'partial'}]};
    assert.equal(compare({catalog:partial,build:({sha})=>sha===baseSha?base:partial}).contracts.length,2);
    assert.equal(compare({catalog:{...head,cache:{rulesDigest:'other'}}}).status,'comparable');
    assert.equal(compare({catalog:{...head,entries:[]}}).reason,'head-catalog-mismatch');
    let reads=0;
    assert.equal(compare({digest:()=>String(++reads).repeat(16)}).reason,'analyzer-changed');
    assert.equal(compare({build:()=>{throw new Error('missing base');}}).reason,'catalog-build-or-validation-failed');
    assert.equal(compare({baseSha:headSha}).reason,'snapshot-identity-mismatch');
    const invalid={...base,relations:[{...qr,evidence:[{...proof[0],blob:'bad'}]}]};
    assert.equal(compare({build:({sha})=>sha===baseSha?invalid:head}).reason,'invalid-base-evidence');
    const pass=(budget,cc=result)=>planChange({baseSha,headSha,diffEntries:lossDiff,catalog:head,budget,contractComparison:cc});
    const full=pass(65536);
    assert.ok(full.manifest.contractComparison.evidence.length===2);
    assert.equal(full.manifest.contractComparison.lostConfirmationCount,2);
    assert.equal(full.manifest.contractComparison.omittedEvidenceCount,0);
    const floor=pass(1024);
    assert.equal(floor.exitCode,2);
    assert.equal(floor.manifest.contractComparison.lostConfirmationCount,2);
    const tight=pass(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);
    assert.ok(tight.manifest.bytes<=tight.manifest.budget);
    assert.ok(tight.manifest.contractComparison.omittedEvidenceCount>0);
    assert.equal(tight.manifest.degraded,true);
    assert.equal(pass(65536,null).manifest.contractComparison.status,'not-compared');
    assert.equal(pass(65536,compare({build:()=>{throw new Error('missing base');}})).manifest.degraded,true);
    assert.equal(Buffer.byteLength(full.serialized,'utf8'),full.manifest.bytes);
  }

  // Static data and SQL evidence comparisons: cardinality loss and explicit-revision drift.
  {
    const route='app/api/example/route.ts',lib='lib/deca.ts',m1='supabase/migrations/20260101000000_a.sql',m2='supabase/migrations/20260102000000_b.sql';
    const bkt='bucket:regulatory-documents',rpc='rpc:validate',api='api:GET /api/example';
    const entry=(id,path,kind,module='shared')=>({id,path,kind,module,status:'mapped',operationId:id});
    const entries=[entry(api,route,'handler','regulatory'),entry(bkt,m1,'data'),entry(rpc,m1,'data')];
    const ev=(path,line,blob='1'.repeat(40),role)=>({path,line,blob,...(role?{role}:{})});
    const bucket=(line,status='mapped')=>({from:api,to:bkt,kind:'data',rule:'R7 data',status,evidence:[ev(route,line),ev(lib,5,'2'.repeat(40),'bucket-constant'),ev(m1,1)]});
    const rest={from:api,to:rpc,kind:'data',rule:'R7 data',status:'partial',via:'supabase-rest-rpc',namedArguments:['p_token'],evidence:[ev(route,20),ev(route,15,'3'.repeat(40),'supabase-origin')]};
    const old={...ev(m1,10),kind:'definition'},now={...ev(m2,17,'4'.repeat(40)),kind:'definition'};
    const routine=(identity,history,latest)=>({identity,history,latestExplicitDefinition:latest});
    const side=routines=>({scope:'explicit-top-level-only',databaseState:'not-verified',explicitOrderComparable:true,routines});
    const base={...validShell,sha:baseSha,entries,relations:[bucket(4),bucket(8),rest],sqlLineage:side([routine('public.validate(text)',[old],old)])};
    const head={...validShell,sha:headSha,entries,relations:[bucket(14)],sqlLineage:side([routine('public.validate(text)',[old,now],now)])};
    const diff=[{path:route,status:'M'},{path:m2,status:'A'}];
    const run=(b=base,h=head,d=diff,m=null)=>compareDataEvidence(b,h,d,m);
    const result=run();
    assert.equal(result.status,'comparable');
    assert.equal(result.contracts.length,2);
    const loss=result.contracts.find(r=>r.to===bkt);
    assert.equal(loss.baseCount,2);assert.equal(loss.headCount,1);assert.equal(loss.lostMappedCount,1);
    assert.equal(loss.lostCandidateCount,1);
    assert.ok(loss.baseEvidence.some(x=>x.path===lib&&x.role==='bucket-constant'));
    assert.equal(result.contracts.find(r=>r.to===rpc).lostMappedCount,0);
    assert.equal(result.contracts.find(r=>r.to===rpc).lostCandidateCount,1);
    assert.equal(result.sqlStatus,'explicit-order-only');
    assert.equal(result.sqlChanges.length,1);
    assert.equal(result.sqlChanges[0].status,'latest-explicit-evidence-changed');
    assert.equal(result.sqlChanges[0].headDefinition.path,m2);
    assert.equal(result.sqlChanges[0].databaseState,'not-verified');
    const moved={...head,relations:[bucket(12),bucket(15),rest]};
    assert.equal(run(base,moved).contracts.length,0);
    assert.equal(run(base,{...head,relations:[bucket(12,'partial'),bucket(15),rest]}).contracts[0].lostMappedCount,1);
    assert.equal(run(base,head,[{path:'lib/unrelated.ts',status:'M'}]).contracts.length,0);
    assert.equal(run(base,head,[{path:'lib/unrelated.ts',status:'M'}]).sqlChanges.length,0);
    const deleted=run(base,{...head,sqlLineage:side([])},[{path:m1,status:'D'}]);
    assert.equal(deleted.sqlChanges[0].status,'explicit-definition-not-present-at-head');
    assert.equal(deleted.sqlChanges[0].baseDefinition.blob,old.blob);
    const added=run({...base,sqlLineage:side([])},head,[{path:m2,status:'A'}]);
    assert.equal(added.sqlChanges[0].status,'explicit-definition-added');
    const same=run(base,{...head,sqlLineage:base.sqlLineage},[{path:m1,status:'M'}]);
    assert.equal(same.sqlChanges.length,0);
    assert.equal(run(base,{...head,sqlLineage:{...head.sqlLineage,explicitOrderComparable:false}}).sqlStatus,'incomparable');
    assert.equal(run(base,{...head,sqlLineage:undefined}).sqlStatus,'not-available');
    const invalid={...base,relations:[{...bucket(4),evidence:[ev(route,1,'bad')]}]};
    assert.equal(run(invalid,head).status,'incomparable');
    assert.equal(run(base,{...head,relations:[{...bucket(4),evidence:[ev(route,1,'bad')]}]}).reason,'invalid-head-data-evidence');
    // Same exact rebuild; both navigation and data evidence share the comparison identity.
    const compare=compareNavigationAtRevisions({baseSha,headSha,catalog:head,diffEntries:diff,build:({sha})=>sha===baseSha?base:head,digest:()=> '3'.repeat(16)});
    assert.equal(compare.status,'comparable');
    assert.deepEqual(compare.dataComparison,result);
    const runPlan=budget=>planChange({baseSha,headSha,diffEntries:diff,catalog:head,budget,contractComparison:compare});
    const plan=runPlan(65536);
    assert.equal(plan.manifest.dataComparison.reducedContractCount,2);
    assert.equal(plan.manifest.dataComparison.changedSqlDefinitionCount,1);
    assert.equal(plan.manifest.dataComparison.evidence.length,3);
    const floor=runPlan(1024);
    assert.equal(floor.exitCode,2);
    const tight=runPlan(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.dataComparison.reducedContractCount,2);
    assert.ok(tight.manifest.dataComparison.omittedEvidenceCount>0);
    assert.ok(tight.manifest.degraded);
    assert.equal(Buffer.byteLength(tight.serialized,'utf8'),tight.manifest.bytes);
  }

  // HTTP ledger comparison: loss or newly unresolved static observations, not live requests.
  {
    const route='app/api/test/route.ts',source='lib/src.ts',wrap='lib/fetch.ts',id='api:GET /api/test',src='code:lib/src.ts';
    const entries=[{id,path:route,module:'wms',kind:'handler',status:'mapped'},{id:src,path:source,module:'wms',kind:'code',status:'mapped'}];
    const row={path:source,line:5,blob:'1'.repeat(40),kind:'direct-fetch-variant',status:'mapped',reason:'literal-method-matched',
      sourceScope:'source-not-runtime-proof',method:'GET',targetPath:'/api/test',sourceIds:[src],targetIds:[id]};
    const wrapper={...row,kind:'wrapper-fetch-variant',line:8,wrapperEvidence:{path:wrap,line:2,blob:'2'.repeat(40)}};
    const un={...row,line:10,status:'unresolved',reason:'no-matching-handler',targetIds:[]};
    const non={...un,kind:'wrapper-candidate',status:'unproven-wrapper',reason:'wrapper-chain-unproven'};
    const ledger=observations=>({scope:'direct-wrapper-browser-and-form-static-observations',coverageComplete:false,invalidObservationCount:0,observationCount:observations.length,observations});
    const make=(observations,sha=headSha)=>({...validShell,entries,sha,httpCallsiteLedger:ledger(observations)});
    const base=make([row,{...row,line:6},wrapper],baseSha),head=make([{...row,line:15},un,non,wrapper]);
    const diff=[{path:source,status:'M'}],result=compareHttpLedger(base,head,diff);
    assert.equal(result.status,'comparable');
    assert.equal(result.losses.length,1);
    assert.equal(result.losses[0].baseCount,2);
    assert.equal(result.losses[0].headCount,1);
    assert.equal(result.losses[0].lostMappedCount,1);
    assert.equal(result.newUnresolved.length,1);
    assert.equal(result.newUnresolved[0].reason,'no-matching-handler');
    assert.equal(compareHttpLedger(make([row]),make([{...row,line:18}]),diff).losses.length,0);
    assert.equal(compareHttpLedger(make([row]),make([{...row,status:'partial'}]),diff).losses[0].lostMappedCount,1);
    assert.equal(compareHttpLedger(make([wrapper]),make([]),[{path:wrap,status:'D'}]).losses.length,1);
    assert.equal(compareHttpLedger(make([row]),make([]),[{path:route,status:'D'}]).losses.length,1);
    assert.equal(compareHttpLedger(make([row]),make([]),[{path:'other.ts',status:'M'}]).losses.length,0);
    assert.equal(compareHttpLedger(make([row]),make([]),diff,'mobile').losses.length,0);
    assert.equal(compareHttpLedger(make([]),make([non]),diff).newUnresolved.length,0);
    assert.equal(compareHttpLedger(base,{...head,httpCallsiteLedger:{...head.httpCallsiteLedger,invalidObservationCount:1}},diff).status,'incomparable');
    assert.equal(compareHttpLedger(base,{...head,httpCallsiteLedger:undefined},diff).status,'not-available');
    const compare=compareNavigationAtRevisions({baseSha,headSha,catalog:head,diffEntries:diff,build:({sha})=>sha===baseSha?base:head,digest:()=> '3'.repeat(16)});
    assert.equal(compare.status,'comparable');
    assert.deepEqual(compare.httpComparison,result);
    const run=budget=>planChange({baseSha,headSha,diffEntries:diff,catalog:head,budget,contractComparison:compare});
    const full=run(65536);
    assert.equal(full.manifest.httpComparison.reducedContractCount,1);
    assert.equal(full.manifest.httpComparison.newUnresolvedObservationCount,1);
    assert.equal(full.manifest.httpComparison.evidence.length,2);
    const floor=run(1024);
    assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.httpComparison.reducedContractCount,1);
    assert.ok(tight.manifest.httpComparison.omittedEvidenceCount>0);
    assert.ok(tight.manifest.degraded);
    assert.equal(Buffer.byteLength(tight.serialized,'utf8'),tight.manifest.bytes);
  }

  // Real Git snapshots and the real analyzer: validate the comparison boundary.
  {
    const dir=mkdtempSync(join(tmpdir(),'ace-navigation-compare-'));
    const git=(...args)=>execFileSync('git',['-c','user.name=ACE Test','-c','user.email=ace@example.invalid','-c','commit.gpgsign=false',...args],{cwd:dir,encoding:'utf8'}).trim();
    try {
      git('init','-q');
      mkdirSync(join(dir,'app'),{recursive:true});
      mkdirSync(join(dir,'public'),{recursive:true});
      writeFileSync(join(dir,'app/layout.tsx'),'export const metadata={manifest:"/manifest.webmanifest"};\nexport default function Layout(){return null;}\n');
      writeFileSync(join(dir,'app/page.tsx'),'export default function Page(){return null;}\n');
      const manifest='public/manifest.webmanifest';
      writeFileSync(join(dir,manifest),JSON.stringify({start_url:'/',scope:'/'}));
      git('add','.'); git('commit','-qm','base');
      const from=git('rev-parse','HEAD');
      const oldBlob=git('rev-parse',from+':'+manifest);
      writeFileSync(join(dir,manifest),JSON.stringify({start_url:'/login',scope:'/'}));
      git('add',manifest); git('commit','-qm','head');
      const to=git('rev-parse','HEAD');
      const build=args=>buildGitCatalog({...args,repoDir:dir});
      const head=build({sha:to,wmsMode:'diagnostic'});
      assert.equal(head.relations.filter(r=>r.rule==='R15 pwa-entry').length,0);
      const result=compareNavigationAtRevisions({baseSha:from,headSha:to,catalog:head,diffEntries:gitDiffNameStatus(from,to,dir),build});
      assert.equal(result.status,'comparable');
      assert.equal(result.contracts.length,2);
      assert.ok(result.contracts.every(r=>r.changedEvidence.includes(manifest)));
      assert.ok(result.contracts.some(r=>r.baseEvidence.some(ev=>ev.path===manifest&&ev.blob===oldBlob)));
    } finally { rmSync(dir,{recursive:true,force:true}); }
  }

  console.log('context-change self-test: PASS');
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    selfTest();
    return;
  }
  const modIdx = args.indexOf('--module');
  const targetModule = modIdx >= 0 ? args[modIdx + 1] : null;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--module') { i++; continue; }
    if (args[i] === '--compare-navigation') continue;
    if (!args[i].startsWith('-')) positional.push(args[i]);
  }
  const [baseSha, headSha, catalogPath, budgetStr] = positional;
  if (!baseSha || !headSha || !catalogPath || !budgetStr) {
    throw new Error('Usage: node tools/ace/context-change.mjs <baseSha> <headSha> <catalog.json> <bytes> [--module m] [--compare-navigation]');
  }
  const budget = Number(budgetStr);
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const diffEntries = gitDiffNameStatus(baseSha, headSha);
  const contractComparison = args.includes('--compare-navigation')
    ? compareNavigationAtRevisions({baseSha,headSha,catalog,diffEntries,targetModule}) : null;
  const { serialized, exitCode } = planChange({ baseSha, headSha, diffEntries, catalog, budget, module: targetModule, contractComparison });
  process.stdout.write(serialized);
  if (exitCode !== 0) process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
