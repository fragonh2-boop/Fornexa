// ACE pilot: prioritize a graph manifest within a byte budget; no model calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function plan(graph, budget) {
  if(!Number.isSafeInteger(budget)||budget<1024||budget>1048576) throw new Error('Invalid byte budget');
  if(!/^[a-f0-9]{40}$/.test(graph.sha)||!Array.isArray(graph.nodes)||!Array.isArray(graph.seeds)||!Array.isArray(graph.tests)) throw new Error('Invalid graph');
  const nodes=new Map();
  for(const n of graph.nodes){
    if(typeof n.path!=='string'||nodes.has(n.path)||! /^(app|lib|tests|mobile-driver|supabase)\//.test(n.path)||n.path.split('/').includes('..')) throw new Error('Invalid or duplicate path');
    nodes.set(n.path,n);
  }
  const required=new Set([...graph.seeds,...graph.tests]);
  const queue=[...required];
  while(queue.length){const p=queue.pop();const n=nodes.get(p);if(!n)throw new Error('Missing required node: '+p);for(const d of n.imports??[]){if(!required.has(d)){required.add(d);queue.push(d);}}}
  const out={sha:graph.sha,module:graph.module,unit:'UTF-8 manifest bytes (not tokens or source bytes)',budget,manualChecks:['Authorization and tenant isolation','SQL/RLS and migrations','Dynamic imports and runtime dependencies','Independent review'],status:'candidate-only',paths:[...required].sort(),omitted:[],details:[]};
  const bytes=()=>Buffer.byteLength(JSON.stringify(out));
  // Required paths and dependencies are never silently dropped.
  if(bytes()>budget)return {...out,status:'budget-insufficient',minimumBytes:bytes()};
  for(const n of [...nodes.values()].sort((a,b)=>a.path.localeCompare(b.path))){
    const detail={path:n.path,symbols:n.symbols??[],unresolved:n.unresolved??[],dynamic:n.dynamic??0,unparsed:!!n.unparsed,parseDiagnostics:n.parseDiagnostics??0};
    out.details.push(detail);
    if(bytes()>budget){out.details.pop();out.omitted.push(n.path);if(bytes()>budget)return {...out,status:'budget-insufficient',minimumBytes:bytes()};}
  }
  return out;
}
function selfTest(){
 const sha='a'.repeat(40);
 const graph={sha,module:'wms',seeds:['lib/wms.ts'],tests:[],nodes:[{path:'lib/wms.ts',imports:['lib/auth.ts'],symbols:['x'.repeat(4000)]},{path:'lib/auth.ts',imports:[],symbols:['check']}]};
 const p=plan(graph,1024);
 assert.deepEqual(p.paths,['lib/auth.ts','lib/wms.ts']);
 assert.ok(p.omitted.includes('lib/wms.ts'));
 assert.ok(Buffer.byteLength(JSON.stringify(p))<=1024);
 assert.throws(()=>plan(graph,1));
 assert.throws(()=>plan({...graph,nodes:graph.nodes.slice(0,1)},1024));
 const huge={...graph,seeds:Array.from({length:100},(_,i)=>'lib/file'+i+'.ts'),nodes:Array.from({length:100},(_,i)=>({path:'lib/file'+i+'.ts',imports:[]}))};
 assert.equal(plan(huge,1024).status,'budget-insufficient');
 console.log('ACE budget self-test passed');
}
function main(){const args=process.argv.slice(2);if(args.length===1&&args[0]==='--self-test')return selfTest();if(args.length!==2)throw new Error('Usage: node tools/ace/context-budget.mjs <graph.json> <byte budget>');const p=plan(JSON.parse(readFileSync(args[0],'utf8')),Number(args[1]));console.log(JSON.stringify(p));if(p.status==='budget-insufficient')process.exitCode=2;}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
