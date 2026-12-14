// ACE pilot: local Git metadata only. No file contents, network or model calls.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export const rules = {
  wms: /wms|replenish|warehouse|almacen/i,
  tms: /trip|transport|partida|expediente|expediti|expedici|order|service-catalog|cmr|epod|viaje/i,
  mobile: /^mobile-driver\/|\/mobile\/|mobile-transport|mobile-trip|mobile-access/i,
};
const webEntries=new Set(['proxy.ts','app/layout.tsx','app/dashboard/layout.tsx']);
const dedicatedMobile=/^(?:mobile-driver\/|app\/api\/mobile\/)/;
export function inventory(raw) {
  return raw.split('\0').filter(Boolean).map(line => {
    const m = /^(\d+) (blob|tree|commit) ([a-f0-9]+)\s+(\d+|-)\t([\s\S]+)$/.exec(line);
    if (!m) throw new Error('Unexpected git ls-tree format');
    return {mode:m[1],type:m[2],sha:m[3],bytes:Number(m[4]),path:m[5]};
  }).filter(x => x.type === 'blob' && /^100(644|755)$/.test(x.mode)
    && (x.path==='proxy.ts' || /^(app|lib|tests|mobile-driver|supabase)\//.test(x.path))
    && /\.(ts|tsx|js|mjs|sql)$/.test(x.path)
    && !/(^|\/)(\.[^/]+|node_modules|dist|build|coverage|generated|secrets?)(\/|$)/i.test(x.path)
    && !/(credential|private[-_]?key|secret|\.env)/i.test(x.path));
}
// These are explicit policy dependencies, not keyword hits. Match immutable migration
// identities after the version prefix so an audited ledger reconciliation can rename files.
const sharedPolicies=['fornexa_operational_core','harden_tenant_access_function','restrict_tenant_members_writes'];
const modulePolicies={
  wms:['wms_e1_core','wms_c3_server_load_controls'],
  tms:['mobile_cmr','cmr_canonical_model','harden_movement_duration_execute'],
  mobile:['mobile_cmr','mobile_trip_access'],
};
// Pin scoped additions against the reconciled ledger. A same-named migration
// at a different version is not evidence that the audited policy is present.
// Web review authentication is used by proxy.ts and the shared dashboard
// layout (including WMS). The mobile key flow doesn't use review cookies.
const webReviewVersions={
  review_access_token_registry:'20260819122954',
  harden_review_token_rpc:'20260819123105',
  enable_private_review_access_tokens_rls:'20260821181033',
};
const mobileCmrVersions={
  add_cmr_access_key_lifecycle:'20260819122543',
  t1_append_only_events:'20260903002354',
};
const tmsCmrVersions={
  ...mobileCmrVersions,
  cmr_expeditions_bridge:'20260817142337',
  cmr_canonical_model_rls_and_hardening:'20260817212235',
  cmr_view_sessions:'20260819125158',
};
const scopedVersions={
  wms:webReviewVersions,
  tms:{...webReviewVersions,...tmsCmrVersions},
  mobile:mobileCmrVersions,
};
const e2Name='wms_e2_replenishment_atomic';
const e2Version='20261208120000';
const legacyActive=new Set([
  '20260807_customs_core.sql','20260808_mobile_cmr.sql','20260812_fornexa_operational_core.sql',
]);
export function policyReport(files,module,wmsPhase) {
  if (!Object.hasOwn(rules,module)) throw new Error('Unknown module');
  if(module==='wms' && !['pre-wms','wms-e2'].includes(wmsPhase)) throw new Error('Explicit WMS migration phase required');
  if(module!=='wms' && wmsPhase!==undefined) throw new Error('WMS migration phase is only valid for wms');
  const required=new Map([...sharedPolicies,...modulePolicies[module]].map(name=>[name,null]));
  if(module==='wms' && wmsPhase==='wms-e2') required.set(e2Name,e2Version);
  for(const [name,version] of Object.entries(scopedVersions[module])) required.set(name,version);
  const hits=new Map();
  const versions=new Map();
  for(const file of files){
    const base=/^supabase\/migrations\/([^/]+\.sql)$/.exec(file.path)?.[1];
    if(!base) continue;
    const match=/^(\d{8}(?:\d{6})?)_([a-z0-9_]+)\.sql$/.exec(base);
    if(!match||match[1].length!==14&&!legacyActive.has(base))throw new Error('Unverified active migration filename: '+file.path);
    const [,version,name]=match;
    if(versions.has(version))throw new Error('Duplicate active migration version: '+version);
    versions.set(version,file.path);
    if(!hits.has(name))hits.set(name,[]);
    hits.get(name).push({version,path:file.path});
  }
  if(module==='wms') for(const name of hits.keys()){
    if(name.startsWith('wms_e2_')&&(wmsPhase==='pre-wms'||name!==e2Name)) throw new Error('Unexpected E2 migration in '+wmsPhase+': '+name);
  }
  const policyMigrations=[];
  for(const [name,version] of required){
    const paths=hits.get(name)??[];
    if(paths.length!==1) throw new Error(`Required policy migration ${name} must have exactly one active path (found ${paths.length})`);
    if(version!==null&&paths[0].version!==version)throw new Error('Unexpected policy migration version: '+name);
    policyMigrations.push(paths[0].path);
  }
  return {policyMigrations:policyMigrations.sort(),policyPhase:module==='wms'?wmsPhase:'not-applicable'};
}
export function requiredPolicyMigrations(files,module,wmsPhase) {
  return policyReport(files,module,wmsPhase).policyMigrations;
}
export function select(files,module,wmsPhase) {
  const policies=new Set(requiredPolicyMigrations(files,module,wmsPhase));
  return files.filter(({path}) => {
    // SQL enters only via the audited policy set, never via code keyword matching.
    if(path.endsWith('.sql')) return policies.has(path);
    if(webEntries.has(path)) return module!=='mobile';
    if(module==='tms'&&dedicatedMobile.test(path)) return false;
    return rules[module].test(path);
  });
}
function summary(files) { return {files:files.length,bytes:files.reduce((s,x)=>s+x.bytes,0)}; }
function selfTest() {
  const sha='a'.repeat(40);
  const raw=[`100644 blob ${sha} 10\tlib/wms.ts`,`100644 blob ${sha} 20\tapp/api/mobile/route.ts`,`100644 blob ${sha} 99\tlib/.env.ts`,`120000 blob ${sha} 10\tlib/wms-link.ts`,`100644 blob ${sha} 9\tlib/secret.ts`].join('\0')+'\0';
  const files=inventory(raw);
  assert.equal(files.length,2);
  const coveragePaths=['proxy.ts','app/layout.tsx','app/dashboard/layout.tsx','app/dashboard/epod-cmr/page.tsx','app/api/expeditions/route.ts','app/dashboard/nuevo/viaje/page.tsx','app/api/mobile/cmr/route.ts','mobile-driver/App.tsx'];
  const coverage=inventory(coveragePaths.map(path=>'100644 blob '+sha+' 1\t'+path).join('\0'));
  assert.deepEqual(coverage.map(x=>x.path),coveragePaths);
  const allScoped={...webReviewVersions,...tmsCmrVersions};
  const scoped=Object.keys(allScoped);
  const versioned=[...new Set([...sharedPolicies,...Object.values(modulePolicies).flat(),...scoped])]
    .map((x,n)=>({path:`supabase/migrations/${allScoped[x]??'202601011200'+String(n).padStart(2,'0')}_${x}.sql`}));
  const fixtures=[...files,...coverage,...versioned];
  for(const moduleName of ['wms','tms','mobile']){
    const phase=moduleName==='wms'?'pre-wms':undefined;
    const report=policyReport(fixtures,moduleName,phase);
    const selected=new Set(select(fixtures,moduleName,phase).map(x=>x.path));
    assert.deepEqual([...selected].filter(path=>path.endsWith('.sql')).sort(),report.policyMigrations);
    for(const path of webEntries) assert.equal(selected.has(path),moduleName!=='mobile');
    for(const path of coveragePaths.slice(3,6)) assert.equal(selected.has(path),moduleName==='tms');
    for(const path of coveragePaths.slice(6)) assert.equal(selected.has(path),moduleName==='mobile');
    for(const name of [...sharedPolicies,...modulePolicies[moduleName],...Object.keys(scopedVersions[moduleName])]){
      const path=versioned.find(x=>x.path.endsWith('_'+name+'.sql')).path;
      assert.ok(report.policyMigrations.includes(path));
      assert.ok(select(fixtures,moduleName,phase).some(x=>x.path===path));
      assert.throws(()=>select(fixtures.filter(x=>x.path!==path),moduleName,phase),/Required policy migration/);
    }
  }
  const atomic=`supabase/migrations/${e2Version}_${e2Name}.sql`;
  assert.equal(policyReport(fixtures,'wms','pre-wms').policyPhase,'pre-wms');
  assert.throws(()=>policyReport(fixtures,'wms'),/phase required/);
  assert.throws(()=>policyReport(fixtures,'wms','wms-e2'),/found 0/);
  assert.ok(requiredPolicyMigrations([...fixtures,{path:atomic}],'wms','wms-e2').includes(atomic));
  assert.ok(!requiredPolicyMigrations([...fixtures,{path:atomic}],'tms').includes(atomic));
  assert.throws(()=>policyReport([...fixtures,{path:atomic}],'wms','pre-wms'),/Unexpected E2/);
  assert.throws(()=>policyReport([...fixtures,{path:atomic.replace(e2Version,'20261208130000')}],'wms','wms-e2'),/Unexpected policy migration version/);
  assert.throws(()=>policyReport([...fixtures,{path:atomic},{path:atomic.replace('atomic','other')}],'wms','wms-e2'),/Duplicate active migration version/);
  assert.throws(()=>policyReport([...fixtures,{path:atomic.replace(e2Version,'20261208')}],'wms','wms-e2'),/Unverified active migration filename/);
  assert.throws(()=>policyReport([...fixtures,{path:atomic.replace('atomic','extra')}],'wms','pre-wms'),/Unexpected E2/);
  assert.throws(()=>policyReport([...fixtures,{path:atomic},{path:atomic.replace(e2Version,'20261208121000').replace('atomic','extra')}],'wms','wms-e2'),/Unexpected E2/);
  assert.ok(!policyReport(fixtures,'mobile').policyMigrations.some(p=>/review_access_token|cmr_view_sessions|cmr_expeditions_bridge/.test(p)));
  const mobileAccess=versioned.find(x=>x.path.endsWith('_mobile_trip_access.sql')).path;
  const decoys=[
    {path:mobileAccess.replace('/migrations/','/migrations/rollback/')},
    {path:mobileAccess+'.obsolete'},
  ];
  assert.throws(()=>select([...fixtures.filter(x=>x.path!==mobileAccess),...decoys],'mobile'),/found 0/);
  assert.throws(()=>select(fixtures,'constructor'));
  assert.throws(()=>inventory('invalid'));
  console.log('ACE metadata self-test passed');
}
function main() {
  const args=process.argv.slice(2);
  if(args.length===1 && args[0]==='--self-test') return selfTest();
  if(args.length!==2 || !/^[a-f0-9]{40}$/.test(args[0]) || !['pre-wms','wms-e2'].includes(args[1])) throw new Error('Usage: node tools/ace/context-inventory.mjs <full commit SHA> <pre-wms|wms-e2> | --self-test');
  const sha=args[0];
  const files=inventory(execFileSync('git',['ls-tree','-r','-l','-z',sha],{encoding:'utf8',maxBuffer:32*1024*1024}));
  console.log(JSON.stringify({sha,warning:'Path-based metadata only; not a dependency closure or token count. Do not use as sole task context.',eligible:summary(files),modules:Object.fromEntries(Object.keys(rules).map(m=>{const phase=m==='wms'?args[1]:undefined;const f=select(files,m,phase);return [m,{...summary(f),paths:f.map(x=>x.path),...policyReport(files,m,phase)}];}))},null,2));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
