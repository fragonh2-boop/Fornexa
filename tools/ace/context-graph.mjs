// ACE pilot: static dependency graph over committed, allowlisted source blobs.
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { inventory, select, rules, policyReport } from './context-inventory.mjs';

export function resolveLocal(from, spec, paths) {
  const local = spec.startsWith('./') || spec.startsWith('../');
  const alias = spec.startsWith('@/');
  if (!local && !alias) return null;
  if (alias && from.startsWith('mobile-driver/')) return null;
  const base = posix.normalize(alias ? spec.slice(2) : posix.join(posix.dirname(from), spec));
  if (base.startsWith('../') || base.startsWith('/')) return null;
  const stems = [base, base.replace(/\.(mjs|js|jsx)$/, '')];
  const candidates = [...new Set(stems.flatMap(p => [p,...['.ts','.tsx','.js','.mjs'].map(e=>p+e),...['.ts','.tsx','.js','.mjs'].map(e=>p+'/index'+e)]))];
  return candidates.find(p=>paths.has(p)) ?? null;
}
export function analyze(path, source, paths) {
  const ast=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true);
  const imports=new Set(), unresolved=new Set(), external=new Set(), symbols=new Set();
  let dynamic=0;
  function add(node) {
    if (!node || !ts.isStringLiteralLike(node)) { dynamic++; return; }
    const spec=node.text;
    const target=resolveLocal(path,spec,paths);
    if(target) imports.add(target);
    else if(spec.startsWith('.') || spec.startsWith('@/')) unresolved.add(spec);
    else external.add(spec);
  }
  function visit(n) {
    if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n)) { if(n.moduleSpecifier) add(n.moduleSpecifier); }
    if(ts.isImportEqualsDeclaration(n)&&ts.isExternalModuleReference(n.moduleReference)) add(n.moduleReference.expression);
    if(ts.isImportTypeNode(n)&&ts.isLiteralTypeNode(n.argument)) add(n.argument.literal);
    if(ts.isCallExpression(n)&&(n.expression.kind===ts.SyntaxKind.ImportKeyword||(ts.isIdentifier(n.expression)&&n.expression.text==='require'))) add(n.arguments[0]);
    if(n.parent===ast && ts.canHaveModifiers(n) && ts.getModifiers(n)?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)) {
      if(n.name && ts.isIdentifier(n.name)) symbols.add(n.name.text);
      if(ts.isVariableStatement(n)) for(const d of n.declarationList.declarations) if(ts.isIdentifier(d.name)) symbols.add(d.name.text);
      if(ts.getModifiers(n)?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword)) symbols.add('default');
    }
    ts.forEachChild(n,visit);
  }
  visit(ast);
  return {imports:[...imports].sort(),unresolved:[...unresolved].sort(),external:[...external].sort(),symbols:[...symbols].sort(),dynamic,parseDiagnostics:ast.parseDiagnostics.length};
}
export function closure(graph,seeds) {
  const seen=new Set(), queue=[...seeds];
  while(queue.length) {
    const p=queue.pop();
    if(seen.has(p)) continue;
    seen.add(p);
    for(const d of graph.get(p)?.imports??[]) queue.push(d);
  }
  return [...seen].sort();
}
function selfTest(){
  const paths=new Set(['app/api/wms/route.ts','lib/wms.ts','lib/auth.ts','lib/index.ts']);
  const a=analyze('app/api/wms/route.ts',"import { x } from '@/lib/wms'; export { y } from '../../../lib/auth.js'; import('./missing'); import(name); export const GET=1;",paths);
  assert.deepEqual(a.imports,['lib/auth.ts','lib/wms.ts']);
  assert.deepEqual(a.unresolved,['./missing']);
  assert.deepEqual(a.symbols,['GET']);
  assert.equal(a.dynamic,1);
  assert.equal(resolveLocal('app/api/wms/route.ts','@/lib',paths),'lib/index.ts');
  assert.equal(resolveLocal('mobile-driver/App.tsx','@/lib',paths),null);
  const graph=new Map([['a',{imports:['b']}],['b',{imports:['a','c']}]]);
  assert.deepEqual(closure(graph,['a']),['a','b','c']);
  console.log('ACE graph self-test passed');
}
function main(){
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--self-test') return selfTest();
  if(![2,3].includes(args.length)||!/^[a-f0-9]{40}$/.test(args[0])||!Object.hasOwn(rules,args[1])) throw new Error('Usage: node tools/ace/context-graph.mjs <full SHA> <wms|tms|mobile> [pre-wms|wms-e2 for wms] | --self-test');
  const [sha,module,wmsPhase]=args;
  const files=inventory(execFileSync('git',['ls-tree','-r','-l','-z',sha],{encoding:'utf8',maxBuffer:32*1024*1024}));
  const {policyMigrations,policyPhase}=policyReport(files,module,wmsPhase);
  const sources=files.filter(f=>!f.path.endsWith('.sql'));
  const paths=new Set(sources.map(f=>f.path)), graph=new Map(), skipped=[];
  for(const f of sources){
    if(f.bytes>512*1024){skipped.push(f.path);continue;}
    const source=execFileSync('git',['cat-file','blob',f.sha],{encoding:'utf8',maxBuffer:1024*1024});
    graph.set(f.path,analyze(f.path,source,paths));
  }
  const seeds=select(files,module,wmsPhase).map(f=>f.path);
  const selected=closure(graph,seeds);
  const selectedSet=new Set(selected);
  // Direct reverse importers that are tests; expand their dependencies too.
  const tests=[...graph].filter(([p,v])=>p.startsWith('tests/')&&v.imports.some(d=>selectedSet.has(d))).map(([p])=>p);
  const expanded=closure(graph,[...selected,...tests]);
  const byPath=new Map(files.map(f=>[f.path,f]));
  const output={sha,module,typescript:ts.version,warning:'Static candidate graph only. SQL/RLS, runtime dependencies, aliases and security review require manual verification. No source contents emitted; symbols and paths may be sensitive.',policyMigrations,policyPhase,seeds,tests,skipped,files:expanded.length,bytes:expanded.reduce((s,p)=>s+(byPath.get(p)?.bytes??0),0),nodes:expanded.map(p=>({path:p,...(graph.get(p)??{unparsed:true})}))};
  console.log(JSON.stringify(output,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) main();
