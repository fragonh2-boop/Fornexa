import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Prove only the literal root mapping assumed by ACE today.
// This is not a TypeScript module resolver or runtime execution proof.
export function inspectRootAlias(source) {
  const invalid = reason => ({ status: 'unverified', reason });
  if (typeof source !== 'string' || Buffer.byteLength(source,'utf8') > 65536) return invalid('missing-or-oversized');
  let config;
  try { config = JSON.parse(source); } catch { return invalid('unsupported-json'); }
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!object(config) || !object(config.compilerOptions)) return invalid('missing-compiler-options');
  // JSON.parse overwrites duplicate keys. Tokenize valid JSON and reject duplicate
  // keys in any object, including escaped spellings, before trusting the result.
  const matches = [...source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g)];
  const tokens = matches.map(m => m[0]);
  let aliasLine = null;
  const stack = [];
  for (let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    if (token==='{') stack.push(new Set());
    else if (token==='[') stack.push(null);
    else if (token==='}'||token===']') stack.pop();
    else if (token.startsWith('"') && tokens[i+1]===':') {
      const key=JSON.parse(token), keys=stack.at(-1);
      if (!(keys instanceof Set)||keys.has(key)) return invalid('duplicate-key');
      keys.add(key);
      if (key === '@/*') {
        if (aliasLine !== null) return invalid('ambiguous-alias-witness');
        aliasLine = source.slice(0, matches[i].index).split('\n').length;
      }
    }
  }
  const c=config.compilerOptions;
  if (Object.hasOwn(config,'extends') || Object.hasOwn(c,'rootDirs') || (Object.hasOwn(c,'baseUrl')&&!['.','./'].includes(c.baseUrl))) return invalid('unsupported-resolution-context');
  if (c.moduleResolution!=='bundler' || !object(c.paths) || Object.keys(c.paths).length!==1 || !Array.isArray(c.paths['@/*']) || c.paths['@/*'].length!==1 || c.paths['@/*'][0]!=='./*') return invalid('unsupported-alias');
  return {status:'confirmed-static-root-alias',path:'tsconfig.json',alias:'@/*',target:'./*',line:aliasLine,digest:createHash('sha256').update(source).digest('hex')};
}

// Gate real committed Git analysis before any alias-bearing facts or cached
// evidence are emitted. Missing/unsupported config is not evidence of loss.
export const ALIAS_FIXTURE_CONFIG = '{"compilerOptions":{"moduleResolution":"bundler","paths":{"@/*":["./*"]}}}\n';
export function requireRootAliasProvenance(tree, readBlob) {
  const fail = reason => { throw new Error(`ACE root alias provenance unavailable: ${reason}`); };
  const entry=tree.get('tsconfig.json');
  if (!entry || entry.type!=='blob' || !['100644','100755'].includes(entry.mode) || !/^[a-f0-9]{40}$/.test(entry.blobSha??'') || !Number.isSafeInteger(entry.bytes) || entry.bytes<0 || entry.bytes>65536) fail('missing-or-invalid-root-config');
  // Alternative config in indexed web source directories is not modeled. Mobile
  // stays separately scoped and does not inherit the root alias assumption.
  if ([...tree.keys()].some(path=>path==='jsconfig.json'||/^(app|lib|tests|scripts)\/(?:.*\/)?(?:tsconfig|jsconfig)\.json$/.test(path))) fail('alternate-source-config');
  const source=readBlob(entry.blobSha);
  if(typeof source!=='string'||Buffer.byteLength(source,'utf8')!==entry.bytes||createHash('sha1').update(`blob ${entry.bytes}\0`).update(source).digest('hex')!==entry.blobSha) fail('unverified-root-config-blob');
  const proof=inspectRootAlias(source);
  if(proof.status!=='confirmed-static-root-alias') fail(proof.reason);
  return {...proof,blob:entry.blobSha,scope:'root-tsconfig-contract-only',runtimeResolution:'not-verified',mobileAlias:'not-inherited'};
}
export function aliasCacheDigest(rulesDigest,proof){
  if(!/^[a-f0-9]{16,64}$/i.test(String(rulesDigest||''))||proof?.status!=='confirmed-static-root-alias'||!/^[a-f0-9]{40}$/.test(proof.blob??'')) throw new Error('Invalid ACE alias cache provenance');
  return createHash('sha256').update(`${rulesDigest}\0root-alias:${proof.blob}`).digest('hex').slice(0,16);
}

export function selfTestAliasProvenance(){
  const good=ALIAS_FIXTURE_CONFIG;
  const treeFor = source => {
    const bytes=Buffer.byteLength(source,'utf8'),blobSha=createHash('sha1').update(`blob ${bytes}\0`).update(source).digest('hex');
    return new Map([['tsconfig.json',{type:'blob',mode:'100644',bytes,blobSha}]]);
  };
  const proof=requireRootAliasProvenance(treeFor(good),()=>good);
  assert.equal(proof.line,1);
  assert.equal(proof.runtimeResolution,'not-verified');
  const invalid=[null,'{',good.replace('{','{/*comment*/'),'{"compilerOptions":{"moduleResolution":"bundler"}}',good.replace('./*','./src/*'),good.replace('["./*"]','["./*","./src/*"]'),good.replace('"@/*":["./*"]','"@/*":["./*"],"@/lib/*":["./other/*"]'),good.replace('{','{"extends":"./base",'),good.replace('"moduleResolution"','"baseUrl":"src","moduleResolution"'),good.replace('{','{"compilerOptions":{},'),good.replace('"paths"','"paths":{},"paths"'),good.replace('"@/*"','"\\u0040/*":[],"@/*"'),good+' '.repeat(65536),good.replace('bundler','node')];
  for(const source of invalid)assert.equal(inspectRootAlias(source).status,'unverified');
  const alt=treeFor(good);alt.set('app/tsconfig.json',{});
  assert.throws(()=>requireRootAliasProvenance(alt,()=>good),/alternate-source-config/);
  const mobile=treeFor(good);mobile.set('mobile-driver/tsconfig.json',{});
  assert.equal(requireRootAliasProvenance(mobile,()=>good).mobileAlias,'not-inherited');
  assert.throws(()=>requireRootAliasProvenance(new Map(),()=>good),/missing-or-invalid-root-config/);
  assert.throws(()=>requireRootAliasProvenance(treeFor(good),()=>good.replace('./*','./x/*')),/unverified-root-config-blob/);
  const modified=requireRootAliasProvenance(treeFor(good+' '),()=>good+' ');
  assert.notEqual(aliasCacheDigest('a'.repeat(16),proof),aliasCacheDigest('a'.repeat(16),modified));
  assert.equal(aliasCacheDigest('a'.repeat(16),proof),aliasCacheDigest('a'.repeat(16),proof));
  console.log('ACE root alias provenance self-test: PASS');
}
