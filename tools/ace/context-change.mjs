// ACE v8: diff-bounded change manifest planner within strict UTF-8 byte budget.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { buildExplicitRoutineLineage, compareExplicitRlsInventory } from './context-sql-lineage-probe.mjs';
import { REVIEWED_CHECK_SCOPE, reviewedCheckCandidateFingerprint } from './context-sql-check-history.mjs';
import { buildGitCatalog, computeAnalyzerRulesDigest } from './context-catalog.mjs';
import { ALIAS_FIXTURE_CONFIG } from './context-alias-provenance.mjs';
import { plan as v7BudgetPlan } from './context-budget.mjs';
import { CATALOG_FORMAT_VERSION, TOOL_VERSION, isKnownNonFetchPathKind, validResolvedWrapperModuleEvidence, validAmbiguousModuleEvidence, validMobileTypecheckEvidence, validLocalPathTransformEvidence } from './context-relations.mjs';
import { nativeRootAlternative } from './context-qr-probe.mjs';
import { validTelemetryRedactionEvidence } from './context-path-redaction-probe.mjs';
import { compareOwnerScopedTransitions, exactTransitionEvidence, selfTestPriorEqGuard } from './context-rpc-transition.mjs';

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
const guardedWebNavigation = r => r.rule === 'R10 nav' && r.kind === 'nav'
  && ['Link.href','a.href'].includes(r.via)
  && r.conditionalNavigation === true && r.reachability === 'source-only';
const navigationRule = r => (r.rule === 'R14 native-entry' && r.kind === 'native-navigation')
  || (r.rule === 'R15 pwa-entry' && ['manifest-reference','pwa-start-navigation'].includes(r.kind))
  || guardedWebNavigation(r);
const navigationKey = r => JSON.stringify([r.rule,r.kind,r.from,r.to,...(guardedWebNavigation(r)?[r.via,'source-only']:[])]);
const validGuardedWebEvidence = (r, entries) => {
  const from=entries.get(r.from),to=entries.get(r.to);
  if (from?.kind!=='code'||!['page','demo'].includes(to?.kind)||!Array.isArray(r.evidence)) return false;
  const valid = e=>typeof e.path==='string'&&SHA_RE.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0;
  if (!r.evidence.every(valid)) return false;
  return ['guarded-navigation-binding','guarded-navigation-comparison'].every(role=>r.evidence.some(e=>e.role===role&&e.path===from.path))
    &&r.evidence.some(e=>e.role==='exact-navigation-target'&&e.path===to.path)
    &&(r.via!=='Link.href'||r.evidence.some(e=>e.role==='framework-navigation-import'&&e.path===from.path));
};

// A loss is loss of static confirmation, not evidence of a runtime outage.
function lostNavigationContracts({baseSha,headSha,base,head,diffEntries,targetModule=null,rulesDigest}) {
  if (base?.sha!==baseSha || head?.sha!==headSha || baseSha===headSha
      || base.formatVersion!==head.formatVersion || !/^[a-f0-9]{16}$/.test(rulesDigest || '')) {
    return navigationComparisonFailure('snapshot-identity-mismatch');
  }
  validateV8Catalog(base);
  validateV8Catalog(head);
  const idx = new Map(base.entries.map(e=>[e.id,e]));
  const headIdx = new Map(head.entries.map(e=>[e.id,e]));
  if (base.relations.some(r=>guardedWebNavigation(r)&&r.status==='mapped'&&!validGuardedWebEvidence(r,idx)))
    return navigationComparisonFailure('invalid-base-guarded-web-evidence');
  if (head.relations.some(r=>guardedWebNavigation(r)&&r.status==='mapped'&&!validGuardedWebEvidence(r,headIdx)))
    return navigationComparisonFailure('invalid-head-guarded-web-evidence');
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
    const cited = [...new Set([...ends.map(e=>e.path),...r.evidence.map(e=>e.path),...(r.rule==='R14 native-entry'?[...affected].filter(nativeRootAlternative):[])])].filter(p=>affected.has(p)).sort();
    if (!cited.length) continue;
    const key = navigationKey(r);
    const rec = groups.get(key) || {rule:r.rule,kind:r.kind,from:r.from,to:r.to,...(guardedWebNavigation(r)?{via:r.via,conditionalNavigation:true,reachability:'source-only'}:{}),changedEvidence:[],status:'not-confirmed-at-head',baseEvidence:[]};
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
      ||(['mapped','partial'].includes(r.status)&&['supabase-rest-rpc','supabase-rest-rpc-dispatch','finite-table-list','finite-table-tuple','finite-table-local-call'].includes(r.via))
    );
  };
  const finite=r=>['finite-table-list','finite-table-tuple','finite-table-local-call'].includes(r.via);
  const finiteFactory=r=>{
    const candidates=[...new Set((r.evidence||[]).filter(e=>e.role==='factory-return')
      .map(e=>e.path).filter(p=>['lib/supabase-admin.ts','lib/supabase/server.ts'].includes(p)))];
    return candidates.length===1?candidates[0]:null;
  };
  const key=r=>JSON.stringify([r.from,r.to,r.rule,r.via??null,r.dispatchKey??null,
    Array.isArray(r.namedArguments)?[...r.namedArguments].sort():null,
    finite(r)?finiteFactory(r):null]);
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
    let factoryCandidatePaths=[];
    if(finite(r)&&(base.columnUseLedger?.factoryResolutionByKind||head.columnUseLedger?.factoryResolutionByKind)){
      const before=readColumnLedger(base),after=readColumnLedger(head),path=finiteFactory(r);
      const kind=path==='lib/supabase-admin.ts'?'admin':path==='lib/supabase/server.ts'?'ssr':null;
      if(!kind||!before||!after||before.invalid||after.invalid){
        result.status='incomparable';result.reason='invalid-finite-factory-evidence';result.contracts=[];break;
      }
      factoryCandidatePaths=[...factoryPaths(before,kind),...factoryPaths(after,kind)];
    }
    const changed=[...new Set([...ends.map(e=>e.path),...rows.flatMap(x=>(x.evidence||[]).map(e=>e.path)),...factoryCandidatePaths])].filter(p=>relevant.has(p)).sort();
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

// Compare observed HTTP contracts, not actual traffic. New unproven wrappers are a separate diagnostic.
function compareHttpLedger(base,head,diffEntries,targetModule=null) {
  const out={status:'not-available',reason:null,losses:[],newUnresolved:[],newUnprovenWrappers:[],reducedModuleWitnesses:[]};
  const b=base.httpCallsiteLedger,h=head.httpCallsiteLedger;
  if(!b||!h)return out;
  const validEv=r=>r&&typeof r.path==='string'&&SHA_RE.test(r.blob||'')&&Number.isSafeInteger(r.line)&&r.line>0;
  const good=(x,entries)=>x.scope==='direct-wrapper-browser-and-form-static-observations'&&x.coverageComplete===false&&x.invalidObservationCount===0&&
    Array.isArray(x.observations)&&x.observationCount===x.observations.length&&x.observations.every(r=>validEv(r)&&
      typeof r.kind==='string'&&typeof r.sourceScope==='string'&&typeof r.status==='string'&&typeof r.reason==='string'&&
      Array.isArray(r.sourceIds)&&Array.isArray(r.targetIds)&&[...r.sourceIds,...r.targetIds].every(s=>typeof s==='string')&&
      (!r.wrapperEvidence||validEv(r.wrapperEvidence))&&
      (!r.wrapperChainEvidence||(Array.isArray(r.wrapperChainEvidence)&&r.wrapperChainEvidence.length>0&&r.wrapperChainEvidence.every(e=>validEv(e)&&e.role==='wrapper-forward'&&(e.importLine===undefined||Number.isSafeInteger(e.importLine)&&e.importLine>0))))&&
      (!r.importEvidence||(validEv(r.importEvidence)&&r.importEvidence.path===r.path&&r.importEvidence.blob===r.blob))&&
      (!r.resolvedModuleEvidence||validResolvedWrapperModuleEvidence(r))&&
      (!r.ambiguousModuleEvidence||validAmbiguousModuleEvidence(r))&&
      (r.localPathTransformEvidence===undefined||validLocalPathTransformEvidence(r))&&
      (r.localPathRedactionEvidence===undefined||validTelemetryRedactionEvidence(r))&&
      (r.kind!=='local-path-redaction-variant'||(validTelemetryRedactionEvidence(r)&&
        [r,{path:r.localPathRedactionEvidence.definition.path,blob:r.localPathRedactionEvidence.definition.blob}].every(p=>
          entries.some(e=>e.path===p.path&&e.blob===p.blob))))&&
      (r.kind!=='local-path-transform-variant'||(validLocalPathTransformEvidence(r)&&
        // Both point witnesses must belong to this catalog's exact file blobs.
        [r,{path:r.localPathTransformEvidence.definition.path,blob:r.localPathTransformEvidence.definition.blob}].every(p=>
          entries.some(e=>e.path===p.path&&e.blob===p.blob))))&&
      (r.status!=='known-non-fetch'||(r.targetIds.length===0&&validEv(r.importEvidence)&&isKnownNonFetchPathKind(r))));
  if(!good(b,base.entries)||!good(h,head.entries)){out.status='incomparable';out.reason='invalid-or-incompatible-http-ledger';return out;}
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
  const changedPaths=(rows,idx)=>[...new Set(rows.flatMap(r=>[r.path,r.wrapperEvidence?.path,...(r.wrapperChainEvidence||[]).map(e=>e.path),
    ...r.sourceIds.map(id=>idx.get(id)?.path),...r.targetIds.map(id=>idx.get(id)?.path)]))].filter(p=>affected.has(p)).sort();
  const compact=r=>({path:r.path,line:r.line,blob:r.blob,kind:r.kind,sourceScope:r.sourceScope,
    method:r.method??null,status:r.status,reason:r.reason,...(r.wrapperEvidence?{wrapperEvidence:r.wrapperEvidence}:{}),...(r.wrapperChainEvidence?{wrapperChainEvidence:r.wrapperChainEvidence}:{})});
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
  // Unknown wrapper effects stay separate from unresolved proved HTTP sinks.
  const unproven=r=>r.kind==='wrapper-candidate'&&r.status==='unproven-wrapper'&&r.targetIds.length===0;
  const bp=groups(b,unproven,true,bidx),hp=groups(h,unproven,true,hidx);
  const modulePaths=r=>[r.resolvedModuleEvidence?.path,r.ambiguousModuleEvidence?.selectedPath,
    ...(r.ambiguousModuleEvidence?.competingSources??[]).map(e=>e.path)];
  const wrapperCompact=r=>({...compact(r),...(r.importEvidence?{importEvidence:r.importEvidence}:{}),
    ...(r.resolvedModuleEvidence?{resolvedModuleEvidence:r.resolvedModuleEvidence}:{}),
    ...(r.ambiguousModuleEvidence?{ambiguousModuleEvidence:r.ambiguousModuleEvidence}:{})});
  for(const [k,rows] of hp){
    const old=bp.get(k)||[],changed=[...new Set([...changedPaths(rows,hidx),
      ...rows.flatMap(modulePaths).filter(path=>affected.has(path))])].sort(),increase=rows.length-old.length;
    const r=rows[0];
    if(increase>0&&changed.length)out.newUnprovenWrappers.push({kind:r.kind,sourceScope:r.sourceScope,targetPath:r.targetPath??null,
      reason:r.reason,baseCount:old.length,headCount:rows.length,increase,changedEvidence:changed,
      headObservations:rows.map(wrapperCompact)});
    // A conservative lower bound among retained unproven observations.
    // Entire removed groups may have resolved legitimately. Do not equate
    // reduced source witnesses with lost mapped HTTP calls or runtime failures.
    const baseWitnessCount=old.filter(r=>r.resolvedModuleEvidence).length;
    const headWitnessCount=rows.filter(r=>r.resolvedModuleEvidence).length;
    const minimumReduction=Math.max(0,baseWitnessCount-Math.max(0,old.length-rows.length)-headWitnessCount);
    if(minimumReduction>0){
      const changedEvidence=[...new Set([...changedPaths(old,bidx),...changed,
        ...old.flatMap(modulePaths).filter(path=>affected.has(path))])].sort();
      out.reducedModuleWitnesses.push({kind:r.kind,sourceScope:r.sourceScope,path:r.path,targetPath:r.targetPath??null,reason:r.reason,
        baseCount:old.length,headCount:rows.length,baseWitnessCount,headWitnessCount,minimumReduction,changedEvidence,
        baseObservations:old.map(wrapperCompact),headObservations:rows.map(wrapperCompact)});
    }
  }
  out.newUnprovenWrappers.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  out.reducedModuleWitnesses.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  out.losses.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  out.newUnresolved.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return out;
}

// Rebuild both exact Git trees using this process's analyzer, no network fetch.
// A caller-provided digest alone is not proof of comparable catalogs.
// Count only explicit R16 declaration relations. A reduction means lost static evidence, not a failed test.
function compareHarnessEvidence(base,head,diffEntries,targetModule=null) {
  const fail=reason=>({status:'incomparable',reason,contracts:[]});
  const validVia=new Set(['root-package-test-script','literal-node-register','declared-root-ci-preload','declared-root-ci-package-suite','declared-mobile-ci-typecheck']);
  const group=catalog=>{
    const idx=new Map(catalog.entries.map(e=>[e.id,e])),groups=new Map();
    for(const r of catalog.relations.filter(r=>r.rule==='R16 test-harness')){
      const from=idx.get(r.from),to=idx.get(r.to);
      if(!from||!to||r.kind!=='test-harness'||r.status!=='mapped'||!validVia.has(r.via)||
          !Array.isArray(r.evidence)||!r.evidence.length)return null;
      if(r.via==='declared-mobile-ci-typecheck'){
        if(!validMobileTypecheckEvidence(r,from,to))return null;
      }else if(r.evidence.some(e=>e.path!==from.path||e.blob!==from.blob||
            !SHA_RE.test(e.blob||'')||!Number.isSafeInteger(e.line)||e.line<1))return null;
      const key=JSON.stringify([r.from,r.to,r.via]);
      if(!groups.has(key))groups.set(key,{from,to,via:r.via,rows:[]});
      groups.get(key).rows.push(r);
    }
    return groups;
  };
  const b=group(base),h=group(head);if(!b||!h)return fail('invalid-test-harness-evidence');
  const diff=new Set(diffEntries.map(x=>x.path)),rows=[];
  for(const [key,g] of b){
    if(!isInModuleScope(g.from,targetModule)&&!isInModuleScope(g.to,targetModule))continue;
    if(g.from.kind==='demo'||g.from.area==='demo'||g.to.kind==='demo'||g.to.area==='demo')continue;
    const changedEvidence=[...new Set([g.from.path,g.to.path,...g.rows.flatMap(r=>r.evidence.map(e=>e.path))])].filter(p=>diff.has(p)).sort();
    if(!changedEvidence.length)continue;
    const next=h.get(key)?.rows||[];
    if(next.length>=g.rows.length)continue;
    const baseEvidence=[...new Map(g.rows.flatMap(r=>r.evidence).map(e=>[JSON.stringify([e.path,e.blob,e.line,...(g.via==='declared-mobile-ci-typecheck'?[e.role]:[])]),{path:e.path,blob:e.blob,line:e.line,...(g.via==='declared-mobile-ci-typecheck'?{role:e.role}:{})}])).values()]
      .sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||a.blob.localeCompare(b.blob));
    rows.push({from:g.from.id,to:g.to.id,via:g.via,baseCount:g.rows.length,headCount:next.length,reduction:g.rows.length-next.length,changedEvidence,baseEvidence});
  }
  rows.sort((a,b)=>JSON.stringify([a.from,a.to,a.via]).localeCompare(JSON.stringify([b.from,b.to,b.via])));
  return {status:'comparable',reason:null,contracts:rows};
}

// Compare qualified unmatched-drop witness histories as source evidence, never as applied CHECK constraints.
// A row variant retains the drop's path and its ordered witness identities; line/ordinal shifts alone
// are not semantic losses. Preserve multiplicity when a name is dropped repeatedly.
function compareCheckDropEvidence(base,head,diffEntries) {
  const fail=reason=>({status:'incomparable',reason,lost:[],added:[]});
  const ident=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]*$/.test(s);
  const validSource=r=>r&&typeof r.sourceIdentity==='string'&&r.sourceIdentity.split('.').length===2&&r.sourceIdentity.split('.').every(ident)&&ident(r.constraintName);
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  const point=r=>[r.sourceIdentity,r.constraintName,r.path,r.blob,r.line,r.clauseIndex];
  const order=(a,b)=>a.statementOrdinal-b.statementOrdinal||a.clauseIndex-b.clauseIndex;
  const group=c=>{
    const f=c.sqlLineage?.foreignKeyLineage,l=f?.checkDropEvidence;
    if(!l)return {reason:'missing-check-drop-ledger'};
    if(f.databaseState!=='not-verified'||f.explicitOrderComparable!==true||l.status!=='source-witnesses-only')return {reason:'unavailable-check-drop-order'};
    if(l.scope!=='explicit-qualified-named-check-witnesses-only'||l.databaseState!=='not-verified'||l.complete!==false||
       !Array.isArray(l.rows)||!Array.isArray(f.unmatchedConstraintDrops)||l.rows.length!==f.unmatchedConstraintDrops.length)return {reason:'invalid-check-drop-ledger'};
    const blobs=new Map(),drops=new Map(),groups=new Map();
    const validPoint=r=>{
      if(!validSource(r)||typeof r.path!=='string'||!/^supabase\/migrations\/(?:\d{8}|\d{14})_[^/]+\.sql$/.test(r.path)||
         !SHA_RE.test(r.blob||'')||!positive(r.line)||!Number.isSafeInteger(r.clauseIndex)||r.clauseIndex<0)return false;
      if(blobs.has(r.path)&&blobs.get(r.path)!==r.blob)return false;
      blobs.set(r.path,r.blob);return true;
    };
    for(const d of f.unmatchedConstraintDrops){
      if(!validPoint(d)||d.kind!=='drop')return {reason:'invalid-unmatched-drop-point'};
      const key=JSON.stringify(point(d));drops.set(key,(drops.get(key)||0)+1);
    }
    const witnessKey=w=>[w.path,w.form,w.definitionDigest];
    for(const row of l.rows){
      if(!validPoint(row)||row.kind!=='drop'||!positive(row.statementOrdinal)||row.droppedConstraintType!=='not-verified'||
         !Array.isArray(row.priorCheckDeclarations)||!Array.isArray(row.subsequentCheckDeclarations))return {reason:'invalid-check-drop-row'};
      const key=JSON.stringify(point(row)),n=drops.get(key)||0;
      if(!n)return {reason:'unmatched-check-drop-row'};
      drops.set(key,n-1);
      const validWitness=(w,prior)=>validPoint(w)&&positive(w.statementOrdinal)&&w.sourceIdentity===row.sourceIdentity&&w.constraintName===row.constraintName&&
        w.declarationKind==='named-check'&&['create-table','alter-table'].includes(w.form)&&/^[a-f0-9]{64}$/.test(w.definitionDigest||'')&&
        (prior?order(w,row)<0:order(w,row)>0);
      const ordered=ws=>ws.every((w,i)=>!i||order(ws[i-1],w)<=0);
      if(!row.priorCheckDeclarations.every(w=>validWitness(w,true))||!row.subsequentCheckDeclarations.every(w=>validWitness(w,false))||
         !ordered(row.priorCheckDeclarations)||!ordered(row.subsequentCheckDeclarations))return {reason:'invalid-check-witness-order-or-identity'};
      const semantic=JSON.stringify([row.sourceIdentity,row.constraintName,row.path,row.priorCheckDeclarations.map(witnessKey),row.subsequentCheckDeclarations.map(witnessKey)]);
      if(!groups.has(semantic))groups.set(semantic,[]);
      groups.get(semantic).push(row);
    }
    if([...drops.values()].some(n=>n!==0))return {reason:'unrepresented-unmatched-drop'};
    return {groups};
  };
  const b=group(base),h=group(head);if(b.reason||h.reason)return fail(b.reason?'base:'+b.reason:'head:'+h.reason);
  const diff=new Set(diffEntries.map(x=>x.path)),lost=[],added=[];
  const compact=r=>({path:r.path,blob:r.blob,line:r.line,clauseIndex:r.clauseIndex,statementOrdinal:r.statementOrdinal,
    ...(r.definitionDigest?{form:r.form,definitionDigest:r.definitionDigest}:{})});
  const emit=(from,to,out,side)=>{
    for(const [key,rows] of from.groups){
      const other=to.groups.get(key)||[];
      if(rows.length<=other.length)continue;
      const sample=rows[0],paths=[...new Set(rows.flatMap(r=>[r.path,...r.priorCheckDeclarations.map(w=>w.path),...r.subsequentCheckDeclarations.map(w=>w.path)]))];
      out.push({subject:sample.sourceIdentity+'#'+sample.constraintName,dropPath:sample.path,
        baseCount:side==='base'?rows.length:other.length,headCount:side==='head'?rows.length:other.length,count:rows.length-other.length,
        droppedConstraintType:'not-verified',changedEvidence:paths.filter(p=>diff.has(p)).sort(),
        evidence:rows.map(r=>({drop:compact(r),prior:r.priorCheckDeclarations.map(compact),subsequent:r.subsequentCheckDeclarations.map(compact)}))});
    }
    out.sort((a,b)=>a.subject.localeCompare(b.subject)||a.dropPath.localeCompare(b.dropPath)||JSON.stringify(a.evidence).localeCompare(JSON.stringify(b.evidence)));
  };
  // Global SQL ledger; do not silently exclude unclassified tables or evidence changes with no changed SQL file.
  emit(b,h,lost,'base');emit(h,b,added,'head');
  return {status:'comparable',reason:null,lost,added};
}

