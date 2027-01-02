// ACE: narrow source witness for one literal string transform in tests.
// This recognizes only the exact audited exported function body plus lexical
// dataflow; not an HTTP consumer, a runtime side-effect or privacy guarantee.
import ts from 'typescript';
import { resolveLocal } from './context-graph.mjs';
import { createHash } from 'node:crypto';

const PATH='lib/platform-telemetry.ts',OP='normalizeTelemetryPath';
const AUDITED_BODY="{\n  const raw = value.split(\"?\")[0]?.split(\"#\")[0] ?? \"/\";\n  const cleaned = raw.replace(/\\/+/g, \"/\").slice(0, 512);\n  const normalized = cleaned.startsWith(\"/\") ? cleaned : `/${cleaned}`;\n\n  // Capability URLs are bearer credentials. Persist only the route shape, never\n  // the raw token, in TLM-1 request telemetry.\n  return normalized.replace(\n    /^\\/regulatory\\/d\\/[^/]+(?=\\/|$)/,\n    \"/regulatory/d/[token]\",\n  ).replace(/^\\/muelles\\/p\\/[^/]+(?=\\/|$)/, \"/muelles/p/[token]\")\n   .replace(/^\\/api\\/dock-portal\\/[^/]+(?=\\/|$)/, \"/api/dock-portal/[token]\");\n}";
const positive=n=>Number.isSafeInteger(n)&&n>0;
const sha=n=>/^[a-f0-9]{40}$/.test(n||'');

export function literalTelemetryRedactionCall(ast,binder,rec,call,parseDiagnostics,lineAt){
  if(!ast.fileName.startsWith('tests/')||parseDiagnostics!==0||call.questionDotToken||rec?.kind!=='import'||rec.reassigned||rec.propMutated||
    rec.name!==OP||rec.importedName!==OP||binder.moduleFrame.get(OP)!==rec||
    !ts.isImportSpecifier(rec.declNode)||rec.declNode.propertyName||rec.declNode.isTypeOnly||rec.declNode.parent.parent.isTypeOnly||
    call.arguments.length!==1||!ts.isStringLiteral(call.arguments[0]))return null;
  let importCount=0;
  for(const st of ast.statements)if(ts.isImportDeclaration(st)&&st.importClause){
    const cl=st.importClause;
    if(cl.name?.text===OP)importCount++;
    const bindings=cl.namedBindings;
    if(bindings&&ts.isNamespaceImport(bindings)&&bindings.name.text===OP)importCount++;
    if(bindings&&ts.isNamedImports(bindings))for(const e of bindings.elements)if(e.name.text===OP)importCount++;
  }
  return importCount===1?{argumentLines:[lineAt(ast,call.arguments[0])]}:null;
}

