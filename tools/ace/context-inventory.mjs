// ACE pilot: local Git metadata only. No file contents, network or model calls.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export const rules = {
  wms: /wms|replenish|warehouse|almacen/i,
  tms: /trip|transport|partida|expediente|order|service-catalog/i,
  mobile: /^mobile-driver\/|\/mobile\/|mobile-transport|mobile-trip|mobile-access/i,
};
export function inventory(raw) {
  return raw.split('\0').filter(Boolean).map(line => {
    const m = /^(\d+) (blob|tree|commit) ([a-f0-9]+)\s+(\d+|-)\t([\s\S]+)$/.exec(line);
    if (!m) throw new Error('Unexpected git ls-tree format');
    return {mode:m[1],type:m[2],sha:m[3],bytes:Number(m[4]),path:m[5]};
  }).filter(x => x.type === 'blob' && /^100(644|755)$/.test(x.mode)
    && /^(app|lib|tests|mobile-driver|supabase)\//.test(x.path)
    && /\.(ts|tsx|js|mjs|sql)$/.test(x.path)
    && !/(^|\/)(\.[^/]+|node_modules|dist|build|coverage|generated|secrets?)(\/|$)/i.test(x.path)
    && !/(credential|private[-_]?key|secret|\.env)/i.test(x.path));
}
export function select(files, module) {
  if (!Object.hasOwn(rules,module)) throw new Error('Unknown module');
  return files.filter(x => rules[module].test(x.path));
}
function summary(files) { return {files:files.length,bytes:files.reduce((s,x)=>s+x.bytes,0)}; }
function selfTest() {
  const sha='a'.repeat(40);
  const raw=[`100644 blob ${sha} 10\tlib/wms.ts`,`100644 blob ${sha} 20\tapp/api/mobile/route.ts`,`100644 blob ${sha} 99\tlib/.env.ts`,`120000 blob ${sha} 10\tlib/wms-link.ts`,`100644 blob ${sha} 9\tlib/secret.ts`].join('\0')+'\0';
  const files=inventory(raw);
  assert.equal(files.length,2);
  assert.equal(select(files,'wms').length,1);
  assert.equal(select(files,'mobile').length,1);
  assert.throws(()=>select(files,'constructor'));
  assert.throws(()=>inventory('invalid'));
  console.log('ACE metadata self-test passed');
}
function main() {
  const args=process.argv.slice(2);
  if(args.length===1 && args[0]==='--self-test') return selfTest();
  if(args.length!==1 || !/^[a-f0-9]{40}$/.test(args[0])) throw new Error('Usage: node tools/ace/context-inventory.mjs <full commit SHA> | --self-test');
  const sha=args[0];
  const files=inventory(execFileSync('git',['ls-tree','-r','-l','-z',sha],{encoding:'utf8',maxBuffer:32*1024*1024}));
  console.log(JSON.stringify({sha,warning:'Path-based metadata only; not a dependency closure or token count. Do not use as sole task context.',eligible:summary(files),modules:Object.fromEntries(Object.keys(rules).map(m=>{const f=select(files,m);return [m,{...summary(f),paths:f.map(x=>x.path)}];}))},null,2));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