// Compare source declarations and separate VALIDATE operations, not live constraints.
// Predicate and flags are independent source witnesses; keep multiplicity and unnamed columns.
function compareCheckInventory(base,head,diffEntries){
  const fail=reason=>({status:'incomparable',reason,lost:[],added:[],orderChanges:[]});
  const ident=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]*$/.test(s);
  const nat=n=>Number.isSafeInteger(n)&&n>=0,positive=n=>nat(n)&&n>0;
  const order=(a,b)=>a.statementOrdinal-b.statementOrdinal||a.clauseIndex-b.clauseIndex||(a.checkIndex??0)-(b.checkIndex??0);
  const group=c=>{
    const inv=c.sqlLineage?.checkInventory;
    if(!inv)return {reason:'missing-check-inventory'};
    if(inv.scope!=='explicit-active-migration-check-declarations-and-validate-operations-only'||inv.databaseState!=='not-verified'||
      inv.coverageComplete!==false||!Array.isArray(inv.rows)||!Array.isArray(inv.issues))return {reason:'invalid-check-inventory'};
    if(inv.status!=='source-witnesses-only'||inv.issues.length)return {reason:'partial-check-inventory'};
    const variants=new Map(),namedHistory=new Map(),points=new Set(),blobs=new Map(),statements=new Map();
    const seen=(m,k,r)=>{if(!m.has(k))m.set(k,[]);m.get(k).push(r);};
    let prior=null;
    for(const r of inv.rows){
      if(!r||!ident(r.table)||!(r.schema===null||ident(r.schema))||r.sourceIdentity!==(r.schema===null?null:r.schema+'.'+r.table)||
        !(r.constraintName===null||ident(r.constraintName))||typeof r.path!=='string'||!/^supabase\/migrations\/(?:\d{8}|\d{14})_[^/]+\.sql$/.test(r.path)||
        !SHA_RE.test(r.blob||'')||!positive(r.line)||!positive(r.statementOrdinal)||!nat(r.clauseIndex))return {reason:'invalid-check-source-point'};
      if(blobs.has(r.path)&&blobs.get(r.path)!==r.blob)return {reason:'conflicting-check-blob'};
      blobs.set(r.path,r.blob);
      const sqlStatement=r.statementOrdinal;
      if(statements.has(sqlStatement)&&statements.get(sqlStatement)!==r.path)return {reason:'conflicting-check-statement'};
      statements.set(sqlStatement,r.path);
      let key;
      if(r.kind==='check-declaration'){
        if(!(r.column===null||ident(r.column))||!['create-table','alter-table'].includes(r.form)||!nat(r.checkIndex)||
          typeof r.notValid!=='boolean'||typeof r.noInherit!=='boolean'||!/^[a-f0-9]{64}$/.test(r.predicateDigest||'')||
          (r.notValid&&(r.form!=='alter-table'||r.column!==null)))return {reason:'invalid-check-declaration'};
        key=[r.kind,r.path,r.schema,r.table,r.constraintName,r.column,r.form,r.predicateDigest,r.notValid,r.noInherit];
      }else if(r.kind==='validate-constraint'){
        if(!ident(r.constraintName)||r.constraintType!=='not-verified'||r.checkIndex!==undefined)return {reason:'invalid-validate-operation'};
        key=[r.kind,r.path,r.schema,r.table,r.constraintName,r.constraintType];
      }else return {reason:'unknown-check-inventory-row'};
      const point=JSON.stringify([r.statementOrdinal,r.clauseIndex,r.checkIndex??0]);
      if(points.has(point)||prior&&order(prior,r)>=0)return {reason:'invalid-check-inventory-order'};
      points.add(point);prior=r;
      const variant=JSON.stringify(key);seen(variants,variant,r);
      if(r.constraintName!==null){
        // No cross-file identity inference for unqualified names.
        const identity=JSON.stringify([r.schema,r.table,r.constraintName,r.schema===null?r.path:null]);
        seen(namedHistory,identity,{variant,row:r});
      }
    }
    return {variants,namedHistory};
  };
  const b=group(base),h=group(head);if(b.reason||h.reason)return fail(b.reason?'base:'+b.reason:'head:'+h.reason);
  const changed=new Set(diffEntries.map(x=>x.path)),lost=[],added=[],orderChanges=[];
  const compact=r=>({path:r.path,blob:r.blob,line:r.line,statementOrdinal:r.statementOrdinal,clauseIndex:r.clauseIndex,
    ...(r.kind==='check-declaration'?{checkIndex:r.checkIndex,form:r.form,column:r.column,predicateDigest:r.predicateDigest,notValid:r.notValid,noInherit:r.noInherit}:{constraintType:r.constraintType}),kind:r.kind});
  const emit=(from,to,out,side)=>{
    for(const [key,rows] of from.variants){
      const other=to.variants.get(key)||[];if(rows.length<=other.length)continue;
      const r=rows[0];out.push({kind:r.kind,schema:r.schema,table:r.table,constraintName:r.constraintName,path:r.path,
        baseCount:side==='base'?rows.length:other.length,headCount:side==='head'?rows.length:other.length,count:rows.length-other.length,
        changedEvidence:changed.has(r.path)?[r.path]:[],evidence:rows.map(compact)});
    }
  };
  emit(b,h,lost,'base');emit(h,b,added,'head');
  for(const [id,rows] of b.namedHistory){
    const next=h.namedHistory.get(id)||[],before=rows.map(x=>x.variant),after=next.map(x=>x.variant);
    if(before.length!==after.length||JSON.stringify([...before].sort())!==JSON.stringify([...after].sort())||JSON.stringify(before)===JSON.stringify(after))continue;
    const r=rows[0].row,paths=[...new Set([...rows,...next].map(x=>x.row.path))];
    orderChanges.push({schema:r.schema,table:r.table,constraintName:r.constraintName,changedEvidence:paths.filter(p=>changed.has(p)).sort(),
      baseEvidence:rows.map(x=>compact(x.row)),headEvidence:next.map(x=>compact(x.row))});
  }
  return {status:'comparable',reason:null,lost,added,orderChanges};
}

// Compare same-statement and bounded nearby source evidence independently of CHECK declarations.
// A reference is not proof of a live column or a validated constraint.
function compareCheckPredicateColumns(base,head,diffEntries){
  const fail=reason=>({status:'incomparable',reason,lost:[],added:[]});
  const ident=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]*$/.test(s);
  const nat=n=>Number.isSafeInteger(n)&&n>=0,positive=n=>nat(n)&&n>0;
  const point=r=>JSON.stringify([r.statementOrdinal,r.clauseIndex,r.checkIndex]);
  const group=c=>{
    const inv=c.sqlLineage?.checkInventory,ledger=inv?.predicateColumnEvidence;
    if(!ledger)return {reason:'missing-predicate-column-ledger'};
    const supportsReviewedHistory=ledger.scope===REVIEWED_CHECK_SCOPE;
    const supportsNearby=supportsReviewedHistory||ledger.scope==='same-create-conditional-add-or-nearby-source-only-v4';
    const supportsUnqualifiedLocal=supportsNearby||ledger.scope==='same-create-or-conditional-add-column-source-only-v3';
    const supportsConditionalAdd=supportsUnqualifiedLocal||ledger.scope==='qualified-same-create-or-conditional-add-column-source-only-v2';
    if((!supportsConditionalAdd&&ledger.scope!=='qualified-same-create-statement-source-only')||ledger.databaseState!=='not-verified'||
      ledger.coverageComplete!==false||!Array.isArray(ledger.rows))return {reason:'invalid-predicate-column-ledger'};
    if(ledger.status!=='source-witnesses-only'||inv.status!=='source-witnesses-only')return {reason:'partial-predicate-column-ledger'};
    // Reuse the parent validator, including its qualified identities, exact source points and order.
    if(compareCheckInventory(c,c,[]).status!=='comparable')return {reason:'invalid-parent-check-inventory'};
    const parents=inv.rows.filter(r=>r.kind==='check-declaration');
    if(ledger.rows.length!==parents.length)return {reason:'predicate-column-row-count'};
    const variants=new Map();let reviewedRows=0,reviewedRefs=0;
    for(const [i,r] of ledger.rows.entries()){
      const d=parents[i];
      if(!r||point(r)!==point(d)||['path','blob','line','schema','table','sourceIdentity','predicateDigest'].some(k=>r[k]!==d[k])||
        !Array.isArray(r.references))return {reason:'predicate-column-parent-mismatch'};
      const nearby=r.status==='nearby-conditional-add-source-witnesses';
      let historicalFingerprint=null;
      if(Object.hasOwn(r,'historicalSourceCandidates')){
        if(!supportsReviewedHistory||r.status!=='unresolved'||d.form!=='alter-table'||d.column!==null||!d.sourceIdentity||!d.constraintName||
          !(historicalFingerprint=reviewedCheckCandidateFingerprint(r.historicalSourceCandidates,d,c.sqlLineage)))return {reason:'invalid-reviewed-historical-candidates'};
        reviewedRows++;reviewedRefs+=r.historicalSourceCandidates.references.length;
      }
      if(!nearby&&Object.hasOwn(r,'nearbyDeclaration'))return {reason:'unexpected-nearby-declaration'};
      if(r.status==='unresolved'){
        if(typeof r.reason!=='string'||!r.reason||r.references.length||
          (d.form==='alter-table'&&r.reason!=='alter-history-not-proven')||
          (d.form==='create-table'&&d.schema===null&&r.reason!=='unqualified-table'))return {reason:'invalid-unresolved-predicate-columns'};
      }else if(r.status==='same-create-source-witnesses'||r.status==='same-conditional-add-column-source-witness'||r.status==='unqualified-same-create-local-source-witness'||nearby){
        const sameAdd=r.status==='same-conditional-add-column-source-witness',localOnly=r.status==='unqualified-same-create-local-source-witness';
        if(r.reason!==null||(localOnly?
          (!supportsUnqualifiedLocal||d.schema!==null||d.sourceIdentity!==null||d.form!=='create-table'||!d.column||r.references.length!==1):
          (d.schema===null||(sameAdd?
          (!supportsConditionalAdd||d.form!=='alter-table'||!d.column||r.references.length!==1):
          nearby?(!supportsNearby||d.form!=='alter-table'||d.column!==null||!d.constraintName||!r.references.length):d.form!=='create-table'))))return {reason:'invalid-resolved-predicate-columns'};
        const declaration=r.nearbyDeclaration,drop=declaration?.interveningNamedDrop;
        if(nearby){
          const validPoint=p=>p&&p.path===r.path&&p.blob===r.blob&&p.sourceIdentity===r.sourceIdentity&&
            positive(p.line)&&p.line<=r.line&&positive(p.statementOrdinal);
          if(!validPoint(declaration)||declaration.historicalBinding!=='not-verified'||
            !Object.hasOwn(declaration,'interveningNamedDrop')||
            declaration.statementOrdinal!==r.statementOrdinal-(drop===null?1:2)||
            (drop!==null&&(!validPoint(drop)||drop.statementOrdinal!==r.statementOrdinal-1||
              drop.line<declaration.line||drop.constraintName!==d.constraintName)))
            return {reason:'invalid-nearby-declaration'};
        }
        const names=new Set(),clauses=new Set();
        for(const ref of r.references){
          if(!ref||!ident(ref.column)||names.has(ref.column)||clauses.has(ref.declarationClauseIndex)||
            !positive(ref.declarationLine)||!nat(ref.declarationClauseIndex)||!/^[a-f0-9]{64}$/.test(ref.definitionDigest||'')||
            typeof ref.conditional!=='boolean'||((sameAdd||localOnly)&&(ref.column!==d.column||ref.declarationClauseIndex!==d.clauseIndex||!ref.conditional||ref.declarationLine>r.line))||!Array.isArray(ref.referenceLines)||!ref.referenceLines.length||
            ref.referenceLines.some((line,j)=>!positive(line)||line<r.line||(j>0&&line<=ref.referenceLines[j-1])))
            return {reason:'invalid-predicate-column-reference'};
          if(nearby){
            const cols=c.sqlLineage?.columnLineage;
            const matches=Array.isArray(cols?.columns)?cols.columns.filter(x=>x&&x.identity===r.sourceIdentity+'.'+ref.column&&
              x.tableIdentity===r.sourceIdentity&&x.column===ref.column):[];
            const history=matches?.length===1?matches[0].history:null;
            if(!ref.conditional||ref.declarationLine<declaration.line||ref.declarationLine>(drop?.line??r.line)||
              !Array.isArray(history)||!history.some(e=>e&&e.path===r.path&&e.blob===r.blob&&e.origin==='standard-migration'&&
                e.tableIdentity===r.sourceIdentity&&e.column===ref.column&&e.kind==='declare'&&e.form==='add-column'&&
                e.conditional===true&&e.line===ref.declarationLine&&e.clauseIndex===ref.declarationClauseIndex&&e.definitionDigest===ref.definitionDigest))
              return {reason:'invalid-nearby-column-reference'};
          }
          names.add(ref.column);clauses.add(ref.declarationClauseIndex);
        }
      }else return {reason:'unknown-predicate-column-status'};
      // Source points can move when unrelated SQL is inserted. Keep semantic witnesses,
      // occurrence multiplicity and the relative lines within the unchanged predicate.
      const refs=r.references.map(x=>[x.column,x.definitionDigest,x.conditional,x.referenceLines.map(line=>line-r.line)])
        .sort((a,b)=>a[0].localeCompare(b[0]));
      const key=JSON.stringify([d.path,d.schema,d.table,d.constraintName,d.column,d.form,d.predicateDigest,d.notValid,d.noInherit,r.status,r.reason,refs,...(nearby?[!!r.nearbyDeclaration.interveningNamedDrop]:[]),...(historicalFingerprint?[historicalFingerprint]:[])]);
      if(!variants.has(key))variants.set(key,[]);
      variants.get(key).push({...r,constraintName:d.constraintName,column:d.column,form:d.form,notValid:d.notValid,noInherit:d.noInherit});
    }
    if(supportsReviewedHistory&&(ledger.reviewedHistoricalCandidates!==reviewedRows||ledger.reviewedHistoricalReferences!==reviewedRefs))return {reason:'invalid-reviewed-historical-counts'};
    return {variants};
  };
  const b=group(base),h=group(head);if(b.reason||h.reason)return fail(b.reason?'base:'+b.reason:'head:'+h.reason);
  const changed=new Set(diffEntries.map(x=>x.path)),lost=[],added=[];
  const emit=(from,to,out,side)=>{
    for(const [key,rows] of from.variants){
      const other=to.variants.get(key)||[];if(rows.length<=other.length)continue;
      const r=rows[0];out.push({schema:r.schema,table:r.table,constraintName:r.constraintName,path:r.path,status:r.status,reason:r.reason,
        baseCount:side==='base'?rows.length:other.length,headCount:side==='head'?rows.length:other.length,count:rows.length-other.length,
        changedEvidence:[...new Set([r.path,...(r.historicalSourceCandidates?.references??[]).flatMap(x=>[x.source.path,...x.shapeHistory.map(y=>y.path),...x.opaqueFences.map(y=>y.path)])])].filter(p=>changed.has(p)).sort(),evidence:rows});
    }
  };
  emit(b,h,lost,'base');emit(h,b,added,'head');
  return {status:'comparable',reason:null,lost,added};
}

// Compare explicit SQL declarations and linked graph evidence separately; never verify applied database state.
function compareSqlDeclarationEvidence(base,head,diffEntries,targetModule=null) {
  const checks=compareCheckDropEvidence(base,head,diffEntries),checkInventory=compareCheckInventory(base,head,diffEntries),predicateColumns=compareCheckPredicateColumns(base,head,diffEntries);
  const fail=reason=>({status:'incomparable',reason,declarations:[],graphLinks:[],checks,checkInventory,predicateColumns});
  const validEv=e=>e&&typeof e.path==='string'&&SHA_RE.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0;
  const compact=e=>({path:e.path,blob:e.blob,line:e.line,...(typeof e.role==='string'?{role:e.role}:{})});
  const qname=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(s);
  const cols=a=>Array.isArray(a)&&a.length>0&&a.every(x=>typeof x==='string'&&/^[a-z_][a-z0-9_]*$/.test(x))&&new Set(a).size===a.length;
  const stable=o=>Object.fromEntries(Object.entries(o||{}).sort(([a],[b])=>a.localeCompare(b)));
  const triggerKey=d=>{
    if(!qname(d.tableIdentity)||typeof d.identity!=='string'||!d.identity.startsWith(d.tableIdentity+'#')||
       typeof d.routineIdentity!=='string'||!qname(d.routineIdentity.replace(/\(\)$/,''))||!d.routineIdentity.endsWith('()')||
       !['before','after','instead of'].includes(d.timing)||!['row','statement'].includes(d.level)||typeof d.conditionPresent!=='boolean'||
       !Array.isArray(d.events)||!d.events.length||d.events.some(x=>!['insert','update','delete','truncate'].includes(x.event)||!Array.isArray(x.columns)||(x.columns.length&&!cols(x.columns))))return null;
    return ['trigger',d.identity,d.tableIdentity,d.routineIdentity,d.timing,d.level,d.conditionPresent,
      d.events.map(e=>({event:e.event,columns:[...e.columns].sort()})).sort((a,b)=>a.event.localeCompare(b.event))];
  };
  const fkKey=d=>{
    if(!qname(d.sourceIdentity)||!qname(d.targetIdentity)||!cols(d.sourceColumns)||!cols(d.targetColumns)||d.sourceColumns.length!==d.targetColumns.length||
      !(d.constraintName===null||typeof d.constraintName==='string'&&/^[a-z_][a-z0-9_]*$/.test(d.constraintName))||
      !d.actions||typeof d.actions!=='object'||Array.isArray(d.actions))return null;
    return ['fk',d.sourceIdentity,d.targetIdentity,d.constraintName,d.sourceColumns,d.targetColumns,stable(d.actions)];
  };
  const group=c=>{
    const idx=new Map(c.entries.map(e=>[e.id,e])),tr=c.sqlLineage?.triggerLineage,fk=c.sqlLineage?.foreignKeyLineage;
    if(!tr||!fk||tr.databaseState!=='not-verified'||fk.databaseState!=='not-verified'||!tr.explicitOrderComparable||!fk.explicitOrderComparable||
      !Array.isArray(tr.triggers)||!Array.isArray(fk.named)||!Array.isArray(fk.declarations))return null;
    const groups={declarations:new Map(),graphLinks:new Map()};
    const add=(dest,key,row)=>{
      if(!key||!row.evidence.length||row.evidence.some(e=>!validEv(e)))return false;
      const k=JSON.stringify(key);if(!dest.has(k))dest.set(k,[]);dest.get(k).push(row);return true;
    };
    const scopeIds=(from,to)=>[idx.get(from),idx.get(to)].filter(Boolean);
    for(const g of tr.triggers){
      const d=g.latestExplicitDeclaration;if(!d)continue;
      const ids=scopeIds('table:'+d.tableIdentity?.split('.')[1],'rpc:'+d.routineIdentity?.split('.')[1]?.replace(/\(\)$/,''));
      if(!add(groups.declarations,triggerKey(d),{subject:d.identity,target:d.routineIdentity,kind:'trigger',ids,evidence:[compact(d)]}))return null;
    }
    const fkRows=[...fk.named.flatMap(x=>x.latestExplicitDeclaration?[x.latestExplicitDeclaration]:[]),...fk.declarations.filter(x=>x.constraintName===null)];
    for(const d of fkRows){
      const ids=scopeIds('table:'+d.sourceIdentity?.split('.')[1],'table:'+d.targetIdentity?.split('.')[1]);
      if(!add(groups.declarations,fkKey(d),{subject:d.sourceIdentity+(d.constraintName?'#'+d.constraintName:''),target:d.targetIdentity,kind:'fk',ids,evidence:[compact(d)]}))return null;
    }
    for(const r of c.relations.filter(r=>['R17 sql-trigger','R18 sql-fk'].includes(r.rule))){
      const ids=scopeIds(r.from,r.to);if(ids.length!==2||!Array.isArray(r.evidence))return null;
      const key=r.rule==='R17 sql-trigger'?triggerKey({...r,identity:r.triggerIdentity}):fkKey(r);
      if(!key||!['mapped','partial'].includes(r.status))return null;
      if(!add(groups.graphLinks,[...key,r.status],{subject:r.from,target:r.to,kind:r.rule==='R17 sql-trigger'?'trigger':'fk',ids,evidence:r.evidence.map(compact)}))return null;
    }
    return groups;
  };
  const b=group(base),h=group(head);if(!b||!h)return fail('invalid-or-unavailable-sql-declaration-evidence');
  const diff=new Set(diffEntries.map(x=>x.path)),result={status:'comparable',reason:null,declarations:[],graphLinks:[],checks,checkInventory,predicateColumns};
  for(const kind of ['declarations','graphLinks']){
    for(const [key,rows] of b[kind]){
      const row=rows[0];if(targetModule&&!row.ids.some(e=>isInModuleScope(e,targetModule)))continue;
      const changes=[...new Set(rows.flatMap(r=>[...r.ids.map(e=>e.path),...r.evidence.map(e=>e.path)]))].filter(p=>diff.has(p)).sort();
      if(!changes.length)continue;
      const next=h[kind].get(key)||[];if(next.length>=rows.length)continue;
      const baseEvidence=[...new Map(rows.flatMap(r=>r.evidence).map(e=>[JSON.stringify(e),e])).values()].sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line);
      result[kind].push({kind:row.kind,subject:row.subject,target:row.target,baseCount:rows.length,headCount:next.length,reduction:rows.length-next.length,changedEvidence:changes,baseEvidence});
    }
    result[kind].sort((a,b)=>a.subject.localeCompare(b.subject)||a.target.localeCompare(b.target)||a.baseEvidence[0].line-b.baseEvidence[0].line);
  }
  return result;
}