export function telemetryRedactionDefinition(filePath,ast,binder,parseDiagnostics,lineAt,hasExportModifier){
  if(filePath!==PATH||parseDiagnostics!==0)return null;
  const names=new Set(),imports=new Set();
  const unique=n=>ts.isIdentifier(n)&&!names.has(n.text)&&Boolean(names.add(n.text));
  // Only the audited inert module initialization: one built-in import,
  // one erased type import, literal const object, ordinary function/type
  // declarations. Other functions are not credited or executed by this proof.
  for(const st of ast.statements){
    if(ts.isImportDeclaration(st)){
      const cl=st.importClause;
      if(!cl||cl.name||st.attributes||st.assertClause||!ts.isStringLiteral(st.moduleSpecifier)||
        !cl.namedBindings||!ts.isNamedImports(cl.namedBindings)||cl.namedBindings.elements.length!==1)return null;
      const e=cl.namedBindings.elements[0],spec=st.moduleSpecifier.text;
      if(e.propertyName||e.isTypeOnly||!unique(e.name)||imports.has(spec)||
        !(spec==='node:crypto'&&!cl.isTypeOnly&&e.name.text==='createHmac'||spec==='next/server'&&cl.isTypeOnly&&e.name.text==='NextRequest'))return null;
      imports.add(spec);continue;
    }
    if(ts.isTypeAliasDeclaration(st)){if(!unique(st.name))return null;continue;}
    if(ts.isFunctionDeclaration(st)){
      if(!st.name||!unique(st.name)||!st.body||st.asteriskToken||
        (ts.getModifiers(st)||[]).some(m=>![ts.SyntaxKind.ExportKeyword,ts.SyntaxKind.AsyncKeyword].includes(m.kind)))return null;
      continue;
    }
    if(ts.isVariableStatement(st)&&(st.declarationList.flags&ts.NodeFlags.Const)&&st.declarationList.declarations.length===1){
      const d=st.declarationList.declarations[0],init=d.initializer;
      if(!unique(d.name)||d.name.text!=='TELEMETRY_RPC'||!init||!ts.isAsExpression(init)||init.type.getText(ast)!=='const'||
        !ts.isObjectLiteralExpression(init.expression)||(ts.getModifiers(st)||[]).length)return null;
      const keys=new Set();
      for(const p of init.expression.properties){
        if(!ts.isPropertyAssignment(p)||!ts.isIdentifier(p.name)||keys.has(p.name.text)||!ts.isStringLiteral(p.initializer))return null;
        keys.add(p.name.text);
      }
      continue;
    }
    return null;
  }
  if(imports.size!==2)return null;
  const hits=ast.statements.filter(st=>ts.isFunctionDeclaration(st)&&st.name?.text===OP);
  if(hits.length!==1)return null;
  const fn=hits[0],binding=binder.getDecl(fn);
  if(!hasExportModifier(fn)||binding?.kind!=='fn'||binding.reassigned||binding.propMutated||binder.moduleFrame.get(OP)!==binding||
    (ts.getModifiers(fn)||[]).some(m=>m.kind!==ts.SyntaxKind.ExportKeyword)||fn.typeParameters?.length||fn.parameters.length!==1||
    !fn.body||fn.body.getText(ast)!==AUDITED_BODY||fn.body.statements.length!==4)return null;
  const p=fn.parameters[0],param=binder.getDecl(p);
  if(!ts.isIdentifier(p.name)||p.name.text!=='value'||p.initializer||p.dotDotDotToken||p.questionToken||
    param?.kind!=='param'||param.fnNode!==fn||param.paramIndex!==0||param.reassigned||param.propMutated||param.urlMutated)return null;
  const defs=['raw','cleaned','normalized'],records=[param];
  const ss=fn.body.statements;
  for(let i=0;i<3;i++){
    const st=ss[i];
    if(!ts.isVariableStatement(st)||!(st.declarationList.flags&ts.NodeFlags.Const)||st.declarationList.declarations.length!==1)return null;
    const d=st.declarationList.declarations[0],r=binder.getDecl(d);
    if(!ts.isIdentifier(d.name)||d.name.text!==defs[i]||r?.kind!=='const'||r.reassigned||r.propMutated||r.urlMutated||!r.initExpr)return null;
    records.push(r);
  }
  if(!ts.isReturnStatement(ss[3])||!ss[3].expression)return null;
  // Exact body text is a fail-closed structural template, not name-only.
  // Independently check the actual identifier references against lexical
  // declarations and their defining statements. This prevents a different
  // binding from supplying any of the audited receiver/return values.
  const expected=[[1,0,0,0],[0,1,0,0],[0,0,3,0],[0,0,0,1]];
  for(let i=0;i<ss.length;i++){
    const counts=[0,0,0,0];let unknown=false;
    const walk=n=>{
      if(ts.isIdentifier(n)){
        const r=binder.resolveRef(n);
        if(r){const j=records.indexOf(r);if(j<0)unknown=true;else counts[j]++;}
      }
      ts.forEachChild(n,walk);
    };
    walk(ss[i]);
    if(unknown||counts.some((n,j)=>n!==expected[i][j]))return null;
  }
  return {operation:OP,definitionLine:lineAt(ast,fn),parameterLine:lineAt(ast,p),statementLines:[...ss].map(st=>lineAt(ast,st))};
}

