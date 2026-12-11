// ACE pilot: prioritize a graph manifest within a byte budget; no model calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  CONTEXT_FORMAT_VERSION,
  WMS_POLICY_BASENAMES,
  validateProfileBlock,
} from './context-profiles.mjs';

export function plan(graph, budget) {
  if(!Number.isSafeInteger(budget)||budget<1024||budget>1048576) throw new Error('Invalid byte budget');
  if(!/^[a-f0-9]{40}$/.test(graph.sha)||!Array.isArray(graph.nodes)||!Array.isArray(graph.seeds)||!Array.isArray(graph.tests)) throw new Error('Invalid graph');
  if(graph.formatVersion!==CONTEXT_FORMAT_VERSION||!graph.profile||!Array.isArray(graph.evidence)||!graph.evidenceProvenance||!Array.isArray(graph.warnings)||!graph.counts){
    throw new Error(`Unsupported ACE graph format: expected formatVersion ${CONTEXT_FORMAT_VERSION} with mandatory profile, evidence, evidenceProvenance, warnings, and counts blocks`);
  }
  if(typeof graph.warning!=='string'||!graph.warning.trim()) throw new Error('Missing graph warning');
  if(!Array.isArray(graph.skipped)||graph.skipped.some(path=>typeof path!=='string'||!path.length)) throw new Error('Missing or invalid skipped paths');
  if(!Array.isArray(graph.policyMigrations)||!graph.policyMigrations.length||
    new Set(graph.policyMigrations).size!==graph.policyMigrations.length||
    graph.policyMigrations.some(path=>typeof path!=='string'||!/^supabase\/migrations\/\d{8}(?:\d{6})?_[a-z0-9_]+\.sql$/.test(path))) throw new Error('Missing or invalid policy migration references');
  if(!['pre-wms','wms-e2','not-applicable'].includes(graph.policyPhase)||
    (graph.module==='wms')===(graph.policyPhase==='not-applicable')) throw new Error('Missing or inconsistent policy phase');
  // Reject E2 SQL in hand-supplied pre-WMS manifests, not just in policyMigrations.
  if(graph.policyPhase==='pre-wms' &&
    [...graph.nodes.map(n=>n?.path),...graph.seeds,...graph.tests,...graph.policyMigrations,...graph.skipped,...graph.evidence.map(e=>e?.path)].some(
      path=>typeof path==='string' && /^supabase\/migrations\/\d{8}(?:\d{6})?_wms_e2_[a-z0-9_]+\.sql$/.test(path)))
    throw new Error('Unexpected E2 migration reference in pre-WMS graph');

  const atomic=graph.policyMigrations.filter(path=>path.endsWith('_wms_e2_replenishment_atomic.sql'));
  if(graph.policyPhase==='wms-e2'?
    atomic.length!==1||atomic[0]!=='supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql':atomic.length!==0)
    throw new Error('Missing or inconsistent E2 policy migration');

  const expectedProfile = validateProfileBlock(graph);
  const evidenceSet = new Set(graph.evidence.map(e => e.path));

  if (graph.tests.some(p => typeof p !== 'string' || p.endsWith('.sql') || p.startsWith('scripts/'))) {
    throw new Error('Invalid SQL or script path in graph.tests');
  }
  if (graph.seeds.some(p => typeof p !== 'string' || p.startsWith('scripts/'))) {
    throw new Error('Invalid script path in graph.seeds');
  }
  if (graph.skipped.some(p => typeof p !== 'string' || p.startsWith('scripts/'))) {
    throw new Error('Invalid script path in graph.skipped');
  }

  const nodes=new Map();
  for(const n of graph.nodes){
    const allowedScript = typeof n?.path === 'string' && evidenceSet.has(n.path) && expectedProfile.module === 'wms' && /^scripts\/wms\//.test(n.path);
    if(typeof n?.path!=='string'||nodes.has(n.path)||(n.path!=='proxy.ts'&&!/^(app|lib|tests|mobile-driver|supabase)\//.test(n.path)&&!allowedScript)||n.path.split('/').includes('..')) throw new Error('Invalid or duplicate path');
    nodes.set(n.path,n);
  }
  for (const evPath of evidenceSet) {
    const evNode = nodes.get(evPath);
    if (!evNode) throw new Error('Missing required node: ' + evPath);
    if ((evNode.imports ?? []).length > 0) {
      throw new Error('Evidence node imports must not be followed: ' + evPath);
    }
  }
  if (graph.counts.totalNodes !== nodes.size) {
    throw new Error(`Node count mismatch: expected ${nodes.size}, got ${graph.counts.totalNodes}`);
  }

  const required=new Set([...graph.seeds,...graph.tests,...graph.policyMigrations,...evidenceSet]);
  const queue=[...required];
  while(queue.length){const p=queue.pop();const n=nodes.get(p);if(!n)throw new Error('Missing required node: '+p);for(const d of n.imports??[]){if(!required.has(d)){required.add(d);queue.push(d);}}}
  const paths=[...required].sort();
  const optional=[...nodes.keys()].filter(path=>!required.has(path)).sort();
  const fullDetail=path=>{
    const n=nodes.get(path);
    return {path,symbols:n.symbols??[],unresolved:n.unresolved??[],dynamic:n.dynamic??0,unparsed:!!n.unparsed,parseDiagnostics:n.parseDiagnostics??0};
  };
  const fullRequired=paths.map(fullDetail);
  const bytesOf=value=>Buffer.byteLength(JSON.stringify(value));
  const shortestDetail=detail=>{
    if(!detail.symbols.length) return detail;
    const compact={...detail,symbols:[],symbolsOmitted:true};
    return bytesOf(compact)+bytesOf(detail.path)+1<bytesOf(detail)?compact:detail;
  };
  const out={
    formatVersion:CONTEXT_FORMAT_VERSION,
    sha:graph.sha,
    module:graph.module,
    unit:'UTF-8 manifest bytes (not tokens or source bytes)',
    budget,
    warning:graph.warning,
    profile:structuredClone(graph.profile),
    skipped:[...graph.skipped],
    policyMigrations:[...graph.policyMigrations],
    policyPhase:graph.policyPhase,
    evidence:structuredClone(graph.evidence),
    evidenceProvenance:structuredClone(graph.evidenceProvenance),
    warnings:structuredClone(graph.warnings),
    counts:{...graph.counts},
    manualChecks:['Authorization and tenant isolation','SQL/RLS and migrations','Dynamic imports and runtime dependencies','Independent review'],
    status:'candidate-only',
    paths,
    omitted:[],
    degraded:false,
    details:fullRequired.map(shortestDetail),
  };
  const missing=new Set(optional);
  for(const detail of out.details) if(detail.symbolsOmitted)missing.add(detail.path);
  const bytes=()=>{
    out.omitted=[...missing].sort();
    out.degraded=missing.size>0;
    return bytesOf(out);
  };
  // The legacy omitted list reports paths with incomplete or absent details.
  // Required details always retain all four diagnostics, even when symbols do not fit.
  const minimumBytes=bytes();
  if(minimumBytes>budget)return {...out,status:'budget-insufficient',minimumBytes};
  for(let i=0;i<fullRequired.length;i++){
    const compact=out.details[i];
    if(!compact.symbolsOmitted) continue;
    out.details[i]=fullRequired[i];
    missing.delete(compact.path);
    if(bytes()>budget){out.details[i]=compact;missing.add(compact.path);}
  }
  for(const path of optional){
    out.details.push(fullDetail(path));
    missing.delete(path);
    if(bytes()>budget){out.details.pop();missing.add(path);}
  }
  bytes();
  return out;
}
function makeTestProfileBlock(sha, module, phase, totalNodes, skippedCount, policyMigrations, warnings = []) {
  const blobOf = tag => (Buffer.from(tag, 'utf8').toString('hex') + '0'.repeat(40)).slice(0, 40);
  if (module !== 'wms') {
    const profileName = `${module}:default`;
    return {
      formatVersion: CONTEXT_FORMAT_VERSION,
      profile: { profile: profileName, module, phase: 'not-applicable', runtimeFlag: null },
      evidence: [],
      evidenceProvenance: {
        formatVersion: CONTEXT_FORMAT_VERSION,
        sha,
        module,
        phase: 'not-applicable',
        profile: profileName,
        runtimeFlag: null,
        ciWorkflow: null,
        items: {},
      },
      warnings,
      counts: {
        codeNodes: totalNodes - policyMigrations.length,
        policyMigrations: policyMigrations.length,
        evidence: 0,
        warnings: warnings.length,
        totalNodes,
        skipped: skippedCount,
        codeBytes: 100,
        policyBytes: 100,
        evidenceBytes: 0,
      },
      evidenceNodes: [],
    };
  }
  const isE2 = phase === 'wms-e2';
  const profileName = isE2 ? 'wms:wms-e2' : 'wms:pre-wms';
  const runtimeFlag = isE2 ? 'E2_RUNTIME_OFF_DEFAULT' : 'E2_OFF_PRE_WMS';
  const reqCits = isE2
    ? [WMS_POLICY_BASENAMES.e1, WMS_POLICY_BASENAMES.c3, WMS_POLICY_BASENAMES.e2]
    : [WMS_POLICY_BASENAMES.e1, WMS_POLICY_BASENAMES.c3];
  const evidence = [
    {
      path: 'scripts/wms/verify-c3-postgres.mjs',
      kind: 'verifier',
      role: 'ci-postgres-verifier',
      blobSha: blobOf('c3'),
      mode: '100644',
      type: 'blob',
      bytes: 120,
      ciLines: [isE2 ? 204 : 112],
    },
    ...(isE2 ? [
      {
        path: 'scripts/wms/verify-e2-dbfirst-contingency.mjs',
        kind: 'verifier',
        role: 'ci-e2-contingency-verifier',
        blobSha: blobOf('e2-cont'),
        mode: '100644',
        type: 'blob',
        bytes: 140,
        ciLines: [132],
      },
      {
        path: 'scripts/wms/verify-e2-postgres.mjs',
        kind: 'verifier',
        role: 'ci-e2-postgres-verifier',
        blobSha: blobOf('e2-pg'),
        mode: '100644',
        type: 'blob',
        bytes: 150,
        ciLines: [111],
      },
    ] : []),
    {
      path: 'tests/supabase-deployment-separation.test.ts',
      kind: 'test',
      role: 'deployment-separation-test',
      blobSha: blobOf('sep'),
      mode: '100644',
      type: 'blob',
      bytes: 80,
      requiredCitations: reqCits,
    },
  ];
  const items = Object.fromEntries(evidence.map(ev => [ev.path, { sha, profile: profileName, ...ev }]));
  return {
    formatVersion: CONTEXT_FORMAT_VERSION,
    profile: { profile: profileName, module: 'wms', phase, runtimeFlag },
    evidence,
    evidenceProvenance: {
      formatVersion: CONTEXT_FORMAT_VERSION,
      sha,
      module: 'wms',
      phase,
      profile: profileName,
      runtimeFlag,
      ciWorkflow: {
        path: '.github/workflows/ci.yml',
        blobSha: blobOf('ci'),
        mode: '100644',
        bytes: 4000,
      },
      items,
    },
    warnings,
    counts: {
      codeNodes: Math.max(0, totalNodes - policyMigrations.length - evidence.length),
      policyMigrations: policyMigrations.length,
      evidence: evidence.length,
      warnings: warnings.length,
      totalNodes,
      skipped: skippedCount,
      codeBytes: 100,
      policyBytes: 100,
      evidenceBytes: evidence.reduce((s, e) => s + e.bytes, 0),
    },
    evidenceNodes: evidence.map(ev => ({ path: ev.path, imports: [], unresolved: [], symbols: [], evidence: true })),
  };
}
function selfTest(){
 const sha='a'.repeat(40);
 const diagnostics={unresolved:['./missing-é'],dynamic:2,unparsed:true,parseDiagnostics:3};
 const assertDiagnostics=detail=>{
   assert.ok(detail);
   for(const [key,value] of Object.entries(diagnostics)) assert.deepEqual(detail[key],value,key);
 };
 const policyPaths=[
   `supabase/migrations/${WMS_POLICY_BASENAMES.e1}`,
   `supabase/migrations/${WMS_POLICY_BASENAMES.c3}`,
 ];
 const policyNodes=policyPaths.map(path=>({path,unparsed:true}));
 const withBlock=(baseGraph, extraTotalNodes)=>{
   const evCount=baseGraph.module==='wms'?(baseGraph.policyPhase==='wms-e2'?4:2):0;
   const block=makeTestProfileBlock(baseGraph.sha, baseGraph.module, baseGraph.policyPhase, extraTotalNodes ?? (baseGraph.nodes.length + evCount), baseGraph.skipped.length, baseGraph.policyMigrations, [{ from: 'tests/wms.test.ts', target: 'scripts/wms/run-c3-migration.mjs', reason: 'unclaimed-script-import' }]);
   const { evidenceNodes, ...meta } = block;
   return {
     ...baseGraph,
     ...meta,
     nodes: extraTotalNodes !== undefined ? baseGraph.nodes : [...baseGraph.nodes, ...evidenceNodes],
   };
 };
 const graph=withBlock({sha,module:'wms',policyPhase:'pre-wms',warning:'Review required',skipped:['lib/large.ts'],policyMigrations:policyPaths,seeds:['lib/wms.ts'],tests:[],nodes:[
   ...policyNodes,
   {path:'lib/wms.ts',imports:['lib/auth.ts'],symbols:['x'.repeat(4000)],...diagnostics},
   {path:'lib/auth.ts',imports:[],symbols:['check']},
 ]});
 // Reject v6 manifest lacking mandatory ACE v7 profile block
 assert.throws(()=>plan({sha,module:'wms',policyPhase:'pre-wms',warning:'Review',skipped:[],policyMigrations:policyPaths,seeds:[],tests:[],nodes:policyNodes},4096),/Unsupported ACE graph format/);

 const p=plan(graph,4096);
 assert.deepEqual(p.paths,['lib/auth.ts','lib/wms.ts','scripts/wms/verify-c3-postgres.mjs',...policyPaths,'tests/supabase-deployment-separation.test.ts']);
 assert.equal(p.warning,graph.warning);
 assert.equal(p.policyPhase,'pre-wms');
 assert.equal(p.evidence.length,2);
 assert.equal(p.warnings.length,1);
 assert.throws(()=>plan({...graph,policyPhase:undefined},4096),/policy phase/);
 assert.throws(()=>plan({...graph,policyPhase:'wms-e2'},4096),/E2 policy migration/);
 for(const e2 of ['supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql','supabase/migrations/20261210111213_wms_e2_unexpected.sql']){
   for(const field of ['nodes','seeds','tests','policyMigrations','skipped']){
     const entry=field==='nodes'?{path:e2}:e2;
     assert.throws(()=>plan({...graph,[field]:[...graph[field],entry]},4096),/Unexpected E2 migration reference/);
   }
 }
 // Reject false provenance, SQL in evidence, foreign scripts, and followed evidence imports
 const badProv=structuredClone(graph);
 badProv.evidenceProvenance.sha='f'.repeat(40);
 assert.throws(()=>plan(badProv,4096),/False or inconsistent evidence provenance/);
 const badSqlEv=structuredClone(graph);
 badSqlEv.evidence[0].path='scripts/wms/rollback-wms-e2-core.sql';
 assert.throws(()=>plan(badSqlEv,4096),/must not be SQL/);
 const badScriptFollow=structuredClone(graph);
 badScriptFollow.nodes=badScriptFollow.nodes.map(n=>n.path==='scripts/wms/verify-c3-postgres.mjs'?{...n,imports:['lib/auth.ts']}:n);
 assert.throws(()=>plan(badScriptFollow,4096),/must not be followed/);
 const badTmsScript=makeTestProfileBlock(sha,'tms','not-applicable',1,0,[policyPaths[0]]);
 assert.throws(()=>plan({sha,module:'tms',policyPhase:'not-applicable',warning:'Review',skipped:[],policyMigrations:[policyPaths[0]],seeds:[],tests:['scripts/wms/verify-c3-postgres.mjs'],...badTmsScript,nodes:[policyNodes[0]]},4096),/Invalid SQL or script path in graph\.tests/);

 const withProxyGraph=withBlock({...graph,seeds:[...graph.seeds,'proxy.ts'],nodes:[...policyNodes,{path:'lib/wms.ts',imports:['lib/auth.ts'],symbols:['check'],...diagnostics},{path:'lib/auth.ts',imports:[],symbols:['check']},{path:'proxy.ts'}]});
 const withProxy=plan(withProxyGraph,8192);
 assert.ok(withProxy.paths.includes('proxy.ts'));
 assert.deepEqual(p.skipped,graph.skipped);
 assert.deepEqual(p.policyMigrations,graph.policyMigrations);
 assert.throws(()=>plan({...graph,warning:undefined},4096),/Missing graph warning/);
 assert.throws(()=>plan({...graph,skipped:undefined},4096),/skipped paths/);
 assert.throws(()=>plan({...graph,policyMigrations:[]},4096),/policy migration references/);
 assert.throws(()=>plan({...graph,policyMigrations:[policyPaths[0],policyPaths[0]]},4096),/policy migration references/);
 assert.equal(p.status,'candidate-only');
 assert.equal(p.degraded,true);
 assert.deepEqual(p.omitted,['lib/wms.ts']);
 assert.deepEqual(p.warnings,graph.warnings);
 assert.deepEqual(p.evidence,graph.evidence);
 const seed=p.details.find(n=>n.path==='lib/wms.ts');
 assertDiagnostics(seed);
 assert.deepEqual(seed.symbols,[]);
 assert.equal(seed.symbolsOmitted,true);
 assert.ok(Buffer.byteLength(JSON.stringify(p))<=4096);
 for(let budget=4096;budget<=9000;budget+=317){
   const candidate=plan(graph,budget);
   assert.notEqual(candidate.status,'budget-insufficient');
   assertDiagnostics(candidate.details.find(n=>n.path==='lib/wms.ts'));
   assert.deepEqual(candidate.warnings,graph.warnings);
   assert.deepEqual(candidate.evidence,graph.evidence);
   assert.ok(Buffer.byteLength(JSON.stringify(candidate))<=budget);
 }
 assert.equal(plan(graph,8500).status,'candidate-only');
 const priority=plan(withBlock({...graph,nodes:[...policyNodes,
   {path:'lib/aaa-optional.ts',symbols:['o'.repeat(400)]},
   {path:'lib/wms.ts',symbols:['r'.repeat(200)],...diagnostics},
 ]}),4096);
 assert.equal(priority.status,'candidate-only');
 assert.equal(priority.degraded,true);
 assert.equal(priority.details.find(n=>n.path==='lib/wms.ts').symbols.length,1);
 assert.deepEqual(priority.omitted,['lib/aaa-optional.ts']);
 const policyPlan=plan(withBlock({sha,module:'wms',policyPhase:'pre-wms',warning:'Review',skipped:[],policyMigrations:policyPaths,seeds:[],tests:[],nodes:policyNodes}),4096);
 assert.deepEqual(policyPlan.paths,['scripts/wms/verify-c3-postgres.mjs',...policyPaths,'tests/supabase-deployment-separation.test.ts']);
 assert.equal(policyPlan.details.find(d=>d.path===policyPaths[0]).unparsed,true);
 assert.throws(()=>plan({...graph,nodes:graph.nodes.filter(n=>n.path!==policyPaths[0]),counts:{...graph.counts,totalNodes:graph.nodes.length-1}},4096),/Missing required node/);
 assert.throws(()=>plan(graph,1));
 assert.throws(()=>plan({...graph,nodes:graph.nodes.slice(0,1),counts:{...graph.counts,totalNodes:1}},4096));
 // Too-small budget must fail closed as budget-insufficient with minimumBytes and intact warnings/evidence
 const mandatoryTooLarge=withBlock({...graph,nodes:[...policyNodes,{path:'lib/wms.ts',...diagnostics,unresolved:['x'.repeat(2500)]}]});
 const insufficient=plan(mandatoryTooLarge,3072);
 assert.equal(insufficient.status,'budget-insufficient');
 assert.ok(insufficient.minimumBytes>3072);
 assert.deepEqual(insufficient.evidence,mandatoryTooLarge.evidence);
 assert.deepEqual(insufficient.warnings,mandatoryTooLarge.warnings);
 assert.deepEqual(insufficient.details.find(d=>d.path==='lib/wms.ts').unresolved,mandatoryTooLarge.nodes[2].unresolved);

 const boundary=4096;
 const shortName={path:'lib/item.ts',symbols:['é'],unresolved:[],dynamic:1,unparsed:true,parseDiagnostics:2};
 const shortGraph=withBlock({sha,module:'wms',policyPhase:'pre-wms',warning:'Review',skipped:[],policyMigrations:policyPaths,seeds:[shortName.path],tests:[],nodes:[shortName,...policyNodes]});
 const measure={...plan(shortGraph,8192),budget:boundary};
 shortName.unresolved=['x'.repeat(boundary-Buffer.byteLength(JSON.stringify(measure))-2)];
 const exact=plan(shortGraph,boundary);
 assert.equal(exact.status,'candidate-only');
 assert.equal(exact.degraded,false);
 assert.deepEqual(exact.omitted,[]);
 assert.equal(Buffer.byteLength(JSON.stringify(exact)),boundary);
 assert.deepEqual(exact.details.find(d=>d.path===shortName.path).symbols,shortName.symbols);
 assert.deepEqual(exact.details.find(d=>d.path===shortName.path).unresolved,shortName.unresolved);

 const huge=withBlock({...graph,seeds:Array.from({length:100},(_,i)=>'lib/file'+i+'.ts'),nodes:[...policyNodes,...Array.from({length:100},(_,i)=>({path:'lib/file'+i+'.ts',imports:[]}))]});
 assert.equal(plan(huge,2048).status,'budget-insufficient');

 // wms-e2 positive check preserves all 4 evidences without expanding script imports
 const e2Policies=[...policyPaths,`supabase/migrations/${WMS_POLICY_BASENAMES.e2}`];
 const e2Nodes=e2Policies.map(path=>({path,unparsed:true}));
 const e2Graph=withBlock({sha,module:'wms',policyPhase:'wms-e2',warning:'Review',skipped:[],policyMigrations:e2Policies,seeds:[],tests:[],nodes:e2Nodes});
 const e2Plan=plan(e2Graph,8192);
 assert.equal(e2Plan.status,'candidate-only');
 assert.equal(e2Plan.evidence.length,4);
 assert.ok(e2Plan.paths.includes('scripts/wms/verify-e2-postgres.mjs'));
 assert.ok(e2Plan.paths.includes('scripts/wms/verify-e2-dbfirst-contingency.mjs'));
 assert.ok(e2Plan.paths.includes('scripts/wms/verify-c3-postgres.mjs'));
 assert.ok(e2Plan.paths.includes('tests/supabase-deployment-separation.test.ts'));
 // Crossed phase in wms-e2 lacking E2 evidence / provenance fails closed
 assert.throws(()=>plan({...e2Graph,evidence:e2Graph.evidence.slice(0,2)},8192),/Evidence count mismatch/);
 // Insufficient minimum for wms-e2 exits as budget-insufficient keeping 4 evidences intact
 const e2Insufficient=plan(e2Graph,1536);
 assert.equal(e2Insufficient.status,'budget-insufficient');
 assert.equal(e2Insufficient.evidence.length,4);
 // Cross-module script foreign to wms rejected in node/evidence validation
 const foreignScript=structuredClone(graph);
 foreignScript.evidence[0].path='scripts/audit/verify-orphan-recovery-pg17.mjs';
 assert.throws(()=>plan(foreignScript,4096),/foreign to module wms/);
 // TMS / Mobile gain zero evidences and allow zero scripts
 const tmsBlock=makeTestProfileBlock(sha,'tms','not-applicable',1,0,[policyPaths[0]],[]);
 const tmsPlan=plan({sha,module:'tms',policyPhase:'not-applicable',warning:'Review',skipped:[],policyMigrations:[policyPaths[0]],seeds:[],tests:[],...tmsBlock,nodes:[policyNodes[0]]},4096);
 assert.equal(tmsPlan.evidence.length,0);
 console.log('ACE budget self-test passed');
}
function main(){const args=process.argv.slice(2);if(args.length===1&&args[0]==='--self-test')return selfTest();if(args.length!==2)throw new Error('Usage: node tools/ace/context-budget.mjs <graph.json> <byte budget>');const p=plan(JSON.parse(readFileSync(args[0],'utf8')),Number(args[1]));console.log(JSON.stringify(p));if(p.status==='budget-insufficient')process.exitCode=2;}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