// Column evidence is scoped to the proven direct-admin client ledger; no query values or applied DB claims.
function readColumnLedger(catalog) {
  const x=catalog.columnLinkLedger,u=catalog.columnUseLedger;
  if(!x&&!u)return null;
  const validPoint=e=>e&&typeof e.path==='string'&&SHA_RE.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0;
  if(!x||!u||x.coverageComplete!==false||x.databaseState!=='not-verified'||u.coverageComplete!==false||
    !Array.isArray(x.links)||x.referenceCount!==x.links.length||!Array.isArray(u.observations)||u.observationCount!==u.observations.length)return {invalid:true};
  const linkStatuses=new Set(['unique-migration-declaration','bootstrap-only-declaration','unresolved']);
  const ident=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]*$/.test(s);
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  const validOrigin=r=>r.origin==='direct-factory'?[r.clientBindingLine,r.factoryImportLine].every(positive):
    r.origin==='literal-tuple-map'?[r.clientBindingLine,r.factoryImportLine,r.tupleEvidence?.mapLine,r.tupleEvidence?.definitionLine,r.tupleEvidence?.rowLine].every(positive)&&
      Number.isSafeInteger(r.tupleEvidence?.tupleIndex)&&r.tupleEvidence.tupleIndex>=0:
    r.origin==='proven-object-parameter-call'&&r.propertyKey==='db'?
      [r.parameterLine,r.functionLine,r.destructureLine].every(positive)&&Array.isArray(r.callEvidence)&&r.callEvidence.length>0&&
        r.callEvidence.every(e=>validPoint(e)&&Number.isSafeInteger(e.argumentIndex)&&e.argumentIndex>=0&&e.objectProvider?.propertyKey==='db'&&
          typeof e.objectProvider.path==='string'&&SHA_RE.test(e.objectProvider.blob||'')&&
          [e.objectProvider.functionLine,e.objectProvider.returnLine,e.objectProvider.clientBindingLine,e.objectProvider.factoryImportLine,e.objectProvider.providerCallLine,e.objectProvider.objectBindingLine].every(positive)&&
          (e.objectProvider.providerImportLine===undefined||positive(e.objectProvider.providerImportLine))):
    r.origin==='proven-parameter-call'&&[r.parameterLine,r.functionLine].every(positive)&&Array.isArray(r.callEvidence)&&r.callEvidence.length>0&&
      r.callEvidence.every(e=>validPoint(e)&&Number.isSafeInteger(e.argumentIndex)&&e.argumentIndex>=0&&[e.clientBindingLine,e.factoryImportLine].every(positive)&&
        (e.calleeImportLine===undefined||positive(e.calleeImportLine))&&
        (e.forwarding===undefined||Array.isArray(e.forwarding)&&e.forwarding.length===1&&e.forwarding.every(f=>validPoint(f)&&
          Number.isSafeInteger(f.argumentIndex)&&f.argumentIndex>=0&&[f.parameterLine,f.functionLine].every(positive)&&
          (f.calleeImportLine===undefined||positive(f.calleeImportLine)))));
  for(const r of x.links){
    if(!validPoint(r)||![r.fromLine,r.tableLiteralLine].every(positive)||!validOrigin(r)||
      r.columnLiteralLine!==undefined&&(!Number.isSafeInteger(r.columnLiteralLine)||r.columnLiteralLine<1)||!['admin','ssr'].includes(r.clientKind)||!ident(r.table)||!ident(r.column)||
        !ident(r.operation)||!linkStatuses.has(r.status))return {invalid:true};
    if(r.candidateEvidence!==undefined){
      if(r.status!=='unresolved'||!Array.isArray(r.candidateEvidence)||!r.candidateEvidence.length||
        r.candidateEvidence.some(e=>!validPoint(e)||!Number.isSafeInteger(e.clauseIndex)||e.clauseIndex<0||e.definitionDigest!==undefined&&!/^[a-f0-9]{64}$/.test(e.definitionDigest)||e.conditional!==undefined&&typeof e.conditional!=='boolean'||
          !['create-table','add-column','rename-column'].includes(e.form)||
          !['standard-migration','empty-db-bootstrap','git-only-bootstrap'].includes(e.origin)||
          (e.origin==='standard-migration'?!/^supabase\/migrations\/(?:\d{8}|\d{14})_[^/]+\.sql$/.test(e.path):
            e.origin==='git-only-bootstrap'?!/^supabase\/bootstrap\/git-only-sql\/[^/]+\.sql$/.test(e.path):
              !/^supabase\/bootstrap\/[^/]+\.sql$/.test(e.path))||
          (e.qualification==='unqualified'?e.tableIdentity!==r.table||e.origin!=='standard-migration':
            e.qualification!=='qualified'||!(/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(e.tableIdentity||''))||e.tableIdentity.split('.')[1]!==r.table))||
        new Set(r.candidateEvidence.map(e=>JSON.stringify([e.path,e.blob,e.line,e.clauseIndex,e.tableIdentity]))).size!==r.candidateEvidence.length)return {invalid:true};
    }
    if(r.shapeEvidence!==undefined){
      const shape=r.shapeEvidence,ws=shape?.witnesses;
      if(r.status==='unresolved'||!shape||shape.scope!=='explicit-column-shape-ddl'||shape.databaseState!=='not-verified'||
        !/^[a-f0-9]{64}$/.test(shape.signature||'')||!Array.isArray(ws)||!ws.length||ws[0]?.kind!=='declare'||
        ws.some((e,i)=>!validPoint(e)||!/^[a-f0-9]{64}$/.test(e.definitionDigest||'')||e.conditional!==undefined&&typeof e.conditional!=='boolean'||
          !['standard-migration','empty-db-bootstrap','git-only-bootstrap'].includes(e.origin)||
          (i===0?!['create-table','add-column'].includes(e.form):e.kind!=='shape-mutation'||e.form!=='alter-column'||
            !['set-default','drop-default','set-not-null','drop-not-null','change-type'].includes(e.action)))||
        ws[0].path!==r.definition?.path||ws[0].blob!==r.definition?.blob||ws[0].line!==r.definition?.line||ws[0].origin!==r.definition?.origin||
        createHash('sha256').update(JSON.stringify(ws.map(e=>[e.kind,e.form,e.origin,e.conditional??null,e.action??null,e.definitionDigest])),'utf8').digest('hex')!==shape.signature)return {invalid:true};
    }
    if(r.status==='unresolved'){if(typeof r.reason!=='string'||r.definition)return {invalid:true};}
    else if(!validPoint(r.definition)||!/^public\.[a-z_][a-z0-9_]*$/.test(r.tableIdentity||'')||
      r.status==='unique-migration-declaration'&&r.definition.origin!=='standard-migration'||
      r.status==='bootstrap-only-declaration'&&!['git-only-bootstrap','empty-db-bootstrap'].includes(r.definition.origin))return {invalid:true};
  }
  if(x.shapeEvidenceCount!==undefined&&(typeof x.shapeOrderComparable!=='boolean'||x.shapeEvidenceCount!==x.links.filter(r=>r.shapeEvidence).length))return {invalid:true};
  const kinds=['admin','ssr'],resolution=u.factoryResolutionByKind;
  const validFactory=kind=>{
    const f=u.factoryEvidenceByKind?.[kind],path=kind==='admin'?'lib/supabase-admin.ts':kind==='ssr'?'lib/supabase/server.ts':null;
    return path&&f?.path===path&&SHA_RE.test(f.blob||'')&&[f.importLine,f.returnLine].every(n=>Number.isSafeInteger(n)&&n>0);
  };
  if(resolution===undefined){
    if(u.status==='factory-unverified'&&u.withheldCount>0)return {invalid:true};
    if(x.links.length&&(u.status!=='static-factory-proof'||x.links.some(r=>!validFactory(r.clientKind))))return {invalid:true};
  }else{
    if(!resolution||typeof resolution!=='object'||Array.isArray(resolution)||
      Object.keys(resolution).sort().join(',')!=='admin,ssr'||
      Object.keys(u.factoryEvidenceByKind||{}).some(k=>!kinds.includes(k))||
      !Number.isSafeInteger(u.withheldCount)||u.withheldCount<0)return {invalid:true};
    let verified=0,withheld=0;
    for(const kind of kinds){
      const f=resolution[kind],expected=kind==='admin'?'lib/supabase-admin.ts':'lib/supabase/server.ts',stem=expected.slice(0,-3),
        exts=['.ts','.tsx','.js','.jsx','.mjs','.mts','.cts','.cjs','.d.ts'],
        allowed=new Set([stem,...exts.map(e=>stem+e),...exts.map(e=>stem+'/index'+e),stem+'/package.json']);
      if(!f||f.path!==expected||!Array.isArray(f.candidates)||!Number.isSafeInteger(f.withheldDirectCount)||f.withheldDirectCount<0||
        f.candidates.some(e=>!e||!allowed.has(e.path)||!SHA_RE.test(e.blob||'')||
          !(e.type==='blob'&&['100644','100755','120000'].includes(e.mode)||e.type==='commit'&&e.mode==='160000'))||
        new Set(f.candidates.map(e=>e.path)).size!==f.candidates.length)return {invalid:true};
      const proof=u.factoryEvidenceByKind?.[kind],exact=f.candidates.length===1&&f.candidates[0].path===expected&&f.candidates[0].type==='blob'&&['100644','100755'].includes(f.candidates[0].mode);
      if(f.status==='verified'){
        if(!exact||!validFactory(kind)||proof.blob!==f.candidates[0].blob||f.withheldDirectCount!==0)return {invalid:true};
        verified++;
      }else if(f.status==='ambiguous'){
        if(f.candidates.length<2||proof!==undefined)return {invalid:true};
      }else if(f.status==='unproven'){
        if(f.candidates.length>1||proof!==undefined)return {invalid:true};
      }else return {invalid:true};
      withheld+=f.withheldDirectCount;
    }
    const expectedStatus=verified===2?'static-factory-proof':verified===1?'partial-factory-proof':'factory-unverified';
    if(u.status!==expectedStatus||withheld!==u.withheldCount||x.links.some(r=>!validFactory(r.clientKind)))return {invalid:true};
  }
  const key=(r,col)=>JSON.stringify([r.path,r.blob,r.line,r.fromLine,r.table,r.operation,r.clientKind,r.origin,r.tupleEvidence?.tupleIndex??null,col]);
  const counts=new Map();
  for(const o of u.observations){
    if(!validPoint(o)||!validOrigin(o)||!ident(o.table)||!ident(o.operation)||!validFactory(o.clientKind)||!['literal-columns','diagnostic-only'].includes(o.status))return {invalid:true};
    if(o.status==='diagnostic-only')continue;
    if(!Array.isArray(o.columns)||!o.columns.length||o.columns.some(c=>!ident(c)))return {invalid:true};
    for(const c of o.columns){const k=key(o,c);counts.set(k,(counts.get(k)||0)+1);}
  }
  for(const r of x.links){const k=key(r,r.column),n=counts.get(k)||0;if(!n)return {invalid:true};if(n===1)counts.delete(k);else counts.set(k,n-1);}
  if(counts.size)return {invalid:true};
  return {links:x.links,observations:u.observations,shapeOrderComparable:x.shapeOrderComparable,factoryResolutionByKind:resolution,factoryEvidenceByKind:u.factoryEvidenceByKind};
}
function scopedColumn(catalog,row,module){
  if(!module)return true;
  return catalog.entries.some(e=>(e.path===row.path||e.id==='table:'+row.table||(row.callEvidence||[]).some(c=>c.path===e.path||c.objectProvider?.path===e.path||(c.forwarding||[]).some(f=>f.path===e.path)))&&isInModuleScope(e,module));
}
function compactColumnRef(r){
  return {column:r.column,status:r.status,...(r.reason?{reason:r.reason}:{}),...(r.tableIdentity?{tableIdentity:r.tableIdentity}:{}),
    ...(r.definition?{definition:r.definition}:{}),...(r.candidateEvidence?{candidateEvidence:r.candidateEvidence}:{}),...(r.shapeEvidence?{shapeEvidence:r.shapeEvidence}:{})};
}
function factoryPaths(read,kind){
  const resolved=read.factoryResolutionByKind?.[kind];
  return resolved?[resolved.path,...resolved.candidates.map(e=>e.path)]:read.factoryEvidenceByKind?.[kind]?[read.factoryEvidenceByKind[kind].path]:[];
}
function relevantColumnEvidence(catalog,diffByPath,targetModule){
  const read=readColumnLedger(catalog);if(!read)return null;
  if(read.invalid)return {status:'invalid-evidence',referenceCount:0,standardCount:0,bootstrapCount:0,unresolvedCount:0,diagnosticCount:0,rows:[]};
  const affected=r=>(factoryPaths(read,r.clientKind).some(p=>diffByPath.has(p))||diffByPath.has(r.path)||r.definition&&diffByPath.has(r.definition.path)||(r.candidateEvidence||[]).some(e=>diffByPath.has(e.path))||(r.shapeEvidence?.witnesses||[]).some(e=>diffByPath.has(e.path))||(r.callEvidence||[]).some(c=>diffByPath.has(c.path)||c.objectProvider&&diffByPath.has(c.objectProvider.path)||(c.forwarding||[]).some(f=>diffByPath.has(f.path))))&&scopedColumn(catalog,r,targetModule);
  const links=read.links.filter(affected),diagnostics=read.observations.filter(r=>r.status==='diagnostic-only'&&affected(r));
  if(!links.length&&!diagnostics.length)return null;
  const groups=new Map();
  for(const r of links){
    const key=JSON.stringify([r.path,r.blob,r.line,r.fromLine,r.table,r.operation,r.clientKind,r.origin,r.tupleEvidence?.tupleIndex??null]);
    if(!groups.has(key))groups.set(key,{path:r.path,blob:r.blob,line:r.line,fromLine:r.fromLine,table:r.table,operation:r.operation,clientKind:r.clientKind,origin:r.origin,
      tableLiteralLine:r.tableLiteralLine,...(['proven-parameter-call','proven-object-parameter-call'].includes(r.origin)?{parameterLine:r.parameterLine,functionLine:r.functionLine,...(r.propertyKey?{propertyKey:r.propertyKey,destructureLine:r.destructureLine}:{}),callEvidence:r.callEvidence}:{clientBindingLine:r.clientBindingLine,factoryImportLine:r.factoryImportLine}),...(r.columnLiteralLine?{columnLiteralLine:r.columnLiteralLine}:{}),...(r.tupleEvidence?{tupleEvidence:r.tupleEvidence}:{}),columns:[]});
    groups.get(key).columns.push(compactColumnRef(r));
  }
  const rows=[...groups.values()].sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line);
  return {status:'static-candidates-only',referenceCount:links.length,standardCount:links.filter(r=>r.status==='unique-migration-declaration').length,
    bootstrapCount:links.filter(r=>r.status==='bootstrap-only-declaration').length,unresolvedCount:links.filter(r=>r.status==='unresolved').length,
    diagnosticCount:diagnostics.length,rows};
}
function compareColumnEvidence(base,head,diffEntries,targetModule=null) {
  const b=readColumnLedger(base),h=readColumnLedger(head);if(!b&&!h)return null;
  const fail=reason=>({status:'incomparable',reason,contracts:[]});
  if(!b||!h||b.invalid||h.invalid)return fail('invalid-or-unavailable-column-ledger');
  const shapeComparisonStatus=b.shapeOrderComparable===undefined&&h.shapeOrderComparable===undefined?'not-available':
    b.shapeOrderComparable===true&&h.shapeOrderComparable===true?'comparable':'incomparable';
  const group=rows=>{
    const groups=new Map();
    for(const r of rows){
      const key=JSON.stringify([r.path,r.table,r.column,r.operation,r.clientKind,r.origin]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(r);
    }
    return groups;
  };
  const bGroups=group(b.links),hGroups=group(h.links),diff=new Set(diffEntries.map(x=>x.path)),rows=[];
  const count=(arr,status)=>arr.filter(r=>r.status===status).length;
  for(const key of new Set([...bGroups.keys(),...hGroups.keys()])){
    const before=bGroups.get(key)||[],after=hGroups.get(key)||[],r=before[0]??after[0];
    if(!scopedColumn(before.length?base:head,r,targetModule))continue;
    const changedEvidence=[...new Set([...before,...after].flatMap(x=>[x.path,...factoryPaths(b,x.clientKind),...factoryPaths(h,x.clientKind),...(x.definition?[x.definition.path]:[]),...(x.candidateEvidence||[]).map(e=>e.path),...(x.shapeEvidence?.witnesses||[]).map(e=>e.path),...(x.callEvidence||[]).flatMap(c=>[c.path,...(c.objectProvider?[c.objectProvider.path]:[]),...(c.forwarding||[]).map(f=>f.path)])]))].filter(p=>diff.has(p)).sort();
    if(!changedEvidence.length)continue;
    const lostReferences=Math.max(0,before.length-after.length),lostMigration=Math.max(0,count(before,'unique-migration-declaration')-count(after,'unique-migration-declaration')),
      lostBootstrap=Math.max(0,count(before,'bootstrap-only-declaration')-count(after,'bootstrap-only-declaration')),
      newUnresolved=Math.max(0,count(after,'unresolved')-count(before,'unresolved'));
    const proofCount=arr=>new Set(arr.flatMap(x=>(x.callEvidence||[]).map(c=>JSON.stringify([c.path,c.line,c.argumentIndex,(c.forwarding||[]).map(f=>[f.path,f.line,f.argumentIndex]),c.objectProvider?[c.objectProvider.path,c.objectProvider.functionLine,c.objectProvider.propertyKey]:null])))).size;
    const lostParameterProofVariants=Math.max(0,proofCount(before)-proofCount(after));
    const candidateCounts=arr=>{
      const max=new Map();
      for(const row of arr.filter(x=>x.status==='unresolved')){
        const counts=new Map();
        for(const e of row.candidateEvidence||[]){
          const key=JSON.stringify([e.path,e.tableIdentity,e.origin,e.qualification,e.form]);
          counts.set(key,(counts.get(key)||0)+1);
        }
        for(const [key,n] of counts)max.set(key,Math.max(max.get(key)||0,n));
      }
      return max;
    };
    const beforeCandidates=candidateCounts(before),afterCandidates=candidateCounts(after);
    const lostAmbiguousCandidateWitnesses=after.some(x=>x.status==='unresolved')?
      [...beforeCandidates].reduce((n,[k,v])=>n+Math.max(0,v-(afterCandidates.get(k)||0)),0):0;
    const oldShapes=new Set(before.flatMap(r=>r.shapeEvidence?[r.shapeEvidence.signature]:[])),newShapes=new Set(after.flatMap(r=>r.shapeEvidence?[r.shapeEvidence.signature]:[]));
    const changedShapeEvidence=shapeComparisonStatus==='comparable'&&oldShapes.size&&newShapes.size&&
      (oldShapes.size!==newShapes.size||[...oldShapes].some(x=>!newShapes.has(x)))?1:0;
    const lostShapeEvidence=shapeComparisonStatus==='comparable'?Math.max(0,before.filter(r=>r.shapeEvidence).length-after.filter(r=>r.shapeEvidence).length):0;
    const candidateShapes=arr=>new Set(arr.filter(x=>x.status==='unresolved').flatMap(x=>(x.candidateEvidence||[]).filter(e=>e.definitionDigest).map(e=>JSON.stringify([e.tableIdentity,e.origin,e.qualification,e.form,e.definitionDigest,e.conditional??null]))));
    const oldCandidateShapes=candidateShapes(before),newCandidateShapes=candidateShapes(after);
    const changedAmbiguousCandidateShapes=after.some(x=>x.status==='unresolved')&&oldCandidateShapes.size&&newCandidateShapes.size&&
      (oldCandidateShapes.size!==newCandidateShapes.size||[...oldCandidateShapes].some(x=>!newCandidateShapes.has(x)))?1:0;
    if(!lostReferences&&!lostMigration&&!lostBootstrap&&!newUnresolved&&!lostParameterProofVariants&&!changedShapeEvidence&&!lostShapeEvidence&&!lostAmbiguousCandidateWitnesses&&!changedAmbiguousCandidateShapes)continue;
    const evidence=arr=>arr.map(x=>({path:x.path,blob:x.blob,line:x.line,fromLine:x.fromLine,tableLiteralLine:x.tableLiteralLine,origin:x.origin,
      ...(['proven-parameter-call','proven-object-parameter-call'].includes(x.origin)?{parameterLine:x.parameterLine,functionLine:x.functionLine,...(x.propertyKey?{propertyKey:x.propertyKey,destructureLine:x.destructureLine}:{}),callEvidence:x.callEvidence}:{clientBindingLine:x.clientBindingLine,factoryImportLine:x.factoryImportLine}),
      ...(x.columnLiteralLine?{columnLiteralLine:x.columnLiteralLine}:{}),...(x.tupleEvidence?{tupleEvidence:x.tupleEvidence}:{}),clientKind:x.clientKind,...compactColumnRef(x)})).sort((a,b)=>a.line-b.line);
    rows.push({path:r.path,table:r.table,column:r.column,operation:r.operation,clientKind:r.clientKind,origin:r.origin,lostReferences,lostMigration,lostBootstrap,newUnresolved,lostParameterProofVariants,lostAmbiguousCandidateWitnesses,changedAmbiguousCandidateShapes,changedShapeEvidence,lostShapeEvidence,
      changedEvidence,baseEvidence:evidence(before),headEvidence:evidence(after)});
  }
  rows.sort((a,b)=>a.path.localeCompare(b.path)||a.table.localeCompare(b.table)||a.column.localeCompare(b.column)||a.operation.localeCompare(b.operation));
  return {status:'comparable',reason:null,shapeComparisonStatus,contracts:rows};
}

function compareAccessGuardEvidence(base,head,diffEntries,targetModule=null){
  if(!base.accessGuardLedger&&!head.accessGuardLedger)return null;
  const fail=reason=>({status:'incomparable',reason,contracts:[]});
  const read=c=>{
    const l=c.accessGuardLedger,entries=c.entries.filter(e=>e.kind==='handler'&&/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(e.method)),idx=new Map(entries.map(e=>[e.id,e]));
    if(!l||l.scope!=='explicit-local-rejection-witnesses'||l.coverageComplete!==false||l.runtimeAuthorization!=='not-verified'||
      !Array.isArray(l.rows)||l.methodCount!==entries.length||l.rows.length!==entries.length||
      l.witnessedMethods!==l.rows.filter(r=>r?.witnesses?.length>0).length||
      l.witnessCount!==l.rows.reduce((n,r)=>n+(Array.isArray(r?.witnesses)?r.witnesses.length:0),0))return null;
    const validLine=n=>Number.isSafeInteger(n)&&n>0,rows=new Map();
    for(const r of l.rows){
      const e=idx.get(r?.id);
      if(!r||!e||rows.has(r.id)||r.path!==e.path||r.blob!==e.blob||r.method!==e.method||r.line!==e.line||!SHA_RE.test(r.blob||'')||!Array.isArray(r.witnesses)||
        r.status!==(r.witnesses.length?'static-guard-witness':'not-statically-verified'))return null;
      for(const w of r.witnesses){
        if(w.method!==r.method||w.handlerLine!==r.line||!['direct-guard','direct-local-delegate'].includes(w.via)||
          !['top-level-block','nested-block'].includes(w.region)||![401,403].includes(w.denialStatus)||
          !/^[a-z-]+$/.test(w.category||'')||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(w.providerName||'')||
          !SHA_RE.test(w.providerBlob||'')||![w.providerLine,w.importLine,w.bindingLine,w.callLine,w.guardLine,w.denialLine].every(validLine)||
          (w.via==='direct-local-delegate'&&![w.delegateCallLine,w.delegateDefinitionLine].every(validLine))||
          !c.entries.some(p=>p.path===w.providerPath&&p.blob===w.providerBlob))return null;
      }
      rows.set(r.id,{entry:e,row:r});
    }
    return rows;
  };
  const b=read(base),h=read(head);
  if(!b||!h)return fail('invalid-or-unavailable-access-guard-ledger');
  const diff=new Set(diffEntries.map(x=>x.path)),rows=[];
  const group=w=>JSON.stringify([w.category,w.providerPath,w.providerName,w.denialStatus,w.via,w.region]);
  const counts=ws=>{const m=new Map();for(const w of ws){const k=group(w);m.set(k,(m.get(k)||0)+1);}return m;};
  for(const id of new Set([...b.keys(),...h.keys()])){
    const old=b.get(id),next=h.get(id),e=old?.entry??next?.entry;
    if(!isInModuleScope(e,targetModule))continue;
    const from=old?.row.witnesses??[],to=next?.row.witnesses??[],changedEvidence=[...new Set([old?.row.path,next?.row.path,...from.map(w=>w.providerPath),...to.map(w=>w.providerPath)])].filter(p=>diff.has(p)).sort();
    if(!changedEvidence.length)continue;
    const oldCounts=counts(from),newCounts=counts(to);
    const lostWitnesses=[...oldCounts].reduce((n,[k,v])=>n+Math.max(0,v-(newCounts.get(k)||0)),0);
    const providerPaths=new Set(from.filter(w=>diff.has(w.providerPath)&&to.some(x=>x.providerPath===w.providerPath&&x.providerName===w.providerName&&x.providerBlob!==w.providerBlob)).map(w=>w.providerPath));
    const newUnverifiedMethod=!old&&next&&to.length===0?1:0;
    if(!lostWitnesses&&!providerPaths.size&&!newUnverifiedMethod)continue;
    const compact=x=>x?{path:x.row.path,blob:x.row.blob,line:x.row.line,status:x.row.status,witnesses:x.row.witnesses}:null;
    rows.push({id,path:e.path,method:e.method,lostWitnesses,changedProviderRevisions:providerPaths.size,newUnverifiedMethod,
      changedEvidence,baseEvidence:compact(old),headEvidence:compact(next)});
  }
  rows.sort((a,b)=>a.id.localeCompare(b.id));
  return {status:'comparable',reason:null,contracts:rows};
}

// RLS source changes are cross-module by nature. Limit by affected exact
// migration/statement path, not by guessing which application owns a policy.
function compareRlsEvidence(base,head,diffEntries){
  const b=base.sqlLineage?.rlsLineage,h=head.sqlLineage?.rlsLineage;
  if(!b&&!h)return null;
  if(!b||!h)return {status:'incomparable',reason:'unavailable-rls-ledger',contracts:[],opaqueChanges:[]};
  return compareExplicitRlsInventory(b,h,diffEntries.map(x=>x.path));
}
function compareBootstrapEvidence(base,head,diffEntries,targetModule=null) {
  const fail=reason=>({status:'incomparable',reason,contracts:[]});
  const group=c=>{
    const idx=new Map(c.entries.map(e=>[e.id,e])),g=new Map();
    for(const r of c.relations.filter(r=>r.rule==='R19 sql-bootstrap')){
      const from=idx.get(r.from),to=idx.get(r.to);
      if(!from||!to||r.kind!=='sql-bootstrap'||!['mapped','partial'].includes(r.status)||
        !['bootstrap-table-declaration','declared-bootstrap-runner-file'].includes(r.via)||
        !['git-only-bootstrap','empty-db-bootstrap'].includes(r.origin)||!Array.isArray(r.evidence)||!r.evidence.length||
        r.evidence.some(e=>![from,to].some(n=>e.path===n.path&&e.blob===n.blob)||!SHA_RE.test(e.blob||'')||!Number.isSafeInteger(e.line)||e.line<1))return null;
      const key=JSON.stringify([r.from,r.to,r.via,r.origin,r.tableIdentity??null]);
      if(!g.has(key))g.set(key,{from,to,rows:[]});g.get(key).rows.push(r);
    }
    return g;
  };
  const b=group(base),h=group(head);if(!b||!h)return fail('invalid-bootstrap-evidence');
  const diff=new Set(diffEntries.map(x=>x.path)),rows=[];
  for(const [key,g] of b){
    if(targetModule&&!isInModuleScope(g.from,targetModule)&&!isInModuleScope(g.to,targetModule))continue;
    const changedEvidence=[...new Set([g.from.path,g.to.path,...g.rows.flatMap(r=>r.evidence.map(e=>e.path))])].filter(p=>diff.has(p)).sort();
    if(!changedEvidence.length)continue;
    const count=h.get(key)?.rows.length||0;
    if(count>=g.rows.length)continue;
    const r=g.rows[0],baseEvidence=[...new Map(g.rows.flatMap(x=>x.evidence).map(e=>[JSON.stringify(e),e])).values()];
    rows.push({from:r.from,to:r.to,via:r.via,origin:r.origin,tableIdentity:r.tableIdentity??null,baseCount:g.rows.length,headCount:count,reduction:g.rows.length-count,changedEvidence,baseEvidence});
  }
  rows.sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
  return {status:'comparable',reason:null,contracts:rows};
}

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
    const columnComparison=compareColumnEvidence(base,head,diffEntries,targetModule);
    // Raw direct-client loss stays authoritative; this sidecar is independent diagnostic evidence.
    let transitionComparison=null;
    if(columnComparison?.status==='comparable'&&columnComparison.contracts.some(r=>r.lostReferences>0)){
      try {
        transitionComparison=compareOwnerScopedTransitions({columnComparison,baseRead:readColumnLedger(base),headRead:readColumnLedger(head),baseRpc:base.rpcSqlWitnessLedger,headRpc:head.rpcSqlWitnessLedger,...exactTransitionEvidence({baseSha,headSha,execFileSync,createHash})});
      } catch {
        transitionComparison={status:'incomparable',reason:'exact-source-adapter-unavailable',coverageComplete:false,databaseState:'not-verified',rawLostReferences:columnComparison.contracts.reduce((n,r)=>n+r.lostReferences,0),counts:{},rows:[]};
      }
    }
    return {...navigation,dataComparison:compareDataEvidence(base,head,diffEntries,targetModule),httpComparison:compareHttpLedger(base,head,diffEntries,targetModule),harnessComparison:compareHarnessEvidence(base,head,diffEntries,targetModule),sqlDeclarationComparison:compareSqlDeclarationEvidence(base,head,diffEntries,targetModule),columnComparison,...(transitionComparison?{transitionComparison}:{}),bootstrapComparison:compareBootstrapEvidence(base,head,diffEntries,targetModule),accessGuardComparison:compareAccessGuardEvidence(base,head,diffEntries,targetModule),rlsComparison:compareRlsEvidence(base,head,diffEntries)};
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
      navigationRule(r)
      || (r.rule === 'R17 sql-trigger' && r.kind==='sql-trigger')
    ) || ['mapped','partial'].includes(r.status)&&((r.rule==='R18 sql-fk'&&r.kind==='sql-foreign-key')||(r.rule==='R19 sql-bootstrap'&&r.kind==='sql-bootstrap')||(r.rule==='R7 data'&&r.kind==='data'&&['finite-table-list','finite-table-tuple','finite-table-local-call'].includes(r.via)));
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
      if (r.kind === 'test' || r.kind === 'ci' || r.kind === 'policy' || r.kind === 'data' || r.kind === 'test-harness') {
        if (!selected.has(r.from) && addSelection(r.from, 'coverage', 3, `coverage (${r.rule}) for ${anchorLabel}`)) {
          tier3Ids.add(r.from);
        }
      }
    }
    for (const r of outRels.get(id) || []) {
      if (r.kind === 'policy' || r.kind === 'data' || r.kind === 'ci' || r.kind === 'test-harness') {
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
      if (r.kind === 'test' || r.kind === 'ci' || r.kind === 'policy' || r.kind === 'test-harness') {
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
    ...(r.rule==='R7 data'&&['finite-table-list','finite-table-tuple','finite-table-local-call'].includes(r.via)?{via:r.via}:{}),
    ...(r.rule==='R10 nav'&&['redirect','permanentRedirect'].includes(r.via)?{via:r.via}:{}),
    ...(guardedWebNavigation(r)?{via:r.via,conditionalNavigation:true,reachability:'source-only'}:{}),
    ...(r.rule==='R3 wrapper'&&r.kind==='call'?{method:r.method,hops:r.hops,...(r.conditionalMethod?{conditionalMethod:true}:{})}:{}),
    ...(r.rule==='R16 test-harness'&&r.kind==='test-harness'&&typeof r.via==='string'?{via:r.via}:{}),
    ...(r.rule==='R17 sql-trigger'&&r.kind==='sql-trigger'?{via:r.via,triggerIdentity:r.triggerIdentity,tableIdentity:r.tableIdentity,
      routineIdentity:r.routineIdentity,events:r.events,timing:r.timing,level:r.level,conditionPresent:r.conditionPresent}:{}),
    ...(r.rule==='R18 sql-fk'&&r.kind==='sql-foreign-key'?{via:r.via,declarationState:r.declarationState,sourceIdentity:r.sourceIdentity,
      targetIdentity:r.targetIdentity,constraintName:r.constraintName,sourceColumns:r.sourceColumns,targetColumns:r.targetColumns,
      actions:r.actions,clauseIndex:r.clauseIndex}:{}),
    ...(r.rule==='R19 sql-bootstrap'&&r.kind==='sql-bootstrap'?{via:r.via,origin:r.origin,...(r.tableIdentity?{tableIdentity:r.tableIdentity}:{})}:{}),
    evidence: r.evidence.map(ev => ({ path: ev.path, line: ev.line,
      ...(guardedWebNavigation(r) ? { blob: ev.blob, ...(typeof ev.role === 'string'?{role:ev.role}:{}) } : r.rule === 'R14 native-entry' || r.rule === 'R15 pwa-entry' ? { blob: ev.blob, role: ev.role } :
          (r.rule==='R10 nav'&&['redirect','permanentRedirect'].includes(r.via)||r.rule==='R3 wrapper'&&r.kind==='call'||r.rule === 'R16 test-harness' && r.kind === 'test-harness' || r.rule === 'R17 sql-trigger' && r.kind==='sql-trigger' || r.rule==='R18 sql-fk' && r.kind==='sql-foreign-key' || r.rule==='R19 sql-bootstrap'&&r.kind==='sql-bootstrap' || r.rule === 'R7 data' && (r.from.startsWith('bucket:') || r.to.startsWith('bucket:') || ['supabase-rest-rpc','supabase-rest-rpc-dispatch','finite-table-list','finite-table-tuple','finite-table-local-call'].includes(r.via))) && SHA_RE.test(ev.blob || '')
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
  const httpUnprovenRows=httpComparison?.status==='comparable'?(httpComparison.newUnprovenWrappers??[]):[];
  const selectedHttpUnprovenRows=[];
  const httpModuleRows=httpComparison?.status==='comparable'?(httpComparison.reducedModuleWitnesses??[]):[];
  const selectedHttpModuleRows=[];
  const harnessComparison=contractComparison?.harnessComparison??null;
  const harnessRows=harnessComparison?.status==='comparable'?harnessComparison.contracts:[];
  const selectedHarnessRows=[];
  const sqlDeclarationComparison=contractComparison?.sqlDeclarationComparison??null;
  const sqlDeclRows=sqlDeclarationComparison?.status==='comparable'?sqlDeclarationComparison.declarations:[];
  const sqlLinkRows=sqlDeclarationComparison?.status==='comparable'?sqlDeclarationComparison.graphLinks:[];
  const checkComparison=sqlDeclarationComparison?.checks??null;
  const checkLost=checkComparison?.status==='comparable'?checkComparison.lost:[];
  const checkAdded=checkComparison?.status==='comparable'?checkComparison.added:[];
  const checkInventoryComparison=sqlDeclarationComparison?.checkInventory??null;
  const inventoryLost=checkInventoryComparison?.status==='comparable'?checkInventoryComparison.lost:[];
  const inventoryAdded=checkInventoryComparison?.status==='comparable'?checkInventoryComparison.added:[];
  const inventoryOrder=checkInventoryComparison?.status==='comparable'?checkInventoryComparison.orderChanges:[];
  const predicateColumnComparison=sqlDeclarationComparison?.predicateColumns??null;
  const predicateLost=predicateColumnComparison?.status==='comparable'?predicateColumnComparison.lost:[];
  const predicateAdded=predicateColumnComparison?.status==='comparable'?predicateColumnComparison.added:[];
  const sqlDeclEvidenceRows=[...sqlDeclRows.map(row=>({kind:'declaration',row})),...sqlLinkRows.map(row=>({kind:'graph-link',row})),
    ...checkLost.map(row=>({kind:'check-drop-witness-loss',row})),...checkAdded.map(row=>({kind:'check-drop-witness-addition',row})),
    ...inventoryLost.map(row=>({kind:'check-inventory-loss',row})),...inventoryAdded.map(row=>({kind:'check-inventory-addition',row})),
    ...inventoryOrder.map(row=>({kind:'check-inventory-order-change',row})),
    ...predicateLost.map(row=>({kind:'check-predicate-column-loss',row})),...predicateAdded.map(row=>({kind:'check-predicate-column-addition',row}))];
  const selectedSqlDeclRows=[];
  const sqlEvidenceKinds=['declaration','graph-link','check-drop-witness-loss','check-drop-witness-addition',
    'check-inventory-loss','check-inventory-addition','check-inventory-order-change','check-predicate-column-loss','check-predicate-column-addition'];
  const sqlEvidenceGroupCounts=(all,selected=[])=>Object.fromEntries(sqlEvidenceKinds.map(k=>[k,
    all.filter(e=>e.kind===k).length-selected.filter(e=>e.kind===k).length]));
  // Independent head-only RPC SQL syntax evidence; never offsets direct-client column loss.
  const rpcSqlLedger=catalog.rpcSqlWitnessLedger;
  const rpcSqlRows=rpcSqlLedger?.scope==='explicit-rpc-sql-witnesses-only'&&Array.isArray(rpcSqlLedger.links)
    ?rpcSqlLedger.links.filter(r=>(diffByPath.has(r.caller.path)||diffByPath.has(r.definition.path))
      &&(!targetModule||(byPath.get(r.caller.path)||[]).some(e=>isInModuleScope(e,targetModule)))):[];
  const rpcSqlSelected=[],rpcSqlSelectedUnresolved=[];
  const rpcSqlUnresolved=Array.isArray(rpcSqlLedger?.unresolved)?rpcSqlLedger.unresolved.filter(r=>diffByPath.has(r.caller.path)
    &&(!targetModule||(byPath.get(r.caller.path)||[]).some(e=>isInModuleScope(e,targetModule)))):[];
  const rpcSqlRelevant=rpcSqlRows.length>0||rpcSqlUnresolved.length>0;
  const columnEvidence=relevantColumnEvidence(catalog,diffByPath,targetModule),selectedColumnRows=[];
  const columnComparison=contractComparison?.columnComparison??null;
  const columnComparisonRows=columnComparison?.status==='comparable'?columnComparison.contracts:[];
  const selectedColumnComparisonRows=[];
  const transitionComparison=contractComparison?.transitionComparison??null;
  const transitionRows=transitionComparison?.status==='diagnostic-only'?transitionComparison.rows:[];
  const selectedTransitionRows=[];
  const bootstrapComparison=contractComparison?.bootstrapComparison??null;
  const bootstrapRows=bootstrapComparison?.status==='comparable'?bootstrapComparison.contracts:[];
  const selectedBootstrapRows=[];
  const rlsComparison=contractComparison?.rlsComparison??null;
  const rlsRows=rlsComparison?.status==='comparable'?[...rlsComparison.contracts.map(row=>({kind:'explicit',row})),...rlsComparison.opaqueChanges.map(row=>({kind:'opaque',row})),...(rlsComparison.finite?.status==='comparable'?rlsComparison.finite.contracts.map(row=>({kind:'finite',row})):[]),...(rlsComparison.privileges?.status==='comparable'?[...rlsComparison.privileges.contracts.map(row=>({kind:'privilege',row})),...rlsComparison.privileges.opaqueChanges.map(row=>({kind:'privilege-opaque',row})),...(rlsComparison.privileges.conditional?.status==='comparable'?rlsComparison.privileges.conditional.contracts.map(row=>({kind:'privilege-conditional',row})):[]),...(rlsComparison.privileges.conditional?.classificationChanges??[]).map(row=>({kind:'privilege-classification',row}))]:[])]:[];
  const selectedRlsRows=[];
  const accessGuardComparison=contractComparison?.accessGuardComparison??null;
  const accessGuardRows=accessGuardComparison?.status==='comparable'?accessGuardComparison.contracts:[];
  const selectedAccessGuardRows=[];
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
      ...(accessGuardComparison?{accessGuardComparison:{
        status:accessGuardComparison.status,reason:accessGuardComparison.reason,changedMethods:accessGuardRows.length,
        lostWitnesses:accessGuardRows.reduce((n,r)=>n+r.lostWitnesses,0),changedProviderRevisions:accessGuardRows.reduce((n,r)=>n+r.changedProviderRevisions,0),
        newUnverifiedMethods:accessGuardRows.reduce((n,r)=>n+r.newUnverifiedMethod,0),omittedEvidenceCount:accessGuardRows.length-selectedAccessGuardRows.length,
        evidence:selectedAccessGuardRows,runtimeAuthorization:'not-verified',
      }}:{}),
      ...(rlsComparison?{rlsComparison:{
        status:rlsComparison.status,reason:rlsComparison.reason,changedExplicitGroups:rlsRows.filter(r=>r.kind==='explicit').length,
        changedOpaqueGroups:rlsRows.filter(r=>r.kind==='opaque').length,
        finiteStatus:rlsComparison.finite?.status??'incomparable',finiteReason:rlsComparison.finite?.reason??null,changedFiniteGroups:rlsRows.filter(r=>r.kind==='finite').length,
        lostFiniteWitnesses:rlsRows.filter(r=>r.kind==='finite').reduce((n,r)=>n+r.row.lostDeclarations,0),newFiniteWitnesses:rlsRows.filter(r=>r.kind==='finite').reduce((n,r)=>n+r.row.newDeclarations,0),
        privilegeStatus:rlsComparison.privileges?.status??'incomparable',privilegeReason:rlsComparison.privileges?.reason??null,changedPrivilegeGroups:rlsRows.filter(r=>r.kind==='privilege').length,changedPrivilegeOpaqueGroups:rlsRows.filter(r=>r.kind==='privilege-opaque').length,
        lostPrivilegeWitnesses:rlsRows.filter(r=>r.kind==='privilege').reduce((n,r)=>n+r.row.lostDeclarations,0),newPrivilegeWitnesses:rlsRows.filter(r=>r.kind==='privilege').reduce((n,r)=>n+r.row.newDeclarations,0),
        conditionalPrivilegeStatus:rlsComparison.privileges?.conditional?.status??'incomparable',conditionalPrivilegeReason:rlsComparison.privileges?.conditional?.reason??null,changedConditionalPrivilegeGroups:rlsRows.filter(r=>r.kind==='privilege-conditional').length,changedPrivilegeClassificationGroups:rlsRows.filter(r=>r.kind==='privilege-classification').length,
        lostConditionalPrivilegeWitnesses:rlsRows.filter(r=>r.kind==='privilege-conditional').reduce((n,r)=>n+r.row.lostDeclarations,0),newConditionalPrivilegeWitnesses:rlsRows.filter(r=>r.kind==='privilege-conditional').reduce((n,r)=>n+r.row.newDeclarations,0),
        lostExplicitWitnesses:rlsRows.filter(r=>r.kind==='explicit').reduce((n,r)=>n+r.row.lostDeclarations,0),
        newExplicitWitnesses:rlsRows.filter(r=>r.kind==='explicit').reduce((n,r)=>n+r.row.newDeclarations,0),
        omittedEvidenceCount:rlsRows.length-selectedRlsRows.length,evidence:selectedRlsRows,databaseState:'not-verified',
      }}:{}),
      ...(bootstrapComparison?{bootstrapComparison:{
        status:bootstrapComparison.status,reason:bootstrapComparison.reason,reducedContractCount:bootstrapRows.length,
        lostDeclarationCount:bootstrapRows.reduce((n,r)=>n+r.reduction,0),omittedEvidenceCount:bootstrapRows.length-selectedBootstrapRows.length,
        evidence:selectedBootstrapRows,
      }}:{}),
      ...(columnEvidence?{columnEvidence:{
        status:columnEvidence.status,scope:'proven-client-static-candidates',databaseState:'not-verified',
        referenceCount:columnEvidence.referenceCount,standardCount:columnEvidence.standardCount,bootstrapCount:columnEvidence.bootstrapCount,
        unresolvedCount:columnEvidence.unresolvedCount,diagnosticCount:columnEvidence.diagnosticCount,
        omittedReferenceCount:columnEvidence.referenceCount-selectedColumnRows.reduce((n,r)=>n+r.columns.length,0),evidence:selectedColumnRows,
      }}:{}),
      ...(rpcSqlRelevant?{rpcSqlWitnessEvidence:{
        scope:'explicit-rpc-sql-witnesses-only',coverageComplete:false,databaseState:'not-verified',
        migrationOrderComparable:rpcSqlLedger.migrationOrderComparable,
        witnessCount:rpcSqlRows.length,linkedShapeCount:rpcSqlRows.filter(r=>r.status==='unique-static-ddl-shape').length,
        unresolvedCallerCount:rpcSqlUnresolved.length,omittedUnresolvedCallerCount:rpcSqlUnresolved.length-rpcSqlSelectedUnresolved.length,unresolved:rpcSqlSelectedUnresolved,
        omittedEvidenceCount:rpcSqlRows.length-rpcSqlSelected.length,evidence:rpcSqlSelected,
        transitionComparison:transitionComparison?'separate-diagnostic':'not-implemented',
      }}:{}),
      ...(transitionComparison?{rpcTransitionComparison:{
        status:transitionComparison.status,reason:transitionComparison.reason??null,coverageComplete:false,databaseState:'not-verified',
        rawLostReferences:transitionComparison.rawLostReferences,counts:transitionComparison.counts,
        omittedEvidenceCount:transitionRows.length-selectedTransitionRows.length,evidence:selectedTransitionRows,
      }}:{}),
      ...(columnComparison?{columnComparison:{
        status:columnComparison.status,reason:columnComparison.reason,changedGroups:columnComparisonRows.length,
        lostReferences:columnComparisonRows.reduce((n,r)=>n+r.lostReferences,0),lostMigration:columnComparisonRows.reduce((n,r)=>n+r.lostMigration,0),
        lostBootstrap:columnComparisonRows.reduce((n,r)=>n+r.lostBootstrap,0),newUnresolved:columnComparisonRows.reduce((n,r)=>n+r.newUnresolved,0),
        lostParameterProofVariants:columnComparisonRows.reduce((n,r)=>n+r.lostParameterProofVariants,0),
        shapeComparisonStatus:columnComparison.shapeComparisonStatus??'not-available',
        changedShapeEvidence:columnComparisonRows.reduce((n,r)=>n+(r.changedShapeEvidence??0),0),
        lostShapeEvidence:columnComparisonRows.reduce((n,r)=>n+(r.lostShapeEvidence??0),0),
        lostAmbiguousCandidateWitnesses:columnComparisonRows.reduce((n,r)=>n+(r.lostAmbiguousCandidateWitnesses??0),0),
        changedAmbiguousCandidateShapes:columnComparisonRows.reduce((n,r)=>n+(r.changedAmbiguousCandidateShapes??0),0),
        omittedEvidenceCount:columnComparisonRows.length-selectedColumnComparisonRows.length,evidence:selectedColumnComparisonRows,
      }}:{}),
      ...(sqlDeclarationComparison?{sqlDeclarationComparison:{
        status:sqlDeclarationComparison.status,reason:sqlDeclarationComparison.reason,
        reducedDeclarationGroups:sqlDeclRows.length,lostDeclarations:sqlDeclRows.reduce((n,r)=>n+r.reduction,0),
        reducedGraphLinkGroups:sqlLinkRows.length,lostGraphLinks:sqlLinkRows.reduce((n,r)=>n+r.reduction,0),
        ...(checkComparison?{checkDropComparison:{
          status:checkComparison.status,reason:checkComparison.reason,
          lostVariants:checkLost.reduce((n,r)=>n+r.count,0),addedVariants:checkAdded.reduce((n,r)=>n+r.count,0),
          omittedEvidenceCount:checkLost.length+checkAdded.length-selectedSqlDeclRows.filter(x=>x.kind.startsWith('check-drop-witness-')).length,
        }}:{}),
        ...(checkInventoryComparison?{checkInventoryComparison:{
          status:checkInventoryComparison.status,reason:checkInventoryComparison.reason,
          lostDeclarations:inventoryLost.filter(r=>r.kind==='check-declaration').reduce((n,r)=>n+r.count,0),
          addedDeclarations:inventoryAdded.filter(r=>r.kind==='check-declaration').reduce((n,r)=>n+r.count,0),
          lostValidationOperations:inventoryLost.filter(r=>r.kind==='validate-constraint').reduce((n,r)=>n+r.count,0),
          addedValidationOperations:inventoryAdded.filter(r=>r.kind==='validate-constraint').reduce((n,r)=>n+r.count,0),
          changedNamedSourceOrder:inventoryOrder.length,
          omittedEvidenceCount:inventoryLost.length+inventoryAdded.length+inventoryOrder.length-selectedSqlDeclRows.filter(x=>x.kind.startsWith('check-inventory-')).length,
        }}:{}),
        ...(predicateColumnComparison?{checkPredicateColumnComparison:{
          status:predicateColumnComparison.status,reason:predicateColumnComparison.reason,
          lostWitnessVariants:predicateLost.reduce((n,r)=>n+r.count,0),addedWitnessVariants:predicateAdded.reduce((n,r)=>n+r.count,0),
          omittedEvidenceCount:predicateLost.length+predicateAdded.length-selectedSqlDeclRows.filter(x=>x.kind.startsWith('check-predicate-column-')).length,
        }}:{}),
        evidenceGroupCounts:sqlEvidenceGroupCounts(sqlDeclEvidenceRows),
        omittedEvidenceGroupCounts:sqlEvidenceGroupCounts(sqlDeclEvidenceRows,selectedSqlDeclRows),
        omittedEvidenceCount:sqlDeclEvidenceRows.length-selectedSqlDeclRows.length,evidence:selectedSqlDeclRows,
      }}:{}),
      ...(harnessComparison ? {harnessComparison:{
        status:harnessComparison.status,reason:harnessComparison.reason,reducedContractCount:harnessRows.length,
        lostDeclarationCount:harnessRows.reduce((n,r)=>n+r.reduction,0),omittedEvidenceCount:harnessRows.length-selectedHarnessRows.length,
        evidence:selectedHarnessRows,
      }} : {}),
      ...(httpComparison ? {httpComparison:{
        status:httpComparison.status,reason:httpComparison.reason,reducedContractCount:httpLossRows.length,
        lostMappedCount:httpLossRows.reduce((n,r)=>n+r.lostMappedCount,0),lostCandidateCount:httpLossRows.reduce((n,r)=>n+r.lostCandidateCount,0),
        newUnresolvedGroupCount:httpNewRows.length,newUnresolvedObservationCount:httpNewRows.reduce((n,r)=>n+r.increase,0),
        omittedEvidenceCount:httpRows.length-selectedHttpRows.length,evidence:selectedHttpRows,
        newUnprovenWrapperGroupCount:httpUnprovenRows.length,newUnprovenWrapperObservationCount:httpUnprovenRows.reduce((n,r)=>n+r.increase,0),
        omittedUnprovenWrapperEvidenceCount:httpUnprovenRows.length-selectedHttpUnprovenRows.length,unprovenWrapperEvidence:selectedHttpUnprovenRows,
        reducedModuleWitnessGroupCount:httpModuleRows.length,minimumReducedModuleWitnessCount:httpModuleRows.reduce((n,r)=>n+r.minimumReduction,0),
        omittedModuleWitnessEvidenceCount:httpModuleRows.length-selectedHttpModuleRows.length,moduleWitnessEvidence:selectedHttpModuleRows,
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
      degraded: Boolean(transitionComparison&&(transitionComparison.status!=='diagnostic-only'||transitionRows.length>selectedTransitionRows.length||transitionRows.some(r=>!['same-scoped-static-operation-candidate'].includes(r.status)))) || Boolean(rpcSqlRelevant&&(rpcSqlRows.length>rpcSqlSelected.length||rpcSqlUnresolved.length>0||!rpcSqlLedger.migrationOrderComparable||rpcSqlRows.some(r=>r.status!=='unique-static-ddl-shape'))) || Boolean(rlsComparison&&(rlsComparison.status!=='comparable'||rlsComparison.finite?.status==='incomparable'||rlsComparison.privileges?.status==='incomparable'||rlsComparison.privileges?.conditional?.status==='incomparable'||rlsRows.length>selectedRlsRows.length)) || Boolean(accessGuardComparison&&(accessGuardComparison.status!=='comparable'||accessGuardRows.length>selectedAccessGuardRows.length)) || Boolean(bootstrapComparison&&(bootstrapComparison.status!=='comparable'||bootstrapRows.length>selectedBootstrapRows.length)) || Boolean(columnEvidence&&(columnEvidence.status!=='static-candidates-only'||columnEvidence.referenceCount>selectedColumnRows.reduce((n,r)=>n+r.columns.length,0))) || Boolean(columnComparison&&(columnComparison.status!=='comparable'||columnComparison.shapeComparisonStatus==='incomparable'||columnComparisonRows.length>selectedColumnComparisonRows.length)) || Boolean(sqlDeclarationComparison&&(sqlDeclarationComparison.status!=='comparable'||(checkComparison&&checkComparison.status!=='comparable')||(checkInventoryComparison&&checkInventoryComparison.status!=='comparable')||(predicateColumnComparison&&predicateColumnComparison.status!=='comparable')||sqlDeclEvidenceRows.length>selectedSqlDeclRows.length)) || Boolean(harnessComparison&&(harnessComparison.status!=='comparable'||harnessRows.length>selectedHarnessRows.length)) || Boolean(httpComparison&&(httpComparison.status==='incomparable'||httpRows.length>selectedHttpRows.length||httpUnprovenRows.length>selectedHttpUnprovenRows.length||httpModuleRows.length>selectedHttpModuleRows.length)) || Boolean(dataComparison&&(dataComparison.status!=='comparable'||dataComparison.sqlStatus==='incomparable'||dataRows.length>selectedDataRows.length)) || Boolean(lineage&&(lineage.status!=='explicit-order-only'||lineage.deletedMigrationCountRequiringBase>0||lineage.unmatchedRpcNameCount>0||lineage.rows.length>selectedLineageRows.length)) || contractComparison?.status === 'incomparable' || lossRows.length > selectedLossRows.length || omittedList.length > 0 || (status === 'candidate-only' && rels.length < allRelevantRels.filter(r => {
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

  const baseMandatory = !lossRows.length && !harnessRows.length && !httpRows.length && !dataRows.length && !sqlDeclEvidenceRows.length && !columnComparisonRows.length && !bootstrapRows.length && minWithRels.bytes <= budget ? minWithRels : minNoRels;
  if (baseMandatory.bytes > budget) {
    // The budget field itself contributes bytes. Solve the exact floor at its own
    // reported budget, not the rejected request's decimal width.
    let minimumBytes = minNoRels.bytes;
    for (let attempt = 0; attempt < 8; attempt++) {
      const next = buildManifest(tier1Items, [], optionalRecords.map(r => r.entry.id), 'candidate-only', {budget:minimumBytes}).bytes;
      if (next === minimumBytes) break;
      minimumBytes = next;
    }
    assert.equal(buildManifest(tier1Items, [], optionalRecords.map(r => r.entry.id), 'candidate-only', {budget:minimumBytes}).bytes, minimumBytes);
    const insuff = buildManifest([], [], [], 'budget-insufficient', {
      minimumBytes,
      requiredChangedIds: tier1Items.map(i => i.id),
      reason: `Budget ${budget} bytes cannot hold mandatory Tier-1 changed items (${minimumBytes} bytes needed)`,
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
  for(const row of sqlDeclEvidenceRows){
    selectedSqlDeclRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedSqlDeclRows.pop();
  }
  for(const row of accessGuardRows){
    selectedAccessGuardRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedAccessGuardRows.pop();
  }
  for(const row of rlsRows){
    selectedRlsRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedRlsRows.pop();
  }
  for(const row of bootstrapRows){
    selectedBootstrapRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedBootstrapRows.pop();
  }
  for(const row of columnComparisonRows){
    selectedColumnComparisonRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedColumnComparisonRows.pop();
  }
  // Keep the count of lost harness declarations mandatory; pack evidence before optional graph context.
  for(const row of harnessRows){
    selectedHarnessRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedHarnessRows.pop();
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
  // Raw change/loss evidence is selected first. Pack transition diagnostics before
  // optional graph/current-source context so they remain inspectable when possible.
  for(const row of transitionRows){
    selectedTransitionRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedTransitionRows.pop();
  }
  // Separate informational wrapper uncertainty; never displace proven HTTP loss evidence.
  for(const row of httpUnprovenRows){
    selectedHttpUnprovenRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedHttpUnprovenRows.pop();
  }
  for(const row of httpModuleRows){
    selectedHttpModuleRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)selectedHttpModuleRows.pop();
  }
  // Explicit changed-column candidates complement, not replace, relational graph context.
  // Bound detailed column evidence to preserve space for relationship context; counts are still mandatory.
  const columnStartBytes=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only').bytes;
  const columnAllowance=Math.max(0,Math.min(Math.floor(budget/4),Math.floor((budget-columnStartBytes)*0.4)));
  for(const row of columnEvidence?.rows||[]){
    selectedColumnRows.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget||probe.bytes-columnStartBytes>columnAllowance)selectedColumnRows.pop();
  }
  // Pack relevant lineage before other optional graph context; counts survive tight budgets.
  for (const row of lineage?.rows || []) {
    selectedLineageRows.push(row);
    const probe = buildManifest(tier1Items, baseMandatory.relations, optionalRecords.map(r => r.entry.id), 'candidate-only');
    if (probe.bytes > budget) selectedLineageRows.pop();
  }
  // Independent SQL syntax evidence never replaces existing loss rows.
  for(const row of rpcSqlRows){
    rpcSqlSelected.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)rpcSqlSelected.pop();
  }
  for(const row of rpcSqlUnresolved){
    rpcSqlSelectedUnresolved.push(row);
    const probe=buildManifest(tier1Items,baseMandatory.relations,optionalRecords.map(r=>r.entry.id),'candidate-only');
    if(probe.bytes>budget)rpcSqlSelectedUnresolved.pop();
  }
  const chosenItems = [...tier1Items];
  const chosenIds = new Set(tier1IdSet);
  const chosenRels = [...baseMandatory.relations];
  const chosenRelSet = new Set(chosenRels);
  const allOptionalIds = optionalRecords.map(r => r.entry.id);
  const ordering = new Map(orderedRecords.map((rec,i)=>[rec.entry.id,i]));
  const itemById = new Map(orderedRecords.map(rec=>[rec.entry.id,formatEntry(rec)]));
  const omittedFor=ids=>allOptionalIds.filter(id=>!ids.has(id));
  const sortItems=items=>items.sort((a,b)=>ordering.get(a.id)-ordering.get(b.id));
  const candidateRels = [...allRelevantRels].sort((a,b)=>{
    const lev=r=>Math.max(selected.get(r.from)?.priorityOrder??9,selected.get(r.to)?.priorityOrder??9);
    const near=r=>Math.min(selected.get(r.from)?.priorityOrder??9,selected.get(r.to)?.priorityOrder??9);
    return lev(a)-lev(b)||near(a)-near(b)||
      `${a.from}|${a.to}|${a.rule}`.localeCompare(`${b.from}|${b.to}|${b.rule}`);
  });
  const tryRelation=(rel,onlyConnected=true)=>{
    if(chosenRelSet.has(rel))return false;
    if(onlyConnected&&!chosenIds.has(rel.from)&&!chosenIds.has(rel.to))return false;
    const addIds=[...new Set([rel.from,rel.to])].filter(id=>!chosenIds.has(id));
    if(addIds.some(id=>!itemById.has(id)))return false;
    const nextIds=new Set([...chosenIds,...addIds]);
    const nextItems=sortItems([...chosenItems,...addIds.map(id=>itemById.get(id))]);
    const nextRels=[...chosenRels,rel];
    if(buildManifest(nextItems,nextRels,omittedFor(nextIds),'candidate-only').bytes>budget)return false;
    chosenItems.push(...addIds.map(id=>itemById.get(id)));
    for(const id of addIds)chosenIds.add(id);
    chosenRels.push(rel);chosenRelSet.add(rel);
    return true;
  };

  // Spend bytes on connected evidence and endpoints together, not a long list of isolated entries.
  // Two passes cover newly connected second-hop nodes without unbounded graph expansion.
  for(let pass=0;pass<2;pass++){
    let added=false;
    for(const rel of candidateRels)if(tryRelation(rel))added=true;
    if(!added)break;
  }
  // Fill remaining budget with selected entries that cannot be paired (e.g. diagnostic-only nodes).
  for(const rec of optionalRecords){
    if(chosenIds.has(rec.entry.id))continue;
    const candidateItem=itemById.get(rec.entry.id);
    const nextIds=new Set([...chosenIds,candidateItem.id]);
    const nextItems=sortItems([...chosenItems,candidateItem]);
    if(buildManifest(nextItems,chosenRels,omittedFor(nextIds),'candidate-only').bytes<=budget){
      chosenItems.push(candidateItem);chosenIds.add(candidateItem.id);
    }
  }
  // Previously disconnected relations may now have both endpoints already selected.
  for(const rel of candidateRels){
    if(chosenIds.has(rel.from)&&chosenIds.has(rel.to))tryRelation(rel);
  }
  sortItems(chosenItems);
  const omittedIds=omittedFor(chosenIds);

  const manifest = buildManifest(chosenItems, chosenRels, omittedIds, 'candidate-only');
  const serialized = serializeManifest(manifest);
  const actualBytes = Buffer.byteLength(serialized, 'utf8');
  assert.equal(actualBytes, manifest.bytes, `Serialized byte mismatch: ${actualBytes} !== ${manifest.bytes}`);
  assert.ok(actualBytes <= budget, `Internal budget invariant violated: ${actualBytes} > ${budget}`);
  return { manifest, serialized, exitCode: 0 };
}

function selfTestCheckDropComparison(assert) {
  const d='ALTER TABLE public.a DROP CONSTRAINT c;',w='ALTER TABLE public.a ADD CONSTRAINT c CHECK (x > 0);';
  const path='supabase/migrations/20260101000000_a.sql';
  const make=(sql,blob='1'.repeat(40))=>({sqlLineage:buildExplicitRoutineLineage([{path,blob,code:sql}])});
  const base=make(d+w),diff=[{path,status:'M'}],compare=(head,from=base)=>compareCheckDropEvidence(from,head,diff);
  const same=compare(make('-- line shift\n'+d+w,'2'.repeat(40)));
  assert.equal(same.status,'comparable');assert.equal(same.lost.length,0);assert.equal(same.added.length,0);
  const removed=compare(make(d,'2'.repeat(40)));
  assert.equal(removed.lost[0].count,1);assert.equal(removed.added[0].count,1);
  assert.equal(removed.lost[0].evidence[0].subsequent.length,1);
  assert.equal(removed.added[0].evidence[0].subsequent.length,0);
  assert.equal(removed.lost[0].droppedConstraintType,'not-verified');
  assert.equal(compare(make(d+w.replace('> 0','> 1'))).lost.length,1);
  assert.equal(compare(make(w+d)).lost[0].evidence[0].subsequent.length,1);
  assert.equal(compare(make(w+d)).added[0].evidence[0].prior.length,1);
  assert.equal(compare(make(d+w.replace('public.a','private.a'))).lost.length,1);
  assert.equal(compare(make(d+d+w)).added[0].count,1);
  assert.equal(compare(make(d+w),make(d+d+w)).lost[0].count,1);
  assert.equal(compare(make('')).lost[0].count,1);
  assert.equal(compare({sqlLineage:null}).reason,'head:missing-check-drop-ledger');
  const malformed=structuredClone(base);malformed.sqlLineage.foreignKeyLineage.checkDropEvidence.rows[0].subsequentCheckDeclarations[0].definitionDigest='bad';
  assert.equal(compare(malformed).status,'incomparable');
  const wrong=structuredClone(base);wrong.sqlLineage.foreignKeyLineage.checkDropEvidence.rows[0].clauseIndex=99;
  assert.equal(compare(wrong).reason,'head:unmatched-check-drop-row');
  const order=structuredClone(base);order.sqlLineage.foreignKeyLineage.checkDropEvidence.rows[0].subsequentCheckDeclarations[0].statementOrdinal=1;
  assert.equal(compare(order).status,'incomparable');
  const absent=structuredClone(base);delete absent.sqlLineage.foreignKeyLineage.checkDropEvidence;
  assert.equal(compare(absent).reason,'head:missing-check-drop-ledger');
  const unavailable=structuredClone(base);unavailable.sqlLineage.foreignKeyLineage.checkDropEvidence.status='unavailable';
  assert.equal(compare(unavailable).reason,'head:unavailable-check-drop-order');
  const missing=structuredClone(base);missing.sqlLineage.foreignKeyLineage.checkDropEvidence.rows=[];
  assert.equal(compare(missing).status,'incomparable');
  assert.equal(compareCheckDropEvidence(base,make(d),[]).lost.length,1);
  return removed;
}

function selfTestCheckInventoryComparison(assert){
  const path='supabase/migrations/20260101000000_a.sql',p2='supabase/migrations/20260102000000_b.sql';
  const decl='ALTER TABLE public.a ADD CONSTRAINT c CHECK(x>0) NOT VALID;',v='ALTER TABLE public.a VALIDATE CONSTRAINT c;';
  const make=(sql,blob='1'.repeat(40))=>({sqlLineage:buildExplicitRoutineLineage([{path,blob,code:sql}])});
  const base=make(decl+v),diff=[{path,status:'M'}],compare=(head,from=base)=>compareCheckInventory(from,head,diff);
  const same=compare(make('-- shift\n'+decl+v,'2'.repeat(40)));
  assert.equal(same.status,'comparable');assert.equal(same.lost.length,0);assert.equal(same.added.length,0);assert.equal(same.orderChanges.length,0);
  const changed=compare(make(decl.replace(' NOT VALID','')+v));
  assert.equal(changed.lost[0].evidence[0].notValid,true);
  assert.equal(changed.added[0].evidence[0].notValid,false);
  assert.equal(changed.lost[0].count,1);
  assert.equal(compare(make(decl.replace('x>0','x>1')+v)).lost[0].count,1);
  assert.equal(compare(make(decl+v.replace(' c;',' other;'))).lost[0].kind,'validate-constraint');
  assert.equal(compare(make(decl)).lost[0].evidence[0].constraintType,'not-verified');
  assert.equal(compare(make(v)).lost[0].kind,'check-declaration');
  assert.equal(compare(make(v+decl)).orderChanges.length,1);
  assert.equal(compare(make(v+decl)).lost.length,0);
  assert.equal(compare(make(decl+decl+v)).added[0].count,1);
  assert.equal(compare(make(decl+v),make(decl+decl+v)).lost[0].count,1);
  assert.equal(compare(make(decl.replace('public.a','private.a')+v)).lost.length,1);
  assert.equal(compare(make(decl.replace('public.a','a')+v)).added[0].schema,null);
  assert.equal(compare(make('CREATE TABLE public.a(x int CHECK(x>0));'),make('CREATE TABLE public.a(y int CHECK(x>0));')).lost[0].evidence[0].column,'y');
  assert.equal(compare(make('ALTER TABLE public.a ADD CHECK(x>0) NO INHERIT;'),make('ALTER TABLE public.a ADD CHECK(x>0);')).added[0].evidence[0].noInherit,true);
  assert.equal(compare({sqlLineage:null}).reason,'head:missing-check-inventory');
  const malformed=structuredClone(base);malformed.sqlLineage.checkInventory.rows[0].predicateDigest='wrong';
  assert.equal(compare(malformed).reason,'head:invalid-check-declaration');
  const partial=structuredClone(base);partial.sqlLineage.checkInventory.status='partial-source-witnesses';
  assert.equal(compare(partial).reason,'head:partial-check-inventory');
  assert.equal(compare(make('ALTER TABLE public.a ADD CHECK(x>0) unsupported;')).status,'incomparable');
  const dup=structuredClone(base);dup.sqlLineage.checkInventory.rows.push(dup.sqlLineage.checkInventory.rows[0]);
  assert.equal(compare(dup).reason,'head:invalid-check-inventory-order');
  const schema=structuredClone(base);schema.sqlLineage.checkInventory.rows[0].sourceIdentity='private.a';
  assert.equal(compare(schema).reason,'head:invalid-check-source-point');
  const val=structuredClone(base);val.sqlLineage.checkInventory.rows[1].constraintType='check';
  assert.equal(compare(val).reason,'head:invalid-validate-operation');
  const blobs=structuredClone(base);blobs.sqlLineage.checkInventory.rows[1].blob='2'.repeat(40);
  assert.equal(compare(blobs).reason,'head:conflicting-check-blob');
  assert.equal(compareCheckInventory(base,make(v),[]).lost.length,1);
  const unq1=make(decl.replace('public.a','a')),unq2={sqlLineage:buildExplicitRoutineLineage([{path:p2,blob:'2'.repeat(40),code:decl.replace('public.a','a')}])};
  assert.equal(compareCheckInventory(unq1,unq2,[]).lost.length,1);
  assert.equal(compareCheckInventory(unq1,unq2,[]).added.length,1);
  const missing=structuredClone(base);delete missing.sqlLineage.checkInventory;
  assert.equal(compare(missing).status,'incomparable');
  return changed;
}

function selfTestCheckPredicateColumnComparison(assert){
  const path='supabase/migrations/20260101000000_a.sql';
  const sql='CREATE TABLE public.a (x int, y int, CHECK (x>0 AND y>x));';
  const make=(code,blob='1'.repeat(40))=>({sqlLineage:buildExplicitRoutineLineage([{path,blob,code}])});
  const base=make(sql),diff=[{path,status:'M'}],compare=(head,from=base)=>compareCheckPredicateColumns(from,head,diff);
  const same=compare(make('-- shift\n'+sql,'2'.repeat(40)));
  assert.equal(same.status,'comparable');assert.equal(same.lost.length,0);assert.equal(same.added.length,0);
  assert.equal(compare(make('CREATE TABLE public.a (z int, x int, y int, CHECK (x>0 AND y>x));')).lost.length,0);
  const changed=compare(make(sql.replace('x int','x bigint')));
  assert.equal(changed.lost[0].status,'same-create-source-witnesses');
  assert.equal(changed.added[0].status,'same-create-source-witnesses');
  assert.notEqual(changed.lost[0].evidence[0].references[0].definitionDigest,changed.added[0].evidence[0].references[0].definitionDigest);
  const unresolved=compare(make(sql.replace('y int','z int')));
  assert.equal(unresolved.lost[0].count,1);assert.equal(unresolved.added[0].status,'unresolved');
  assert.equal(unresolved.added[0].reason,'unknown-same-statement-column');
  assert.equal(compare(make(sql+sql)).added[0].count,1);
  assert.equal(compare(base,make(sql+sql)).lost[0].count,1);
  assert.equal(compare(make(sql.replace('public.a','private.a'))).lost.length,1);
  assert.equal(compare(make(sql.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS'))).added[0].evidence[0].references[0].conditional,true);
  const alter=make('ALTER TABLE public.a ADD CHECK (x>0);');
  assert.equal(compare(alter,alter).status,'comparable');
  const sameAdd=make('ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int CHECK(x>0);');
  const sameAddResult=compare(sameAdd,sameAdd);
  assert.equal(sameAddResult.status,'comparable');assert.equal(sameAddResult.lost.length,0);
  assert.equal(compare(make('ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int CHECK(x>1);'),sameAdd).lost.length,1);
  const old=structuredClone(sameAdd);
  const oldLedger=old.sqlLineage.checkInventory.predicateColumnEvidence;
  oldLedger.scope='qualified-same-create-statement-source-only';
  assert.equal(compare(old,sameAdd).reason,'head:invalid-resolved-predicate-columns');
  oldLedger.rows[0]={...oldLedger.rows[0],status:'unresolved',reason:'alter-history-not-proven',references:[]};
  const upgraded=compare(sameAdd,old);
  assert.equal(upgraded.status,'comparable');
  assert.equal(upgraded.lost[0].status,'unresolved');assert.equal(upgraded.added[0].status,'same-conditional-add-column-source-witness');
  for(const malformed of [r=>r.references[0].conditional=false,r=>r.references[0].column='y',
    r=>r.references[0].declarationClauseIndex=1,r=>r.references[0].declarationLine=2,r=>r.references=[]]){
    const h=structuredClone(sameAdd);malformed(h.sqlLineage.checkInventory.predicateColumnEvidence.rows[0]);
    assert.equal(compare(h,sameAdd).status,'incomparable');
  }
  const localOnly=make('CREATE TABLE IF NOT EXISTS a (x int CHECK(x>0));');
  assert.equal(compare(localOnly,localOnly).status,'comparable');
  assert.equal(compare(make('CREATE TABLE IF NOT EXISTS public.a (x int CHECK(x>0));'),localOnly).lost[0].status,'unqualified-same-create-local-source-witness');
  for(const scope of ['qualified-same-create-statement-source-only','qualified-same-create-or-conditional-add-column-source-only-v2']){
    const legacy=structuredClone(localOnly);legacy.sqlLineage.checkInventory.predicateColumnEvidence.scope=scope;
    assert.equal(compare(legacy,localOnly).reason,'head:invalid-resolved-predicate-columns');
  }
  for(const malformed of [r=>r.references[0].conditional=false,r=>r.references[0].column='y',
    r=>r.references[0].declarationClauseIndex=1,r=>r.references[0].declarationLine=2,r=>r.references=[]]){
    const h=structuredClone(localOnly);malformed(h.sqlLineage.checkInventory.predicateColumnEvidence.rows[0]);
    assert.equal(compare(h,localOnly).status,'incomparable');
  }
  const nearAdd='ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int; ';
  const nearDrop='ALTER TABLE public.a DROP CONSTRAINT IF EXISTS c; ';
  const nearCheck='ALTER TABLE public.a ADD CONSTRAINT c CHECK(x>0);';
  const recent=make(nearAdd+nearDrop+nearCheck),recentRow=c=>c.sqlLineage.checkInventory.predicateColumnEvidence.rows[0];
  assert.equal(recentRow(recent).status,'nearby-conditional-add-source-witnesses');
  assert.equal(compare(recent,recent).status,'comparable');
  assert.equal(compare(make('-- shift\n'+nearAdd+nearDrop+nearCheck,'2'.repeat(40)),recent).lost.length,0);
  assert.equal(compare(make(nearAdd+nearCheck),recent).lost.length,1);
  assert.equal(compare(make(nearAdd.replace('x int','x bigint')+nearDrop+nearCheck),recent).added.length,1);
  const oldNear=structuredClone(recent);
  oldNear.sqlLineage.checkInventory.predicateColumnEvidence.scope='same-create-or-conditional-add-column-source-only-v3';
  assert.equal(compare(oldNear,recent).status,'incomparable');
  delete recentRow(oldNear).nearbyDeclaration;
  Object.assign(recentRow(oldNear),{status:'unresolved',reason:'alter-history-not-proven',references:[]});
  assert.equal(compare(recent,oldNear).added[0].status,'nearby-conditional-add-source-witnesses');
  for(const malformed of [r=>delete r.nearbyDeclaration,r=>r.nearbyDeclaration.historicalBinding='verified',
    r=>r.nearbyDeclaration.statementOrdinal++,r=>r.nearbyDeclaration.blob='2'.repeat(40),
    r=>r.nearbyDeclaration.path='other.sql',r=>r.nearbyDeclaration.sourceIdentity='private.a',
    r=>r.nearbyDeclaration.interveningNamedDrop.constraintName='wrong',
    r=>r.nearbyDeclaration.interveningNamedDrop.statementOrdinal++,r=>r.references[0].conditional=false,
    r=>r.references[0].definitionDigest='f'.repeat(64),r=>r.references[0].declarationClauseIndex++,
    r=>r.references=[],r=>r.nearbyDeclaration.line=999]){
    const h=structuredClone(recent);malformed(recentRow(h));assert.equal(compare(h,recent).status,'incomparable');
  }
  for(const columns of [null,{},[],[null]]){
    const h=structuredClone(recent);h.sqlLineage.columnLineage.columns=columns;
    assert.equal(compare(h,recent).status,'incomparable');
  }
  const unq=make(sql.replace('public.a','a'));
  assert.equal(compare(unq,unq).status,'comparable');
  const mutate=fn=>{const h=structuredClone(base);fn(h.sqlLineage.checkInventory.predicateColumnEvidence,h.sqlLineage.checkInventory);return compare(h);};
  assert.equal(mutate((l,i)=>delete i.predicateColumnEvidence).reason,'head:missing-predicate-column-ledger');
  assert.equal(mutate(l=>l.status='partial-source-witnesses').reason,'head:partial-predicate-column-ledger');
  assert.equal(mutate(l=>l.rows=[]).reason,'head:predicate-column-row-count');
  assert.equal(mutate(l=>l.rows[0].blob='2'.repeat(40)).reason,'head:predicate-column-parent-mismatch');
  assert.equal(mutate(l=>l.rows[0].sourceIdentity='private.a').reason,'head:predicate-column-parent-mismatch');
  assert.equal(mutate(l=>l.rows[0].references[0].definitionDigest='bad').reason,'head:invalid-predicate-column-reference');
  assert.equal(mutate(l=>l.rows[0].references.push(l.rows[0].references[0])).reason,'head:invalid-predicate-column-reference');
  assert.equal(mutate(l=>l.rows[0].references[0].referenceLines=[]).reason,'head:invalid-predicate-column-reference');
  assert.equal(mutate(l=>l.rows[0].references[0].referenceLines=[1,1]).reason,'head:invalid-predicate-column-reference');
  assert.equal(mutate(l=>l.rows[0].reason='unknown').reason,'head:invalid-resolved-predicate-columns');
  assert.equal(mutate(l=>{l.rows[0].status='unresolved';l.rows[0].reason='unknown';}).reason,'head:invalid-unresolved-predicate-columns');
  assert.equal(mutate(l=>l.databaseState='verified').reason,'head:invalid-predicate-column-ledger');
  assert.equal(mutate((l,i)=>i.rows[0].predicateDigest='wrong').reason,'head:invalid-parent-check-inventory');
  const removed=mutate(l=>l.rows[0].references.pop());
  assert.equal(removed.lost[0].count,1);assert.equal(removed.added[0].count,1);
  const reorder=mutate(l=>l.rows[0].references.reverse());
  assert.equal(reorder.lost.length,0);
  return changed;
}

function selfTest() {
  const baseSha = 'a'.repeat(40);
  const headSha = 'b'.repeat(40);

  const checkDropTest=selfTestCheckDropComparison(assert);
  const checkInventoryTest=selfTestCheckInventoryComparison(assert);
  const predicateColumnTest=selfTestCheckPredicateColumnComparison(assert);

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
  {
    const path='app/api/example/route.ts',links=Array.from({length:20},(_,i)=>({caller:{path},definition:{path:'supabase/migrations/rpc.sql'},status:'unique-static-ddl-shape',column:'col_'+i,evidence:{detail:'X'.repeat(100)}}));
    const fixture={...validShell,rpcSqlWitnessLedger:{scope:'explicit-rpc-sql-witnesses-only',migrationOrderComparable:true,links,unresolved:[{caller:{path},reason:'unknown-signature'}]}};
    const run=budget=>planChange({baseSha,headSha,catalog:fixture,diffEntries:[{path,status:'M'}],budget});
    const full=run(65536);assert.equal(full.manifest.rpcSqlWitnessEvidence.witnessCount,20);assert.equal(full.manifest.rpcSqlWitnessEvidence.omittedEvidenceCount,0);assert.equal(full.manifest.rpcSqlWitnessEvidence.omittedUnresolvedCallerCount,0);assert.equal(full.manifest.rpcSqlWitnessEvidence.unresolved[0].reason,'unknown-signature');
    const floor=run(1024);
    const tight=run(floor.exitCode===2?floor.manifest.minimumBytes:1024);
    assert.equal(tight.manifest.rpcSqlWitnessEvidence.witnessCount,20);assert.ok(tight.manifest.rpcSqlWitnessEvidence.omittedEvidenceCount>0);assert.ok(tight.manifest.degraded);
    assert.equal(tight.manifest.rpcSqlWitnessEvidence.transitionComparison,'not-implemented');assert.equal(tight.manifest.rpcSqlWitnessEvidence.unresolvedCallerCount,1);assert.equal(tight.manifest.rpcSqlWitnessEvidence.omittedUnresolvedCallerCount,1);
  }
  {
    selfTestPriorEqGuard(assert);
    // Raw column comparison remains unchanged at full budget and visible at the floor.
    const raw={status:'comparable',reason:null,shapeComparisonStatus:'comparable',contracts:[
      {path:'app/api/example/route.ts',table:'jobs',column:'id',operation:'eq',clientKind:'admin',origin:'direct-factory',lostReferences:1,lostMigration:1,lostBootstrap:0,newUnresolved:0,lostParameterProofVariants:0,lostShapeEvidence:1,changedShapeEvidence:0,lostAmbiguousCandidateWitnesses:0,changedAmbiguousCandidateShapes:0,baseEvidence:[],headEvidence:[],changedEvidence:[]} ]};
    const cc={status:'comparable',contracts:[],columnComparison:raw};
    const transitionComparison={status:'diagnostic-only',coverageComplete:false,databaseState:'not-verified',rawLostReferences:1,counts:{'syntax-counterpart-only':1},rows:[{status:'syntax-counterpart-only',raw:1,evidence:{detail:'X'.repeat(100)}}]};
    const run=(contractComparison,budget)=>planChange({baseSha,headSha,catalog:validShell,diffEntries:[],contractComparison,budget});
    const old=run(cc,65536),full=run({...cc,transitionComparison},65536);
    assert.deepEqual(full.manifest.columnComparison,old.manifest.columnComparison);
    assert.equal(full.manifest.rpcTransitionComparison.rawLostReferences,1);assert.equal(full.manifest.rpcTransitionComparison.omittedEvidenceCount,0);
    const floor=run({...cc,transitionComparison},1024);assert.equal(floor.exitCode,2);
    const tight=run({...cc,transitionComparison},floor.manifest.minimumBytes);assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.rpcTransitionComparison.rawLostReferences,1);assert.equal(tight.manifest.rpcTransitionComparison.omittedEvidenceCount,1);
    assert.equal(tight.manifest.columnComparison.lostReferences,1);assert.ok(tight.manifest.degraded);
  }
  {
    const cc={status:'comparable',contracts:[],sqlDeclarationComparison:{status:'comparable',reason:null,declarations:[],graphLinks:[],checks:checkDropTest}};
    const run=budget=>planChange({baseSha,headSha,catalog:validShell,diffEntries:[],budget,contractComparison:cc});
    const full=run(65536),counts=full.manifest.sqlDeclarationComparison.checkDropComparison;
    assert.ok(full.manifest.sqlDeclarationComparison.evidenceGroupCounts['check-drop-witness-loss']>0);
    assert.equal(full.manifest.sqlDeclarationComparison.omittedEvidenceGroupCounts['check-drop-witness-loss'],0);
    assert.equal(counts.lostVariants,1);assert.equal(counts.addedVariants,1);assert.equal(counts.omittedEvidenceCount,0);
    const floor=run(1024);assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.sqlDeclarationComparison.checkDropComparison.lostVariants,1);
    assert.ok(tight.manifest.sqlDeclarationComparison.checkDropComparison.omittedEvidenceCount>0);assert.ok(tight.manifest.degraded);
    assert.deepEqual(tight.manifest.sqlDeclarationComparison.omittedEvidenceGroupCounts,full.manifest.sqlDeclarationComparison.evidenceGroupCounts);
    const invalid=planChange({baseSha,headSha,catalog:validShell,diffEntries:[],budget:65536,contractComparison:{...cc,sqlDeclarationComparison:{...cc.sqlDeclarationComparison,checks:{status:'incomparable',reason:'missing-check-drop-ledger',lost:[],added:[]}}}});
    assert.equal(invalid.manifest.sqlDeclarationComparison.checkDropComparison.status,'incomparable');assert.ok(invalid.manifest.degraded);
  }
  {
    const cc={status:'comparable',contracts:[],sqlDeclarationComparison:{status:'comparable',reason:null,declarations:[],graphLinks:[],checkInventory:checkInventoryTest}};
    const run=budget=>planChange({baseSha,headSha,catalog:validShell,diffEntries:[],budget,contractComparison:cc});
    const full=run(65536),counts=full.manifest.sqlDeclarationComparison.checkInventoryComparison;
    assert.ok(full.manifest.sqlDeclarationComparison.evidenceGroupCounts['check-inventory-loss']>0);
    assert.equal(full.manifest.sqlDeclarationComparison.omittedEvidenceGroupCounts['check-inventory-loss'],0);
    assert.equal(counts.lostDeclarations,1);assert.equal(counts.addedDeclarations,1);
    assert.equal(counts.omittedEvidenceCount,0);
    const floor=run(1024);assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.sqlDeclarationComparison.checkInventoryComparison.lostDeclarations,1);
    assert.ok(tight.manifest.sqlDeclarationComparison.checkInventoryComparison.omittedEvidenceCount>0);assert.ok(tight.manifest.degraded);
    assert.deepEqual(tight.manifest.sqlDeclarationComparison.omittedEvidenceGroupCounts,full.manifest.sqlDeclarationComparison.evidenceGroupCounts);
    const invalid=planChange({baseSha,headSha,catalog:validShell,diffEntries:[],budget:65536,contractComparison:{...cc,sqlDeclarationComparison:{...cc.sqlDeclarationComparison,checkInventory:{status:'incomparable',reason:'missing-check-inventory',lost:[],added:[],orderChanges:[]}}}});
    assert.equal(invalid.manifest.sqlDeclarationComparison.checkInventoryComparison.status,'incomparable');assert.ok(invalid.manifest.degraded);
  }
  {
    const cc={status:'comparable',contracts:[],sqlDeclarationComparison:{status:'comparable',reason:null,declarations:[],graphLinks:[],predicateColumns:predicateColumnTest}};
    const run=budget=>planChange({baseSha,headSha,catalog:validShell,diffEntries:[],budget,contractComparison:cc});
    const full=run(65536),counts=full.manifest.sqlDeclarationComparison.checkPredicateColumnComparison;
    assert.ok(full.manifest.sqlDeclarationComparison.evidenceGroupCounts['check-predicate-column-loss']>0);
    assert.equal(full.manifest.sqlDeclarationComparison.omittedEvidenceGroupCounts['check-predicate-column-loss'],0);
    assert.equal(counts.lostWitnessVariants,1);assert.equal(counts.addedWitnessVariants,1);assert.equal(counts.omittedEvidenceCount,0);
    const floor=run(1024);assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.sqlDeclarationComparison.checkPredicateColumnComparison.lostWitnessVariants,1);
    assert.ok(tight.manifest.sqlDeclarationComparison.checkPredicateColumnComparison.omittedEvidenceCount>0);assert.ok(tight.manifest.degraded);
    assert.deepEqual(tight.manifest.sqlDeclarationComparison.omittedEvidenceGroupCounts,full.manifest.sqlDeclarationComparison.evidenceGroupCounts);
    const invalid=planChange({baseSha,headSha,catalog:validShell,diffEntries:[],budget:65536,contractComparison:{...cc,sqlDeclarationComparison:{...cc.sqlDeclarationComparison,predicateColumns:{status:'incomparable',reason:'missing-predicate-column-ledger',lost:[],added:[]}}}});
    assert.equal(invalid.manifest.sqlDeclarationComparison.checkPredicateColumnComparison.status,'incomparable');assert.ok(invalid.manifest.degraded);
  }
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

  // Test-harness evidence is configuration coverage, distinct from executed tests or HTTP.
  {
    const ids=['config:package.json','script:scripts/test-register.mjs','script:scripts/test-resolver.mjs','ci:.github/workflows/ci.yml'];
    const entries=ids.map(id=>({id,kind:id.slice(0,id.indexOf(':')),path:id.slice(id.indexOf(':')+1),module:'shared',status:'mapped',operationId:'op.v1:'+id}));
    const via=['root-package-test-script','literal-node-register','declared-root-ci-preload'];
    const edge=(from,to,n)=>({from,to,kind:'test-harness',rule:'R16 test-harness',status:'mapped',via:via[n],evidence:[{path:entries.find(e=>e.id===from).path,line:n+1,blob:String(n+1).repeat(40)}]});
    const catalog={...validShell,entries,relations:[edge(ids[0],ids[1],0),edge(ids[1],ids[2],1),edge(ids[3],ids[1],2)]};
    const run=budget=>planChange({baseSha,headSha,catalog,diffEntries:[{path:entries[2].path,status:'M'}],budget,module:'wms'});
    const full=run(65536);
    assert.equal(full.exitCode,0);
    assert.equal(full.manifest.relations.filter(r=>r.rule==='R16 test-harness').length,3);
    assert.ok(full.manifest.relations.every(r=>via.includes(r.via)&&r.evidence.every(e=>SHA_RE.test(e.blob))));
    assert.ok(full.manifest.items.find(e=>e.id===ids[0])?.reasons.some(r=>r.includes('coverage (R16 test-harness)')));
    const floor=run(1024);
    assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);
    assert.ok(tight.manifest.degraded);
    assert.ok(tight.manifest.bytes<=tight.manifest.budget);
  }

  // Guarded web navigation remains explicitly source-only in the manifest.
  // Removing its proof is distinct from an unconditional endpoint pair.
  {
    const source={id:'code:app/dashboard/Guarded.tsx',path:'app/dashboard/Guarded.tsx',module:'shared',kind:'code',status:'mapped'};
    const target={id:'page:/dashboard/integraciones/almacenes',path:'app/dashboard/integraciones/almacenes/page.tsx',module:'wms',kind:'page',status:'mapped'};
    const evidence=[
      {path:source.path,line:3,blob:'1'.repeat(40)},
      {path:source.path,line:1,blob:'1'.repeat(40),role:'framework-navigation-import'},
      {path:source.path,line:2,blob:'1'.repeat(40),role:'guarded-navigation-binding'},
      {path:source.path,line:3,blob:'1'.repeat(40),role:'guarded-navigation-comparison'},
      {path:target.path,line:1,blob:'2'.repeat(40),role:'exact-navigation-target'},
    ];
    const guarded={from:source.id,to:target.id,kind:'nav',rule:'R10 nav',via:'Link.href',status:'mapped',
      conditionalNavigation:true,reachability:'source-only',evidence};
    const base={...validShell,sha:baseSha,entries:[source,target],relations:[guarded]};
    const head={...base,sha:headSha,relations:[]};
    const diffEntries=[{path:source.path,status:'M'}], rulesDigest='1'.repeat(16);
    const compare=(relations)=>lostNavigationContracts({baseSha,headSha,base,head:{...head,relations},diffEntries,rulesDigest});
    assert.equal(compare([guarded]).contracts.length,0);
    assert.equal(compare([]).contracts.length,1);
    assert.equal(compare([{...guarded,conditionalNavigation:false}]).contracts.length,1);
    assert.equal(compare([{...guarded,via:'a.href'}]).contracts.length,1);
    assert.equal(compare([{...guarded,status:'partial'}]).contracts.length,1);
    assert.equal(compare([{...guarded,evidence:evidence.slice(0,-1)}]).reason,'invalid-head-guarded-web-evidence');
    assert.equal(compare([]).contracts[0].reachability,'source-only');
    const active={...head,relations:[guarded]};
    const plan=planChange({baseSha,headSha,diffEntries,catalog:active,module:'wms',budget:65536});
    const result=plan.manifest.relations.find(r=>r.rule==='R10 nav');
    assert.ok(result);
    assert.equal(result.conditionalNavigation,true);
    assert.equal(result.reachability,'source-only');
    assert.deepEqual(result.evidence,evidence);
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
    const nativeAlternative=compare({diffEntries:[{path:'mobile-driver/RootApp.android.tsx',status:'A'}]});
    assert.equal(nativeAlternative.contracts.length,1);assert.deepEqual(nativeAlternative.contracts[0].changedEvidence,['mobile-driver/RootApp.android.tsx']);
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
    const table='table:jobs',factory='lib/supabase-admin.ts';
    const finite={from:api,to:table,kind:'data',rule:'R7 data',status:'mapped',via:'finite-table-local-call',evidence:[ev(route,20),ev(route,10,'3'.repeat(40),'finite-table-literal'),ev(factory,9,'4'.repeat(40),'factory-return')]};
    const finiteEntries=[...entries,entry(table,m1,'data','wms')];
    const finiteBase={...base,entries:finiteEntries,relations:[finite]},finiteHead={...head,entries:finiteEntries,relations:[]};
    const finiteLoss=run(finiteBase,finiteHead,[{path:factory,status:'M'}],'regulatory');
    assert.equal(finiteLoss.contracts.length,1);assert.equal(finiteLoss.contracts[0].lostMappedCount,1);
    assert.deepEqual(finiteLoss.contracts[0].changedEvidence,[factory]);
    const finitePlan=planChange({catalog:finiteBase,baseSha:'c'.repeat(40),headSha:baseSha,diffEntries:[{path:route,status:'M'}],module:'regulatory',budget:65536});
    const edge=finitePlan.manifest.relations.find(r=>r.via==='finite-table-local-call');
    assert.ok(edge&&edge.evidence.some(e=>e.blob==='4'.repeat(40)&&e.role==='factory-return'));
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
    const relay='lib/relay-wrapper.ts',multi={...wrapper,status:'partial',hops:2,wrapperChainEvidence:[{path:relay,line:3,blob:'3'.repeat(40),role:'wrapper-forward',importLine:1}]};
    const relayLoss=compareHttpLedger(make([multi]),make([]),[{path:relay,status:'D'}]);
    assert.equal(relayLoss.losses.length,1);
    assert.deepEqual(relayLoss.losses[0].changedEvidence,[relay]);
    assert.equal(relayLoss.losses[0].baseObservations[0].wrapperChainEvidence[0].path,relay);
    assert.equal(compareHttpLedger(make([multi]),make([{...multi,wrapperChainEvidence:[{...multi.wrapperChainEvidence[0],blob:'bad'}]}]),diff).status,'incomparable');
    assert.equal(compareHttpLedger(make([row]),make([]),[{path:route,status:'D'}]).losses.length,1);
    assert.equal(compareHttpLedger(make([row]),make([]),[{path:'other.ts',status:'M'}]).losses.length,0);
    assert.equal(compareHttpLedger(make([row]),make([]),diff,'mobile').losses.length,0);
    assert.equal(compareHttpLedger(make([]),make([non]),diff).newUnresolved.length,0);
    assert.equal(compareHttpLedger(make([]),make([non]),diff).newUnprovenWrappers[0].increase,1);
    assert.equal(compareHttpLedger(make([non]),make([{...non,line:20}]),diff).newUnprovenWrappers.length,0);
    assert.equal(compareHttpLedger(make([non]),make([non,{...non,line:20}]),diff).newUnprovenWrappers[0].increase,1);
    assert.equal(compareHttpLedger(make([]),make([non]),[{path:'other.ts',status:'M'}]).newUnprovenWrappers.length,0);
    const witnessed={...non,importEvidence:{path:source,line:1,blob:non.blob},resolvedModuleEvidence:{path:wrap,blob:'2'.repeat(40),role:'resolved-import-module'}};
    const moduleOnly=compareHttpLedger(make([]),make([witnessed]),[{path:wrap,status:'M'}]);
    assert.deepEqual(moduleOnly.newUnprovenWrappers[0].changedEvidence,[wrap]);
    assert.deepEqual(moduleOnly.newUnprovenWrappers[0].headObservations[0].resolvedModuleEvidence,witnessed.resolvedModuleEvidence);
    assert.equal(moduleOnly.newUnresolved.length,0);assert.equal(moduleOnly.losses.length,0);
    assert.equal(compareHttpLedger(make([]),make([non]),[{path:wrap,status:'M'}]).newUnprovenWrappers.length,0);
    const alternative='lib/fetch.jsx';
    const ambiguous={...witnessed,resolvedModuleEvidence:undefined,ambiguousModuleEvidence:{
      role:'competing-import-modules',spec:'./fetch',selectedPath:wrap,selectedBlob:'2'.repeat(40),
      competingSources:[{path:alternative,objectId:'3'.repeat(40),type:'blob',mode:'100644'}]}};
    const lostWitness=compareHttpLedger(make([witnessed]),make([ambiguous]),[{path:alternative,status:'A'}]);
    assert.equal(lostWitness.status,'comparable');
    assert.equal(lostWitness.reducedModuleWitnesses[0].minimumReduction,1);
    assert.deepEqual(lostWitness.reducedModuleWitnesses[0].changedEvidence,[alternative]);
    assert.equal(lostWitness.losses.length,0);assert.equal(lostWitness.newUnresolved.length,0);
    assert.equal(compareHttpLedger(make([witnessed]),make([]),diff).reducedModuleWitnesses.length,0);
    assert.equal(compareHttpLedger(make([witnessed,non]),make([non]),diff).reducedModuleWitnesses.length,0);
    assert.equal(compareHttpLedger(make([witnessed]),make([{...witnessed,line:21}]),diff).reducedModuleWitnesses.length,0);
    assert.equal(compareHttpLedger(make([ambiguous]),make([witnessed]),diff).reducedModuleWitnesses.length,0);
    assert.equal(compareHttpLedger(make([witnessed]),make([{...ambiguous,ambiguousModuleEvidence:{
      ...ambiguous.ambiguousModuleEvidence,competingSources:[{path:'other/not-a-candidate.ts',objectId:'3'.repeat(40),type:'blob',mode:'100644'}]}}]),diff).status,'incomparable');
    const witnessPlan=budget=>planChange({baseSha,headSha,diffEntries:diff,catalog:head,budget,contractComparison:{...compareNavigationAtRevisions({baseSha,headSha,catalog:head,diffEntries:diff,build:({sha})=>sha===baseSha?base:head,digest:()=> '3'.repeat(16)}),httpComparison:lostWitness}});
    const witnessedFull=witnessPlan(65536);
    assert.equal(witnessedFull.manifest.httpComparison.minimumReducedModuleWitnessCount,1);
    assert.equal(witnessedFull.manifest.httpComparison.moduleWitnessEvidence.length,1);
    const witnessedFloor=witnessPlan(1024);
    const witnessedTight=witnessPlan(witnessedFloor.manifest.minimumBytes);
    assert.equal(witnessedTight.manifest.httpComparison.minimumReducedModuleWitnessCount,1);
    assert.equal(witnessedTight.manifest.httpComparison.moduleWitnessEvidence.length+witnessedTight.manifest.httpComparison.omittedModuleWitnessEvidenceCount,1);
    assert.ok(witnessedTight.manifest.degraded);
    const downgrade=compareHttpLedger(make([wrapper]),make([witnessed]),[{path:wrap,status:'M'}]);
    assert.equal(downgrade.losses[0].lostMappedCount,1);assert.equal(downgrade.newUnprovenWrappers[0].increase,1);
    assert.equal(compareHttpLedger(make([]),make([{...witnessed,importEvidence:undefined}]),diff).status,'incomparable');

    const filePath={...non,kind:'builtin-file-path-variant',status:'known-non-fetch',reason:'node-fs-file-path',declaredModule:'node:fs',declaredOperation:'readFileSync',importEvidence:{path:source,line:1,blob:non.blob}};
    const classified=compareHttpLedger(make([non]),make([filePath]),diff);
    assert.equal(classified.status,'comparable');assert.equal(classified.losses.length,0);assert.equal(classified.newUnresolved.length,0);
    assert.equal(compareHttpLedger(make([non]),make([{...filePath,declaredModule:'fake'}]),diff).status,'incomparable');
    assert.equal(compareHttpLedger(make([row]),make([filePath]),diff).losses.length,1);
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
    assert.equal(full.manifest.httpComparison.newUnprovenWrapperGroupCount,1);
    assert.equal(full.manifest.httpComparison.newUnprovenWrapperObservationCount,1);
    assert.equal(full.manifest.httpComparison.unprovenWrapperEvidence.length,1);
    assert.equal(full.manifest.httpComparison.omittedUnprovenWrapperEvidenceCount,0);

    const floor=run(1024);
    assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.httpComparison.reducedContractCount,1);
    assert.ok(tight.manifest.httpComparison.omittedEvidenceCount>0);
    assert.equal(tight.manifest.httpComparison.newUnprovenWrapperObservationCount,1);
    assert.equal(tight.manifest.httpComparison.unprovenWrapperEvidence.length+tight.manifest.httpComparison.omittedUnprovenWrapperEvidenceCount,1);

    assert.ok(tight.manifest.degraded);
    assert.equal(Buffer.byteLength(tight.serialized,'utf8'),tight.manifest.bytes);
  }

  {
    const src='ci:.github/workflows/ci.yml',dst='script:scripts/test-register.mjs';
    const entries=[{id:src,kind:'ci',path:'.github/workflows/ci.yml',module:'shared',blob:'1'.repeat(40)},
      {id:dst,kind:'script',path:'scripts/test-register.mjs',module:'shared',blob:'2'.repeat(40)}].map(e=>({...e,status:'mapped',operationId:'op.v1:'+e.id}));
    const row={from:src,to:dst,kind:'test-harness',rule:'R16 test-harness',status:'mapped',via:'declared-root-ci-preload',evidence:[{path:entries[0].path,blob:entries[0].blob,line:10}]};
    const base={...validShell,sha:baseSha,entries,relations:[row,{...row,evidence:[{...row.evidence[0],line:20}]}]};
    const head={...validShell,sha:headSha,entries,relations:[{...row,evidence:[{...row.evidence[0],line:12}]}]};
    const diff=[{path:entries[0].path,status:'M'}],compare=compareHarnessEvidence(base,head,diff);
    assert.equal(compare.status,'comparable');assert.equal(compare.contracts.length,1);
    assert.equal(compare.contracts[0].baseCount,2);assert.equal(compare.contracts[0].headCount,1);
    assert.equal(compare.contracts[0].reduction,1);assert.equal(compare.contracts[0].baseEvidence.length,2);
    assert.equal(compareHarnessEvidence({...base,relations:[row]},head,diff).contracts.length,0);
    assert.equal(compareHarnessEvidence(base,{...head,relations:[]},[{path:entries[1].path,status:'D'}]).contracts[0].reduction,2);
    assert.equal(compareHarnessEvidence(base,head,[{path:'other.mjs',status:'M'}]).contracts.length,0);
    assert.equal(compareHarnessEvidence(base,{...head,relations:[{...row,via:'unexpected'}]},diff).status,'incomparable');
    assert.equal(compareHarnessEvidence(base,{...head,relations:[{...row,evidence:[{...row.evidence[0],blob:'3'.repeat(40)}]}]},diff).status,'incomparable');
    const cc=compareNavigationAtRevisions({baseSha,headSha,catalog:head,diffEntries:diff,build:({sha})=>sha===baseSha?base:head,digest:()=> '3'.repeat(16)});
    assert.deepEqual(cc.harnessComparison,compare);
    const run=budget=>planChange({baseSha,headSha,diffEntries:diff,catalog:head,budget,contractComparison:cc});
    const full=run(65536);assert.equal(full.manifest.harnessComparison.lostDeclarationCount,1);
    assert.equal(full.manifest.harnessComparison.evidence.length,1);
    const floor=run(1024);assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes);assert.equal(tight.exitCode,0);
    assert.equal(tight.manifest.harnessComparison.lostDeclarationCount,1);
    assert.equal(tight.manifest.harnessComparison.omittedEvidenceCount,1);assert.equal(tight.manifest.degraded,true);
    assert.equal(Buffer.byteLength(tight.serialized,'utf8'),tight.manifest.bytes);
  }

  {
    const from={id:'ci:.github/workflows/mobile-apk.yml',kind:'ci',path:'.github/workflows/mobile-apk.yml',module:'shared',blob:'1'.repeat(40)},
      to={id:'config:mobile-driver/package.json',kind:'config',path:'mobile-driver/package.json',module:'mobile',blob:'2'.repeat(40)};
    const relation={from:from.id,to:to.id,kind:'test-harness',rule:'R16 test-harness',status:'mapped',via:'declared-mobile-ci-typecheck',
      evidence:[{path:from.path,blob:from.blob,line:28,role:'checkout'},{path:from.path,blob:from.blob,line:54,role:'working-directory'},
        {path:from.path,blob:from.blob,line:55,role:'typecheck-invocation'},{path:to.path,blob:to.blob,line:10,role:'package-script'}]};
    const base={entries:[from,to],relations:[relation]},diff=[{path:to.path,status:'M'}];
    assert.equal(compareHarnessEvidence(base,base,diff).status,'comparable');
    assert.equal(compareHarnessEvidence(base,base,diff).contracts.length,0);
    const loss=compareHarnessEvidence(base,{...base,relations:[]},diff);
    assert.equal(loss.status,'comparable');assert.equal(loss.contracts.length,1);
    assert.equal(loss.contracts[0].reduction,1);
    assert.deepEqual(loss.contracts[0].baseEvidence.map(e=>e.role),['checkout','working-directory','typecheck-invocation','package-script']);
    const wrong=r=>compareHarnessEvidence(base,{...base,relations:[r]},diff).status;
    for(const change of [{role:'checkout'},{path:from.path},{blob:'3'.repeat(40)},{line:0}])
      assert.equal(wrong({...relation,evidence:[...relation.evidence.slice(0,3),{...relation.evidence[3],...change}]}),'incomparable');
    assert.equal(wrong({...relation,evidence:relation.evidence.slice(0,3)}),'incomparable');
    assert.equal(wrong({...relation,evidence:[relation.evidence[1],relation.evidence[0],...relation.evidence.slice(2)]}),'incomparable');
    assert.equal(wrong({...relation,via:'declared-root-ci-package-suite'}),'incomparable');
    assert.equal(wrong({...relation,to:'config:package.json'}),'incomparable');
  }

  {
    const path='tests/path-transform.test.ts',modulePath='lib/auth-flow.ts',blob='1'.repeat(40),moduleBlob='2'.repeat(40),id='test:'+path;
    const row={path,blob,line:4,kind:'local-path-transform-variant',sourceScope:'test',status:'known-non-fetch',reason:'local-literal-path-validation',
      declaredOperation:'safeInternalPath',declaredModule:modulePath,targetPath:'/api/example',sourceIds:[id],targetIds:[],
      importEvidence:{path,blob,line:1},localPathTransformEvidence:{scope:'literal-arguments-static-definition',spec:'../lib/auth-flow',
        argumentLines:[4,4],definition:{path:modulePath,blob:moduleBlob,operation:'safeInternalPath',definitionLine:21,parameterLines:[21,21],checkLines:[22,23,24,25],resultLines:[26,27]}}};
    const ledger=observations=>({scope:'direct-wrapper-browser-and-form-static-observations',coverageComplete:false,invalidObservationCount:0,observations,observationCount:observations.length});
    const entries=[{id,path,blob,kind:'test',module:'shared'},{id:'code:'+modulePath,path:modulePath,blob:moduleBlob,kind:'code',module:'shared'}];
    const base={entries,httpCallsiteLedger:ledger([row])},diff=[{path:modulePath,status:'M'}];
    const unchanged=compareHttpLedger(base,base,diff);
    assert.equal(unchanged.status,'comparable');assert.equal(unchanged.losses.length,0);assert.equal(unchanged.newUnprovenWrappers.length,0);
    const unproved={path,blob,line:4,kind:'wrapper-candidate',sourceScope:'test',status:'unproven-wrapper',reason:'wrapper-chain-unproven',
      targetPath:row.targetPath,sourceIds:[id],targetIds:[],importEvidence:row.importEvidence,resolvedModuleEvidence:{path:modulePath,blob:'3'.repeat(40),role:'resolved-import-module'}};
    const head={entries:[entries[0],{...entries[1],blob:'3'.repeat(40)}],httpCallsiteLedger:ledger([unproved])};
    const lostProof=compareHttpLedger(base,head,diff);
    assert.equal(lostProof.status,'comparable');assert.equal(lostProof.newUnprovenWrappers.length,1);
    assert.equal(lostProof.newUnprovenWrappers[0].increase,1);assert.deepEqual(lostProof.newUnprovenWrappers[0].changedEvidence,[modulePath]);
    assert.equal(lostProof.losses.length,0);
    assert.equal(compareHttpLedger(base,{...head,httpCallsiteLedger:ledger([row])},diff).status,'incomparable');
    assert.equal(compareHttpLedger(base,{...base,httpCallsiteLedger:ledger([{...row,localPathTransformEvidence:undefined}])},diff).status,'incomparable');
    assert.equal(compareHttpLedger(base,{...base,httpCallsiteLedger:ledger([{...row,targetIds:['api:GET /api/example']}])},diff).status,'incomparable');
  }

  {
    const path='tests/platform-telemetry.test.ts',modulePath='lib/platform-telemetry.ts',blob='1'.repeat(40),moduleBlob='2'.repeat(40),id='test:'+path;
    const row={path,blob,line:76,kind:'local-path-redaction-variant',sourceScope:'test',status:'known-non-fetch',reason:'local-literal-path-redaction',
      declaredOperation:'normalizeTelemetryPath',declaredModule:modulePath,targetPath:'/regulatory/d/synthetic',sourceIds:[id],targetIds:[],
      importEvidence:{path,blob,line:5},localPathRedactionEvidence:{scope:'literal-argument-static-redaction-definition',spec:'../lib/platform-telemetry.ts',
        argumentLines:[76],definition:{path:modulePath,blob:moduleBlob,operation:'normalizeTelemetryPath',definitionLine:19,parameterLine:19,statementLines:[20,21,22,26]}}};
    const ledger=observations=>({scope:'direct-wrapper-browser-and-form-static-observations',coverageComplete:false,invalidObservationCount:0,observations,observationCount:observations.length});
    const entries=[{id,path,blob,kind:'test',module:'shared'},{id:'code:'+modulePath,path:modulePath,blob:moduleBlob,kind:'code',module:'shared'}];
    const base={entries,httpCallsiteLedger:ledger([row])},diff=[{path:modulePath,status:'M'}];
    const unchanged=compareHttpLedger(base,base,diff);
    assert.equal(unchanged.status,'comparable');assert.equal(unchanged.losses.length,0);assert.equal(unchanged.newUnprovenWrappers.length,0);
    const unproved={path,blob,line:76,kind:'wrapper-candidate',sourceScope:'test',status:'unproven-wrapper',reason:'wrapper-chain-unproven',
      targetPath:row.targetPath,sourceIds:[id],targetIds:[],importEvidence:row.importEvidence,resolvedModuleEvidence:{path:modulePath,blob:'3'.repeat(40),role:'resolved-import-module'}};
    const head={entries:[entries[0],{...entries[1],blob:'3'.repeat(40)}],httpCallsiteLedger:ledger([unproved])};
    const lostProof=compareHttpLedger(base,head,diff);
    assert.equal(lostProof.status,'comparable');assert.equal(lostProof.newUnprovenWrappers.length,1);
    assert.equal(lostProof.newUnprovenWrappers[0].increase,1);assert.deepEqual(lostProof.newUnprovenWrappers[0].changedEvidence,[modulePath]);
    assert.equal(lostProof.losses.length,0);
    assert.equal(compareHttpLedger(base,{...head,httpCallsiteLedger:ledger([row])},diff).status,'incomparable');
    assert.equal(compareHttpLedger(base,{...base,httpCallsiteLedger:ledger([{...row,localPathRedactionEvidence:undefined}])},diff).status,'incomparable');
    assert.equal(compareHttpLedger(base,{...base,httpCallsiteLedger:ledger([{...row,targetIds:['api:GET /api/example']}])},diff).status,'incomparable');
  }

  // Pair endpoints and graph evidence while honoring the same strict byte floor.
  {
    const changed={id:'table:a',kind:'data',path:'supabase/migrations/a.sql',module:'wms',area:'data',status:'mapped',operationId:'op.v1:table:a'};
    const other={id:'table:b',kind:'data',path:'supabase/migrations/b.sql',module:'tms',area:'data',status:'mapped',operationId:'op.v1:table:b'};
    const extras=Array.from({length:35},(_,i)=>({id:'code:lib/x'+i+'.ts',kind:'code',path:'lib/x'+i+'.ts',module:'wms',status:'mapped',operationId:'op.v1:code:lib/x'+i+'.ts'}));
    const fk={from:changed.id,to:other.id,kind:'sql-foreign-key',rule:'R18 sql-fk',status:'partial',via:'explicit-top-level-fk-ddl',
      declarationState:'unnamed-history-only',sourceIdentity:'public.a',targetIdentity:'public.b',constraintName:null,sourceColumns:['tenant_id','id'],targetColumns:['tenant_id','id'],
      actions:{delete:'set null',deleteColumns:['id']},clauseIndex:1,evidence:[{path:changed.path,blob:'1'.repeat(40),line:10,role:'fk-declaration'}]};
    const catalog={...validShell,entries:[changed,other,...extras],relations:[fk,...extras.map(e=>({from:changed.id,to:e.id,kind:'import',rule:'R1 import',status:'mapped',evidence:[{path:changed.path,line:1}]}))]};
    const run=budget=>planChange({baseSha,headSha,catalog,diffEntries:[{path:changed.path,status:'M'}],budget,module:'wms'});
    const full=run(65536),floor=run(1024);
    assert.ok(full.manifest.items.some(i=>i.id===other.id));assert.equal(full.manifest.relations.find(r=>r.rule==='R18 sql-fk')?.actions.deleteColumns[0],'id');
    assert.equal(full.manifest.relations.find(r=>r.rule==='R18 sql-fk').evidence[0].blob,'1'.repeat(40));
    assert.equal(floor.exitCode,2);
    const tight=run(floor.manifest.minimumBytes+3500);
    assert.equal(tight.exitCode,0);assert.ok(tight.manifest.relations.length>0);
    assert.ok(tight.manifest.relations.every(r=>tight.manifest.items.some(i=>i.id===r.from)&&tight.manifest.items.some(i=>i.id===r.to)));
    assert.ok(tight.manifest.bytes<=tight.manifest.budget);assert.ok(tight.manifest.degraded);
    assert.equal(tight.serialized,run(floor.manifest.minimumBytes+3500).serialized);
  }

  {
    const source='supabase/migrations/fk.sql',target='supabase/migrations/table.sql',e={path:source,line:10,blob:'1'.repeat(40)};
    const tableA={id:'table:a',kind:'data',path:source,module:'wms',status:'mapped',operationId:'op.v1:table:a'};
    const tableB={id:'table:b',kind:'data',path:target,module:'wms',status:'mapped',operationId:'op.v1:table:b'};
    const fk={sourceIdentity:'public.a',targetIdentity:'public.b',sourceColumns:['tenant_id','id'],targetColumns:['tenant_id','id'],constraintName:'fk',actions:{delete:'set null',deleteColumns:['id']},...e};
    const link={...fk,from:tableA.id,to:tableB.id,rule:'R18 sql-fk',kind:'sql-foreign-key',status:'mapped',evidence:[e,{path:target,line:1,blob:'2'.repeat(40)}]};
    const make=(sha,d,rels)=>({...validShell,sha,entries:[tableA,tableB],relations:rels,sqlLineage:{triggerLineage:{databaseState:'not-verified',explicitOrderComparable:true,triggers:[]},foreignKeyLineage:{databaseState:'not-verified',explicitOrderComparable:true,named:d?[{latestExplicitDeclaration:d}]:[],declarations:d?[d]:[]}}});
    const base=make(baseSha,fk,[link]),head=make(headSha,{...fk,actions:{delete:'cascade'}},[]);
    const diff=[{path:source,status:'M'}],result=compareSqlDeclarationEvidence(base,head,diff);
    assert.equal(result.status,'comparable');assert.equal(result.declarations.length,1);assert.equal(result.graphLinks.length,1);
    assert.equal(result.declarations[0].reduction,1);
    assert.equal(compareSqlDeclarationEvidence(base,make(headSha,{...fk,line:22},[link]),diff).declarations.length,0);
    assert.equal(compareSqlDeclarationEvidence(base,make(headSha,fk,[]),[{path:target,status:'D'}]).graphLinks.length,1);
    assert.equal(compareSqlDeclarationEvidence(base,head,[{path:'other.sql',status:'M'}]).declarations.length,0);
    assert.equal(compareSqlDeclarationEvidence(base,head,diff,'mobile').declarations.length,0);
    assert.equal(compareSqlDeclarationEvidence(base,make(headSha,{...fk,blob:'bad'},[]),diff).status,'incomparable');
    assert.equal(compareSqlDeclarationEvidence(base,{...head,sqlLineage:null},diff).status,'incomparable');
    const cc={status:'comparable',contracts:[],sqlDeclarationComparison:result};
    const run=budget=>planChange({baseSha,headSha,catalog:head,diffEntries:diff,budget,contractComparison:cc});
    const full=run(65536);assert.equal(full.manifest.sqlDeclarationComparison.lostDeclarations,1);
    assert.equal(full.manifest.sqlDeclarationComparison.lostGraphLinks,1);assert.equal(full.manifest.sqlDeclarationComparison.evidence.length,2);
    const floor=run(1024);assert.equal(floor.exitCode,2);const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.sqlDeclarationComparison.lostDeclarations,1);
    assert.ok(tight.manifest.sqlDeclarationComparison.omittedEvidenceCount>0);assert.ok(tight.manifest.degraded);
    assert.equal(Buffer.byteLength(tight.serialized,'utf8'),tight.manifest.bytes);
  }

  {
    const source='app/api/jobs/route.ts',ddl='supabase/migrations/jobs.sql',blob='1'.repeat(40);
    const entries=[{id:'api:GET /api/jobs',path:source,kind:'handler',module:'wms',status:'mapped',operationId:'op.v1:GET /api/jobs'},
      {id:'table:jobs',path:ddl,kind:'data',module:'wms',status:'mapped',operationId:'op.v1:table:jobs'}];
    const ref={path:source,blob,line:6,fromLine:5,tableLiteralLine:5,clientBindingLine:3,factoryImportLine:1,table:'jobs',column:'id',operation:'select',clientKind:'admin',origin:'direct-factory',status:'unique-migration-declaration',
      tableIdentity:'public.jobs',definition:{path:ddl,blob:'2'.repeat(40),line:3,origin:'standard-migration'}};
    const diagnostic={path:source,blob,line:9,table:'jobs',operation:'select',clientKind:'admin',origin:'direct-factory',clientBindingLine:3,factoryImportLine:1,status:'diagnostic-only',reason:'wildcard-projection'};
    const make=(sha,refs)=>({...validShell,sha,entries,columnUseLedger:{coverageComplete:false,status:'static-factory-proof',withheldCount:0,
      factoryEvidenceByKind:{admin:{path:'lib/supabase-admin.ts',blob,importLine:1,returnLine:11},ssr:{path:'lib/supabase/server.ts',blob,importLine:1,returnLine:17}},observationCount:refs.length+1,
      observations:[diagnostic,...refs.map(r=>({...r,status:'literal-columns',columns:[r.column]}))]},
      columnLinkLedger:{coverageComplete:false,databaseState:'not-verified',referenceCount:refs.length,links:refs}});
    const base=make(baseSha,[ref,{...ref,line:7}]),head=make(headSha,[{...ref,status:'unresolved',reason:'no-explicit-migration-column',definition:undefined}]);
    const diff=[{path:source,status:'M'}],compare=compareColumnEvidence(base,head,diff);
    assert.equal(compare.status,'comparable');assert.equal(compare.contracts.length,1);
    assert.equal(compare.contracts[0].lostReferences,1);assert.equal(compare.contracts[0].lostMigration,2);
    assert.equal(compare.contracts[0].newUnresolved,1);
    assert.equal(compareColumnEvidence(make(baseSha,[ref]),make(headSha,[{...ref,line:20}]),diff).contracts.length,0);
    assert.equal(compareColumnEvidence(base,head,[{path:ddl,status:'D'}]).contracts.length,1);
    assert.equal(compareColumnEvidence(base,head,[{path:'other.ts',status:'M'}]).contracts.length,0);
    assert.equal(compareColumnEvidence(base,head,diff,'mobile').contracts.length,0);
    const changedClient=compareColumnEvidence(make(baseSha,[ref]),make(headSha,[{...ref,clientKind:'ssr'}]),diff);
    assert.equal(changedClient.contracts.length,1);assert.equal(changedClient.contracts[0].clientKind,'admin');assert.equal(changedClient.contracts[0].lostMigration,1);
    const callPath='app/dashboard/jobs/page.tsx',call={path:callPath,blob:'3'.repeat(40),line:10,argumentIndex:0,clientBindingLine:9,factoryImportLine:1};
    const param={...ref,origin:'proven-parameter-call',parameterLine:4,functionLine:4,clientBindingLine:undefined,factoryImportLine:undefined,callEvidence:[call,{...call,line:12}]};
    const paramBase=make(baseSha,[param]),paramHead=make(headSha,[{...param,callEvidence:[call]}]);
    const callDiff=[{path:callPath,status:'M'}],paramLoss=compareColumnEvidence(paramBase,paramHead,callDiff);
    assert.equal(paramLoss.contracts.length,1);assert.equal(paramLoss.contracts[0].lostParameterProofVariants,1);
    assert.equal(paramLoss.contracts[0].lostReferences,0);
    const paramPlan=planChange({catalog:paramHead,baseSha,headSha,diffEntries:callDiff,budget:65536,contractComparison:{status:'comparable',contracts:[],columnComparison:paramLoss}});
    assert.equal(paramPlan.manifest.columnEvidence.referenceCount,1);
    assert.equal(paramPlan.manifest.columnEvidence.evidence[0].callEvidence[0].path,callPath);
    assert.equal(paramPlan.manifest.columnComparison.lostParameterProofVariants,1);
    const forwardPath='lib/forward.ts',hop={path:forwardPath,blob:'4'.repeat(40),line:20,argumentIndex:0,parameterLine:19,functionLine:19};
    const forwarded={...param,callEvidence:[{...call,forwarding:[hop]}]},fwBase=make(baseSha,[forwarded]),fwHead=make(headSha,[]);
    const fwDiff=[{path:forwardPath,status:'M'}],fwLoss=compareColumnEvidence(fwBase,fwHead,fwDiff);
    assert.equal(fwLoss.contracts.length,1);assert.equal(fwLoss.contracts[0].lostParameterProofVariants,1);
    assert.equal(compareColumnEvidence(fwBase,make(headSha,[{...forwarded,callEvidence:[{...call,forwarding:[{...hop,blob:'bad'}]}]}]),fwDiff).status,'incomparable');
    const tuple={...ref,origin:'literal-tuple-map',tupleEvidence:{mapLine:22,definitionLine:12,rowLine:14,tupleIndex:0}};
    const tupleHead=make(headSha,[tuple]);
    const tuplePlan=planChange({catalog:tupleHead,baseSha,headSha,diffEntries:diff,budget:65536});
    assert.equal(tuplePlan.manifest.columnEvidence.evidence[0].tupleEvidence.tupleIndex,0);
    assert.equal(compareColumnEvidence(make(baseSha,[tuple]),make(headSha,[{...tuple,tupleEvidence:{...tuple.tupleEvidence,tupleIndex:1}}]),diff).contracts.length,0);
    assert.equal(compareColumnEvidence(make(baseSha,[tuple]),make(headSha,[{...tuple,tupleEvidence:{...tuple.tupleEvidence,tupleIndex:-1}}]),diff).status,'incomparable');
    const providerPath='lib/provider.ts',provider={path:providerPath,blob:'5'.repeat(40),propertyKey:'db',functionLine:2,returnLine:5,clientBindingLine:3,factoryImportLine:1,providerCallLine:8,objectBindingLine:8};
    const obj={...param,origin:'proven-object-parameter-call',propertyKey:'db',destructureLine:5,callEvidence:[{path:callPath,blob:'3'.repeat(40),line:10,argumentIndex:0,objectProvider:provider}]};
    const objBase=make(baseSha,[obj]),objHead=make(headSha,[]);
    const objDiff=[{path:providerPath,status:'M'}],objLoss=compareColumnEvidence(objBase,objHead,objDiff);
    assert.equal(objLoss.contracts.length,1);assert.equal(objLoss.contracts[0].lostParameterProofVariants,1);
    const objPlan=planChange({catalog:objBase,baseSha:'c'.repeat(40),headSha:baseSha,diffEntries:objDiff,budget:65536});
    assert.equal(objPlan.manifest.columnEvidence.evidence[0].callEvidence[0].objectProvider.path,providerPath);
    assert.equal(compareColumnEvidence(objBase,make(headSha,[{...obj,callEvidence:[{...obj.callEvidence[0],objectProvider:{...provider,blob:'bad'}}]}]),objDiff).status,'incomparable');
    const candidatePath='supabase/migrations/20260101000000_jobs.sql',candidatePath2='supabase/migrations/20260201000000_jobs.sql';
    const candidate={path:candidatePath,blob:'6'.repeat(40),line:3,clauseIndex:0,tableIdentity:'jobs',origin:'standard-migration',qualification:'unqualified',form:'create-table'};
    const candidate2={...candidate,path:candidatePath2,tableIdentity:'public.jobs',qualification:'qualified'};
    const amb={...ref,status:'unresolved',reason:'ambiguous-standard-table-declaration',definition:undefined,candidateEvidence:[candidate,candidate2]};
    const ambBase=make(baseSha,[amb]),ambHead=make(headSha,[{...amb,candidateEvidence:[candidate2]}]);
    const ambDiff=[{path:candidatePath,status:'D'}],ambLoss=compareColumnEvidence(ambBase,ambHead,ambDiff);
    assert.equal(ambLoss.status,'comparable');assert.equal(ambLoss.contracts.length,1);
    assert.equal(ambLoss.contracts[0].lostAmbiguousCandidateWitnesses,1);
    assert.equal(ambLoss.contracts[0].lostMigration,0);
    const ambPlan=planChange({catalog:ambBase,baseSha:'c'.repeat(40),headSha:baseSha,diffEntries:ambDiff,budget:65536});
    assert.equal(ambPlan.manifest.columnEvidence.evidence[0].columns[0].candidateEvidence.length,2);
    assert.equal(compareColumnEvidence(ambBase,make(headSha,[{...amb,candidateEvidence:[{...candidate,line:15},candidate2]}]),ambDiff).contracts.length,0);
    assert.equal(compareColumnEvidence(ambBase,make(headSha,[ref]),ambDiff).contracts.length,0);
    assert.equal(compareColumnEvidence(ambBase,make(headSha,[{...amb,candidateEvidence:[{...candidate,blob:'bad'}]}]),ambDiff).status,'incomparable');
    const shapedAmb={...amb,candidateEvidence:[{...candidate,definitionDigest:'1'.repeat(64),conditional:true},{...candidate2,definitionDigest:'2'.repeat(64)}]};
    const ambShapeChange=compareColumnEvidence(make(baseSha,[shapedAmb]),make(headSha,[{...shapedAmb,candidateEvidence:[{...shapedAmb.candidateEvidence[0],definitionDigest:'3'.repeat(64)},shapedAmb.candidateEvidence[1]]}]),ambDiff);
    assert.equal(ambShapeChange.contracts.length,1);assert.equal(ambShapeChange.contracts[0].changedAmbiguousCandidateShapes,1);
    assert.equal(ambShapeChange.contracts[0].lostAmbiguousCandidateWitnesses,0);
    const mutation='supabase/migrations/20260102000000_jobs_shape.sql';
    const makeShape=ws=>({scope:'explicit-column-shape-ddl',databaseState:'not-verified',signature:createHash('sha256').update(JSON.stringify(ws.map(e=>[e.kind,e.form,e.origin,e.conditional??null,e.action??null,e.definitionDigest])),'utf8').digest('hex'),witnesses:ws});
    const declaration={...ref.definition,kind:'declare',form:'create-table',conditional:false,definitionDigest:'1'.repeat(64)};
    const alteration={path:mutation,blob:'4'.repeat(40),line:10,origin:'standard-migration',kind:'shape-mutation',form:'alter-column',action:'drop-not-null',definitionDigest:'2'.repeat(64)};
    const oldShape={...ref,shapeEvidence:makeShape([declaration])},newShape={...ref,shapeEvidence:makeShape([declaration,alteration])};
    const shaped=(sha,rs,comparable=true)=>{const c=make(sha,rs);c.columnLinkLedger.shapeOrderComparable=comparable;c.columnLinkLedger.shapeEvidenceCount=rs.filter(r=>r.shapeEvidence).length;return c;};
    const shapeBase=shaped(baseSha,[oldShape]),shapeHead=shaped(headSha,[newShape]),shapeDiff=[{path:mutation,status:'A'}];
    const shapeChange=compareColumnEvidence(shapeBase,shapeHead,shapeDiff);
    assert.equal(shapeChange.shapeComparisonStatus,'comparable');assert.equal(shapeChange.contracts.length,1);
    assert.equal(shapeChange.contracts[0].changedShapeEvidence,1);assert.equal(shapeChange.contracts[0].lostMigration,0);
    const shapePlan=planChange({catalog:shapeHead,baseSha,headSha,diffEntries:shapeDiff,budget:65536,contractComparison:{status:'comparable',contracts:[],columnComparison:shapeChange}});
    assert.equal(shapePlan.manifest.columnComparison.changedShapeEvidence,1);
    assert.equal(shapePlan.manifest.columnEvidence.evidence[0].columns[0].shapeEvidence.witnesses[1].path,mutation);
    assert.equal(compareColumnEvidence(shapeHead,shaped(headSha,[{...newShape,shapeEvidence:makeShape([declaration,{...alteration,line:22}])}]),shapeDiff).contracts.length,0);
    assert.equal(compareColumnEvidence(shapeBase,shaped(headSha,[{...oldShape,shapeEvidence:{...oldShape.shapeEvidence,signature:'3'.repeat(64)}}]),diff).status,'incomparable');
    assert.equal(compareColumnEvidence(shapeBase,shaped(headSha,[ref],false),diff).shapeComparisonStatus,'incomparable');
    assert.equal(compareColumnEvidence(base,make(headSha,[{...ref,blob:'bad'}]),diff).status,'incomparable');
    const cc={status:'comparable',contracts:[],columnComparison:compare};
    const run=budget=>planChange({catalog:head,baseSha,headSha,diffEntries:diff,budget,contractComparison:cc});
    const full=run(65536);assert.equal(full.manifest.columnEvidence.referenceCount,1);
    assert.equal(full.manifest.columnEvidence.unresolvedCount,1);assert.equal(full.manifest.columnEvidence.diagnosticCount,1);
    assert.equal(full.manifest.columnComparison.lostMigration,2);assert.equal(full.manifest.columnComparison.evidence.length,1);
    const floor=run(1024);assert.equal(floor.exitCode,2);const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.columnComparison.lostMigration,2);
    assert.equal(tight.manifest.columnEvidence.omittedReferenceCount,1);assert.ok(tight.manifest.degraded);
    const migration=planChange({catalog:base,baseSha:'c'.repeat(40),headSha:baseSha,diffEntries:[{path:ddl,status:'M'}],budget:65536});
    assert.equal(migration.manifest.columnEvidence.standardCount,2);
    assert.equal(migration.manifest.columnEvidence.evidence[0].columns[0].definition.blob,'2'.repeat(40));
  }

  {
    const route='app/api/guard/route.ts',provider='lib/auth-context.ts',blob='1'.repeat(40),pblob='2'.repeat(40),nextBlob='3'.repeat(40);
    const e={id:'api:GET /api/guard',kind:'handler',path:route,method:'GET',line:4,blob,module:'shared',status:'mapped',operationId:'op.v1:GET /api/guard'};
    const p={id:'code:'+provider,kind:'code',path:provider,line:1,blob:pblob,module:'shared',status:'mapped',operationId:provider};
    const w={method:'GET',handlerLine:4,providerPath:provider,providerName:'getAuthenticatedContext',providerBlob:pblob,providerLine:12,category:'session-context',
      via:'direct-guard',region:'top-level-block',importLine:1,bindingLine:5,callLine:5,guardLine:6,denialLine:6,denialStatus:401};
    const row={id:e.id,path:route,method:'GET',line:4,blob,status:'static-guard-witness',witnesses:[w]};
    const make=(sha,rs,providerEntry=p,entries=[e,providerEntry])=>({...validShell,sha,entries,accessGuardLedger:{
      scope:'explicit-local-rejection-witnesses',coverageComplete:false,runtimeAuthorization:'not-verified',methodCount:rs.length,
      witnessedMethods:rs.filter(r=>r.witnesses.length).length,witnessCount:rs.reduce((n,r)=>n+r.witnesses.length,0),rows:rs}});
    const b=make(baseSha,[row]),h=make(headSha,[{...row,status:'not-statically-verified',witnesses:[]}]);
    const d=[{path:route,status:'M'}],loss=compareAccessGuardEvidence(b,h,d);
    assert.equal(loss.status,'comparable');assert.equal(loss.contracts.length,1);assert.equal(loss.contracts[0].lostWitnesses,1);
    assert.equal(compareAccessGuardEvidence(b,make(headSha,[{...row,witnesses:[{...w,guardLine:9,denialLine:9}]}]),d).contracts.length,0);
    const rev=compareAccessGuardEvidence(b,make(headSha,[{...row,witnesses:[{...w,providerBlob:nextBlob}]}],{...p,blob:nextBlob}),[{path:provider,status:'M'}]);
    assert.equal(rev.contracts[0].changedProviderRevisions,1);assert.equal(rev.contracts[0].lostWitnesses,0);
    assert.equal(compareAccessGuardEvidence(b,h,[{path:'other.ts',status:'M'}]).contracts.length,0);
    assert.equal(compareAccessGuardEvidence(b,make(headSha,[{...row,witnesses:[{...w,providerBlob:'bad'}]}]),d).status,'incomparable');
    assert.equal(compareAccessGuardEvidence(validShell,validShell,d),null);
    const newcomer={...e,id:'api:POST /api/guard',method:'POST',line:15,operationId:'op.v1:POST /api/guard'};
    const added=compareAccessGuardEvidence(b,make(headSha,[row,{...row,id:newcomer.id,method:'POST',line:15,status:'not-statically-verified',witnesses:[]}],p,[e,p,newcomer]),d);
    assert.equal(added.contracts.find(r=>r.id===newcomer.id).newUnverifiedMethod,1);
    const cc={status:'comparable',contracts:[],accessGuardComparison:loss};
    const run=budget=>planChange({catalog:h,baseSha,headSha,diffEntries:d,budget,contractComparison:cc});
    const full=run(65536);assert.equal(full.manifest.accessGuardComparison.lostWitnesses,1);assert.equal(full.manifest.accessGuardComparison.evidence.length,1);
    const floor=run(1024);assert.equal(floor.exitCode,2);const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.accessGuardComparison.omittedEvidenceCount,1);assert.ok(tight.manifest.degraded);
  }

  {
    const path='supabase/migrations/20260101000000_rls.sql',blob='1'.repeat(40);
    const e={path,blob,line:3,origin:'standard-migration',kind:'policy-create',schema:'public',table:'jobs',tableIdentity:'public.jobs',name:'tenant_read',statementDigest:'1'.repeat(64)};
    const side=declarations=>({scope:'explicit-rls-ddl-witnesses',databaseState:'not-verified',declarations,opaque:[],issues:[],finite:{expanded:[],unexpanded:[],issues:[]},privileges:{scope:'explicit-top-level-privilege-witnesses',databaseState:'not-verified',declarations:[],opaque:[],issues:[],conditional:[],classifications:[]}});
    const b={...validShell,sha:baseSha,sqlLineage:{rlsLineage:side([e])}},h={...validShell,sha:headSha,sqlLineage:{rlsLineage:side([{...e,statementDigest:'2'.repeat(64)}])}};
    const d=[{path,status:'M'}],r=compareRlsEvidence(b,h,d);
    assert.equal(r.status,'comparable');assert.equal(r.contracts.length,1);assert.equal(r.contracts[0].fingerprintChanged,true);
    assert.equal(compareRlsEvidence(b,h,[{path:'other.ts',status:'M'}]).contracts.length,0);
    const cc={status:'comparable',contracts:[],rlsComparison:r};
    const run=budget=>planChange({catalog:h,baseSha,headSha,diffEntries:d,budget,contractComparison:cc});
    const full=run(65536);assert.equal(full.manifest.rlsComparison.changedExplicitGroups,1);assert.equal(full.manifest.rlsComparison.lostExplicitWitnesses,0);assert.equal(full.manifest.rlsComparison.evidence.length,1);
    const floor=run(1024);assert.equal(floor.exitCode,2);const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.rlsComparison.omittedEvidenceCount,1);assert.ok(tight.manifest.degraded);
    const expanded={path,blob,line:3,origin:'standard-migration',kind:'rls',tableIdentity:'public.jobs',tableLine:4,templateLine:5,blockOrdinal:0,tableOrdinal:0,templateOrdinal:0,statementDigest:'3'.repeat(64)};
    const finiteBase={...b,sqlLineage:{rlsLineage:{...side([e]),finite:{expanded:[expanded],unexpanded:[],issues:[]}}}};
    const finiteHead={...h,sqlLineage:{rlsLineage:{...side([e]),finite:{expanded:[{...expanded,statementDigest:'4'.repeat(64)}],unexpanded:[],issues:[]}}}};
    const finite=compareRlsEvidence(finiteBase,finiteHead,d);assert.equal(finite.finite.status,'comparable');assert.equal(finite.finite.contracts.length,1);
    const planned=planChange({catalog:finiteHead,baseSha,headSha,diffEntries:d,budget:65536,contractComparison:{status:'comparable',contracts:[],rlsComparison:finite}});
    assert.equal(planned.manifest.rlsComparison.changedFiniteGroups,1);assert.equal(planned.manifest.rlsComparison.lostFiniteWitnesses,1);assert.equal(planned.manifest.rlsComparison.newFiniteWitnesses,1);assert.equal(planned.manifest.rlsComparison.evidence[0].kind,'finite');
    const privilege={path,blob,line:3,origin:'standard-migration',kind:'explicit-privilege',action:'grant',targetKind:'relation',roles:['authenticated'],privileges:[{privilege:'insert',columns:['tenant_id']}],targets:[{identity:'public.jobs'}],statementDigest:'5'.repeat(64)};
    const privSide=declarations=>({...side([e]),privileges:{scope:'explicit-top-level-privilege-witnesses',databaseState:'not-verified',declarations,opaque:[],issues:[],conditional:[],classifications:[]}});
    const privBase={...b,sqlLineage:{rlsLineage:privSide([privilege])}},privHead={...h,sqlLineage:{rlsLineage:privSide([{...privilege,roles:['service_role'],statementDigest:'6'.repeat(64)}])}};
    const pc=compareRlsEvidence(privBase,privHead,d);assert.equal(pc.privileges.status,'comparable');assert.equal(pc.privileges.contracts.length,1);
    const pp=planChange({catalog:privHead,baseSha,headSha,diffEntries:d,budget:65536,contractComparison:{status:'comparable',contracts:[],rlsComparison:pc}});
    assert.equal(pp.manifest.rlsComparison.changedPrivilegeGroups,1);assert.equal(pp.manifest.rlsComparison.evidence[0].kind,'privilege');
    const conditional={...privilege,condition:{kind:'role-exists-source',role:'service_role'},executionForm:'direct',operationLine:4,operationOrdinal:0,blockDigest:'7'.repeat(64),roles:['service_role']};
    const mention={path,blob,line:3,origin:'standard-migration',kind:'unclassified-privilege-mention',statementDigest:'7'.repeat(64)};
    const classified={...mention,classification:'conditional-source',operationCount:1};
    const cs=rows=>({...privSide([]),privileges:{...privSide([]).privileges,conditional:rows,opaque:[mention],classifications:[classified]}});
    const cb={...b,sqlLineage:{rlsLineage:cs([conditional])}},ch={...h,sqlLineage:{rlsLineage:cs([{...conditional,privileges:[{privilege:'insert',columns:['tenant_id','title']}],statementDigest:'8'.repeat(64)}])}};
    const cc2=compareRlsEvidence(cb,ch,d);assert.equal(cc2.privileges.conditional.status,'comparable');assert.equal(cc2.privileges.conditional.contracts.length,1);
    const cm=planChange({catalog:ch,baseSha,headSha,diffEntries:d,budget:65536,contractComparison:{status:'comparable',contracts:[],rlsComparison:cc2}});assert.equal(cm.manifest.rlsComparison.changedConditionalPrivilegeGroups,1);assert.equal(cm.manifest.rlsComparison.evidence[0].kind,'privilege-conditional');
  }

  {
    const table={id:'table:legacy',path:'app/api/legacy/route.ts',kind:'data',module:'shared',status:'partial',blob:'1'.repeat(40)},
      boot={id:'script:supabase/bootstrap/git-only-sql/fixture.sql',path:'supabase/bootstrap/git-only-sql/fixture.sql',kind:'script',module:'shared',status:'mapped',blob:'2'.repeat(40)};
    const row={from:table.id,to:boot.id,kind:'sql-bootstrap',rule:'R19 sql-bootstrap',status:'partial',via:'bootstrap-table-declaration',origin:'git-only-bootstrap',
      tableIdentity:'public.legacy',evidence:[{path:boot.path,blob:boot.blob,line:2,role:'bootstrap-table-declaration'}]};
    const base={...validShell,sha:baseSha,entries:[table,boot],relations:[row]},head={...validShell,sha:headSha,entries:[table,boot],relations:[]};
    const diff=[{path:boot.path,status:'M'}],r=compareBootstrapEvidence(base,head,diff);
    assert.equal(r.status,'comparable');assert.equal(r.contracts.length,1);assert.equal(r.contracts[0].reduction,1);
    assert.equal(compareBootstrapEvidence(base,{...head,relations:[{...row,evidence:[{...row.evidence[0],line:20}]}]},diff).contracts.length,0);
    assert.equal(compareBootstrapEvidence(base,{...head,relations:[{...row,evidence:[{...row.evidence[0],blob:'bad'}]}]},diff).status,'incomparable');
    assert.equal(compareBootstrapEvidence(base,head,[{path:'other.mjs',status:'M'}]).contracts.length,0);
    const run=budget=>planChange({catalog:head,baseSha,headSha,diffEntries:diff,budget,contractComparison:{status:'comparable',contracts:[],bootstrapComparison:r}});
    const full=run(65536);assert.equal(full.manifest.bootstrapComparison.lostDeclarationCount,1);assert.equal(full.manifest.bootstrapComparison.evidence.length,1);
    const floor=run(1024);assert.equal(floor.exitCode,2);const tight=run(floor.manifest.minimumBytes);
    assert.equal(tight.exitCode,0);assert.equal(tight.manifest.bootstrapComparison.omittedEvidenceCount,1);assert.ok(tight.manifest.degraded);
    const current=planChange({catalog:base,baseSha:'c'.repeat(40),headSha:baseSha,diffEntries:diff,budget:65536,module:'wms'});
    assert.equal(current.manifest.relations.find(r=>r.rule==='R19 sql-bootstrap').origin,'git-only-bootstrap');
  }

  // Real Git snapshots: a changed FK action and removed trigger lose declaration and graph evidence.
  {
    const dir=mkdtempSync(join(tmpdir(),'ace-sql-declaration-compare-'));
    const git=(...args)=>execFileSync('git',['-c','user.name=ACE Test','-c','user.email=ace@example.invalid','-c','commit.gpgsign=false',...args],{cwd:dir,encoding:'utf8'}).trim();
    try{
      git('init','-q');mkdirSync(join(dir,'supabase/migrations'),{recursive:true});
      writeFileSync(join(dir,'tsconfig.json'),ALIAS_FIXTURE_CONFIG);
      const path='supabase/migrations/20260101000000_fk_trigger.sql';
      const source='CREATE TABLE public.b (tenant_id uuid,id uuid);\nCREATE TABLE public.a (tenant_id uuid,id uuid,CONSTRAINT fk FOREIGN KEY (tenant_id,id) REFERENCES public.b(tenant_id,id) ON DELETE SET NULL (id));\nCREATE FUNCTION private.guard() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;\nCREATE TRIGGER trg BEFORE UPDATE ON public.a FOR EACH ROW EXECUTE FUNCTION private.guard();';
      writeFileSync(join(dir,path),source);git('add','.');git('commit','-qm','base');const from=git('rev-parse','HEAD');
      writeFileSync(join(dir,path),source.replace('ON DELETE SET NULL (id)','ON DELETE CASCADE').replace('CREATE TRIGGER trg BEFORE UPDATE ON public.a FOR EACH ROW EXECUTE FUNCTION private.guard();',''));
      git('add','.');git('commit','-qm','head');const to=git('rev-parse','HEAD');
      const build=({sha})=>buildGitCatalog({sha,repoDir:dir,wmsMode:'diagnostic'}),catalog=build({sha:to}),diff=gitDiffNameStatus(from,to,dir);
      const result=compareNavigationAtRevisions({baseSha:from,headSha:to,catalog,diffEntries:diff,build});
      assert.equal(result.sqlDeclarationComparison.status,'comparable');
      assert.equal(result.sqlDeclarationComparison.declarations.length,2);
      assert.equal(result.sqlDeclarationComparison.graphLinks.length,2);
      const plan=planChange({catalog,baseSha:from,headSha:to,diffEntries:diff,budget:65536,contractComparison:result});
      assert.equal(plan.manifest.sqlDeclarationComparison.lostDeclarations,2);
      assert.equal(plan.manifest.sqlDeclarationComparison.lostGraphLinks,2);
      assert.equal(plan.manifest.sqlDeclarationComparison.omittedEvidenceCount,0);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }

  // Real Git snapshots and the real analyzer: validate the comparison boundary.
  {
    const dir=mkdtempSync(join(tmpdir(),'ace-navigation-compare-'));
    const git=(...args)=>execFileSync('git',['-c','user.name=ACE Test','-c','user.email=ace@example.invalid','-c','commit.gpgsign=false',...args],{cwd:dir,encoding:'utf8'}).trim();
    try {
      git('init','-q');
      writeFileSync(join(dir,'tsconfig.json'),ALIAS_FIXTURE_CONFIG);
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