export function validTelemetryRedactionEvidence(row){
  const e=row?.localPathRedactionEvidence,d=e?.definition,i=row?.importEvidence;
  if(row?.kind!=='local-path-redaction-variant'||row.status!=='known-non-fetch'||row.reason!=='local-literal-path-redaction'||
    typeof row.path!=='string'||!row.path.startsWith('tests/')||row.sourceScope!=='test'||!positive(row.line)||!Array.isArray(row.sourceIds)||!row.sourceIds.length||
    row.declaredOperation!==OP||row.declaredModule!==PATH||row.targetIds?.length!==0||row.resolvedModuleEvidence||row.ambiguousModuleEvidence||
    row.wrapperEvidence||row.wrapperChainEvidence||row.localPathTransformEvidence!==undefined||
    !i||i.path!==row.path||i.blob!==row.blob||!sha(i.blob)||!positive(i.line)||
    e?.scope!=='literal-argument-static-redaction-definition'||typeof e.spec!=='string'||!/^\.\.?\//.test(e.spec)||
    !d||d.path!==PATH||d.operation!==OP||!sha(d.blob)||resolveLocal(row.path,e.spec,{has:path=>path===PATH})!==PATH||
    !Array.isArray(e.argumentLines)||e.argumentLines.length!==1||!positive(e.argumentLines[0])||e.argumentLines[0]<row.line||
    !positive(d.definitionLine)||!positive(d.parameterLine)||d.parameterLine<d.definitionLine||
    !Array.isArray(d.statementLines)||d.statementLines.length!==4||!d.statementLines.every((x,j)=>positive(x)&&x>=(j?d.statementLines[j-1]:d.parameterLine)))return false;
  return true;
}

export function telemetryRedactionObservation(row,wc,imp,moduleEvidence,chainResult){
  const def=imp?.targetFacts?.localPathTransformDefinition,call=wc.localPathTransformCall;
  const witness=moduleEvidence?.resolvedModuleEvidence;
  if(!call||!def||!witness||moduleEvidence.ambiguousModuleEvidence||chainResult.chains.length||
    imp.targetPath!==PATH||imp.importedName!==OP||def.operation!==OP||
    witness.path!==imp.targetPath||witness.blob!==imp.targetFacts.blob||!wc.bindingProven)return null;
  const observation={...row,kind:'local-path-redaction-variant',status:'known-non-fetch',reason:'local-literal-path-redaction',
    declaredOperation:OP,declaredModule:PATH,localPathRedactionEvidence:{scope:'literal-argument-static-redaction-definition',spec:imp.spec,
      argumentLines:call.argumentLines,definition:{path:witness.path,blob:witness.blob,...def}}};
  return validTelemetryRedactionEvidence(observation)?observation:null;
}

