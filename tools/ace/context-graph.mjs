// ACE pilot: static dependency graph over committed, allowlisted source blobs.
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { inventory, select, rules, policyReport } from './context-inventory.mjs';
import { resolveProfileEvidence, collectUnclaimedScriptWarnings } from './context-profiles.mjs';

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
export function buildGraph({ sha, module, wmsPhase, lsTreeRaw, readBlob }) {
  const files = inventory(lsTreeRaw);
  const { policyMigrations, policyPhase } = policyReport(files, module, wmsPhase);
  const profileRes = resolveProfileEvidence({ sha, module, wmsPhase, lsTreeRaw, readBlob });
  const sources = files.filter(f => !f.path.endsWith('.sql'));
  const paths = new Set(sources.map(f => f.path)), graph = new Map(), skipped = [];
  for (const f of sources) {
    if (f.bytes > 512 * 1024) { skipped.push(f.path); continue; }
    const source = readBlob(f.sha, f.path);
    graph.set(f.path, analyze(f.path, source, paths));
  }
  const seeds = select(files, module, wmsPhase).map(f => f.path);
  const selected = closure(graph, seeds);
  const selectedSet = new Set(selected);
  // Direct reverse importers that are tests; expand their dependencies too.
  const tests = [...graph].filter(([p, v]) => p.startsWith('tests/') && v.imports.some(d => selectedSet.has(d))).map(([p]) => p);
  const expanded = closure(graph, [...selected, ...tests]);

  // Analyze declared evidence strictly as terminal nodes (never follow imports).
  const evidenceSet = new Set(profileRes.evidence.map(e => e.path));
  const evidenceAnalyzed = new Map();
  for (const ev of profileRes.evidence) {
    const evSource = readBlob(ev.blobSha, ev.path);
    const evInfo = analyze(ev.path, evSource, new Set());
    evidenceAnalyzed.set(ev.path, { ...evInfo, imports: [], evidence: true });
  }

  const allNodePaths = [...new Set([...expanded, ...evidenceSet])].sort();
  const builtNodes = allNodePaths.map(p => (
    evidenceSet.has(p)
      ? { path: p, ...evidenceAnalyzed.get(p) }
      : { path: p, ...(graph.get(p) ?? { unparsed: true }) }
  ));

  const warnings = collectUnclaimedScriptWarnings(builtNodes, profileRes.treeByPath, evidenceSet);
  const byPath = new Map(files.map(f => [f.path, f]));
  const policySet = new Set(policyMigrations);
  const codePaths = expanded.filter(p => !policySet.has(p) && !evidenceSet.has(p));
  const codeBytes = codePaths.reduce((s, p) => s + (byPath.get(p)?.bytes ?? 0), 0);
  const policyBytes = policyMigrations.reduce((s, p) => s + (byPath.get(p)?.bytes ?? 0), 0);
  const evidenceBytes = profileRes.evidence.reduce((s, e) => s + e.bytes, 0);
  const counts = {
    codeNodes: codePaths.length,
    policyMigrations: policyMigrations.length,
    evidence: profileRes.evidence.length,
    warnings: warnings.length,
    totalNodes: allNodePaths.length,
    skipped: skipped.length,
    codeBytes,
    policyBytes,
    evidenceBytes,
  };

  return {
    formatVersion: profileRes.formatVersion,
    sha,
    module,
    typescript: ts.version,
    warning: 'Static candidate graph only. SQL/RLS, runtime dependencies, aliases and security review require manual verification. No source contents emitted; symbols and paths may be sensitive.',
    profile: profileRes.profile,
    policyMigrations,
    policyPhase,
    seeds,
    tests,
    evidence: profileRes.evidence,
    evidenceProvenance: profileRes.evidenceProvenance,
    warnings,
    counts,
    skipped,
    files: allNodePaths.length,
    bytes: codeBytes + policyBytes + evidenceBytes,
    nodes: builtNodes,
  };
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

  // End-to-end profile integration, terminal evidence non-expansion, and unclaimed script warnings.
  const sha = 'e'.repeat(40);
  const blobs = new Map();
  const bSha = (p, c) => {
    const h = (Buffer.from(`${p}:${c}`, 'utf8').toString('hex') + '0'.repeat(40)).slice(0, 40);
    blobs.set(h, c);
    return h;
  };
  const entries = [
    ['.github/workflows/ci.yml', 'steps:\n  - run: node scripts/wms/verify-c3-postgres.mjs\n'],
    ['supabase/migrations/20260812_fornexa_operational_core.sql', '-- core'],
    ['supabase/migrations/20260819092059_harden_tenant_access_function.sql', '-- harden'],
    ['supabase/migrations/20260819092309_restrict_tenant_members_writes.sql', '-- restrict'],
    ['supabase/migrations/20260819122954_review_access_token_registry.sql', '-- registry'],
    ['supabase/migrations/20260819123105_harden_review_token_rpc.sql', '-- rpc'],
    ['supabase/migrations/20260821181033_enable_private_review_access_tokens_rls.sql', '-- rls'],
    ['supabase/migrations/20261017110000_wms_e1_core.sql', '-- e1'],
    ['supabase/migrations/20261019120000_wms_c3_server_load_controls.sql', '-- c3'],
    ['app/api/wms/route.ts', 'export const GET = 1;'],
    ['lib/wms-helper.ts', 'export const unused = 0;'],
    ['tests/wms-helper.test.ts', "import '../scripts/wms/helper-unclaimed.mjs'; import { GET } from '../app/api/wms/route'; void GET;"],
    ['tests/supabase-deployment-separation.test.ts', "import '../scripts/supabase/bootstrap-empty-db.mjs'; const c = ['20261017110000_wms_e1_core.sql', '20261019120000_wms_c3_server_load_controls.sql']; export const ok = c;"],
    ['scripts/wms/verify-c3-postgres.mjs', "import './internal-not-followed.mjs'; export function getExpectedCases() { return []; }"],
    ['scripts/wms/internal-not-followed.mjs', 'export const secretScriptHelper = 1;'],
    ['scripts/wms/helper-unclaimed.mjs', 'export const h = 1;'],
    ['scripts/supabase/bootstrap-empty-db.mjs', 'export const b = 1;'],
  ];
  const lsTreeRaw = entries.map(([p, c]) => `100644 blob ${bSha(p, c)} ${String(Buffer.byteLength(c, 'utf8')).padStart(7)}\t${p}\0`).join('');
  const built = buildGraph({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw,
    readBlob: hash => blobs.get(hash),
  });
  assert.equal(built.formatVersion, 7);
  assert.equal(built.evidence.length, 2);
  assert.deepEqual(built.evidence.find(e => e.path === 'scripts/wms/verify-c3-postgres.mjs').ciLines, [2]);
  // Imports of evidence files must never expand into scripts/wms/internal-not-followed.mjs.
  assert.equal(built.nodes.some(n => n.path === 'scripts/wms/internal-not-followed.mjs'), false);
  assert.equal(built.nodes.some(n => n.path === 'scripts/wms/helper-unclaimed.mjs'), false);
  assert.deepEqual(built.nodes.find(n => n.path === 'scripts/wms/verify-c3-postgres.mjs').imports, []);
  assert.deepEqual(built.warnings, [
    { from: 'scripts/wms/verify-c3-postgres.mjs', target: 'scripts/wms/internal-not-followed.mjs', reason: 'unclaimed-script-import' },
    { from: 'tests/supabase-deployment-separation.test.ts', target: 'scripts/supabase/bootstrap-empty-db.mjs', reason: 'unclaimed-script-import' },
    { from: 'tests/wms-helper.test.ts', target: 'scripts/wms/helper-unclaimed.mjs', reason: 'unclaimed-script-import' },
  ]);
  assert.equal(built.counts.evidence, 2);
  assert.equal(built.counts.policyMigrations, 8);
  assert.equal(built.counts.warnings, 3);
  console.log('ACE graph self-test passed');
}
function main(){
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--self-test') return selfTest();
  if(![2,3].includes(args.length)||!/^[a-f0-9]{40}$/.test(args[0])||!Object.hasOwn(rules,args[1])) throw new Error('Usage: node tools/ace/context-graph.mjs <full SHA> <wms|tms|mobile> [pre-wms|wms-e2 for wms] | --self-test');
  const [sha,module,wmsPhase]=args;
  const lsTreeRaw=execFileSync('git',['ls-tree','-r','-l','-z',sha],{encoding:'utf8',maxBuffer:32*1024*1024});
  const output=buildGraph({
    sha,
    module,
    wmsPhase,
    lsTreeRaw,
    readBlob:blobSha=>execFileSync('git',['cat-file','blob',blobSha],{encoding:'utf8',maxBuffer:1024*1024}),
  });
  console.log(JSON.stringify(output,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) main();
