// ACE pilot: prioritize a graph manifest within a byte budget; no model calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function plan(graph, budget) {
  if(!Number.isSafeInteger(budget)||budget<1024||budget>1048576) throw new Error('Invalid byte budget');
  if(!/^[a-f0-9]{40}$/.test(graph.sha)||!Array.isArray(graph.nodes)||!Array.isArray(graph.seeds)||!Array.isArray(graph.tests)) throw new Error('Invalid graph');
  const nodes=new Map();
  for(const n of graph.nodes){
    if(typeof n.path!=='string'||nodes.has(n.path)||(n.path!=='proxy.ts'&&!/^(app|lib|tests|mobile-driver|supabase)\//.test(n.path))||n.path.split('/').includes('..')) throw new Error('Invalid or duplicate path');
    nodes.set(n.path,n);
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
    [...nodes.keys(),...graph.seeds,...graph.tests,...graph.policyMigrations,...graph.skipped].some(
      path=>typeof path==='string' && /^supabase\/migrations\/\d{8}(?:\d{6})?_wms_e2_[a-z0-9_]+\.sql$/.test(path)))
    throw new Error('Unexpected E2 migration reference in pre-WMS graph');

  const atomic=graph.policyMigrations.filter(path=>path.endsWith('_wms_e2_replenishment_atomic.sql'));
  if(graph.policyPhase==='wms-e2'?
    atomic.length!==1||atomic[0]!=='supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql':atomic.length!==0)
    throw new Error('Missing or inconsistent E2 policy migration');
  const required=new Set([...graph.seeds,...graph.tests,...graph.policyMigrations]);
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
  const out={sha:graph.sha,module:graph.module,unit:'UTF-8 manifest bytes (not tokens or source bytes)',budget,warning:graph.warning,skipped:[...graph.skipped],policyMigrations:[...graph.policyMigrations],policyPhase:graph.policyPhase,manualChecks:['Authorization and tenant isolation','SQL/RLS and migrations','Dynamic imports and runtime dependencies','Independent review'],status:'candidate-only',paths,omitted:[],degraded:false,details:fullRequired.map(shortestDetail)};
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
function selfTest(){
 const sha='a'.repeat(40);
 const diagnostics={unresolved:['./missing-é'],dynamic:2,unparsed:true,parseDiagnostics:3};
 const assertDiagnostics=detail=>{
   assert.ok(detail);
   for(const [key,value] of Object.entries(diagnostics)) assert.deepEqual(detail[key],value,key);
 };
 const policyPath='supabase/migrations/20260819_mobile_trip_access.sql';
 const policyNode={path:policyPath,unparsed:true};
 const graph={sha,module:'wms',policyPhase:'pre-wms',warning:'Review required',skipped:['lib/large.ts'],policyMigrations:[policyPath],seeds:['lib/wms.ts'],tests:[],nodes:[
   policyNode,
   {path:'lib/wms.ts',imports:['lib/auth.ts'],symbols:['x'.repeat(4000)],...diagnostics},
   {path:'lib/auth.ts',imports:[],symbols:['check']},
 ]};
 const p=plan(graph,1024);
 assert.deepEqual(p.paths,['lib/auth.ts','lib/wms.ts',policyPath]);
 assert.equal(p.warning,graph.warning);
 assert.equal(p.policyPhase,'pre-wms');
 assert.throws(()=>plan({...graph,policyPhase:undefined},1024),/policy phase/);
 assert.throws(()=>plan({...graph,policyPhase:'wms-e2'},1024),/E2 policy migration/);
 for(const e2 of ['supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql','supabase/migrations/20261210111213_wms_e2_unexpected.sql']){
   for(const field of ['nodes','seeds','tests','policyMigrations','skipped']){
     const entry=field==='nodes'?{path:e2}:e2;
     assert.throws(()=>plan({...graph,[field]:[...graph[field],entry]},1024),/Unexpected E2 migration reference/);
   }
 }
 const withProxy=plan({...graph,seeds:[...graph.seeds,'proxy.ts'],nodes:[...graph.nodes,{path:'proxy.ts'}]},4096);
 assert.ok(withProxy.paths.includes('proxy.ts'));
 assert.deepEqual(p.skipped,graph.skipped);
 assert.deepEqual(p.policyMigrations,graph.policyMigrations);
 assert.throws(()=>plan({...graph,warning:undefined},1024),/Missing graph warning/);
 assert.throws(()=>plan({...graph,skipped:undefined},1024),/skipped paths/);
 assert.throws(()=>plan({...graph,policyMigrations:[]},1024),/policy migration references/);
 assert.throws(()=>plan({...graph,policyMigrations:[policyPath,policyPath]},1024),/policy migration references/);
 assert.equal(p.status,'candidate-only');
 assert.equal(p.degraded,true);
 assert.deepEqual(p.omitted,['lib/wms.ts']);
 const seed=p.details.find(n=>n.path==='lib/wms.ts');
 assertDiagnostics(seed);
 assert.deepEqual(seed.symbols,[]);
 assert.equal(seed.symbolsOmitted,true);
 assert.ok(Buffer.byteLength(JSON.stringify(p))<=1024);
 for(let budget=1024;budget<=5500;budget+=137){
   const candidate=plan(graph,budget);
   assert.notEqual(candidate.status,'budget-insufficient');
   assertDiagnostics(candidate.details.find(n=>n.path==='lib/wms.ts'));
   assert.ok(Buffer.byteLength(JSON.stringify(candidate))<=budget);
 }
 assert.equal(plan(graph,5500).status,'candidate-only');
 const priority=plan({...graph,nodes:[policyNode,
   {path:'lib/aaa-optional.ts',symbols:['o'.repeat(400)]},
   {path:'lib/wms.ts',symbols:['r'.repeat(200)],...diagnostics},
 ]},1300);
 assert.equal(priority.status,'candidate-only');
 assert.equal(priority.degraded,true);
 assert.equal(priority.details.find(n=>n.path==='lib/wms.ts').symbols.length,1);
 assert.deepEqual(priority.omitted,['lib/aaa-optional.ts']);
 const policyPlan=plan({...graph,seeds:[],policyMigrations:[policyPath],nodes:[{path:policyPath,unparsed:true}]},1024);
 assert.deepEqual(policyPlan.paths,[policyPath]);
 assert.equal(policyPlan.details[0].unparsed,true);
 assert.throws(()=>plan({...graph,nodes:graph.nodes.filter(n=>n.path!==policyPath)},1024),/Missing required node/);
 assert.throws(()=>plan(graph,1));
 assert.throws(()=>plan({...graph,nodes:graph.nodes.slice(0,1)},1024));
 const mandatoryTooLarge={...graph,nodes:[policyNode,{path:'lib/wms.ts',...diagnostics,unresolved:['x'.repeat(1500)]}]};
 const insufficient=plan(mandatoryTooLarge,1024);
 assert.equal(insufficient.status,'budget-insufficient');
 assert.ok(insufficient.minimumBytes>1024);
 assert.deepEqual(insufficient.details.find(d=>d.path==='lib/wms.ts').unresolved,mandatoryTooLarge.nodes[1].unresolved);
 const boundary=1024;
 const shortName={path:'lib/item.ts',symbols:['é'],unresolved:[],dynamic:1,unparsed:true,parseDiagnostics:2};
 const shortGraph={...graph,seeds:[shortName.path],nodes:[shortName,policyNode]};
 const measure={...plan(shortGraph,4096),budget:boundary};
 shortName.unresolved=['x'.repeat(boundary-Buffer.byteLength(JSON.stringify(measure))-2)];
 const exact=plan(shortGraph,boundary);
 assert.equal(exact.status,'candidate-only');
 assert.equal(exact.degraded,false);
 assert.deepEqual(exact.omitted,[]);
 assert.equal(Buffer.byteLength(JSON.stringify(exact)),boundary);
 assert.deepEqual(exact.details[0].symbols,shortName.symbols);
 assert.deepEqual(exact.details[0].unresolved,shortName.unresolved);
 const huge={...graph,seeds:Array.from({length:100},(_,i)=>'lib/file'+i+'.ts'),nodes:[policyNode,...Array.from({length:100},(_,i)=>({path:'lib/file'+i+'.ts',imports:[]}))]};
 assert.equal(plan(huge,1024).status,'budget-insufficient');
 console.log('ACE budget self-test passed');
}
function main(){const args=process.argv.slice(2);if(args.length===1&&args[0]==='--self-test')return selfTest();if(args.length!==2)throw new Error('Usage: node tools/ace/context-budget.mjs <graph.json> <byte budget>');const p=plan(JSON.parse(readFileSync(args[0],'utf8')),Number(args[1]));console.log(JSON.stringify(p));if(p.status==='budget-insufficient')process.exitCode=2;}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