export function selfTestTelemetryRedaction(assert,buildSyntheticCatalog,summarizeHttpObservations){
  const moduleSource="import { createHmac } from \"node:crypto\";\nimport type { NextRequest } from \"next/server\";\n\nconst TELEMETRY_RPC = {\n  request: \"fornexa_capture_request_telemetry\",\n  auth: \"fornexa_capture_auth_telemetry\",\n  page: \"fornexa_capture_page_telemetry\",\n  read: \"fornexa_read_telemetry\",\n} as const;\n\ntype TelemetryKind = keyof typeof TELEMETRY_RPC;\n\nfunction env() {\n  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;\n  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;\n  return { url, key };\n}\n\nexport function normalizeTelemetryPath(value: string) {\n  const raw = value.split(\"?\")[0]?.split(\"#\")[0] ?? \"/\";\n  const cleaned = raw.replace(/\\/+/g, \"/\").slice(0, 512);\n  const normalized = cleaned.startsWith(\"/\") ? cleaned : `/${cleaned}`;\n\n  // Capability URLs are bearer credentials. Persist only the route shape, never\n  // the raw token, in TLM-1 request telemetry.\n  return normalized.replace(\n    /^\\/regulatory\\/d\\/[^/]+(?=\\/|$)/,\n    \"/regulatory/d/[token]\",\n  ).replace(/^\\/muelles\\/p\\/[^/]+(?=\\/|$)/, \"/muelles/p/[token]\")\n   .replace(/^\\/api\\/dock-portal\\/[^/]+(?=\\/|$)/, \"/api/dock-portal/[token]\");\n}\n\nexport function normalizeTelemetryReferrer(value: string | null) {\n  if (!value) return null;\n  try {\n    const parsed = new URL(value);\n    const path = normalizeTelemetryPath(parsed.pathname);\n    return `${parsed.origin}${path}`.slice(0, 1024);\n  } catch {\n    return normalizeTelemetryPath(value).slice(0, 1024);\n  }\n}\n\nexport function telemetryClientIp(headers: Headers) {\n  const candidates = [\n    headers.get(\"x-vercel-forwarded-for\"),\n    headers.get(\"x-forwarded-for\"),\n    headers.get(\"x-real-ip\"),\n    headers.get(\"cf-connecting-ip\"),\n  ];\n  for (const value of candidates) {\n    const first = value?.split(\",\")[0]?.trim();\n    if (first && first.length <= 64) return first;\n  }\n  return null;\n}\n\nexport function telemetryNetworkIdentity(headers: Headers) {\n  const ip = telemetryClientIp(headers);\n  const secret = process.env.FORNEXA_TELEMETRY_HASH_SECRET;\n\n  // Fail-safe privacy: if hashing is not configured, never persist the raw IP.\n  if (!ip || !secret) return { ip: null, ip_hash: null };\n\n  return {\n    ip,\n    ip_hash: createHmac(\"sha256\", secret).update(ip).digest(\"hex\"),\n  };\n}\n\nexport function telemetrySessionId(request: NextRequest) {\n  const value = request.cookies.get(\"fornexa_tlm_session\")?.value;\n  return value && /^[0-9a-f-]{36}$/i.test(value) ? value : null;\n}\n\nexport async function callTelemetryRpc(kind: TelemetryKind, payload: Record<string, unknown>) {\n  const { url, key } = env();\n  if (!url || !key) return null;\n\n  const response = await fetch(`${url}/rest/v1/rpc/${TELEMETRY_RPC[kind]}`, {\n    method: \"POST\",\n    headers: {\n      apikey: key,\n      \"Content-Type\": \"application/json\",\n      Accept: \"application/json\",\n    },\n    body: JSON.stringify(kind === \"read\" ? payload : { p_payload: payload }),\n    cache: \"no-store\",\n  });\n  if (!response.ok) throw new Error(`Telemetry RPC ${kind} failed with ${response.status}`);\n  if (response.status === 204) return null;\n  const text = await response.text();\n  return text ? JSON.parse(text) : null;\n}\n\nexport function requestTelemetryPayload(request: NextRequest) {\n  const network = telemetryNetworkIdentity(request.headers);\n  return {\n    occurred_at: new Date().toISOString(),\n    request_id: request.headers.get(\"x-vercel-id\")?.slice(0, 200) ?? crypto.randomUUID(),\n    session_id: telemetrySessionId(request),\n    ...network,\n    host: request.headers.get(\"host\")?.slice(0, 255) ?? null,\n    method: request.method.slice(0, 12),\n    path: normalizeTelemetryPath(request.nextUrl.pathname),\n    user_agent: request.headers.get(\"user-agent\")?.slice(0, 1024) ?? null,\n    referrer: normalizeTelemetryReferrer(request.headers.get(\"referer\")),\n    accept_language: request.headers.get(\"accept-language\")?.slice(0, 255) ?? null,\n    country: request.headers.get(\"x-vercel-ip-country\")?.slice(0, 8) ?? null,\n    region: request.headers.get(\"x-vercel-ip-country-region\")?.slice(0, 64) ?? null,\n    city: request.headers.get(\"x-vercel-ip-city\")?.slice(0, 128) ?? null,\n  };\n}\n";
  const actualSource="import assert from \"node:assert/strict\";\nimport { createHmac } from \"node:crypto\";\nimport { readFileSync } from \"node:fs\";\nimport test from \"node:test\";\nimport {\n  normalizeTelemetryPath,\n  normalizeTelemetryReferrer,\n  telemetryNetworkIdentity,\n} from \"../lib/platform-telemetry.ts\";\n\nfunction restoreEnv(name: string, value: string | undefined) {\n  if (value === undefined) delete process.env[name];\n  else process.env[name] = value;\n}\n\ntest(\"TLM-1 network identity is fail-safe when the dedicated hash secret is missing\", () => {\n  const original = process.env.FORNEXA_TELEMETRY_HASH_SECRET;\n  const headers = new Headers({\n    \"x-vercel-forwarded-for\": \"203.0.113.10, 10.0.0.1\",\n  });\n\n  try {\n    delete process.env.FORNEXA_TELEMETRY_HASH_SECRET;\n    assert.deepEqual(telemetryNetworkIdentity(headers), {\n      ip: null,\n      ip_hash: null,\n    });\n  } finally {\n    restoreEnv(\"FORNEXA_TELEMETRY_HASH_SECRET\", original);\n  }\n});\n\ntest(\"TLM-1 network identity persists raw IP together with HMAC only when configured\", () => {\n  const original = process.env.FORNEXA_TELEMETRY_HASH_SECRET;\n  const secret = \"tlm-test-secret-not-for-production\";\n  const ip = \"203.0.113.10\";\n  const headers = new Headers({ \"x-vercel-forwarded-for\": ip });\n\n  try {\n    process.env.FORNEXA_TELEMETRY_HASH_SECRET = secret;\n    assert.deepEqual(telemetryNetworkIdentity(headers), {\n      ip,\n      ip_hash: createHmac(\"sha256\", secret).update(ip).digest(\"hex\"),\n    });\n  } finally {\n    restoreEnv(\"FORNEXA_TELEMETRY_HASH_SECRET\", original);\n  }\n});\n\ntest(\"TLM-1 network identity remains null when no client IP is available\", () => {\n  const original = process.env.FORNEXA_TELEMETRY_HASH_SECRET;\n  try {\n    process.env.FORNEXA_TELEMETRY_HASH_SECRET = \"configured-test-secret\";\n    assert.deepEqual(telemetryNetworkIdentity(new Headers()), {\n      ip: null,\n      ip_hash: null,\n    });\n  } finally {\n    restoreEnv(\"FORNEXA_TELEMETRY_HASH_SECRET\", original);\n  }\n});\n\ntest(\"request and auth telemetry use the same fail-safe network identity helper\", () => {\n  const helper = readFileSync(\"lib/platform-telemetry.ts\", \"utf8\");\n  const authRoute = readFileSync(\"app/api/telemetry/event/route.ts\", \"utf8\");\n\n  assert.match(helper, /const network = telemetryNetworkIdentity\\(request\\.headers\\)/);\n  assert.match(helper, /\\.\\.\\.network,/);\n  assert.match(authRoute, /const network = telemetryNetworkIdentity\\(request\\.headers\\)/);\n  assert.match(authRoute, /\\.\\.\\.network,/);\n  assert.doesNotMatch(authRoute, /telemetryClientIp|telemetryIpHash/);\n});\n\ntest(\"TLM-1 redacts regulatory bearer capabilities from paths and referrers\", () => {\n  assert.equal(\n    normalizeTelemetryPath(\"/regulatory/d/raw-secret-token?download=1\"),\n    \"/regulatory/d/[token]\",\n  );\n  assert.equal(\n    normalizeTelemetryReferrer(\"https://fornexasc.com/regulatory/d/raw-secret-token?download=1\"),\n    \"https://fornexasc.com/regulatory/d/[token]\",\n  );\n});\n";
  const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
  assert.equal(blob(moduleSource),'ceace6d7b4343f8a2795619fb167b1cb71f6ad24');
  assert.equal(blob(actualSource),'ca1482def14c92bebedc92e2745e23102554f9d0');
  const actualPath='tests/platform-telemetry.test.ts';
  const actual=buildSyntheticCatalog({[PATH]:moduleSource,[actualPath]:actualSource});
  const actualRows=actual.httpCallsiteLedger.observations.filter(r=>r.path===actualPath&&r.kind==='local-path-redaction-variant');
  assert.deepEqual(actualRows.map(r=>r.line),[76]);
  const actualRow=actualRows[0];
  assert.ok(validTelemetryRedactionEvidence(actualRow));
  assert.equal(actualRow.importEvidence.line,5);
  assert.deepEqual(actualRow.localPathRedactionEvidence.definition,{path:PATH,blob:blob(moduleSource),operation:OP,definitionLine:19,parameterLine:19,statementLines:[20,21,22,26]});
  assert.equal(actual.httpCallsiteLedger.invalidObservationCount,0);
  const caller='tests/telemetry-redaction-proof.test.ts',handler='app/api/example/route.ts';
  const call='import {normalizeTelemetryPath} from "../lib/platform-telemetry"; export function f(){return normalizeTelemetryPath("/api/example");}';
  const files={[PATH]:moduleSource,[caller]:call,[handler]:'export async function GET(){return Response.json({});}'};
  const catalog=buildSyntheticCatalog(files);
  const rows=catalog.httpCallsiteLedger.observations.filter(r=>r.path===caller&&r.kind==='local-path-redaction-variant');
  assert.equal(rows.length,1);const row=rows[0];assert.ok(validTelemetryRedactionEvidence(row));assert.deepEqual(row.targetIds,[]);
  assert.ok(!catalog.relations.some(r=>r.from==='test:'+caller&&r.rule==='R3 wrapper'));
  const count=overrides=>buildSyntheticCatalog({...files,...overrides}).httpCallsiteLedger.observations.filter(r=>r.path===caller&&r.kind==='local-path-redaction-variant').length;
  const mutants=[
    moduleSource.replace('value.split("?")','value.split("&")'),
    moduleSource.replace('.slice(0, 512)','.slice(0, 513)'),
    moduleSource.replace('"/regulatory/d/[token]"','"/regulatory/d/changed"'),
    moduleSource.replace('const raw = value.split','fetch(value); const raw = value.split'),
    moduleSource.replace('export function normalizeTelemetryPath','function normalizeTelemetryPath'),
    moduleSource.replace('export function normalizeTelemetryPath','export async function normalizeTelemetryPath'),
    moduleSource+'\nfetch("/outside");',
    moduleSource+'\nimport {other} from "./unknown";',
    moduleSource+'\nexport function patch(){normalizeTelemetryPath=other;}',
    moduleSource.replace('value: string) {\n  const raw','value: string="/") {\n  const raw'),
    moduleSource.replace('request: "fornexa_capture_request_telemetry"','request: unknown()'),
    moduleSource.replace('import { createHmac } from "node:crypto"','import { createHmac } from "./fake-crypto"'),
  ];
  for(const bad of mutants){assert.notEqual(bad,moduleSource);assert.equal(count({[PATH]:bad}),0);}
  const http=buildSyntheticCatalog({...files,[PATH]:'export function normalizeTelemetryPath(value:string){return fetch(value);}'});
  assert.ok(http.httpCallsiteLedger.observations.some(r=>r.path===caller&&r.kind==='wrapper-fetch-variant'&&r.status==='mapped'&&r.targetIds.includes('api:GET /api/example')));
  const callerMutants=[
    call.replace('normalizeTelemetryPath} from','normalizeTelemetryPath as alias} from').replace('return normalizeTelemetryPath','return alias'),
    call.replace('import {','import type {'),
    call.replace('normalizeTelemetryPath("/api/example")','normalizeTelemetryPath?.("/api/example")'),
    call.replace('normalizeTelemetryPath("/api/example")','normalizeTelemetryPath("/api/example","extra")'),
    call.replace('normalizeTelemetryPath("/api/example")','normalizeTelemetryPath(`/api/example`)'),
    call.replace('return normalizeTelemetryPath','const path="/api/example";return normalizeTelemetryPath').replace('normalizeTelemetryPath("/api/example")','normalizeTelemetryPath(path)'),
    call.replace('function f()','function f(normalizeTelemetryPath:any)'),
    call.replace('return normalizeTelemetryPath','normalizeTelemetryPath=other;return normalizeTelemetryPath'),
    call+'\nconst = ;',
  ];
  for(const bad of callerMutants){assert.notEqual(bad,call);assert.equal(count({[caller]:bad}),0);}
  assert.equal(count({'lib/platform-telemetry.tsx':moduleSource}),0);
  assert.equal(count({'lib/platform-telemetry.d.ts':moduleSource}),0);
  assert.equal(count({'lib/other.ts':moduleSource,[caller]:call.replace('../lib/platform-telemetry','../lib/other')}),0);
  const product='app/path-redaction/page.tsx';
  assert.equal(buildSyntheticCatalog({[PATH]:moduleSource,[product]:call.replace('../lib/platform-telemetry','../../lib/platform-telemetry')}).httpCallsiteLedger.observations.filter(r=>r.path===product&&r.kind==='local-path-redaction-variant').length,0);
  for(const bad of [
    {...row,localPathRedactionEvidence:undefined},
    {...row,targetIds:['api:GET /api/example']},
    {...row,status:'mapped'},
    {...row,importEvidence:{...row.importEvidence,blob:'0'.repeat(40)}},
    {...row,localPathRedactionEvidence:{...row.localPathRedactionEvidence,spec:'../lib/other'}},
    {...row,localPathRedactionEvidence:{...row.localPathRedactionEvidence,argumentLines:[1,2]}},
    {...row,localPathRedactionEvidence:{...row.localPathRedactionEvidence,definition:{...row.localPathRedactionEvidence.definition,blob:'bad'}}},
  ])assert.equal(summarizeHttpObservations([bad]).invalidObservationCount,1);
}
