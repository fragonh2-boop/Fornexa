import { buildRpcSqlWitnessLedger } from './context-rpc-sql-witness.mjs';
import { AUTH_FLOW_SOURCE_FIXTURE, AUTH_FLOW_TEST_SOURCE_FIXTURE } from './context-path-transform-fixture.mjs';
import { literalTelemetryRedactionCall, telemetryRedactionDefinition, telemetryRedactionObservation, validTelemetryRedactionEvidence, selfTestTelemetryRedaction } from './context-path-redaction-probe.mjs';
import { identifyPwa } from './context-pwa-probe.mjs';
import { addRegulatoryDownload } from './context-storage-helper-probe.mjs';
import { columnDeclarationCandidates, describeForeignKeyEndpoint, explicitColumnShapeEvidence, lineageFromTree, selfTestSqlLineage } from './context-sql-lineage-probe.mjs';
import { identify, qrSourcePaths, nativeRootAlternative } from './context-qr-probe.mjs';
// ACE v8: deterministic per-SHA architecture catalog and relation engine (pure, git-free).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  inventory,
  policyReport,
} from './context-inventory.mjs';
import {
  analyze,
  resolveLocal,
} from './context-graph.mjs';
import {
  findLiteralCiVerifierReferences,
  parseCiVerifierInvocations,
  parseGitTree,
  resolveProfileEvidence,
} from './context-profiles.mjs';

export const CATALOG_FORMAT_VERSION = 8;
export const TOOL_VERSION = 'ace-v8';
export const ANALYZER_TS_VERSION = ts.version;

// In slice 1 (b2b8910 and f4d8157), no retired/renamed operationId aliases exist yet.
export const OPERATION_ALIASES = Object.freeze({});

const MAX_ANALYZED_BYTES = 512 * 1024;
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const ROUTE_GROUP_RE = /^\([^/]+\)$/;
const IGNORED_PATH_RE = /(^|\/)(\.[^/]+|node_modules|dist|build|coverage|generated|secrets?)(\/|$)/i;
const CREDENTIAL_PATH_RE = /(credential|private[-_]?key|secret|\.env)/i;
const PYTHON_VERIFIER_POSTGRES_RE = /^python3\s+(scripts\/[A-Za-z0-9._/-]*verify-[A-Za-z0-9._-]+\.py)\s+--postgres$/;
const LITERAL_PY_VERIFIER_RE = /(?<![A-Za-z0-9_.-])(?:\.\/)?(scripts\/[A-Za-z0-9._/-]*verify-[A-Za-z0-9._-]+\.py)(?![A-Za-z0-9._/-])/g;
const NODE_STRIP_SCRIPT_RE = /^node\s+(?:--[a-z0-9-]+(?:\s+\.\/[A-Za-z0-9._/-]+)?\s+)*((?:scripts|tests)\/[A-Za-z0-9._/-]+\.(?:ts|tsx|mjs|js))(?:\s+--[a-z0-9-]+)?$/;
const SAFE_RM_LINE_RE = /^rm(?:\s+-[fr]+)*\s+(?:docs\/verification\/[A-Za-z0-9._/-]+)(?:\s+docs\/verification\/[A-Za-z0-9._/-]+)*$/;
const PSQL_PRECOND_LINE_1 = 'if ! command -v psql >/dev/null; then';
const PSQL_PRECOND_LINE_2 = 'sudo apt-get update && sudo apt-get install -y postgresql-client';
const PSQL_PRECOND_LINE_3 = 'fi';

export const RULES_CATALOG = Object.freeze({
  positive: Object.freeze(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18', 'R19']),
  negative: Object.freeze(['N1', 'N2', 'N3', 'N4', 'N5', 'N6']),
});

// Explicit declarative route/prefix map: module assignment never uses generic keyword heuristics.
const MODULE_EXACT_MAP = new Map([
  ['proxy.ts', 'web-auth'],
  ['next.config.ts', 'web-auth'],
  ['vercel.json', 'shared'],
  ['app/layout.tsx', 'shared'],
  ['app/globals.css', 'shared'],
  ['app/brand.css', 'shared'],
  ['app/page.tsx', 'shared'],
  ['app/HomeView.tsx', 'shared'],
  ['app/lib/company-master.ts', 'shared'],
  ['app/dashboard/page.tsx', 'shared'],
  ['app/dashboard/layout.tsx', 'shared'],
  ['app/dashboard/layout.module.css', 'shared'],
  ['app/dashboard/dashboard.module.css', 'shared'],
  ['app/dashboard/integraciones/DockConfigWorkspace.tsx', 'docks'],
  ['app/dashboard/integraciones/DockPortalAccessManager.tsx', 'docks'],
  ['app/components/EntityServicesManager.tsx', 'customers'],
  ['app/components/EntityServicesManager.module.css', 'customers'],
  ['app/components/OrderEditorWorkspace.tsx', 'tms'],
  ['app/components/order-editor.module.css', 'tms'],
  ['lib/deca-pdf.ts', 'tms'],
  ['lib/data150-loader.ts', 'tms'],
  ['lib/combo-config.ts', 'tms'],
  ['lib/service-catalog.ts', 'customers'],
  ['lib/ad-hoc-address.ts', 'customers'],
  ['lib/address-master.ts', 'customers'],
  ['lib/fiscal-id.ts', 'customers'],
  ['lib/geography-master.ts', 'customers'],
  ['lib/traceability.ts', 'traceability'],
  ['lib/traceability-loader.ts', 'traceability'],
  ['lib/user-tickets.ts', 'tickets'],
  ['lib/ticket-detail-compat.ts', 'tickets'],
  ['lib/ticket-email.ts', 'tickets'],
  ['lib/auth-context.ts', 'web-auth'],
  ['lib/auth-flow.ts', 'web-auth'],
  ['lib/auth-session.ts', 'web-auth'],
  ['lib/onboarding.ts', 'web-auth'],
  ['lib/supabase-admin.ts', 'web-auth'],
  ['lib/docks.ts', 'docks'],
  ['lib/dock-client.ts', 'docks'],
  ['lib/dock-loader.ts', 'docks'],
  ['lib/dock-portal.ts', 'docks'],
  ['lib/dock-portal-validation.ts', 'docks'],
  ['lib/mobile-transport-auth.ts', 'mobile'],
  ['lib/mobile-trip-access.ts', 'mobile'],
  ['lib/cmr-access.ts', 'tms'],
  ['lib/cmr-customer-selection.ts', 'tms'],
  ['lib/regulatory-documents.ts', 'tms'],
  ['lib/regulatory-lifecycle.ts', 'tms'],
  ['lib/operational-calendar.ts', 'tms'],
  ['lib/order-status.ts', 'tms'],
  ['lib/adr.ts', 'tms'],
  ['lib/wms.ts', 'wms'],
  ['lib/wms-client.ts', 'wms'],
  ['lib/wms-e2-rollout.ts', 'wms'],
  ['lib/wms-loader.ts', 'wms'],
  ['scripts/verify-cmr-continuation-print.py', 'tms'],
  ['scripts/verify-dock-portal-postgres.mjs', 'docks'],
  ['scripts/verify-docks-postgres.mjs', 'docks'],
  ['.github/workflows/ci.yml', 'shared'],
  ['.github/workflows/capture-supabase-migration-audit.yml', 'shared'],
  ['.github/workflows/apply-wms-c3-migration.yml', 'wms'],
  ['.github/workflows/apply-wms-migration.yml', 'wms'],
  ['.github/workflows/wms-f4-rehearsal.yml', 'wms'],
  ['.github/workflows/wms-rehearsal.yml', 'wms'],
  ['.github/workflows/mobile-apk.yml', 'mobile'],
  ['tests/supabase-deployment-separation.test.ts', 'wms'],
  ['tests/traceability.test.ts', 'traceability'],
  ['tests/user-tickets.test.ts', 'tickets'],
  ['tests/user-tickets-auto-close.test.ts', 'tickets'],
  ['tests/ticket-detail-compat.test.ts', 'tickets'],
  ['tests/docks.test.ts', 'docks'],
  ['tests/dock-portal.test.ts', 'docks'],
  ['tests/muelles-seed.test.ts', 'docks'],
  ['tests/auth-client-retry.test.ts', 'web-auth'],
  ['tests/auth-flow.test.ts', 'web-auth'],
  ['tests/auth-session.test.ts', 'web-auth'],
  ['tests/onboarding.test.ts', 'web-auth'],
  ['tests/ordenes-combos-adjuntos.test.ts', 'tms'],
  ['tests/data150-batch-integrity.test.ts', 'tms'],
  ['tests/t1-append-only-events.test.ts', 'tms'],
  ['tests/adr.test.ts', 'tms'],
  ['tests/product-master-p0.test.ts', 'tms'],
  ['tests/ad-hoc-address.test.ts', 'customers'],
  ['tests/address-master.test.ts', 'customers'],
  ['tests/customer-master-foundation.test.ts', 'customers'],
  ['tests/fiscal-address-master.test.ts', 'customers'],
  ['tests/geography-master.test.ts', 'customers'],
  ['tests/tariff-engine-migration.test.ts', 'customers'],
]);

const MODULE_PREFIX_RULES = [
  ['app/dashboard/almacenes/', 'wms'],
  ['app/demo/almacenes/', 'wms'],
  ['app/api/wms/', 'wms'],
  ['scripts/wms/', 'wms'],
  ['tests/wms-', 'wms'],

  ['mobile-driver/', 'mobile'],
  ['app/api/mobile/', 'mobile'],
  ['tests/mobile-', 'mobile'],

  ['app/dashboard/tickets/', 'tickets'],
  ['app/api/tickets/', 'tickets'],

  ['app/dashboard/trazabilidad/', 'traceability'],
  ['app/demo/trazabilidad/', 'traceability'],

  ['app/dashboard/aduanas/', 'customs'],
  ['app/demo/aduanas/', 'customs'],
  ['app/api/customs/', 'customs'],
  ['lib/customs/', 'customs'],
  ['tests/customs-', 'customs'],

  ['app/dashboard/muelles/', 'docks'],
  ['app/demo/muelles/', 'docks'],
  ['app/muelles/', 'docks'],
  ['app/api/docks/', 'docks'],
  ['app/api/dock-portal/', 'docks'],
  ['scripts/muelles/', 'docks'],

  ['app/dashboard/integraciones/telematica/', 'telematics'],
  ['app/demo/integraciones/telematica/', 'telematics'],
  ['app/demo/telematica/', 'telematics'],
  ['app/api/telematics/', 'telematics'],
  ['lib/telematics/', 'telematics'],

  ['app/dashboard/clientes/', 'customers'],
  ['app/demo/clientes/', 'customers'],
  ['app/dashboard/registros/', 'customers'],
  ['app/demo/registros/', 'customers'],
  ['app/dashboard/servicios/', 'customers'],
  ['app/api/customers/', 'customers'],
  ['app/api/geography/', 'customers'],
  ['app/api/postal/', 'customers'],
  ['app/api/offers/', 'customers'],
  ['app/api/tenant/', 'customers'],

  ['app/login/', 'web-auth'],
  ['app/auth/', 'web-auth'],
  ['app/reset-password/', 'web-auth'],
  ['app/access-denied/', 'web-auth'],
  ['app/onboarding/', 'web-auth'],
  ['app/api/auth/', 'web-auth'],
  ['app/api/supabase-config/', 'web-auth'],
  ['lib/supabase/', 'web-auth'],

  ['app/dashboard/epod-cmr/', 'tms'],
  ['app/demo/epod-cmr/', 'tms'],
  ['app/cmr/', 'tms'],
  ['app/api/cmr/', 'tms'],
  ['app/api/regulatory/', 'tms'],
  ['app/regulatory/', 'tms'],
  ['app/dashboard/expediciones/', 'tms'],
  ['app/demo/expediciones/', 'tms'],
  ['app/api/expeditions/', 'tms'],
  ['app/dashboard/viajes/', 'tms'],
  ['app/demo/viajes/', 'tms'],
  ['app/api/trips/', 'tms'],
  ['app/dashboard/partidas/', 'tms'],
  ['app/demo/partidas/', 'tms'],
  ['app/api/orders/', 'tms'],
  ['app/dashboard/nuevo/', 'tms'],
  ['app/demo/nuevo/', 'tms'],
  ['app/dashboard/articulos/', 'tms'],
  ['app/demo/articulos/', 'tms'],
  ['app/api/products/', 'tms'],
  ['app/api/hazmat/', 'tms'],
  ['app/dashboard/colaboradores/', 'tms'],
  ['app/demo/colaboradores/', 'tms'],
  ['app/tracking/', 'tms'],
  ['scripts/data150/', 'tms'],
  ['tests/cmr-', 'tms'],
  ['tests/deca-', 'tms'],
];

const MIGRATION_MODULE_MAP = [
  ['_wms_', 'wms'],
  ['customs_', 'customs'],
  ['user_tickets', 'tickets'],
  ['mobile_', 'mobile'],
  ['cmr_', 'tms'],
  ['t1_', 'tms'],
  ['movement_duration', 'tms'],
  ['deca_', 'tms'],
  ['adr_', 'tms'],
  ['dock', 'docks'],
  ['customer_', 'customers'],
  ['party_addresses', 'customers'],
  ['tariff_', 'customers'],
  ['review_access_token', 'web-auth'],
  ['review_token', 'web-auth'],
];

export function classifyModule(filePath) {
  if (typeof filePath !== 'string' || !filePath) return 'shared';
  if (MODULE_EXACT_MAP.has(filePath)) return MODULE_EXACT_MAP.get(filePath);
  for (const [prefix, mod] of MODULE_PREFIX_RULES) {
    if (filePath.startsWith(prefix)) return mod;
  }
  if (filePath.startsWith('supabase/migrations/')) {
    for (const [token, mod] of MIGRATION_MODULE_MAP) {
      if (filePath.includes(token)) return mod;
    }
    return 'shared';
  }
  return 'shared';
}

export function classifyArea(filePath, kind) {
  if (filePath.startsWith('app/demo/')) return 'demo';
  if (kind === 'mobile' || filePath.startsWith('mobile-driver/')) return 'mobile';
  if (kind === 'ci' || filePath.startsWith('.github/workflows/')) return 'ci';
  if (kind === 'policy' || filePath.startsWith('supabase/')) return 'policy';
  if (kind === 'test' || filePath.startsWith('tests/')) return 'test';
  if (kind === 'config') return 'config';
  if (filePath.startsWith('app/dashboard/')) return 'dashboard';
  if (filePath.startsWith('app/api/')) return 'api';
  if (filePath.startsWith('app/internal/')) return 'internal';
  if (/^app\/(login|auth|reset-password|access-denied|onboarding)\//.test(filePath)) return 'auth';
  if (filePath.startsWith('app/')) return 'public';
  if (filePath.startsWith('scripts/')) return 'scripts';
  return 'lib';
}

export function routePatternFromPath(filePath, kind = 'page') {
  let clean = filePath;
  if (clean.startsWith('app/')) clean = clean.slice(4);
  if (kind === 'page' || kind === 'demo') {
    clean = clean.replace(/(?:^|\/)page\.(?:tsx|ts|jsx|js)$/, '');
  } else if (kind === 'handler') {
    clean = clean.replace(/(?:^|\/)route\.(?:ts|tsx|js|mjs)$/, '');
  }
  const parts = clean
    .split('/')
    .filter(Boolean)
    .filter(seg => !ROUTE_GROUP_RE.test(seg));
  return parts.length ? '/' + parts.join('/') : '/';
}

/**
 * Generates an order-independent, versioned operationId for an entry or specific HTTP method.
 * For HTTP handlers, passing an explicit method (or per-method handler entry) guarantees stability
 * regardless of source declaration order or sibling method additions.
 */
export function operationId(entry, httpMethod = null) {
  if (!entry || typeof entry.kind !== 'string') {
    throw new Error('Invalid entry for operationId');
  }
  if (entry.kind === 'page') return `op.v1:page:${entry.pattern}`;
  if (entry.kind === 'demo') return `op.v1:demo:${entry.pattern}`;
  if (entry.kind === 'handler') {
    if (httpMethod) return `op.v1:${String(httpMethod).toUpperCase()} ${entry.pattern}`;
    if (typeof entry.method === 'string' && entry.method) {
      return `op.v1:${entry.method.toUpperCase()} ${entry.pattern}`;
    }
    const sorted = Array.isArray(entry.methods)
      ? [...new Set(entry.methods.map(m => String(m).toUpperCase()))].sort()
      : [];
    if (sorted.length === 1) return `op.v1:${sorted[0]} ${entry.pattern}`;
    if (sorted.length > 1) return `op.v1:${sorted.join(',')} ${entry.pattern}`;
    return `op.v1:HANDLER ${entry.pattern}`;
  }
  if (entry.kind === 'action') {
    const scope = entry.actionScope || entry.module || 'shared';
    return `op.v1:action:${scope}#${entry.actionName}`;
  }
  if (entry.kind === 'data') {
    return `op.v1:${entry.dataType || 'table'}:${entry.name}`;
  }
  if (entry.kind === 'policy') return `op.v1:policy:${entry.name}`;
  if (entry.kind === 'mobile') return `op.v1:mobile:${entry.path}`;
  if (entry.kind === 'test') return `op.v1:test:${entry.path}`;
  if (entry.kind === 'ci') return `op.v1:ci:${entry.path}`;
  if (entry.kind === 'config') return `op.v1:config:${entry.path}`;
  if (entry.kind === 'asset') return `op.v1:asset:${entry.path}`;
  if (entry.kind === 'script') return `op.v1:script:${entry.path}`;
  return `op.v1:code:${entry.path}`;
}

export function normalizeTreeMap(treeInput) {
  if (treeInput instanceof Map) return treeInput;
  if (typeof treeInput === 'string') return parseGitTree(treeInput);
  if (Array.isArray(treeInput)) {
    const map = new Map();
    for (const item of treeInput) {
      if (item && item.path) map.set(item.path, item);
    }
    return map;
  }
  if (treeInput && typeof treeInput === 'object') {
    return new Map(Object.entries(treeInput));
  }
  throw new Error('Unsupported treeMap container');
}

// Conservative declaration-only test preload parser. No shell expansion or execution.
export function literalTestPreloads(command, suite=false) {
  if(typeof command!=='string'||/[\r\n]/.test(command))return [];
  const tokens=command.trim().split(/[ \t]+/);
  if(tokens.shift()!=='node'||tokens.length<2)return [];
  const target=tokens.pop();
  if(suite?target!=='tests/*.test.ts':!/^tests\/[a-zA-Z0-9._-]+\.test\.ts$/.test(target))return [];
  let test=false;const paths=[],seen=new Set();
  for(let i=0;i<tokens.length;i++){
    const tok=tokens[i];
    if(tok==='--test'){if(test)return [];test=true;continue;}
    if(tok==='--experimental-test-module-mocks'||tok==='--experimental-strip-types')continue;
    if(tok==='--import'){
      const value=tokens[++i];
      if(!value||!/^(?:\.\/)?scripts\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.mjs$/.test(value))return [];
      const path=value.replace(/^\.\//,'');
      if(seen.has(path))return [];
      seen.add(path);paths.push(path);
      continue;
    }
    return [];
  }
  return test?paths:[];
}


// Only the audited, literal registration shape is credited; no execution is inferred.
function extractLiteralTestRegistration(filePath, source) {
  if(filePath!=='scripts/test-register.mjs')return null;
  const ast=ts.createSourceFile(filePath,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  if(ast.parseDiagnostics.length || ast.statements.length!==3)return null;
  const [a,b,c]=ast.statements;
  const named=(node,mod,name)=>{
    if(!ts.isImportDeclaration(node)||!ts.isStringLiteral(node.moduleSpecifier)||node.moduleSpecifier.text!==mod||
      node.attributes||node.assertClause||!node.importClause||node.importClause.isTypeOnly||node.importClause.name)return false;
    const binds=node.importClause.namedBindings;
    if(!binds||!ts.isNamedImports(binds)||binds.elements.length!==1)return false;
    const e=binds.elements[0];return !e.isTypeOnly&&!e.propertyName&&e.name.text===name;
  };
  if(!named(a,'node:module','register')||!named(b,'node:url','pathToFileURL')||!ts.isExpressionStatement(c))return null;
  const call=c.expression;
  if(!ts.isCallExpression(call)||call.questionDotToken||!ts.isIdentifier(call.expression)||call.expression.text!=='register'||call.arguments.length!==2)return null;
  const [spec,base]=call.arguments;
  if(!ts.isStringLiteral(spec)||!/^\.\/[a-zA-Z0-9_-]+\.mjs$/.test(spec.text)||!ts.isCallExpression(base)||base.questionDotToken||
    !ts.isIdentifier(base.expression)||base.expression.text!=='pathToFileURL'||base.arguments.length!==1||
    !ts.isStringLiteral(base.arguments[0])||base.arguments[0].text!=='./scripts/')return null;
  return {path:'scripts/'+spec.text.slice(2),line:lineAt(ast,call),importLines:[lineAt(ast,a),lineAt(ast,b)]};
}

// A strict JSON lexical witness: JSON.parse validates syntax first; the walk
// rejects duplicate decoded keys, including escaped equivalents, and records
// only the direct scripts.typecheck string. No script is executed.
function mobileTypecheckScript(source) {
  if(typeof source!=='string'||source.length>65536)return null;
  let parsed;
  try{parsed=JSON.parse(source);}catch{return null;}
  if(parsed?.scripts?.typecheck!=='tsc --noEmit')return null;
  const token=/\s+|"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)|true|false|null|[{}\[\]:,]/gy;
  let at=0;
  const next=()=>{while(at<source.length){token.lastIndex=at;const m=token.exec(source);if(!m)throw Error('json-token');const out={raw:m[0],at};at=token.lastIndex;if(!/^\s+$/.test(out.raw))return out;}return null;};
  let look=next(),witness=null;
  const take=raw=>{if(!look||(raw!==undefined&&look.raw!==raw))throw Error('json-structure');const out=look;look=next();return out;};
  function value(path,depth){
    if(depth>32||!look)throw Error('json-depth');
    if(look.raw==='{'){
      take('{');const seen=new Set();
      if(look?.raw!=='}')while(true){
        const key=take();if(!key.raw.startsWith('"'))throw Error('json-key');
        const name=JSON.parse(key.raw);if(path.length===0&&name==='scripts'&&key.raw!=='"scripts"')throw Error('json-scripts-not-literal');if(seen.has(name))throw Error('json-duplicate');seen.add(name);take(':');
        if(path.length===1&&path[0]==='scripts'&&name==='typecheck'){
          if(key.raw!=='"typecheck"'||look?.raw!=='"tsc --noEmit"')throw Error('json-script-not-literal');
          witness={line:source.slice(0,key.at).split(/\r\n|\r|\n/).length,value:'tsc --noEmit'};
        }
        if(path.length===1&&path[0]==='scripts'&&['pretypecheck','posttypecheck','preinstall','postinstall','install','prepare','prepublish','preprepare','postprepare'].includes(name))throw Error('json-lifecycle');
        value([...path,name],depth+1);
        if(look?.raw!==',')break;take(',');
      }
      take('}');return;
    }
    if(look.raw==='['){take('[');if(look?.raw!==']')while(true){value([...path,null],depth+1);if(look?.raw!==',')break;take(',');}take(']');return;}
    take();
  }
  try{value([],0);return look?null:witness;}catch{return null;}
}

// Narrow structural witness for the APK workflow; this is a declaration, not
// a YAML interpreter or proof of checkout/install/runtime behavior.
function mobileCiTypecheckDeclaration(filePath,source){
  if(filePath!=='.github/workflows/mobile-apk.yml'||typeof source!=='string'||source.length>65536)return null;
  const lines=source.split(/\r?\n/).map((text,i)=>({text:text.trimEnd(),line:i+1})).filter(x=>x.text.trim());
  if(lines.some(x=>/\t|\r/.test(x.text)))return null;
  const stepIndex=lines.findIndex(x=>x.text==='    steps:');
  if(stepIndex<0)return null;
  // Restrict root/job settings to the literal current single-job topology.
  // Names are cosmetic; unknown defaults/environment/checkout paths fail closed.
  const header=lines.slice(0,stepIndex).map(x=>x.text);
  const expected=['on:','  workflow_dispatch:','  push:','    branches: [main]','    paths:',
    '      - ".github/workflows/mobile-apk.yml"','  pull_request:','    paths:','      - "mobile-driver/**"',
    '      - ".github/workflows/mobile-apk.yml"','permissions:','  contents: read','jobs:','  build-apk:',
    '    runs-on: ubuntu-latest','    timeout-minutes: 45','    env:','      CI: "1"',
    '      NODE_ENV: production','      EXPO_PUBLIC_FORNEXA_API_URL: "https://fornexasc.com"'];
  if(!/^name: [A-Za-z0-9 ._-]+$/.test(header[0]||'')||JSON.stringify(header.slice(1))!==JSON.stringify(expected))return null;
  const steps=[];let current=null;
  // A restricted grammar for literal step mappings and literal block run tails.
  // No quoted/dynamic keys, anchors, merge keys, defaults or duplicate keys.
  for(const item of lines.slice(stepIndex+1)){
    const start=/^      - name: ([A-Za-z0-9 ._()-]+)$/.exec(item.text);
    if(start){current={fields:new Map(),with:new Map(),block:[]};steps.push(current);continue;}
    if(!current)return null;
    const field=/^        (uses|working-directory|run|with):(?: (.*))?$/.exec(item.text);
    if(field){
      const [,key,raw='']=field;if(current.fields.has(key))return null;
      if(key==='with'&&raw!==''||key!=='with'&&!raw)return null;
      // Reject YAML syntax which can alter a scalar's meaning.
      if(key!=='with'&&raw!=='|'&&(!/^[A-Za-z0-9 ._/@|+-]+$/.test(raw)||raw.startsWith('|')))return null;
      current.fields.set(key,{raw,line:item.line});current.last=key;continue;
    }
    if(current.last==='with'){
      const m=/^          ([a-z][a-z0-9_-]*): ([A-Za-z0-9 ._/@+-]+|"[0-9]+")$/.exec(item.text);
      if(!m||current.with.has(m[1]))return null;current.with.set(m[1],m[2]);continue;
    }
    if(current.last==='run'&&current.fields.get('run').raw==='|'&&/^          \S/.test(item.text)){
      current.block.push(item.text.slice(10));continue;
    }
    return null;
  }
  for(const step of steps){
    const f=step.fields,hasRun=f.has('run'),hasUses=f.has('uses');
    if(hasRun===hasUses||f.has('with')&&(!hasUses||!step.with.size)||f.has('working-directory')&&!hasRun||
      hasRun&&f.get('run').raw==='|'&&!step.block.length)return null;
  }
  const exact=(step,fields,withFields={})=>step&&JSON.stringify([...step.fields].map(([k,v])=>[k,v.raw]).sort())===JSON.stringify(Object.entries(fields).sort())&&JSON.stringify([...step.with].sort())===JSON.stringify(Object.entries(withFields).sort());
  const declared=steps.filter(s=>s.fields.get('run')?.raw==='pnpm typecheck');
  if(declared.length!==1||steps.indexOf(declared[0])!==5)return null;
  if(!exact(steps[0],{uses:'actions/checkout@v4'})||
    !exact(steps[1],{uses:'pnpm/action-setup@v4',with:''},{version:'10',run_install:'false'})||
    !exact(steps[2],{uses:'actions/setup-node@v4',with:''},{'node-version':'20',cache:'pnpm','cache-dependency-path':'mobile-driver/pnpm-lock.yaml'})||
    !exact(steps[3],{uses:'actions/setup-java@v5',with:''},{distribution:'temurin','java-version':'"17"'})||
    !exact(steps[4],{'working-directory':'mobile-driver',run:'pnpm install --frozen-lockfile'})||
    !exact(steps[5],{'working-directory':'mobile-driver',run:'pnpm typecheck'}))return null;
  // Keep the witness single; later steps cannot supply an alternative checkout
  // or invocation whose semantics this intentionally narrow grammar does not prove.
  if(steps.slice(6).some(s=>s.fields.get('uses')?.raw.startsWith('actions/checkout@')||
      [s.fields.get('run')?.raw,...s.block].some(x=>x&&/\bpnpm\s+(?:run\s+)?typecheck\b/.test(x))))return null;
  const checkout=steps[0].fields.get('uses').line,cwd=steps[5].fields.get('working-directory').line,run=steps[5].fields.get('run').line;
  // Order the evidence by source location and require explicit cwd before run.
  if(!(checkout<cwd&&cwd<run))return null;
  return {kind:'mobile-typecheck',target:'mobile-driver/package.json',evidence:[checkout,cwd,run]};
}

// R16 is declared-only, with exact source and target evidence. All four
// points must remain attached to their own endpoint and blob.
export function validMobileTypecheckEvidence(r,from,to){
  if(r?.rule!=='R16 test-harness'||r.kind!=='test-harness'||r.status!=='mapped'||r.via!=='declared-mobile-ci-typecheck'||
    from?.id!=='ci:.github/workflows/mobile-apk.yml'||from.kind!=='ci'||from.path!=='.github/workflows/mobile-apk.yml'||
    to?.id!=='config:mobile-driver/package.json'||to.kind!=='config'||to.path!=='mobile-driver/package.json'||
    r.from!==from.id||r.to!==to.id||!/^[a-f0-9]{40}$/.test(from.blob||'')||!/^[a-f0-9]{40}$/.test(to.blob||'')||
    !Array.isArray(r.evidence)||r.evidence.length!==4)return false;
  const roles=['checkout','working-directory','typecheck-invocation','package-script'];
  return r.evidence.every((e,i)=>e&&e.role===roles[i]&&e.path===(i===3?to:from).path&&e.blob===(i===3?to:from).blob&&Number.isSafeInteger(e.line)&&e.line>0)&&
    r.evidence[0].line<r.evidence[1].line&&r.evidence[1].line<r.evidence[2].line;
}
function declaredMobileTypecheckRelation(ci,facts,pkg,pkgFacts){
  const decl=facts?.mobileTypecheckDeclaration;
  if(facts?.kind!=='ci'||facts.blob!==ci?.blob||decl?.kind!=='mobile-typecheck'||decl.target!==pkg?.path||
      !Array.isArray(decl.evidence)||decl.evidence.length!==3||pkg?.parseError||pkgFacts?.parseError||
      pkgFacts?.kind!=='entry-config'||pkgFacts.blob!==pkg?.blob||!Array.isArray(pkg.configReferences)||!Array.isArray(pkgFacts.configReferences))return null;
  const refs=pkg.configReferences.filter(r=>r.kind==='mobile-typecheck-script'),sourceRefs=pkgFacts.configReferences.filter(r=>r.kind==='mobile-typecheck-script');
  if(refs.length!==1||sourceRefs.length!==1||refs[0].value!=='tsc --noEmit'||sourceRefs[0].value!==refs[0].value||sourceRefs[0].line!==refs[0].line)return null;
  const roles=['checkout','working-directory','typecheck-invocation'];
  const relation={from:ci.id,to:pkg.id,kind:'test-harness',rule:'R16 test-harness',status:'mapped',via:'declared-mobile-ci-typecheck',
    evidence:[...decl.evidence.map((line,i)=>({path:ci.path,blob:ci.blob,line,role:roles[i]})),
      {path:pkg.path,blob:pkg.blob,line:refs[0].line,role:'package-script'}]};
  return validMobileTypecheckEvidence(relation,ci,pkg)?relation:null;
}

const ENTRY_CONFIG = new Set(['package.json', 'mobile-driver/package.json', 'mobile-driver/app.json', 'mobile-driver/eas.json', 'public/manifest.webmanifest']);

function extractEntryConfigFacts(path, source) {
  let parsed;
  try { parsed = JSON.parse(source); } catch { return { kind: 'entry-config', configReferences: [], parseError: true }; }
  const ast = ts.parseJsonText(path, source);
  const root = ast.statements[0]?.expression;
  const property = (n, key) => n && ts.isObjectLiteralExpression(n)
    ? n.properties.findLast(p => ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name) && p.name.text === key)
    : undefined;
  const configReferences = [];
  function add(owner, key, kind, value, profile) {
    const node = property(owner, key);
    if (!node) return;
    configReferences.push({ kind, line: lineAt(ast, node), ...(value === undefined ? {} : { value }), ...(profile ? { profile } : {}) });
  }
  if (path === 'package.json') {
    // Duplicate JSON keys cannot supply unambiguous declaration evidence.
    const uniqueProperty=(obj,key)=>{
      if(!obj||!ts.isObjectLiteralExpression(obj))return null;
      const matches=obj.properties.filter(p=>ts.isPropertyAssignment(p)&&ts.isStringLiteral(p.name)&&p.name.text===key);
      return matches.length===1?matches[0]:null;
    };
    const scripts=uniqueProperty(root,'scripts')?.initializer;
    const test=uniqueProperty(scripts,'test');
    if(test&&ts.isStringLiteral(test.initializer)&&test.initializer.text===parsed?.scripts?.test){
      for(const path of literalTestPreloads(test.initializer.text,true))
        configReferences.push({kind:'test-preload',line:lineAt(ast,test),value:path});
    }
  } else if (path === 'mobile-driver/package.json') {
    const main=parsed?.main;
    if(main==='index.js'&&root&&ts.isObjectLiteralExpression(root)&&root.properties.filter(p=>ts.isPropertyAssignment(p)&&ts.isStringLiteral(p.name)&&p.name.text==='main').length===1) add(root,'main','mobile-main',main);
    const typecheck=mobileTypecheckScript(source);
    if(typecheck)configReferences.push({kind:'mobile-typecheck-script',...typecheck});
  } else if (path === 'mobile-driver/app.json') {
    const candidate = parsed?.expo?.scheme;
    if (typeof candidate === 'string' && /^[a-z][a-z0-9+.-]*$/i.test(candidate)) {
      add(property(root, 'expo')?.initializer, 'scheme', 'mobile-scheme', candidate);
    }
  } else if (path === 'mobile-driver/eas.json') {
    const builds = property(root, 'build')?.initializer;
    for (const [profile, build] of Object.entries(parsed?.build || {})) {
      const key = 'EXPO_PUBLIC_FORNEXA_API_URL';
      const candidate = build?.env?.[key];
      if (typeof candidate !== 'string') continue;
      let url;
      try { url = new URL(candidate); } catch { continue; }
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) continue;
      add(property(property(builds, profile)?.initializer, 'env')?.initializer, key, 'api-origin', undefined, profile);
    }
  } else {
    const candidate = parsed?.start_url;
    if (typeof candidate === 'string' && /^\/(?![\/\\])[^\\?#]*$/.test(candidate)) {
      add(root, 'start_url', 'pwa-start', candidate);
    }
  }
  return { kind: 'entry-config', configReferences };
}

function isEligibleSourcePath(filePath) {
  if (CREDENTIAL_PATH_RE.test(filePath)) return false;
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(filePath)) return true;
  if (/^docs\/(?!ai\/).*\.md$/i.test(filePath)) return true;
  if (IGNORED_PATH_RE.test(filePath)) return false;
  if (ENTRY_CONFIG.has(filePath)) return true;
  if (filePath === 'proxy.ts' || filePath === 'next.config.ts' || filePath === 'vercel.json') return true;
  if (/^(app|lib|mobile-driver)\/.*\.(ts|tsx|js|mjs)$/.test(filePath)) return true;
  if (/^tests\/[^/]+\.test\.ts$/.test(filePath) || /^tests\/(?:helpers|fixtures)\/.*\.(ts|tsx|mjs|js)$/.test(filePath)) return true;
  if (/^scripts\/.*\.(ts|tsx|mjs|js|py)$/.test(filePath)) return true;
  if (/^supabase\/migrations\/[^/]+\.sql$/.test(filePath)) return true;
  if (/^supabase\/bootstrap\/(?:git-only-sql\/)?[^/]+\.sql$/.test(filePath)) return true;
  if (/^app\/.*\.css$/.test(filePath)) return true;
  return false;
}

function lineAt(ast, node) {
  return ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
}

function hasExportModifier(node) {
  return ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
}

function normalizeUrlPatternSegments(segments) {
  const clean = [];
  for (const seg of segments) {
    if (!seg) continue;
    if (clean.length && seg === '${dyn}' && clean[clean.length - 1] === '${dyn}') continue;
    clean.push(seg);
  }
  return '/' + clean.join('/');
}

function parseStaticPathParts(rawPath) {
  const withoutQuery = rawPath.split(/[?#]/, 1)[0];
  const segments = withoutQuery.split('/').filter(Boolean);
  return {
    segments,
    normalized: segments.length ? '/' + segments.join('/') : '/',
  };
}

function isQuerySeparatorExpr(expr, binder = null, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return false;
  if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) {
    return cur.text.startsWith('?') || cur.text.startsWith('&');
  }
  if (ts.isConditionalExpression(cur)) {
    return isQuerySeparatorExpr(cur.whenTrue, binder, visited) && isQuerySeparatorExpr(cur.whenFalse, binder, visited);
  }
  if (ts.isIdentifier(cur) && binder) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return isQuerySeparatorExpr(rec.initExpr, binder, nv);
    }
  }
  return false;
}

function isQueryOnlyOrEmptyExpr(expr, ast, binder = null, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return false;
  if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) {
    return cur.text === '' || cur.text.startsWith('?') || cur.text.startsWith('&');
  }
  if (ts.isTemplateExpression(cur)) {
    if (cur.head.text !== '') return cur.head.text.startsWith('?') || cur.head.text.startsWith('&');
    return cur.templateSpans.length > 0 && isQuerySeparatorExpr(cur.templateSpans[0].expression, binder, visited);
  }
  if (ts.isConditionalExpression(cur)) {
    return (
      isQueryOnlyOrEmptyExpr(cur.whenTrue, ast, binder, visited) &&
      isQueryOnlyOrEmptyExpr(cur.whenFalse, ast, binder, visited)
    );
  }
  if (ts.isIdentifier(cur) && binder) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return isQueryOnlyOrEmptyExpr(rec.initExpr, ast, binder, nv);
    }
  }
  return false;
}

function resolveExpressionToRoute(expr, constMap, importedConsts, ast, binder = null) {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) {
    return resolveExpressionToRoute(expr.expression, constMap, importedConsts, ast, binder);
  }
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    const val = expr.text;
    const isExternal = /^(?:https?:)?\/\//i.test(val) || /^(?:mailto|tel|data|blob):/i.test(val);
    return {
      raw: val,
      isExternal,
      usedEnvBase: false,
      usedConst: null,
      segments: isExternal ? [] : parseStaticPathParts(val).segments,
      staticPath: isExternal ? null : parseStaticPathParts(val).normalized,
      hasDynamic: false,
      line: lineAt(ast, expr),
    };
  }
  if (ts.isIdentifier(expr)) {
    const local = constMap?.resolveIdent ? constMap.resolveIdent(expr) : constMap?.get?.(expr.text);
    if (local && local.kind === 'route') {
      return { ...local.route, usedConst: { name: expr.text, line: local.line, sameFile: true }, callLine: lineAt(ast, expr) };
    }
    const imp = importedConsts.get(expr.text);
    if (imp && imp.route) {
      return { ...imp.route, usedConst: { name: expr.text, sameFile: false }, callLine: lineAt(ast, expr) };
    }
    return null;
  }
  if (ts.isTemplateExpression(expr)) {
    const head = expr.head.text;
    let usedEnvBase = false;
    let envBaseVar = null;
    let usedConst = null;
    const rawParts = [head];
    let staticPrefix = '';
    const segments = [];
    let hasDynamic = false;

    if (head.length === 0 && expr.templateSpans.length > 0) {
      const firstSpan = expr.templateSpans[0];
      if (ts.isIdentifier(firstSpan.expression)) {
        const name = firstSpan.expression.text;
        const binding = constMap?.resolveIdent ? constMap.resolveIdent(firstSpan.expression) : constMap?.get?.(name);
        const lit = firstSpan.literal.text;
        if (binding?.kind === 'env-base' && lit.startsWith('/')) {
          usedEnvBase = true;
          envBaseVar = name;
          staticPrefix = lit;
          const pathOnly = lit.split(/[?#]/, 1)[0];
          for (const s of pathOnly.split('/').filter(Boolean)) segments.push(s);
          rawParts.push(`\${${name}}${lit}`);
          for (let i = 1; i < expr.templateSpans.length; i++) {
            const sp = expr.templateSpans[i];
            if (!staticPrefix.includes('?')) {
              segments.push('${dyn}');
              hasDynamic = true;
            }
            const nextLit = sp.literal.text;
            rawParts.push(`\${dyn}${nextLit}`);
            if (!staticPrefix.includes('?')) {
              const pathTail = nextLit.split(/[?#]/, 1)[0];
              for (const s of pathTail.split('/').filter(Boolean)) segments.push(s);
            }
            staticPrefix += `\${dyn}${nextLit}`;
          }
          return {
            raw: rawParts.join(''),
            isExternal: false,
            usedEnvBase,
            envBaseVar,
            usedConst: { name, line: binding.line, sameFile: true },
            segments,
            staticPath: segments.length ? normalizeUrlPatternSegments(segments) : '/',
            hasDynamic,
            line: lineAt(ast, expr),
          };
        }
        if (binding?.kind === 'route') {
          usedConst = { name, line: binding.line, sameFile: true };
          segments.push(...binding.route.segments);
          staticPrefix = binding.route.staticPath || '';
          hasDynamic = binding.route.hasDynamic;
          if (!staticPrefix.includes('?')) {
            const pathTail = lit.split(/[?#]/, 1)[0];
            for (const s of pathTail.split('/').filter(Boolean)) segments.push(s);
          }
          staticPrefix += lit;
          rawParts.push(staticPrefix);
          for (let i = 1; i < expr.templateSpans.length; i++) {
            const sp = expr.templateSpans[i];
            if (!staticPrefix.includes('?')) {
              segments.push('${dyn}');
              hasDynamic = true;
            }
            const nextLit = sp.literal.text;
            if (!staticPrefix.includes('?')) {
              const pathTail = nextLit.split(/[?#]/, 1)[0];
              for (const s of pathTail.split('/').filter(Boolean)) segments.push(s);
            }
            staticPrefix += `\${dyn}${nextLit}`;
            rawParts.push(`\${dyn}${nextLit}`);
          }
          return {
            raw: rawParts.join(''),
            isExternal: binding.route.isExternal,
            usedEnvBase: false,
            usedConst,
            segments,
            staticPath: segments.length ? normalizeUrlPatternSegments(segments) : '/',
            hasDynamic,
            line: lineAt(ast, expr),
          };
        }
        const imp = importedConsts.get(name);
        if (imp?.route) {
          usedConst = { name, sameFile: false };
          segments.push(...imp.route.segments);
          staticPrefix = imp.route.staticPath || '';
          hasDynamic = imp.route.hasDynamic;
          if (!staticPrefix.includes('?')) {
            const pathTail = lit.split(/[?#]/, 1)[0];
            for (const s of pathTail.split('/').filter(Boolean)) segments.push(s);
          }
          staticPrefix += lit;
          rawParts.push(staticPrefix);
          for (let i = 1; i < expr.templateSpans.length; i++) {
            const sp = expr.templateSpans[i];
            if (!staticPrefix.includes('?')) {
              segments.push('${dyn}');
              hasDynamic = true;
            }
            const nextLit = sp.literal.text;
            if (!staticPrefix.includes('?')) {
              const pathTail = nextLit.split(/[?#]/, 1)[0];
              for (const s of pathTail.split('/').filter(Boolean)) segments.push(s);
            }
            staticPrefix += `\${dyn}${nextLit}`;
            rawParts.push(`\${dyn}${nextLit}`);
          }
          return {
            raw: rawParts.join(''),
            isExternal: false,
            usedEnvBase: false,
            usedConst,
            segments,
            staticPath: segments.length ? normalizeUrlPatternSegments(segments) : '/',
            hasDynamic,
            line: lineAt(ast, expr),
          };
        }
      }
      const fullText = expr.getText(ast);
      if (/^`https?:\/\//i.test(fullText) || /\$\{[^}]+\}\/fleet\/|\$\{[^}]+\}\/rest\//.test(fullText)) {
        return { raw: fullText, isExternal: true, usedEnvBase: false, usedConst: null, segments: [], staticPath: null, hasDynamic: true, line: lineAt(ast, expr) };
      }
      return null;
    }

    if (head.startsWith('http://') || head.startsWith('https://')) {
      return { raw: expr.getText(ast), isExternal: true, usedEnvBase: false, usedConst: null, segments: [], staticPath: null, hasDynamic: true, line: lineAt(ast, expr) };
    }
    if (!head.startsWith('/')) return null;

    staticPrefix = head;
    const headPathOnly = head.split(/[?#]/, 1)[0];
    for (const s of headPathOnly.split('/').filter(Boolean)) segments.push(s);
    for (const span of expr.templateSpans) {
      const queryOnlySuffix =
        !staticPrefix.includes('?') &&
        !staticPrefix.endsWith('/') &&
        segments.length > 0 &&
        binder &&
        isQueryOnlyOrEmptyExpr(span.expression, ast, binder) &&
        (span.literal.text === '' || span.literal.text.startsWith('?') || span.literal.text.startsWith('#'));
      if (queryOnlySuffix) {
        staticPrefix += `?${span.literal.text}`;
        rawParts.push(`\${dyn}${span.literal.text}`);
        continue;
      }
      if (!staticPrefix.includes('?')) {
        segments.push('${dyn}');
        hasDynamic = true;
      }
      const lit = span.literal.text;
      if (!staticPrefix.includes('?')) {
        const pathTail = lit.split(/[?#]/, 1)[0];
        const prevEndedSlash = staticPrefix.endsWith('/');
        const segParts = pathTail.split('/').filter(Boolean);
        for (let idx = 0; idx < segParts.length; idx++) {
          if (idx === 0 && !prevEndedSlash && segments.length && !lit.startsWith('/')) {
            segments[segments.length - 1] += segParts[idx];
          } else {
            segments.push(segParts[idx]);
          }
        }
      }
      staticPrefix += `\${dyn}${lit}`;
      rawParts.push(`\${dyn}${lit}`);
    }
    return {
      raw: rawParts.join(''),
      isExternal: false,
      usedEnvBase,
      usedConst,
      segments,
      staticPath: segments.length ? normalizeUrlPatternSegments(segments) : '/',
      hasDynamic,
      line: lineAt(ast, expr),
    };
  }
  return null;
}

function extractRouteVariants(expr, constMap, importedConsts, ast, binder = null) {
  if (!expr) return [];
  if (ts.isParenthesizedExpression(expr)) return extractRouteVariants(expr.expression, constMap, importedConsts, ast, binder);
  if (ts.isConditionalExpression(expr)) {
    return [
      ...extractRouteVariants(expr.whenTrue, constMap, importedConsts, ast, binder),
      ...extractRouteVariants(expr.whenFalse, constMap, importedConsts, ast, binder),
    ];
  }
  const single = resolveExpressionToRoute(expr, constMap, importedConsts, ast, binder);
  return single ? [single] : [];
}

function isProcessEnvAccess(expr) {
  let cur = expr;
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
  if (!cur) return false;
  if (ts.isBinaryExpression(cur) && (
    cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
    cur.operatorToken.kind === ts.SyntaxKind.BarBarToken
  )) {
    return isProcessEnvAccess(cur.left);
  }
  if (ts.isPropertyAccessExpression(cur)) {
    const txt = cur.expression.getText();
    return txt === 'process.env' || txt.startsWith('process.env.');
  }
  if (ts.isElementAccessExpression(cur)) {
    return cur.expression.getText() === 'process.env';
  }
  return false;
}

function unwrapTypeExpr(expr) {
  let cur = expr;
  while (
    cur &&
    (ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isTypeAssertionExpression(cur) ||
      ts.isNonNullExpression(cur) ||
      (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(cur)))
  ) {
    cur = cur.expression;
  }
  return cur;
}

function collectBindingIdentifiers(nameNode, out = []) {
  if (!nameNode) return out;
  if (ts.isIdentifier(nameNode)) {
    out.push({ name: nameNode.text, node: nameNode, propKey: null });
    return out;
  }
  if (ts.isObjectBindingPattern(nameNode)) {
    for (const el of nameNode.elements) {
      if (ts.isBindingElement(el)) {
        if (ts.isIdentifier(el.name)) {
          const propKey = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
          out.push({ name: el.name.text, node: el.name, propKey });
        } else {
          collectBindingIdentifiers(el.name, out);
        }
      }
    }
    return out;
  }
  if (ts.isArrayBindingPattern(nameNode)) {
    for (const el of nameNode.elements) {
      if (ts.isBindingElement(el)) collectBindingIdentifiers(el.name, out);
    }
  }
  return out;
}

function isAssignmentOperator(kind) {
  return (
    kind === ts.SyntaxKind.EqualsToken ||
    kind === ts.SyntaxKind.PlusEqualsToken ||
    kind === ts.SyntaxKind.MinusEqualsToken ||
    kind === ts.SyntaxKind.AsteriskEqualsToken ||
    kind === ts.SyntaxKind.SlashEqualsToken ||
    kind === ts.SyntaxKind.PercentEqualsToken ||
    kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
    kind === ts.SyntaxKind.BarBarEqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken
  );
}

/**
 * Builds a lexical scope binder mapping identifier references to their exact
 * declaration record and tracking reassignments and URL path mutations.
 */
function buildLexicalBinder(ast) {
  const refMap = new WeakMap();
  const declByNode = new WeakMap();
  const fnFrames = new WeakMap();
  const blockFrames = new WeakMap();
  const moduleFrame = new Map();
  const allDeclRecords = [];
  const registerDeclRecord = (declNode, rec) => {
    declByNode.set(declNode, rec);
    allDeclRecords.push(rec);
    return rec;
  };

  const isFnLike = node =>
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node);

  const isBlockFrameNode = node =>
    ts.isBlock(node) ||
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isCatchClause(node) ||
    ts.isCaseBlock(node);

  function registerImports(sf, frame) {
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const spec = stmt.moduleSpecifier.text;
      const line = lineAt(ast, stmt);
      const clause = stmt.importClause;
      if (!clause) continue;
      if (clause.name) {
        const rec = {
          kind: 'import',
          name: clause.name.text,
          importedName: 'default',
          spec,
          declNode: clause,
          line,
          reassigned: false,
          urlMutated: false,
        };
        frame.set(clause.name.text, rec);
        declByNode.set(clause, rec);
      }
      if (clause.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          const rec = {
            kind: 'import',
            name: clause.namedBindings.name.text,
            importedName: '*',
            spec,
            declNode: clause.namedBindings,
            line,
            reassigned: false,
            urlMutated: false,
          };
          frame.set(clause.namedBindings.name.text, rec);
          declByNode.set(clause.namedBindings, rec);
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            const impName = el.propertyName ? el.propertyName.text : el.name.text;
            const rec = {
              kind: 'import',
              name: el.name.text,
              importedName: impName,
              spec,
              declNode: el,
              line,
              reassigned: false,
              urlMutated: false,
            };
            frame.set(el.name.text, rec);
            declByNode.set(el, rec);
          }
        }
      }
    }
  }

  function hoistVarsAndFuncs(containerNode, targetFnFrame) {
    function scan(n) {
      if (n !== containerNode && isFnLike(n)) {
        if (ts.isFunctionDeclaration(n) && n.name && n.parent === containerNode) {
          const rec = {
            kind: 'fn',
            name: n.name.text,
            declNode: n,
            fnNode: n,
            line: lineAt(ast, n),
            reassigned: false,
            urlMutated: false,
          };
          targetFnFrame.set(n.name.text, rec);
          declByNode.set(n, rec);
        }
        return;
      }
      if (ts.isVariableStatement(n)) {
        const isVar = (n.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0;
        if (isVar) {
          for (const decl of n.declarationList.declarations) {
            for (const b of collectBindingIdentifiers(decl.name)) {
              const rec = {
                kind: 'var',
                name: b.name,
                declNode: decl,
                line: lineAt(ast, decl),
                reassigned: true,
                urlMutated: true,
              };
              targetFnFrame.set(b.name, rec);
              declByNode.set(decl, rec);
            }
          }
        }
      }
      ts.forEachChild(n, scan);
    }
    ts.forEachChild(containerNode, scan);
  }

  function registerBlockLexicals(blockNode, blockFrame) {
    const stmts = blockNode.statements || (blockNode.clauses ? [] : null);
    const declLists = [];
    if (stmts) {
      for (const st of stmts) {
        if (ts.isVariableStatement(st)) declLists.push(st.declarationList);
        if (ts.isFunctionDeclaration(st) && st.name) {
          const rec = {
            kind: 'fn',
            name: st.name.text,
            declNode: st,
            fnNode: st,
            line: lineAt(ast, st),
            reassigned: false,
            urlMutated: false,
          };
          blockFrame.set(st.name.text, rec);
          declByNode.set(st, rec);
        }
        if (ts.isClassDeclaration(st) && st.name) {
          const rec = {
            kind: 'class',
            name: st.name.text,
            declNode: st,
            line: lineAt(ast, st),
            reassigned: false,
            urlMutated: false,
          };
          blockFrame.set(st.name.text, rec);
          declByNode.set(st, rec);
        }
      }
    }
    if ((ts.isForStatement(blockNode) || ts.isForOfStatement(blockNode) || ts.isForInStatement(blockNode)) &&
      blockNode.initializer && ts.isVariableDeclarationList(blockNode.initializer)) {
      declLists.push(blockNode.initializer);
    }
    if (ts.isCatchClause(blockNode) && blockNode.variableDeclaration) {
      declLists.push({ declarations: [blockNode.variableDeclaration], flags: ts.NodeFlags.Let });
    }
    for (const dl of declLists) {
      const isConst = Boolean(dl.flags & ts.NodeFlags.Const);
      const isLet = Boolean(dl.flags & ts.NodeFlags.Let);
      if (!isConst && !isLet) continue;
      for (const decl of dl.declarations) {
        const isSimple = ts.isIdentifier(decl.name);
        if (isSimple) {
          const rec = {
            kind: isConst ? 'const' : 'let',
            name: decl.name.text,
            declNode: decl,
            initExpr: isConst ? (decl.initializer ?? null) : null,
            rawInitExpr: decl.initializer ?? null,
            line: lineAt(ast, decl),
            reassigned: !isConst,
            urlMutated: false,
            urlObjMutated: false,
          };
          blockFrame.set(decl.name.text, rec);
          registerDeclRecord(decl, rec);
        } else {
          for (const b of collectBindingIdentifiers(decl.name)) {
            const rec = {
              kind: isConst ? 'const-destructured' : 'let',
              name: b.name,
              propKey: b.propKey,
              sourceInit: isConst ? (decl.initializer ?? null) : null,
              declNode: decl,
              line: lineAt(ast, decl),
              reassigned: !isConst,
              urlMutated: false,
              urlObjMutated: false,
            };
            blockFrame.set(b.name, rec);
            registerDeclRecord(decl, rec);
          }
        }
      }
    }
  }

  registerImports(ast, moduleFrame);
  hoistVarsAndFuncs(ast, moduleFrame);
  registerBlockLexicals(ast, moduleFrame);
  fnFrames.set(ast, moduleFrame);

  const stack = [moduleFrame];
  const lookup = name => {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].has(name)) return stack[i].get(name);
    }
    return null;
  };

  function isExpressionIdentifierPos(ident) {
    const parent = ident.parent;
    if (!parent) return false;
    if (ts.isPropertyAccessExpression(parent) && parent.name === ident) return false;
    if (ts.isPropertyAssignment(parent) && parent.name === ident) return false;
    if (ts.isMethodDeclaration(parent) && parent.name === ident) return false;
    if (ts.isVariableDeclaration(parent) && parent.name === ident) return false;
    if (ts.isParameter(parent) && parent.name === ident) return false;
    if (ts.isBindingElement(parent) && (parent.name === ident || parent.propertyName === ident)) return false;
    if (ts.isFunctionDeclaration(parent) && parent.name === ident) return false;
    if (ts.isClassDeclaration(parent) && parent.name === ident) return false;
    if (ts.isImportClause(parent) || ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent)) return false;
    if (ts.isTypeReferenceNode(parent) || ts.isQualifiedName(parent)) return false;
    if (ts.isJsxAttribute(parent) && parent.name === ident) return false;
    if (ts.isJsxOpeningElement(parent) || ts.isJsxClosingElement(parent) || ts.isJsxSelfClosingElement(parent)) {
      if (parent.tagName === ident && /^[a-z]/.test(ident.text)) return false;
    }
    return true;
  }

  function resolveAndBindPass(node) {
    let pushed = 0;
    if (isFnLike(node)) {
      const fFrame = new Map();
      fnFrames.set(node, fFrame);
      if ((ts.isFunctionExpression(node) || ts.isArrowFunction(node)) && node.name) {
        fFrame.set(node.name.text, {
          kind: 'fn',
          name: node.name.text,
          declNode: node,
          fnNode: node,
          line: lineAt(ast, node),
          reassigned: false,
          urlMutated: false,
        });
      }
      if (node.parameters) {
        node.parameters.forEach((p, paramIndex) => {
          if (ts.isIdentifier(p.name)) {
            const rec = {
              kind: 'param',
              name: p.name.text,
              paramIndex,
              fnNode: node,
              declNode: p,
              line: lineAt(ast, p),
              reassigned: false,
              urlMutated: false,
            };
            fFrame.set(p.name.text, rec);
            declByNode.set(p, rec);
          } else {
            for (const b of collectBindingIdentifiers(p.name)) {
              const rec = {
                kind: 'param-destructured',
                name: b.name,
                propKey: b.propKey,
                paramIndex,
                fnNode: node,
                declNode: p,
                line: lineAt(ast, p),
                reassigned: false,
                urlMutated: false,
              };
              fFrame.set(b.name, rec);
              declByNode.set(p, rec);
            }
          }
        });
      }
      hoistVarsAndFuncs(node, fFrame);
      stack.push(fFrame);
      pushed++;
    } else if (isBlockFrameNode(node)) {
      const bFrame = new Map();
      blockFrames.set(node, bFrame);
      registerBlockLexicals(node, bFrame);
      stack.push(bFrame);
      pushed++;
    }

    if (ts.isIdentifier(node) && isExpressionIdentifierPos(node)) {
      const rec = lookup(node.text);
      if (rec) refMap.set(node, rec);
    }

    ts.forEachChild(node, resolveAndBindPass);
    while (pushed-- > 0) stack.pop();
  }
  resolveAndBindPass(ast);

  // Taint reassigned bindings, URL path/host mutations, and bidirectional URL object aliases.
  const aliasPeers = new Map();
  const addAliasPeer = (a, b) => {
    if (!a || !b || a === b) return;
    if (!aliasPeers.has(a)) aliasPeers.set(a, new Set());
    if (!aliasPeers.has(b)) aliasPeers.set(b, new Set());
    aliasPeers.get(a).add(b);
    aliasPeers.get(b).add(a);
  };
  for (const rec of allDeclRecords) {
    if (rec.rawInitExpr) {
      const targetExpr = unwrapTypeExpr(rec.rawInitExpr);
      if (targetExpr && ts.isIdentifier(targetExpr)) {
        addAliasPeer(rec, refMap.get(targetExpr));
      }
    }
  }
  const URL_MUTATION_PROPS = new Set(['pathname', 'href', 'host', 'hostname', 'protocol']);
  // Preserve storage owner provenance only when its directly bound client has
  // no observed replacement of storage/from. Dynamic member writes are unknown.
  function markStorageMutation(lhs) {
    let cur = unwrapTypeExpr(lhs);
    const members = [];
    while (cur && (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur))) {
      members.unshift(ts.isPropertyAccessExpression(cur) ? cur.name.text
        : cur.argumentExpression && ts.isStringLiteral(cur.argumentExpression) ? cur.argumentExpression.text : null);
      cur = unwrapTypeExpr(cur.expression);
    }
    if (!cur || !ts.isIdentifier(cur) || !members.length) return;
    if (members[0] !== 'storage' && members[0] !== null) return;
    const rec = refMap.get(cur);
    if (rec) rec.storageMutated = true;
  }
  function scanMutations(node) {
    if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      const lhs = unwrapTypeExpr(node.left);
      markStorageMutation(lhs);
      if (lhs && ts.isIdentifier(lhs)) {
        const rec = refMap.get(lhs);
        if (rec) {
          rec.reassigned = true;
          rec.urlMutated = true;
          const rhsIdent = unwrapTypeExpr(node.right);
          if (node.operatorToken.kind === ts.SyntaxKind.EqualsToken && rhsIdent && ts.isIdentifier(rhsIdent)) {
            addAliasPeer(rec, refMap.get(rhsIdent));
          }
        }
      } else if (lhs && ts.isPropertyAccessExpression(lhs) && ts.isIdentifier(lhs.expression)) {
        const rec = refMap.get(lhs.expression);
        if (rec) {
          if (URL_MUTATION_PROPS.has(lhs.name.text)) {
            rec.urlMutated = true;
            rec.urlObjMutated = true;
          }
          rec.propMutated = true;
        }
      } else if (lhs && ts.isElementAccessExpression(lhs) && ts.isIdentifier(lhs.expression)) {
        const rec = refMap.get(lhs.expression);
        if (rec) rec.propMutated = true;
      } else if (lhs && (ts.isObjectLiteralExpression(lhs) || ts.isArrayLiteralExpression(lhs))) {
        const markAll = pat => {
          if (ts.isIdentifier(pat)) {
            const rec = refMap.get(pat);
            if (rec) { rec.reassigned = true; rec.urlMutated = true; }
          } else {
            ts.forEachChild(pat, markAll);
          }
        };
        markAll(lhs);
      }
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) &&
      ts.isIdentifier(node.operand)
    ) {
      const rec = refMap.get(node.operand);
      if (rec) { rec.reassigned = true; rec.urlMutated = true; }
    } else if (ts.isDeleteExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
      const rec = refMap.get(node.expression.expression);
      if (rec && node.expression.name.text === 'method') rec.propMutated = true;
    }
    if (ts.isDeleteExpression(node)) markStorageMutation(node.expression);
    ts.forEachChild(node, scanMutations);
  }
  scanMutations(ast);
  // Direct lexical aliases share the same conservative storage taint.
  const storageMutQueue = allDeclRecords.filter(r => r.storageMutated);
  while (storageMutQueue.length > 0) {
    const cur = storageMutQueue.pop();
    for (const peer of aliasPeers.get(cur) || []) {
      if (!peer.storageMutated) { peer.storageMutated = true; storageMutQueue.push(peer); }
    }
  }
  const urlMutQueue = allDeclRecords.filter(r => r.urlObjMutated);
  while (urlMutQueue.length > 0) {
    const curRec = urlMutQueue.pop();
    const peers = aliasPeers.get(curRec);
    if (!peers) continue;
    for (const peer of peers) {
      if (!peer.urlObjMutated) {
        peer.urlObjMutated = true;
        peer.urlMutated = true;
        urlMutQueue.push(peer);
      }
    }
  }

  return {
    moduleFrame,
    fnFrames,
    blockFrames,
    resolveRef: identNode => (identNode && ts.isIdentifier(identNode) ? refMap.get(identNode) ?? null : null),
    lookupInScope: (node, name) => {
      let cur = node;
      while (cur) {
        const f1 = blockFrames.get(cur);
        if (f1?.has(name)) return f1.get(name);
        const f2 = fnFrames.get(cur);
        if (f2?.has(name)) return f2.get(name);
        cur = cur.parent;
      }
      return moduleFrame.get(name) ?? null;
    },
    getDecl: node => declByNode.get(node) ?? null,
  };
}

function extractHttpMethodLiterals(expr, ast, binder = null, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return { literal: false, methods: ['DYNAMIC'], conditional: false };
  if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) {
    const m = cur.text.trim().toUpperCase();
    if (HTTP_METHODS.has(m)) {
      return { literal: true, methods: [m], conditional: false };
    }
    return { literal: false, methods: ['DYNAMIC'], conditional: false };
  }
  if (ts.isConditionalExpression(cur)) {
    const tRes = extractHttpMethodLiterals(cur.whenTrue, ast, binder, visited);
    const fRes = extractHttpMethodLiterals(cur.whenFalse, ast, binder, visited);
    if (tRes.literal && fRes.literal) {
      const merged = [...new Set([...tRes.methods, ...fRes.methods])].sort();
      return { literal: true, methods: merged, conditional: true };
    }
    return { literal: false, methods: ['DYNAMIC'], conditional: false };
  }
  if (ts.isIdentifier(cur) && binder) {
    const rec = binder.resolveRef(cur);
    if (rec && rec.kind === 'const' && !rec.reassigned && rec.initExpr && !visited.has(rec)) {
      const nextVisited = new Set(visited);
      nextVisited.add(rec);
      return extractHttpMethodLiterals(rec.initExpr, ast, binder, nextVisited);
    }
  }
  return { literal: false, methods: ['DYNAMIC'], conditional: false };
}

function getMethodVariantsFromFetchInit(initNode, ast, binder = null) {
  if (!initNode) {
    return { literal: true, methods: ['GET'], conditional: false };
  }
  const curInit = unwrapTypeExpr(initNode);
  if (!curInit || !ts.isObjectLiteralExpression(curInit)) {
    return { literal: false, methods: ['DYNAMIC'], conditional: false };
  }
  let state = { literal: true, methods: ['GET'], conditional: false };
  for (const prop of curInit.properties) {
    if (ts.isSpreadAssignment(prop)) {
      state = { literal: false, methods: ['DYNAMIC'], conditional: false };
    } else if (ts.isPropertyAssignment(prop)) {
      if (ts.isComputedPropertyName(prop.name)) {
        state = { literal: false, methods: ['DYNAMIC'], conditional: false };
      } else if ((ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) && prop.name.text === 'method') {
        state = extractHttpMethodLiterals(prop.initializer, ast, binder);
      }
    } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'method') {
      state = extractHttpMethodLiterals(prop.name, ast, binder);
    }
  }
  return state;
}

function isProcessEnvExactTrueExpr(expr, ast, expectedEnvVar) {
  let cur = expr;
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
  if (!cur || !ts.isBinaryExpression(cur)) return false;
  if (cur.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return false;
  const checkSide = (envSide, litSide) => {
    let e = envSide;
    while (e && ts.isParenthesizedExpression(e)) e = e.expression;
    let l = litSide;
    while (l && ts.isParenthesizedExpression(l)) l = l.expression;
    if (!e || !l || !ts.isStringLiteral(l) || l.text !== 'true') return false;
    return e.getText(ast) === `process.env.${expectedEnvVar}`;
  };
  return checkSide(cur.left, cur.right) || checkSide(cur.right, cur.left);
}

function isNegatedCallTo(expr, fnName, ast) {
  let cur = expr;
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
  if (!cur || !ts.isPrefixUnaryExpression(cur) || cur.operator !== ts.SyntaxKind.ExclamationToken) return false;
  let operand = cur.operand;
  while (operand && ts.isParenthesizedExpression(operand)) operand = operand.expression;
  return Boolean(
    operand &&
    ts.isCallExpression(operand) &&
    ts.isIdentifier(operand.expression) &&
    operand.expression.text === fnName &&
    operand.getText(ast).startsWith(fnName),
  );
}

function isCallTo(expr, fnName) {
  let cur = expr;
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
  return Boolean(cur && ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.expression.text === fnName);
}

function findWmsDisabledReturnInThen(thenNode, ast) {
  let match = null;
  function walk(node) {
    if (match) return;
    if (ts.isReturnStatement(node) && node.expression && ts.isCallExpression(node.expression)) {
      const call = node.expression;
      const bodyArg = call.arguments[0];
      let hasDisabledCode = false;
      let statusNum = null;
      if (bodyArg && ts.isObjectLiteralExpression(bodyArg)) {
        for (const prop of bodyArg.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'code') {
            if (ts.isStringLiteral(prop.initializer) && prop.initializer.text === 'WMS_E2_DISABLED') {
              hasDisabledCode = true;
            }
          }
        }
      }
      const secondArg = call.arguments[1];
      if (secondArg && ts.isNumericLiteral(secondArg)) {
        statusNum = Number(secondArg.text);
      } else if (secondArg && ts.isObjectLiteralExpression(secondArg)) {
        for (const prop of secondArg.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'status' && ts.isNumericLiteral(prop.initializer)) {
            statusNum = Number(prop.initializer.text);
          }
        }
      }
      if (hasDisabledCode && statusNum === 409) {
        match = { line: lineAt(ast, node), status: statusNum, code: 'WMS_E2_DISABLED' };
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(thenNode);
  return match;
}

function findNotFoundCallInThen(thenNode, ast) {
  let line = null;
  function walk(node) {
    if (line !== null) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'notFound') {
      line = lineAt(ast, node);
    }
    ts.forEachChild(node, walk);
  }
  walk(thenNode);
  return line;
}

function extractWmsCodeGatesAst(filePath, ast) {
  const gates = [];

  if (filePath === 'lib/wms-e2-rollout.ts') {
    let envFn = null;
    for (const stmt of ast.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === 'isWmsE2Enabled' && hasExportModifier(stmt)) {
        envFn = stmt;
      }
    }
    if (!envFn || !envFn.body) {
      gates.push({
        kind: 'env',
        path: filePath,
        line: 1,
        symbol: 'isWmsE2Enabled',
        flag: 'FORNEXA_WMS_E2_ENABLED',
        defaultEnabled: null,
        verifiedOff: false,
        reason: 'missing-isWmsE2Enabled-export',
      });
    } else {
      const returns = [];
      function walkReturns(node) {
        if (ts.isReturnStatement(node)) returns.push(node);
        if (!ts.isFunctionLike(node) || node === envFn) ts.forEachChild(node, walkReturns);
      }
      walkReturns(envFn);
      if (returns.length === 1 && returns[0].expression && isProcessEnvExactTrueExpr(returns[0].expression, ast, 'FORNEXA_WMS_E2_ENABLED')) {
        gates.push({
          kind: 'env',
          path: filePath,
          line: lineAt(ast, returns[0]),
          symbol: 'isWmsE2Enabled',
          flag: 'FORNEXA_WMS_E2_ENABLED',
          defaultEnabled: false,
          verifiedOff: true,
        });
      } else {
        gates.push({
          kind: 'env',
          path: filePath,
          line: lineAt(ast, returns[0] || envFn),
          symbol: 'isWmsE2Enabled',
          flag: 'FORNEXA_WMS_E2_ENABLED',
          defaultEnabled: null,
          verifiedOff: false,
          reason: 'env-expression-not-strict-true-opt-in',
        });
      }
    }
  }

  if (filePath === 'app/api/wms/route.ts') {
    let found = null;
    function walkRoute(node) {
      if (found) return;
      if (ts.isIfStatement(node) && ts.isBinaryExpression(node.expression) && node.expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        const { left, right } = node.expression;
        if (isNegatedCallTo(left, 'isWmsE2Enabled', ast) && isCallTo(right, 'isWmsE2Action')) {
          const ret = findWmsDisabledReturnInThen(node.thenStatement, ast);
          if (ret) {
            const ifLine = lineAt(ast, node);
            found = {
              kind: 'route',
              path: filePath,
              line: ifLine,
              lines: [ifLine, ret.line],
              code: ret.code,
              status: ret.status,
              verifiedOff: true,
            };
          }
        }
      }
      ts.forEachChild(node, walkRoute);
    }
    walkRoute(ast);
    if (found) {
      gates.push(found);
    } else {
      gates.push({
        kind: 'route',
        path: filePath,
        line: 1,
        code: 'WMS_E2_DISABLED',
        status: null,
        verifiedOff: false,
        reason: 'missing-e2-route-guard-409',
      });
    }
  }

  if (filePath === 'lib/wms.ts') {
    let hasE2Usage = false;
    let found = null;
    function walkWms(node) {
      if (isCallTo(node, 'isWmsE2Action') || isCallTo(node, 'isWmsE2Enabled')) {
        hasE2Usage = true;
      }
      if (!found && ts.isIfStatement(node) && ts.isBinaryExpression(node.expression) && node.expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        const { left, right } = node.expression;
        if (isNegatedCallTo(left, 'isWmsE2Enabled', ast) && isCallTo(right, 'isWmsE2Action')) {
          const ret = findWmsDisabledReturnInThen(node.thenStatement, ast);
          if (ret) {
            const ifLine = lineAt(ast, node);
            found = {
              kind: 'engine',
              path: filePath,
              line: ifLine,
              lines: [ifLine, ret.line],
              code: ret.code,
              status: ret.status,
              verifiedOff: true,
            };
          }
        }
      }
      ts.forEachChild(node, walkWms);
    }
    walkWms(ast);
    if (found) {
      gates.push(found);
    } else if (hasE2Usage) {
      gates.push({
        kind: 'engine',
        path: filePath,
        line: 1,
        code: 'WMS_E2_DISABLED',
        status: null,
        verifiedOff: false,
        reason: 'missing-e2-engine-guard-409',
      });
    }
  }

  if (filePath === 'app/dashboard/almacenes/reposiciones/page.tsx') {
    let found = null;
    function walkPage(node) {
      if (found) return;
      if (ts.isIfStatement(node) && isNegatedCallTo(node.expression, 'isWmsE2Enabled', ast)) {
        const nfLine = findNotFoundCallInThen(node.thenStatement, ast);
        if (nfLine !== null) {
          const ifLine = lineAt(ast, node);
          found = {
            kind: 'page',
            path: filePath,
            line: ifLine,
            lines: [ifLine, nfLine],
            symbol: 'notFound',
            verifiedOff: true,
          };
        }
      }
      ts.forEachChild(node, walkPage);
    }
    walkPage(ast);
    gates.push(found || {
      kind: 'page',
      path: filePath,
      line: 1,
      symbol: 'notFound',
      verifiedOff: false,
      reason: 'missing-e2-page-notFound-guard',
    });
  }

  return gates;
}

function collectUsedIdentifiers(node) {
  const names = new Set();
  function walk(n) {
    if (ts.isIdentifier(n)) {
      const parent = n.parent;
      const isPropKey = parent && ts.isPropertyAccessExpression(parent) && parent.name === n;
      const isDeclName = parent && (
        (ts.isParameter(parent) && parent.name === n) ||
        (ts.isBindingElement(parent) && parent.name === n) ||
        (ts.isFunctionDeclaration(parent) && parent.name === n) ||
        (ts.isImportClause(parent) && parent.name === n) ||
        (ts.isImportSpecifier(parent) && parent.name === n) ||
        (ts.isNamespaceImport(parent) && parent.name === n)
      );
      if (!isPropKey && !isDeclName) {
        names.add(n.text);
      }
    }
    ts.forEachChild(n, walk);
  }
  walk(node);
  return names;
}

const EMAIL_CONTENT_KEYS = new Set(['html', 'text']);
const SAFE_STRING_METHODS = new Set(['toString', 'trim']);
const SAFE_GLOBAL_STRING_FNS = new Set(['String', 'encodeURI']);
const QR_DIRECT_METHODS = new Set(['toString', 'toDataURL', 'toBuffer', 'create']);
const EMAIL_TRANSPORT_URL_RE = /^https:\/\/api\.(?:resend|postmarkapp|sendgrid|mailgun)\.(?:com|net)\//i;
const EMAIL_SDK_SPECS = new Set(['resend', 'nodemailer', '@sendgrid/mail', 'postmark']);
const ALLOWED_HTML_ESCAPE_CHARS = new Set(['&', '<', '>', '"', "'"]);
const HTML_ENTITY_BY_CHAR = new Map([
  ['&', new Set(['&amp;', '&#38;', '&#038;', '&#x26;'])],
  ['<', new Set(['&lt;', '&#60;', '&#060;', '&#x3c;'])],
  ['>', new Set(['&gt;', '&#62;', '&#062;', '&#x3e;'])],
  ['"', new Set(['&quot;', '&#34;', '&#034;', '&#x22;'])],
  ["'", new Set(['&#39;', '&#039;', '&apos;', '&#x27;'])],
]);

function isSafeHtmlEntityForChar(ch, entity) {
  if (typeof entity !== 'string') return false;
  const allowed = HTML_ENTITY_BY_CHAR.get(ch);
  return Boolean(allowed && allowed.has(entity.toLowerCase()));
}

function combineTransformKinds(a, b) {
  if (!a || !b) return null;
  return a === 'html-escape' || b === 'html-escape' ? 'html-escape' : 'passthrough';
}

function decodeRegexSingleHtmlCharToken(src, idx, unicodeFlag) {
  if (idx >= src.length) return null;
  const ch = src[idx];
  if (ch === '-' || ch === '^' || ch === '[' || ch === ']' || ch === '|' || ch === '.') {
    return null;
  }
  if (ch !== '\\') {
    return ALLOWED_HTML_ESCAPE_CHARS.has(ch) ? { ch, nextIdx: idx + 1 } : null;
  }
  if (idx + 1 >= src.length) return null;
  const esc = src[idx + 1];
  if (ALLOWED_HTML_ESCAPE_CHARS.has(esc)) {
    return { ch: esc, nextIdx: idx + 2 };
  }
  if (esc === 'x') {
    const m = /^([0-9a-fA-F]{2})/.exec(src.slice(idx + 2));
    if (!m) return null;
    const decoded = String.fromCodePoint(parseInt(m[1], 16));
    return ALLOWED_HTML_ESCAPE_CHARS.has(decoded) ? { ch: decoded, nextIdx: idx + 4 } : null;
  }
  if (esc === 'u') {
    if (src[idx + 2] === '{') {
      if (!unicodeFlag) return null;
      const m = /^([0-9a-fA-F]{1,6})\}/.exec(src.slice(idx + 3));
      if (!m) return null;
      const cp = parseInt(m[1], 16);
      if (cp > 0x10ffff) return null;
      const decoded = String.fromCodePoint(cp);
      return ALLOWED_HTML_ESCAPE_CHARS.has(decoded)
        ? { ch: decoded, nextIdx: idx + 3 + m[0].length }
        : null;
    }
    const m = /^([0-9a-fA-F]{4})/.exec(src.slice(idx + 2));
    if (!m) return null;
    const decoded = String.fromCodePoint(parseInt(m[1], 16));
    return ALLOWED_HTML_ESCAPE_CHARS.has(decoded) ? { ch: decoded, nextIdx: idx + 6 } : null;
  }
  return null;
}

function extractMatchedHtmlChars(arg0, isReplaceAll, binder = null, visited = new Set()) {
  const cur = unwrapTypeExpr(arg0);
  if (!cur) return null;
  if (ts.isIdentifier(cur) && binder) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return extractMatchedHtmlChars(rec.initExpr, isReplaceAll, binder, nv);
    }
    return null;
  }
  if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) {
    if (cur.text.length === 1 && ALLOWED_HTML_ESCAPE_CHARS.has(cur.text)) {
      return new Set([cur.text]);
    }
    return null;
  }
  if (ts.isRegularExpressionLiteral(cur)) {
    const raw = cur.text;
    const lastSlash = raw.lastIndexOf('/');
    if (lastSlash <= 1) return null;
    const body = raw.slice(1, lastSlash);
    const flags = raw.slice(lastSlash + 1);
    if (!/^[gimsu]*$/.test(flags)) return null;
    if (isReplaceAll && !flags.includes('g')) return null;
    const unicodeFlag = flags.includes('u');
    const chars = new Set();

    if (body.startsWith('[') && body.endsWith(']')) {
      const inside = body.slice(1, -1);
      if (!inside.length || inside[0] === '^') return null;
      let idx = 0;
      while (idx < inside.length) {
        const tok = decodeRegexSingleHtmlCharToken(inside, idx, unicodeFlag);
        if (!tok) return null;
        chars.add(tok.ch);
        idx = tok.nextIdx;
      }
      return chars.size > 0 ? chars : null;
    }

    let idx = 0;
    while (idx < body.length) {
      const tok = decodeRegexSingleHtmlCharToken(body, idx, unicodeFlag);
      if (!tok) return null;
      chars.add(tok.ch);
      idx = tok.nextIdx;
      if (idx < body.length) {
        if (body[idx] !== '|') return null;
        idx += 1;
        if (idx >= body.length) return null;
      }
    }
    return chars.size > 0 ? chars : null;
  }
  return null;
}

function extractStaticStringMap(expr, binder, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return null;
  if (ts.isIdentifier(cur) && binder) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.propMutated && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return extractStaticStringMap(rec.initExpr, binder, nv);
    }
    return null;
  }
  if (!ts.isObjectLiteralExpression(cur)) return null;
  const map = new Map();
  for (const prop of cur.properties) {
    if (!ts.isPropertyAssignment(prop) || ts.isComputedPropertyName(prop.name)) return null;
    if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) return null;
    const val = unwrapTypeExpr(prop.initializer);
    if (!val || (!ts.isStringLiteral(val) && !ts.isNoSubstitutionTemplateLiteral(val))) return null;
    map.set(prop.name.text, val.text);
  }
  return map;
}

function isStaticHtmlEntityMapSafe(map) {
  for (const [k, v] of map.entries()) {
    if (!ALLOWED_HTML_ESCAPE_CHARS.has(k)) return false;
    if (v !== k && !isSafeHtmlEntityForChar(k, v)) return false;
  }
  return true;
}

function isHtmlBoundarySafeTemplateSpan(tplExpr, spanIdx, options = {}) {
  const allowHtmlMarkup = Boolean(options.allowHtmlMarkup);
  const allowPlainProse = Boolean(options.allowPlainProse);
  const sp = tplExpr.templateSpans[spanIdx];
  const beforeLit = spanIdx === 0 ? tplExpr.head.text : tplExpr.templateSpans[spanIdx - 1].literal.text;
  const afterLit = sp.literal.text;
  const isDegenerate = tplExpr.templateSpans.length === 1 && tplExpr.head.text === '' && afterLit === '';
  if (isDegenerate) return true;
  if (!allowHtmlMarkup && !allowPlainProse) return false;
  if (spanIdx > 0 && beforeLit === '') return false;
  if (spanIdx < tplExpr.templateSpans.length - 1 && afterLit === '') return false;

  if (allowHtmlMarkup) {
    const hrefMatch = /(?:^|[\s<])href\s*=\s*(["'])$/i.exec(beforeLit);
    if (hrefMatch) {
      const q = hrefMatch[1];
      return afterLit === q || (afterLit.startsWith(q) && (/^[\s>]/.test(afterLit[1]) || afterLit.startsWith(`${q}/>`)));
    }
    const beforeHtmlSafe = (spanIdx === 0 && beforeLit === '') || /(?:>|\s)$/.test(beforeLit);
    const afterHtmlSafe = (spanIdx === tplExpr.templateSpans.length - 1 && afterLit === '') || /^(?:<|\s)/.test(afterLit);
    return beforeHtmlSafe && afterHtmlSafe;
  }

  const beforeProseSafe = (spanIdx === 0 && beforeLit === '') || /\s$/.test(beforeLit);
  const afterProseSafe = (spanIdx === tplExpr.templateSpans.length - 1 && afterLit === '') || /^\s/.test(afterLit);
  return beforeProseSafe && afterProseSafe;
}

function collectPlusOperands(expr, out = []) {
  const cur = unwrapTypeExpr(expr);
  if (cur && ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    collectPlusOperands(cur.left, out);
    collectPlusOperands(cur.right, out);
  } else if (cur) {
    out.push(cur);
  }
  return out;
}

function isSafePlusContextAtOperand(operands, idx, options = {}) {
  if (!options.allowHtmlMarkup && !options.allowPlainProse) return false;
  let beforeLit = '';
  if (idx > 0) {
    const prev = operands[idx - 1];
    if (!ts.isStringLiteral(prev) && !ts.isNoSubstitutionTemplateLiteral(prev)) return false;
    beforeLit = prev.text;
  }
  let afterLit = '';
  if (idx < operands.length - 1) {
    const next = operands[idx + 1];
    if (!ts.isStringLiteral(next) && !ts.isNoSubstitutionTemplateLiteral(next)) return false;
    afterLit = next.text;
  }
  if (options.allowHtmlMarkup) {
    const hrefMatch = /(?:^|[\s<])href\s*=\s*(["'])$/i.exec(beforeLit);
    if (hrefMatch) {
      const q = hrefMatch[1];
      return afterLit === q || (afterLit.startsWith(q) && (/^[\s>]/.test(afterLit[1]) || afterLit.startsWith(`${q}/>`)));
    }
    const beforeOk = (idx === 0 && beforeLit === '') || /(?:>|\s)$/.test(beforeLit);
    const afterOk = (idx === operands.length - 1 && afterLit === '') || /^(?:<|\s)/.test(afterLit);
    return beforeOk && afterOk;
  }
  const beforeOk = (idx === 0 && beforeLit === '') || /\s$/.test(beforeLit);
  const afterOk = (idx === operands.length - 1 && afterLit === '') || /^\s/.test(afterLit);
  return beforeOk && afterOk;
}

function resolveCallbackReturnOutcome(expr, paramDecl, matchedChars, binder, depth = 0, covered = new Set()) {
  if (depth > 8) return null;
  const cur = unwrapTypeExpr(expr);
  if (!cur) return null;

  if (ts.isIdentifier(cur)) {
    if (binder.resolveRef(cur) !== paramDecl) return null;
    return 'passthrough';
  }

  if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) {
    const remaining = [...matchedChars].filter(c => !covered.has(c));
    if (remaining.length !== 1) return null;
    const targetChar = remaining[0];
    if (cur.text === targetChar) return 'passthrough';
    if (isSafeHtmlEntityForChar(targetChar, cur.text)) return 'html-escape';
    return null;
  }

  if (ts.isBinaryExpression(cur) && (cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || cur.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    const rhs = unwrapTypeExpr(cur.right);
    const lhs = unwrapTypeExpr(cur.left);
    if (!rhs || !ts.isIdentifier(rhs) || binder.resolveRef(rhs) !== paramDecl) return null;
    if (!lhs || !ts.isElementAccessExpression(lhs)) return null;
    const idxNode = unwrapTypeExpr(lhs.argumentExpression);
    if (!idxNode || !ts.isIdentifier(idxNode) || binder.resolveRef(idxNode) !== paramDecl) return null;
    const map = extractStaticStringMap(lhs.expression, binder);
    if (!map || !isStaticHtmlEntityMapSafe(map)) return null;
    let didEscape = false;
    for (const ch of matchedChars) {
      if (covered.has(ch)) continue;
      if (map.has(ch) && isSafeHtmlEntityForChar(ch, map.get(ch))) didEscape = true;
    }
    return didEscape ? 'html-escape' : 'passthrough';
  }

  if (ts.isElementAccessExpression(cur)) {
    const idxNode = unwrapTypeExpr(cur.argumentExpression);
    if (!idxNode || !ts.isIdentifier(idxNode) || binder.resolveRef(idxNode) !== paramDecl) return null;
    const map = extractStaticStringMap(cur.expression, binder);
    if (!map || !isStaticHtmlEntityMapSafe(map)) return null;
    let didEscape = false;
    for (const ch of matchedChars) {
      if (covered.has(ch)) continue;
      if (!map.has(ch)) return null;
      if (isSafeHtmlEntityForChar(ch, map.get(ch))) didEscape = true;
    }
    return didEscape ? 'html-escape' : 'passthrough';
  }

  if (ts.isConditionalExpression(cur)) {
    const cond = unwrapTypeExpr(cur.condition);
    if (
      cond &&
      ts.isBinaryExpression(cond) &&
      (cond.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || cond.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken)
    ) {
      const l = unwrapTypeExpr(cond.left);
      const r = unwrapTypeExpr(cond.right);
      let litChar = null;
      if (l && ts.isIdentifier(l) && binder.resolveRef(l) === paramDecl && r && ts.isStringLiteral(r) && r.text.length === 1) {
        litChar = r.text;
      } else if (r && ts.isIdentifier(r) && binder.resolveRef(r) === paramDecl && l && ts.isStringLiteral(l) && l.text.length === 1) {
        litChar = l.text;
      }
      if (litChar && ALLOWED_HTML_ESCAPE_CHARS.has(litChar)) {
        const tVal = unwrapTypeExpr(cur.whenTrue);
        if (!tVal || (!ts.isStringLiteral(tVal) && !ts.isNoSubstitutionTemplateLiteral(tVal))) return null;
        let branchKind = null;
        if (tVal.text === litChar) branchKind = 'passthrough';
        else if (isSafeHtmlEntityForChar(litChar, tVal.text)) branchKind = 'html-escape';
        else return null;
        const nextCovered = new Set(covered);
        nextCovered.add(litChar);
        const elseKind = resolveCallbackReturnOutcome(cur.whenFalse, paramDecl, matchedChars, binder, depth + 1, nextCovered);
        return combineTransformKinds(branchKind, elseKind);
      }
    }
    return null;
  }

  return null;
}

function classifyHtmlEscapeReplaceCall(callExpr, binder) {
  if (!callExpr || !ts.isCallExpression(callExpr) || !ts.isPropertyAccessExpression(callExpr.expression)) return null;
  const mName = callExpr.expression.name.text;
  if (mName !== 'replace' && mName !== 'replaceAll') return null;
  if (!callExpr.arguments || callExpr.arguments.length < 2) return null;

  const matchedChars = extractMatchedHtmlChars(callExpr.arguments[0], mName === 'replaceAll', binder);
  if (!matchedChars || matchedChars.size === 0) return null;

  let arg1 = unwrapTypeExpr(callExpr.arguments[1]);
  if (arg1 && ts.isIdentifier(arg1) && binder) {
    const rec = binder.resolveRef(arg1);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr) {
      arg1 = unwrapTypeExpr(rec.initExpr);
    } else {
      return null;
    }
  }
  if (!arg1) return null;

  if (ts.isStringLiteral(arg1) || ts.isNoSubstitutionTemplateLiteral(arg1)) {
    if (matchedChars.size !== 1) return null;
    const ch = [...matchedChars][0];
    if (arg1.text === ch) return 'passthrough';
    if (isSafeHtmlEntityForChar(ch, arg1.text)) return 'html-escape';
    return null;
  }

  if (ts.isArrowFunction(arg1) || ts.isFunctionExpression(arg1)) {
    if (!arg1.parameters?.length) return null;
    const p0 = arg1.parameters[0];
    if (p0.dotDotDotToken || !ts.isIdentifier(p0.name)) return null;
    const paramDecl = binder ? binder.getDecl(p0) : null;
    if (!paramDecl) return null;
    let bodyExpr = null;
    if (!ts.isBlock(arg1.body)) {
      bodyExpr = arg1.body;
    } else if (arg1.body.statements.length === 1 && ts.isReturnStatement(arg1.body.statements[0]) && arg1.body.statements[0].expression) {
      bodyExpr = arg1.body.statements[0].expression;
    }
    if (!bodyExpr) return null;
    return resolveCallbackReturnOutcome(bodyExpr, paramDecl, matchedChars, binder);
  }

  return null;
}

function classifyStringPassThroughOfParam0(expr, fnNode, ast, binder, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return null;
  if (ts.isIdentifier(cur)) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'param' && rec.fnNode === fnNode && rec.paramIndex === 0) return 'passthrough';
    if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return classifyStringPassThroughOfParam0(rec.initExpr, fnNode, ast, binder, nv);
    }
    return null;
  }
  if (ts.isCallExpression(cur)) {
    if (ts.isPropertyAccessExpression(cur.expression)) {
      const mName = cur.expression.name.text;
      if (SAFE_STRING_METHODS.has(mName)) {
        return classifyStringPassThroughOfParam0(cur.expression.expression, fnNode, ast, binder, visited);
      }
      const rc = classifyHtmlEscapeReplaceCall(cur, binder);
      if (rc) {
        const inner = classifyStringPassThroughOfParam0(cur.expression.expression, fnNode, ast, binder, visited);
        return combineTransformKinds(inner, rc);
      }
      return null;
    }
    if (ts.isIdentifier(cur.expression)) {
      const rec = binder.resolveRef(cur.expression);
      if (!rec && SAFE_GLOBAL_STRING_FNS.has(cur.expression.text) && cur.arguments.length >= 1) {
        const inner = classifyStringPassThroughOfParam0(cur.arguments[0], fnNode, ast, binder, visited);
        if (cur.expression.text === 'encodeURI' && inner !== 'passthrough') return null;
        return inner;
      }
    }
    return null;
  }
  return null;
}

function classifyStringPassThroughFn(fnNode, ast, binder) {
  if (!fnNode?.body || !fnNode.parameters?.length) return null;
  if (fnNode.parameters[0].dotDotDotToken || !ts.isIdentifier(fnNode.parameters[0].name)) return null;
  if (!ts.isBlock(fnNode.body)) {
    return classifyStringPassThroughOfParam0(fnNode.body, fnNode, ast, binder);
  }
  const returns = [];
  function walk(node) {
    if (node !== fnNode.body && ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) returns.push(node.expression ?? null);
    ts.forEachChild(node, walk);
  }
  walk(fnNode.body);
  if (returns.length === 0) return null;
  let combined = 'passthrough';
  for (const ret of returns) {
    if (!ret) return null;
    const k = classifyStringPassThroughOfParam0(ret, fnNode, ast, binder);
    if (!k) return null;
    combined = combineTransformKinds(combined, k);
  }
  return combined;
}

function collectSpreadTouchedKeys(expr, binder, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return { opaque: true, keys: new Set() };
  if (ts.isObjectLiteralExpression(cur)) {
    const keys = new Set();
    for (const p of cur.properties) {
      if (ts.isSpreadAssignment(p)) {
        const sub = collectSpreadTouchedKeys(p.expression, binder, visited);
        if (sub.opaque) return { opaque: true, keys: new Set() };
        for (const k of sub.keys) keys.add(k);
      } else if (ts.isPropertyAssignment(p)) {
        if (ts.isComputedPropertyName(p.name)) return { opaque: true, keys: new Set() };
        if (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) keys.add(p.name.text);
      } else if (ts.isShorthandPropertyAssignment(p)) {
        keys.add(p.name.text);
      }
    }
    return { opaque: false, keys };
  }
  if (ts.isConditionalExpression(cur)) {
    const a = collectSpreadTouchedKeys(cur.whenTrue, binder, visited);
    const b = collectSpreadTouchedKeys(cur.whenFalse, binder, visited);
    if (a.opaque || b.opaque) return { opaque: true, keys: new Set() };
    return { opaque: false, keys: new Set([...a.keys, ...b.keys]) };
  }
  if (ts.isBinaryExpression(cur) && (cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || cur.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    return collectSpreadTouchedKeys(cur.right, binder, visited);
  }
  return { opaque: true, keys: new Set() };
}

function extractObjectLiteralProps(argNode, binder, visited = new Set()) {
  const cur = unwrapTypeExpr(argNode);
  if (!cur) return null;
  if (ts.isIdentifier(cur)) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.propMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return extractObjectLiteralProps(rec.initExpr, binder, nv);
    }
    return null;
  }
  if (!ts.isObjectLiteralExpression(cur)) return null;
  const props = new Map();
  for (const prop of cur.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const touched = collectSpreadTouchedKeys(prop.expression, binder, visited);
      if (touched.opaque) {
        props.clear();
      } else {
        for (const k of touched.keys) props.delete(k);
      }
    } else if (ts.isPropertyAssignment(prop)) {
      if (ts.isComputedPropertyName(prop.name)) {
        props.clear();
      } else if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
        props.set(prop.name.text, prop.initializer);
      }
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      props.set(prop.name.text, prop.name);
    }
  }
  return props;
}

function exprToParamSlot(
  expr,
  ownerFnNode,
  ast,
  binder,
  stringPassThroughLocals,
  visited = new Set(),
  options = { allowHtmlEscape: false, allowHtmlMarkup: false, allowPlainProse: false },
) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return null;
  if (ts.isIdentifier(cur)) {
    const rec = binder.resolveRef(cur);
    if (!rec) return null;
    if (rec.kind === 'param' && rec.fnNode === ownerFnNode) {
      return { paramIndex: rec.paramIndex, propName: null, transformKind: 'passthrough' };
    }
    if (rec.kind === 'param-destructured' && rec.fnNode === ownerFnNode) {
      return { paramIndex: rec.paramIndex, propName: rec.propKey, transformKind: 'passthrough' };
    }
    if (rec.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return exprToParamSlot(rec.initExpr, ownerFnNode, ast, binder, stringPassThroughLocals, nv, options);
    }
    if (rec.kind === 'const-destructured' && !rec.reassigned && !rec.urlMutated && rec.sourceInit && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      const base = exprToParamSlot(rec.sourceInit, ownerFnNode, ast, binder, stringPassThroughLocals, nv, options);
      if (base && !base.propName) {
        return { paramIndex: base.paramIndex, propName: rec.propKey, transformKind: base.transformKind };
      }
    }
    return null;
  }
  if (ts.isPropertyAccessExpression(cur)) {
    const propName = cur.name.text;
    if (propName === 'length' || propName === 'origin' || propName === 'search' || propName === 'protocol') return null;
    const rawOpts = { ...options, allowHtmlMarkup: false, allowPlainProse: false };
    if (propName === 'href') {
      return exprToParamSlot(cur.expression, ownerFnNode, ast, binder, stringPassThroughLocals, visited, rawOpts);
    }
    const baseSlot = exprToParamSlot(cur.expression, ownerFnNode, ast, binder, stringPassThroughLocals, visited, rawOpts);
    if (baseSlot && baseSlot.propName === null) {
      return { paramIndex: baseSlot.paramIndex, propName, transformKind: baseSlot.transformKind };
    }
    return null;
  }
  if (ts.isCallExpression(cur)) {
    const rawOpts = { ...options, allowHtmlMarkup: false, allowPlainProse: false };
    if (ts.isPropertyAccessExpression(cur.expression)) {
      const mName = cur.expression.name.text;
      if (SAFE_STRING_METHODS.has(mName)) {
        return exprToParamSlot(cur.expression.expression, ownerFnNode, ast, binder, stringPassThroughLocals, visited, rawOpts);
      }
      const rc = classifyHtmlEscapeReplaceCall(cur, binder);
      if (!rc) return null;
      if (rc === 'html-escape' && !options.allowHtmlEscape) return null;
      const inner = exprToParamSlot(cur.expression.expression, ownerFnNode, ast, binder, stringPassThroughLocals, visited, rawOpts);
      if (!inner) return null;
      const combined = combineTransformKinds(inner.transformKind, rc);
      return combined ? { ...inner, transformKind: combined } : null;
    }
    if (ts.isIdentifier(cur.expression) && cur.arguments.length >= 1) {
      const rec = binder.resolveRef(cur.expression);
      if (!rec && SAFE_GLOBAL_STRING_FNS.has(cur.expression.text)) {
        const inner = exprToParamSlot(cur.arguments[0], ownerFnNode, ast, binder, stringPassThroughLocals, visited, rawOpts);
        if (!inner) return null;
        if (cur.expression.text === 'encodeURI' && inner.transformKind !== 'passthrough') return null;
        return inner;
      }
      if (rec && (rec.kind === 'fn' || rec.kind === 'const')) {
        const fnNode = rec.kind === 'fn' ? rec.fnNode : (!rec.reassigned && !rec.urlMutated && rec.initExpr ? unwrapTypeExpr(rec.initExpr) : null);
        if (fnNode && stringPassThroughLocals?.has(fnNode)) {
          const localKind = stringPassThroughLocals.get(fnNode);
          if (localKind === 'html-escape' && !options.allowHtmlEscape) return null;
          const inner = exprToParamSlot(cur.arguments[0], ownerFnNode, ast, binder, stringPassThroughLocals, visited, rawOpts);
          if (!inner) return null;
          const combined = combineTransformKinds(inner.transformKind, localKind);
          return combined ? { ...inner, transformKind: combined } : null;
        }
      }
    }
    return null;
  }
  if (ts.isTemplateExpression(cur)) {
    const innerOpts = { ...options, allowHtmlMarkup: false, allowPlainProse: false };
    for (let i = 0; i < cur.templateSpans.length; i++) {
      if (!isHtmlBoundarySafeTemplateSpan(cur, i, options)) continue;
      const slot = exprToParamSlot(cur.templateSpans[i].expression, ownerFnNode, ast, binder, stringPassThroughLocals, visited, innerOpts);
      if (slot) return slot;
    }
    return null;
  }
  if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const ops = collectPlusOperands(cur);
    const innerOpts = { ...options, allowHtmlMarkup: false, allowPlainProse: false };
    for (let i = 0; i < ops.length; i++) {
      if (!isSafePlusContextAtOperand(ops, i, options)) continue;
      const slot = exprToParamSlot(ops[i], ownerFnNode, ast, binder, stringPassThroughLocals, visited, innerOpts);
      if (slot) return slot;
    }
    return null;
  }
  return null;
}

function getRootImportRecord(expr, binder) {
  let cur = unwrapTypeExpr(expr);
  while (cur && ts.isPropertyAccessExpression(cur)) {
    cur = unwrapTypeExpr(cur.expression);
  }
  if (cur && ts.isIdentifier(cur)) {
    const rec = binder.resolveRef(cur);
    return rec?.kind === 'import' ? rec : null;
  }
  return null;
}

function unwrapJsonStringifyArg(expr, binder, visited = new Set()) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return null;
  if (ts.isIdentifier(cur)) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.propMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      return unwrapJsonStringifyArg(rec.initExpr, binder, nv);
    }
    return null;
  }
  if (
    ts.isCallExpression(cur) &&
    ts.isPropertyAccessExpression(cur.expression) &&
    ts.isIdentifier(cur.expression.expression) &&
    cur.expression.expression.text === 'JSON' &&
    !binder.resolveRef(cur.expression.expression) &&
    cur.expression.name.text === 'stringify' &&
    cur.arguments.length >= 1
  ) {
    return unwrapTypeExpr(cur.arguments[0]);
  }
  return cur;
}

function analyzeEmailEmitterExport(fnNode, ast, binder, stringPassThroughLocals) {
  if (!fnNode?.body || !fnNode.parameters?.length) return null;
  let transportLine = null;
  const contentKeys = new Set();

  function inspectPayloadExpr(payloadExpr) {
    const props = extractObjectLiteralProps(payloadExpr, binder);
    if (props) {
      for (const key of EMAIL_CONTENT_KEYS) {
        const val = props.get(key);
        if (!val) continue;
        const slotOpts = key === 'html'
          ? { allowHtmlEscape: true, allowHtmlMarkup: true, allowPlainProse: false }
          : { allowHtmlEscape: false, allowHtmlMarkup: false, allowPlainProse: true };
        const slot = exprToParamSlot(val, fnNode, ast, binder, stringPassThroughLocals, new Set(), slotOpts);
        if (slot && slot.paramIndex === 0 && (slot.propName === null || slot.propName === key)) {
          contentKeys.add(key);
        }
      }
      return;
    }
    const directSlot = exprToParamSlot(payloadExpr, fnNode, ast, binder, stringPassThroughLocals, new Set(), {
      allowHtmlEscape: false,
      allowHtmlMarkup: false,
      allowPlainProse: true,
    });
    if (directSlot && directSlot.paramIndex === 0 && directSlot.propName === null) {
      contentKeys.add('html');
      contentKeys.add('text');
    }
  }

  function walk(node) {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch' && !binder.resolveRef(node.expression)) {
        const urlArg = unwrapTypeExpr(node.arguments[0]);
        if (urlArg && (ts.isStringLiteral(urlArg) || ts.isNoSubstitutionTemplateLiteral(urlArg)) && EMAIL_TRANSPORT_URL_RE.test(urlArg.text)) {
          const initProps = extractObjectLiteralProps(node.arguments[1], binder);
          const bodyExpr = initProps?.get('body');
          if (bodyExpr) {
            const payload = unwrapJsonStringifyArg(bodyExpr, binder);
            if (payload) {
              transportLine = lineAt(ast, node);
              inspectPayloadExpr(payload);
            }
          }
        }
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        const mName = node.expression.name.text;
        const rootImp = getRootImportRecord(node.expression, binder);
        if (rootImp && EMAIL_SDK_SPECS.has(rootImp.spec) && (mName === 'send' || mName === 'sendMail') && node.arguments.length >= 1) {
          transportLine = lineAt(ast, node);
          inspectPayloadExpr(node.arguments[0]);
        }
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(fnNode.body);
  return transportLine && contentKeys.size > 0
    ? { contentKeys: [...contentKeys].sort(), transportLine }
    : null;
}

function getDirectQrcodeArg0(callExpr, binder) {
  if (!callExpr.arguments?.length) return null;
  if (ts.isPropertyAccessExpression(callExpr.expression) && ts.isIdentifier(callExpr.expression.expression)) {
    const rec = binder.resolveRef(callExpr.expression.expression);
    if (
      rec?.kind === 'import' &&
      rec.spec === 'qrcode' &&
      (rec.importedName === '*' || rec.importedName === 'default') &&
      QR_DIRECT_METHODS.has(callExpr.expression.name.text)
    ) {
      return callExpr.arguments[0];
    }
  }
  if (ts.isIdentifier(callExpr.expression)) {
    const rec = binder.resolveRef(callExpr.expression);
    if (rec?.kind === 'import' && rec.spec === 'qrcode' && QR_DIRECT_METHODS.has(rec.importedName)) {
      return callExpr.arguments[0];
    }
  }
  return null;
}

function analyzeQrExports(ast, binder, topLevelFns, stringPassThroughLocals) {
  const fnFlows = new Map();
  const fnByNode = new Map();
  for (const item of topLevelFns) {
    fnFlows.set(item.name, []);
    fnByNode.set(item.fnNode, item);
  }

  const pushFlow = (fnName, flow) => {
    const list = fnFlows.get(fnName);
    if (!list) return false;
    const key = `${flow.paramIndex}|${flow.propName ?? ''}|${flow.line}|${flow.sinkLine}`;
    if (list.some(x => `${x.paramIndex}|${x.propName ?? ''}|${x.line}|${x.sinkLine}` === key)) return false;
    list.push(flow);
    return true;
  };

  for (const item of topLevelFns) {
    if (!item.fnNode.body) continue;
    function walkDirect(node) {
      if (node !== item.fnNode && ts.isFunctionLike(node)) return;
      if (ts.isCallExpression(node)) {
        const qrArg0 = getDirectQrcodeArg0(node, binder);
        if (qrArg0) {
          const slot = exprToParamSlot(qrArg0, item.fnNode, ast, binder, stringPassThroughLocals);
          if (slot) {
            const callLine = lineAt(ast, node);
            pushFlow(item.name, { ...slot, line: callLine, sinkLine: callLine });
          }
        }
      }
      ts.forEachChild(node, walkDirect);
    }
    walkDirect(item.fnNode.body);
  }

  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const item of topLevelFns) {
      if (!item.fnNode.body) continue;
      function walkCalls(node) {
        if (node !== item.fnNode && ts.isFunctionLike(node)) return;
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const rec = binder.resolveRef(node.expression);
          let targetNode = null;
          if (rec?.kind === 'fn') targetNode = rec.fnNode;
          else if (rec?.kind === 'const' && !rec.reassigned && rec.initExpr) targetNode = unwrapTypeExpr(rec.initExpr);
          const targetItem = targetNode ? fnByNode.get(targetNode) : null;
          if (targetItem && targetItem !== item) {
            const targetFlows = fnFlows.get(targetItem.name) || [];
            for (const tf of targetFlows) {
              const callArg = node.arguments[tf.paramIndex];
              if (!callArg) continue;
              let candidateExpr = callArg;
              if (tf.propName) {
                const props = extractObjectLiteralProps(callArg, binder);
                candidateExpr = props?.get(tf.propName) ?? null;
              }
              if (!candidateExpr) continue;
              const slot = exprToParamSlot(candidateExpr, item.fnNode, ast, binder, stringPassThroughLocals);
              if (slot) {
                if (pushFlow(item.name, { ...slot, line: lineAt(ast, node), sinkLine: tf.sinkLine })) {
                  changed = true;
                }
              }
            }
          }
        }
        ts.forEachChild(node, walkCalls);
      }
      walkCalls(item.fnNode.body);
    }
    if (!changed) break;
  }

  const out = {};
  for (const item of topLevelFns) {
    if (item.isExp && fnFlows.get(item.name)?.length) {
      out[item.name] = fnFlows.get(item.name);
    }
  }
  return out;
}

function exprCarriesUrlProvenance(
  expr,
  ast,
  binder,
  stringPassThroughLocals,
  visited = new Set(),
  options = { allowHtmlMarkup: false, allowPlainProse: false },
) {
  const cur = unwrapTypeExpr(expr);
  if (!cur) return [];
  const results = [];
  const encodeVtKey = t => `${t.kind || ''}:${t.spec || t.fnName || ''}:${t.importedName || t.transformKind || ''}`;
  const addRes = item => {
    const tKey = (item.viaTransforms || []).map(encodeVtKey).join(',');
    const k = `${item.kind}|${item.spec || ''}|${item.importedName || ''}|${item.route || ''}|${item.line}|${tKey}`;
    if (!results.some(x => `${x.kind}|${x.spec || ''}|${x.importedName || ''}|${x.route || ''}|${x.line}|${(x.viaTransforms || []).map(encodeVtKey).join(',')}` === k)) {
      results.push(item);
    }
  };

  if (
    ts.isNewExpression(cur) &&
    ts.isIdentifier(cur.expression) &&
    cur.expression.text === 'URL' &&
    cur.arguments?.length >= 2 &&
    (ts.isStringLiteral(cur.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(cur.arguments[0]))
  ) {
    const urlRec = binder.resolveRef(cur.expression);
    if (!urlRec || (urlRec.kind === 'import' && (urlRec.spec === 'url' || urlRec.spec === 'node:url'))) {
      const argStr = cur.arguments[0].text;
      if (argStr.startsWith('/') && !argStr.startsWith('//')) {
        const parts = parseStaticPathParts(argStr);
        addRes({
          kind: 'new-url',
          route: parts.normalized,
          segments: parts.segments,
          line: lineAt(ast, cur),
          viaTransforms: [],
        });
      }
    }
    return results;
  }

  if (ts.isIdentifier(cur)) {
    const rec = binder.resolveRef(cur);
    if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
      const nv = new Set(visited);
      nv.add(rec);
      for (const r of exprCarriesUrlProvenance(rec.initExpr, ast, binder, stringPassThroughLocals, nv, options)) {
        addRes(r);
      }
    }
    return results;
  }

  if (ts.isPropertyAccessExpression(cur)) {
    if (cur.name.text === 'href') {
      return exprCarriesUrlProvenance(
        cur.expression,
        ast,
        binder,
        stringPassThroughLocals,
        visited,
        { allowHtmlMarkup: false, allowPlainProse: false },
      );
    }
    return results;
  }

  if (ts.isTemplateExpression(cur)) {
    const innerOpts = { allowHtmlMarkup: false, allowPlainProse: false };
    for (let i = 0; i < cur.templateSpans.length; i++) {
      if (!isHtmlBoundarySafeTemplateSpan(cur, i, options)) continue;
      for (const r of exprCarriesUrlProvenance(cur.templateSpans[i].expression, ast, binder, stringPassThroughLocals, visited, innerOpts)) {
        addRes(r);
      }
    }
    return results;
  }

  if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const ops = collectPlusOperands(cur);
    const innerOpts = { allowHtmlMarkup: false, allowPlainProse: false };
    for (let i = 0; i < ops.length; i++) {
      if (!isSafePlusContextAtOperand(ops, i, options)) continue;
      for (const r of exprCarriesUrlProvenance(ops[i], ast, binder, stringPassThroughLocals, visited, innerOpts)) {
        addRes(r);
      }
    }
    return results;
  }

  if (ts.isCallExpression(cur)) {
    const rawOpts = { allowHtmlMarkup: false, allowPlainProse: false };
    if (ts.isPropertyAccessExpression(cur.expression)) {
      if (SAFE_STRING_METHODS.has(cur.expression.name.text)) {
        return exprCarriesUrlProvenance(cur.expression.expression, ast, binder, stringPassThroughLocals, visited, rawOpts);
      }
      const rc = classifyHtmlEscapeReplaceCall(cur, binder);
      if (rc) {
        for (const inner of exprCarriesUrlProvenance(cur.expression.expression, ast, binder, stringPassThroughLocals, visited, rawOpts)) {
          addRes({
            ...inner,
            viaTransforms: [
              ...(inner.viaTransforms || []),
              { kind: 'inline', transformKind: rc },
            ],
          });
        }
      }
      return results;
    }
    if (ts.isIdentifier(cur.expression)) {
      const rec = binder.resolveRef(cur.expression);
      if (!rec && SAFE_GLOBAL_STRING_FNS.has(cur.expression.text) && cur.arguments.length >= 1) {
        const innerItems = exprCarriesUrlProvenance(cur.arguments[0], ast, binder, stringPassThroughLocals, visited, rawOpts);
        if (cur.expression.text === 'encodeURI') {
          return innerItems.map(it => ({
            ...it,
            viaTransforms: [
              ...(it.viaTransforms || []),
              { kind: 'inline', transformKind: 'passthrough', requiresPassthroughInner: true },
            ],
          }));
        }
        return innerItems;
      }
      if (rec && (rec.kind === 'fn' || rec.kind === 'const') && cur.arguments.length >= 1) {
        const fnNode = rec.kind === 'fn' ? rec.fnNode : (!rec.reassigned && !rec.urlMutated && rec.initExpr ? unwrapTypeExpr(rec.initExpr) : null);
        if (fnNode && stringPassThroughLocals?.has(fnNode)) {
          const localKind = stringPassThroughLocals.get(fnNode);
          for (const inner of exprCarriesUrlProvenance(cur.arguments[0], ast, binder, stringPassThroughLocals, visited, rawOpts)) {
            addRes({
              ...inner,
              viaTransforms: [
                ...(inner.viaTransforms || []),
                { kind: 'local', fnName: cur.expression.text, transformKind: localKind },
              ],
            });
          }
          return results;
        }
      }
      if (rec?.kind === 'import') {
        if (cur.arguments.length >= 1) {
          for (const inner of exprCarriesUrlProvenance(cur.arguments[0], ast, binder, stringPassThroughLocals, visited, rawOpts)) {
            addRes({
              ...inner,
              viaTransforms: [
                ...(inner.viaTransforms || []),
                { kind: 'import', spec: rec.spec, importedName: rec.importedName },
              ],
            });
          }
        }
        addRes({
          kind: 'builder-call',
          spec: rec.spec,
          importedName: rec.importedName,
          callee: cur.expression.text,
          line: lineAt(ast, cur),
          viaTransforms: [],
        });
      }
    }
    return results;
  }

  return results;
}

// Static outbound PostgREST RPC reference; never an internal HTTP handler or a bound SQL signature.
// An immutable lexical HTTP(S) URL constant is external, not an unresolved internal target.
function externalFetchConstant(expr,ast,binder) {
  const id=unwrapTypeExpr(expr);
  if(!id||!ts.isIdentifier(id))return null;
  const rec=binder.resolveRef(id);
  if(rec?.kind!=='const'||rec.reassigned||rec.urlMutated||!rec.initExpr)return null;
  const val=unwrapTypeExpr(rec.initExpr);
  if(!val||!(ts.isStringLiteral(val)||ts.isNoSubstitutionTemplateLiteral(val))||!/^https?:\/\//i.test(val.text))return null;
  try {
    const parsed=new URL(val.text);
    if(!['http:','https:'].includes(parsed.protocol)||!parsed.hostname||parsed.username||parsed.password)return null;
  } catch {return null;}
  return {line:lineAt(ast,rec.initExpr)};
}
// Proven framework and built-in file path operations are not fetch wrappers.
// Preserve observations and import witnesses, without creating HTTP edges.
const NODE_FS_PATH_OPERATIONS = new Set(['existsSync','unlinkSync','readFileSync','writeFileSync']);
// Narrow local path-validation witness. Literal primitive arguments only;
// we recognize the direct exported AST shape, not its name or runtime behavior.
// String/RegExp built-ins are assumed to have their ordinary semantics; no
// claim about ambient monkey-patching, caller reachability or path safety.
function literalPathTransformCall(ast,binder,rec,call,parseDiagnostics){
  if(!ast.fileName.startsWith('tests/')||parseDiagnostics!==0||call.questionDotToken||rec?.kind!=='import'||rec.reassigned||rec.propMutated||
    rec.name!=='safeInternalPath'||rec.importedName!==rec.name||binder.moduleFrame.get(rec.name)!==rec||
    !ts.isImportSpecifier(rec.declNode)||rec.declNode.propertyName||rec.declNode.isTypeOnly||rec.declNode.parent.parent.isTypeOnly||
    call.arguments.length!==2||!call.arguments.every(a=>ts.isStringLiteral(a)))return null;
  let importCount=0;
  for(const st of ast.statements)if(ts.isImportDeclaration(st)&&st.importClause){
    const cl=st.importClause;
    if(cl.name?.text===rec.name)importCount++;
    const bindings=cl.namedBindings;
    if(bindings&&ts.isNamespaceImport(bindings)&&bindings.name.text===rec.name)importCount++;
    if(bindings&&ts.isNamedImports(bindings))for(const e of bindings.elements)if(e.name.text===rec.name)importCount++;
  }
  if(importCount!==1)return null;
  return {argumentLines:call.arguments.map(a=>lineAt(ast,a))};
}

function localPathTransformDefinition(filePath,ast,binder,parseDiagnostics){
  if(filePath!=='lib/auth-flow.ts'||parseDiagnostics!==0)return null;
  const names=new Set();
  const unique=n=>ts.isIdentifier(n)&&!names.has(n.text)&&Boolean(names.add(n.text));
  // The actual module has inert top-level types, literal consts and ordinary
  // function declarations. Reject imports/re-exports/initialization effects.
  for(const st of ast.statements){
    if(ts.isTypeAliasDeclaration(st)){if(!unique(st.name))return null;continue;}
    if(ts.isFunctionDeclaration(st)){
      if(!st.name||!unique(st.name)||!st.body||st.asteriskToken||
        (ts.getModifiers(st)||[]).some(m=>m.kind!==ts.SyntaxKind.ExportKeyword))return null;
      continue;
    }
    if(ts.isVariableStatement(st)&&(st.declarationList.flags&ts.NodeFlags.Const)&&
      !(ts.getModifiers(st)||[]).some(m=>m.kind!==ts.SyntaxKind.ExportKeyword)&&
      st.declarationList.declarations.every(d=>unique(d.name)&&d.initializer&&ts.isStringLiteral(d.initializer)))continue;
    return null;
  }
  const hits=ast.statements.filter(st=>ts.isFunctionDeclaration(st)&&st.name?.text==='safeInternalPath');
  if(hits.length!==1)return null;
  const fn=hits[0],binding=binder.getDecl(fn);
  if(!hasExportModifier(fn)||binding?.kind!=='fn'||binding.reassigned||binding.propMutated||binder.moduleFrame.get(fn.name.text)!==binding||
    fn.parameters.length!==2||fn.typeParameters?.length||fn.body.statements.length!==1||
    fn.parameters.some(p=>!ts.isIdentifier(p.name)||p.initializer||p.dotDotDotToken||p.questionToken||(ts.getModifiers(p)||[]).length))return null;
  const params=fn.parameters.map(p=>binder.getDecl(p));
  if(params.some((r,i)=>r?.kind!=='param'||r.fnNode!==fn||r.paramIndex!==i||r.reassigned||r.propMutated||r.urlMutated))return null;
  const ref=(n,i)=>n&&ts.isIdentifier(n)&&binder.resolveRef(n)===params[i];
  const ret=fn.body.statements[0];
  if(!ts.isReturnStatement(ret)||!ret.expression||!ts.isConditionalExpression(ret.expression))return null;
  const cond=ret.expression;
  if(!ref(cond.whenTrue,0)||!ref(cond.whenFalse,1))return null;
  const conjunction=n=>ts.isBinaryExpression(n)&&n.operatorToken.kind===ts.SyntaxKind.AmpersandAmpersandToken?
    [...conjunction(n.left),...conjunction(n.right)]:[n];
  const checks=conjunction(cond.condition);
  if(checks.length!==4)return null;
  const memberCall=(n,name,optional)=>ts.isCallExpression(n)&&!n.questionDotToken&&n.arguments.length===1&&
    ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text===name&&Boolean(n.expression.questionDotToken)===optional;
  const not=n=>ts.isPrefixUnaryExpression(n)&&n.operator===ts.SyntaxKind.ExclamationToken?n.operand:null;
  const literalCheck=(n,name,optional,lit)=>n&&memberCall(n,name,optional)&&ref(n.expression.expression,0)&&
    ts.isStringLiteral(n.arguments[0])&&n.arguments[0].text===lit;
  if(!literalCheck(checks[0],'startsWith',true,'/')||
    !literalCheck(not(checks[1]),'startsWith',false,'//')||
    !literalCheck(not(checks[2]),'includes',false,'\\'))return null;
  const regex=not(checks[3]);
  if(!regex||!memberCall(regex,'test',false)||!ts.isRegularExpressionLiteral(regex.expression.expression)||
    regex.expression.expression.text!==String.raw`/[\u0000-\u001f\u007f]/`||!ref(regex.arguments[0],0))return null;
  return {operation:fn.name.text,definitionLine:lineAt(ast,fn),
    parameterLines:fn.parameters.map(p=>lineAt(ast,p)),
    checkLines:checks.map(n=>lineAt(ast,n)),resultLines:[lineAt(ast,cond.whenTrue),lineAt(ast,cond.whenFalse)]};
}

export function isKnownNonFetchPathKind(row) {
  if(row?.kind==='local-path-redaction-variant'||row?.localPathRedactionEvidence!==undefined)return validTelemetryRedactionEvidence(row);
  if(row?.kind==='local-path-transform-variant'||row?.localPathTransformEvidence!==undefined)return validLocalPathTransformEvidence(row);
  return (row.kind==='framework-path-variant'&&((row.reason==='next-navigation-path'&&['redirect','permanentRedirect'].includes(row.declaredOperation))||
    (row.reason==='next-cache-invalidation'&&row.declaredOperation==='revalidatePath')))||
    (row.kind==='builtin-file-path-variant'&&row.reason==='node-fs-file-path'&&row.declaredModule==='node:fs'&&NODE_FS_PATH_OPERATIONS.has(row.declaredOperation));
}
function knownNonFetchPathImport(rec,call,parseDiagnostics) {
  if(parseDiagnostics!==0||call.questionDotToken||rec?.kind!=='import'||rec.reassigned||
    !ts.isImportSpecifier(rec.declNode)||rec.declNode.isTypeOnly||rec.declNode.parent.parent.isTypeOnly)return null;
  if(rec.spec==='next/navigation'&&['redirect','permanentRedirect'].includes(rec.importedName))
    return {reason:'next-navigation-path',operation:rec.importedName,importLine:rec.line};
  if(rec.spec==='next/cache'&&rec.importedName==='revalidatePath')
    return {reason:'next-cache-invalidation',operation:rec.importedName,importLine:rec.line};
  if(rec.spec==='node:fs'&&NODE_FS_PATH_OPERATIONS.has(rec.importedName))
    return {kind:'builtin-file-path-variant',reason:'node-fs-file-path',module:'node:fs',operation:rec.importedName,importLine:rec.line};
  return null;
}
function explicitWrapperPathVariant(v) {
  return !v.isExternal&&typeof v.staticPath==='string'&&v.staticPath.startsWith('/')&&
    (v.usedEnvBase===true||(typeof v.raw==='string'&&v.raw.startsWith('/')&&!v.raw.startsWith('//')));
}

function extractDirectSupabaseRestRpc(call, ast, binder) {
  const expr=call.expression;
  if (!ts.isIdentifier(expr)||expr.text!=='fetch'||binder.resolveRef(expr)||call.questionDotToken||call.arguments.length!==2) return null;
  const url=unwrapTypeExpr(call.arguments[0]),init=unwrapTypeExpr(call.arguments[1]);
  if(!url||!ts.isTemplateExpression(url)||url.head.text!==''||url.templateSpans.length!==1||
      !init||!ts.isObjectLiteralExpression(init))return null;
  const span=url.templateSpans[0],base=unwrapTypeExpr(span.expression);
  const target=/^\/rest\/v1\/rpc\/([a-z_][a-z0-9_]*)$/.exec(span.literal.text);
  if(!target||!base||!ts.isIdentifier(base))return null;
  const rec=binder.resolveRef(base);
  if(rec?.kind!=='const'||rec.reassigned||!rec.initExpr)return null;
  const envOrigin=node=>{
    const cur=unwrapTypeExpr(node);
    if(!cur||!ts.isPropertyAccessExpression(cur)||cur.questionDotToken||
        !['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_URL'].includes(cur.name.text))return false;
    const env=cur.expression;
    return ts.isPropertyAccessExpression(env)&&!env.questionDotToken&&env.name.text==='env'&&
      ts.isIdentifier(env.expression)&&env.expression.text==='process'&&!binder.resolveRef(env.expression);
  };
  const origin=unwrapTypeExpr(rec.initExpr);
  if(!envOrigin(origin)&&!(origin&&ts.isBinaryExpression(origin)&&origin.operatorToken.kind===ts.SyntaxKind.QuestionQuestionToken&&
      envOrigin(origin.left)&&envOrigin(origin.right)))return null;
  // Reject duplicate, spread, computed and non-plain properties rather than guessing effective options.
  const plainProperties=obj=>{
    if(!obj||!ts.isObjectLiteralExpression(obj))return null;
    const result=new Map();
    for(const prop of obj.properties){
      if(!ts.isPropertyAssignment(prop)||!(ts.isIdentifier(prop.name)||ts.isStringLiteral(prop.name))||
          prop.name.text==='__proto__'||result.has(prop.name.text))return null;
      result.set(prop.name.text,prop.initializer);
    }
    return result;
  };
  const props=plainProperties(init);
  if(!props)return null;
  const method=unwrapTypeExpr(props.get('method')),body=unwrapTypeExpr(props.get('body'));
  if(!method||!ts.isStringLiteral(method)||method.text!=='POST'||!body||!ts.isCallExpression(body)||body.questionDotToken||
      body.arguments.length!==1)return null;
  const serializer=body.expression;
  if(!ts.isPropertyAccessExpression(serializer)||serializer.questionDotToken||serializer.name.text!=='stringify'||
      !ts.isIdentifier(serializer.expression)||serializer.expression.text!=='JSON'||binder.resolveRef(serializer.expression))return null;
  const named=plainProperties(unwrapTypeExpr(body.arguments[0]));
  if(!named||[...named.keys()].some(k=>!/^[a-z_][a-z0-9_]*$/.test(k)))return null;
  return {name:target[1],namedArguments:[...named.keys()].sort(),sourceEvidence:[
    {role:'supabase-origin',line:lineAt(ast,rec.initExpr)},
    {role:'rpc-method',line:lineAt(ast,method)},
    {role:'rpc-named-arguments',line:lineAt(ast,body)},
  ]};
}

// Narrow proof of this exported dispatcher, not a general dynamic URL resolver.
function extractTelemetryDispatch(ast,binder) {
  const functions=name=>ast.statements.filter(st=>ts.isFunctionDeclaration(st)&&st.name?.text===name);
  const hits=functions('callTelemetryRpc'),envHits=functions('env');
  if(hits.length!==1||envHits.length!==1)return null;
  const fn=hits[0],env=envHits[0];
  if(!hasExportModifier(fn)||binder.getDecl(fn)?.reassigned||!fn.body||fn.parameters.length!==2||!ts.isIdentifier(fn.parameters[0].name)||
      !env.body||env.parameters.length!==0||env.body.statements.length!==3)return null;
  const directDecl=st=>ts.isVariableStatement(st)&&(st.declarationList.flags&ts.NodeFlags.Const)&&st.declarationList.declarations.length===1
    ? st.declarationList.declarations[0]:null;
  const declarations=fn.body.statements.map(directDecl).filter(Boolean);
  const fetchHits=declarations.flatMap(decl=>{
    const init=unwrapTypeExpr(decl.initializer);
    if(!init||!ts.isAwaitExpression(init))return [];
    const call=unwrapTypeExpr(init.expression);
    return call&&ts.isCallExpression(call)&&ts.isIdentifier(call.expression)&&call.expression.text==='fetch'&&!binder.resolveRef(call.expression)?[call]:[];
  });
  if(fetchHits.length!==1)return null;
  const call=fetchHits[0];
  if(call.questionDotToken||call.arguments.length!==2)return null;
  const url=unwrapTypeExpr(call.arguments[0]),init=unwrapTypeExpr(call.arguments[1]);
  if(!url||!ts.isTemplateExpression(url)||url.head.text!==''||url.templateSpans.length!==2||!init||!ts.isObjectLiteralExpression(init))return null;
  const [first,second]=url.templateSpans,base=unwrapTypeExpr(first.expression),lookup=unwrapTypeExpr(second.expression);
  if(first.literal.text!=='/rest/v1/rpc/'||second.literal.text!==''||!base||!ts.isIdentifier(base)||
      !lookup||!ts.isElementAccessExpression(lookup)||lookup.questionDotToken||!ts.isIdentifier(lookup.expression)||!ts.isIdentifier(lookup.argumentExpression))return null;
  const keyRec=binder.resolveRef(lookup.argumentExpression),mapRec=binder.resolveRef(lookup.expression),baseRec=binder.resolveRef(base);
  if(keyRec?.kind!=='param'||keyRec.fnNode!==fn||keyRec.paramIndex!==0||keyRec.reassigned||
      mapRec?.kind!=='const'||mapRec.reassigned||mapRec.propMutated||mapRec.urlMutated||!mapRec.initExpr||
      baseRec?.kind!=='const-destructured'||baseRec.propKey!=='url'||baseRec.reassigned||!baseRec.sourceInit)return null;
  const map=unwrapTypeExpr(mapRec.initExpr);
  if(!map||!ts.isObjectLiteralExpression(map)||mapRec.declNode.parent.parent.parent!==ast)return null;
  // Do not infer a dispatch table if it can escape or is used for any other runtime purpose.
  let extraMapUse=false;
  const browse=node=>{
    if(ts.isIdentifier(node)&&binder.resolveRef(node)===mapRec&&node!==lookup.expression&&
        !(ts.isTypeQueryNode(node.parent)&&node.parent.exprName===node))extraMapUse=true;
    ts.forEachChild(node,browse);
  };
  browse(ast);
  if(extraMapUse)return null;
  const values=[],seen=new Set(),names=new Set();
  for(const prop of map.properties){
    if(!ts.isPropertyAssignment(prop)||!(ts.isIdentifier(prop.name)||ts.isStringLiteral(prop.name))||
        !ts.isStringLiteral(prop.initializer)||!/^[a-z_][a-z0-9_]*$/.test(prop.name.text)||
        !/^[a-z_][a-z0-9_]*$/.test(prop.initializer.text)||prop.name.text==='__proto__'||seen.has(prop.name.text)||names.has(prop.initializer.text))return null;
    seen.add(prop.name.text);names.add(prop.initializer.text);
    values.push({key:prop.name.text,name:prop.initializer.text,line:lineAt(ast,prop)});
  }
  if(!values.length)return null;
  const pattern=baseRec.declNode.name;
  if(!ts.isObjectBindingPattern(pattern)||pattern.elements.length!==2||pattern.elements.some(e=>!ts.isBindingElement(e)||e.dotDotDotToken||e.initializer||
      e.propertyName||!ts.isIdentifier(e.name))||!pattern.elements.some(e=>e.name.text==='url')||!pattern.elements.some(e=>e.name.text==='key'))return null;
  const envCall=unwrapTypeExpr(baseRec.sourceInit);
  if(!envCall||!ts.isCallExpression(envCall)||envCall.arguments.length!==0||envCall.questionDotToken||!ts.isIdentifier(envCall.expression))return null;
  const envRec=binder.resolveRef(envCall.expression);
  if(envRec?.kind!=='fn'||envRec.fnNode!==env||envRec.reassigned)return null;
  const [urlStmt,keyStmt,ret]=env.body.statements,originDecl=directDecl(urlStmt),keyDecl=directDecl(keyStmt);
  if(!originDecl||!keyDecl||!ts.isIdentifier(originDecl.name)||!ts.isIdentifier(keyDecl.name)||
      !ts.isReturnStatement(ret)||!ret.expression||!ts.isObjectLiteralExpression(ret.expression)||ret.expression.properties.length!==2)return null;
  if(ret.expression.properties.some(p=>!ts.isShorthandPropertyAssignment(p)||p.objectAssignmentInitializer))return null;
  const shorthand=ret.expression.properties.find(p=>p.name.text==='url'),keyShort=ret.expression.properties.find(p=>p.name.text==='key');
  if(!shorthand||!keyShort||binder.resolveRef(shorthand.name)?.declNode!==originDecl||binder.resolveRef(shorthand.name)?.reassigned||
      binder.resolveRef(keyShort.name)?.declNode!==keyDecl||binder.resolveRef(keyShort.name)?.reassigned)return null;
  const origin=unwrapTypeExpr(originDecl.initializer);
  const envOrigin=node=>{
    const cur=unwrapTypeExpr(node);
    if(!cur||!ts.isPropertyAccessExpression(cur)||cur.questionDotToken||!['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_URL'].includes(cur.name.text))return false;
    const e=cur.expression;
    return ts.isPropertyAccessExpression(e)&&!e.questionDotToken&&e.name.text==='env'&&ts.isIdentifier(e.expression)&&e.expression.text==='process'&&!binder.resolveRef(e.expression);
  };
  if(!envOrigin(origin)&&!(origin&&ts.isBinaryExpression(origin)&&origin.operatorToken.kind===ts.SyntaxKind.QuestionQuestionToken&&envOrigin(origin.left)&&envOrigin(origin.right)))return null;
  const props=new Map();
  for(const prop of init.properties){
    if(!ts.isPropertyAssignment(prop)||!(ts.isIdentifier(prop.name)||ts.isStringLiteral(prop.name))||prop.name.text==='__proto__'||props.has(prop.name.text))return null;
    props.set(prop.name.text,prop.initializer);
  }
  const method=unwrapTypeExpr(props.get('method'));
  if(!method||!ts.isStringLiteral(method)||method.text!=='POST')return null;
  return {entries:values,evidence:[{role:'supabase-origin',line:lineAt(ast,originDecl)},
    {role:'rpc-dispatch-export',line:lineAt(ast,fn)},{role:'rpc-dispatch-fetch',line:lineAt(ast,call)},
    {role:'rpc-method',line:lineAt(ast,method)}]};
}

// The existence of a static rejection branch is a witness, not a proof of
// authentication dominance, actual credentials, policy enforcement or runtime security.
const ACCESS_GUARD_PROVIDERS=Object.freeze({
  'lib/auth-context.ts':{getAuthenticatedContext:'session-context',getAuthenticatedOrReviewContext:'session-or-review-context'},
  'lib/mobile-transport-auth.ts':{authorizeMobileStop:'mobile-stop-token'},
  'lib/mobile-trip-access.ts':{mobileTripAccessForToken:'mobile-trip-token'},
  'lib/cmr-access.ts':{documentForAccessKey:'cmr-access-key',documentForViewSession:'cmr-view-session'},
  'lib/dock-portal.ts':{resolveDockPortal:'dock-portal-token'},
  'lib/supabase/server.ts':{getAuthenticatedUser:'session-user'}
});
function extractAccessGuardWitnesses(filePath,ast,binder,topLevelFns,handlers,tsPathsSet){
  if(!/^app\/(?:.*\/)?route\.(?:ts|tsx|js|mjs)$/.test(filePath))return [];
  const valueNamedImport=r=>r?.kind==='import'&&!r.reassigned&&ts.isImportSpecifier(r.declNode)&&!r.declNode.isTypeOnly&&!r.declNode.parent.parent.isTypeOnly;
  const providerFor=call=>{
    if(!call||!ts.isCallExpression(call)||call.questionDotToken||!ts.isIdentifier(call.expression))return null;
    const r=binder.resolveRef(call.expression);
    if(!valueNamedImport(r))return null;
    const path=resolveLocal(filePath,r.spec,tsPathsSet);
    const allowed=ACCESS_GUARD_PROVIDERS[path],category=allowed&&Object.hasOwn(allowed,r.importedName)?allowed[r.importedName]:null;
    return category?{providerPath:path,providerName:r.importedName,category,importLine:r.line}:null;
  };
  const denialFor=then=>{
    const ret=ts.isBlock(then)&&then.statements.length===1?then.statements[0]:then;
    if(!ts.isReturnStatement(ret)||!ret.expression)return null;
    const call=unwrapTypeExpr(ret.expression);
    if(!ts.isCallExpression(call)||call.questionDotToken||!ts.isPropertyAccessExpression(call.expression)||call.expression.questionDotToken||
      call.expression.name.text!=='json'||!ts.isIdentifier(call.expression.expression)||call.arguments.length!==2)return null;
    const recv=call.expression.expression,r=binder.resolveRef(recv);
    if(!(recv.text==='Response'&&!r)&&!(valueNamedImport(r)&&r.spec==='next/server'&&r.importedName==='NextResponse'))return null;
    const init=unwrapTypeExpr(call.arguments[1]);
    if(!ts.isObjectLiteralExpression(init)||init.properties.some(p=>!ts.isPropertyAssignment(p)||!(ts.isIdentifier(p.name)||ts.isStringLiteral(p.name))))return null;
    const status=init.properties.filter(p=>p.name.text==='status');
    if(status.length!==1||!ts.isNumericLiteral(status[0].initializer)||!['401','403'].includes(status[0].initializer.text))return null;
    return {denialLine:lineAt(ast,ret),denialStatus:Number(status[0].initializer.text)};
  };
  const byFn=new Map();
  for(const item of topLevelFns){
    const fn=item.fnNode,rows=[];
    if(!fn.body||!ts.isBlock(fn.body)){byFn.set(fn,rows);continue;}
    const walk=n=>{
      if(n!==fn.body&&ts.isFunctionLike(n))return;
      if(ts.isIfStatement(n)&&ts.isBlock(n.parent)){
        const cond=unwrapTypeExpr(n.expression);
        if(ts.isPrefixUnaryExpression(cond)&&cond.operator===ts.SyntaxKind.ExclamationToken){
          const ident=unwrapTypeExpr(cond.operand),rec=ts.isIdentifier(ident)?binder.resolveRef(ident):null;
          const decl=rec?.kind==='const'&&!rec.reassigned?rec.declNode:null;
          if(decl&&ts.isVariableDeclaration(decl)&&decl.parent.parent.parent===n.parent&&decl.getStart(ast)<n.getStart(ast)&&decl.initializer){
            const init=unwrapTypeExpr(decl.initializer);
            const provider=ts.isAwaitExpression(init)?providerFor(unwrapTypeExpr(init.expression)):null;
            const denial=denialFor(n.thenStatement);
            if(provider&&denial)rows.push({...provider,...denial,bindingLine:lineAt(ast,decl),callLine:lineAt(ast,init.expression),
              guardLine:lineAt(ast,n),region:n.parent===fn.body?'top-level-block':'nested-block'});
          }
        }
      }
      ts.forEachChild(n,walk);
    };
    walk(fn.body);byFn.set(fn,rows);
  }
  const out=[];
  for(const h of handlers){
    const items=topLevelFns.filter(f=>f.isExp&&f.name===h.localName);
    if(items.length!==1)continue;
    const item=items[0],fn=item.fnNode;
    for(const w of byFn.get(fn)||[])out.push({...w,method:h.method,handlerLine:h.line,via:'direct-guard'});
    if(!fn.body||!ts.isBlock(fn.body)||fn.body.statements.length!==1||!ts.isReturnStatement(fn.body.statements[0])||!fn.body.statements[0].expression)continue;
    let call=unwrapTypeExpr(fn.body.statements[0].expression);if(ts.isAwaitExpression(call))call=unwrapTypeExpr(call.expression);
    if(!ts.isCallExpression(call)||call.questionDotToken||!ts.isIdentifier(call.expression))continue;
    const r=binder.resolveRef(call.expression);
    if(!r||r.reassigned)continue;
    const dest=r.kind==='fn'?r.fnNode:r.kind==='const'?unwrapTypeExpr(r.initExpr):null;
    const targets=topLevelFns.filter(f=>f.fnNode===dest);
    if(targets.length!==1||dest===fn)continue;
    for(const w of byFn.get(dest)||[])out.push({...w,method:h.method,handlerLine:h.line,via:'direct-local-delegate',
      delegateCallLine:lineAt(ast,call),delegateDefinitionLine:targets[0].line});
  }
  return out;
}

function extractTsFileFacts(filePath, source, tsPathsSet) {
  const ast = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  const binder = buildLexicalBinder(ast);
  const graphInfo = analyze(filePath, source, tsPathsSet);

  let isUseServer = false;
  if (ast.statements.length > 0 && ts.isExpressionStatement(ast.statements[0])) {
    const first = ast.statements[0].expression;
    if (ts.isStringLiteral(first) && first.text === 'use server') isUseServer = true;
  }

  const importedSymbols = [];
  const resolvedImports = [];
  const exportedConstStrings = new Map();
  const constBindings = new Map();
  const constHelperReturns = new Map();
  const urlBuilders = [];
  const handlersExported = [];
  const serverActions = [];
  const wrappers = [];
  const fetchCalls = [];
  const wrapperCalls = [];
  const externalContracts = [];
  const dataOps = [];
  const rpcSqlCallerFacts=[];
  const columnObservations=[],columnParameterCandidates=[],columnParameterCalls=[],columnObjectProviders=[],finiteTableOps=[];
  const bucketImports = [];
  const telemetryRpcCalls = [];
  const actionUses = [];
  const navEvents = [];
  const browserGets = [];
  const readFileLiterals = [];
  const activeLiterals = [];
  const cssImports = [];
  const negativeCandidates = [];
  const proxyLists = new Map();
  const proxyRedirects = [];
  const nextRedirects = [];

  const functionScopes = new Map();
  const topLevelFuncNodeMap = new Map();
  const localBindingLines = new Map();
  const topLevelFns = [];
  const testReaderFnDecls = new Set();
  const stringPassThroughLocals = new Map();
  const stringPassThroughExports = {};
  const emailEmitterExports = {};

  // Static columns from directly bound admin-client query chains only; no query values are retained.
  const columnChainMethods=new Set(['select','insert','update','upsert','delete','eq','neq','gt','gte','lt','lte','in','is','not','like','ilike','order','limit','range','single','maybeSingle','returns','throwOnError','filter','match','contains','containedBy','overlaps']);
  const columnIdentifier=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]*$/.test(s);
  function literalColumnValue(n){
    if(n&&(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n)))return {text:n.text,line:lineAt(ast,n)};
    if(n&&ts.isIdentifier(n)){
      const r=binder.resolveRef(n),v=r?.kind==='const'&&!r.reassigned&&!r.propMutated?r.initExpr:null;
      if(v&&(ts.isStringLiteral(v)||ts.isNoSubstitutionTemplateLiteral(v)))return {text:v.text,line:lineAt(ast,v)};
    }
    return null;
  }
  function directClientOrigin(recv){
    if(!ts.isIdentifier(recv))return null;
    const client=binder.resolveRef(recv),raw=client?.kind==='const'&&!client.reassigned&&!client.propMutated&&!client.storageMutated?client.initExpr:null;
    const awaited=raw&&ts.isAwaitExpression(raw),init=awaited?raw.expression:raw;
    const factory=init&&ts.isCallExpression(init)&&init.arguments.length===0&&ts.isIdentifier(init.expression)?binder.resolveRef(init.expression):null;
    if(factory?.kind!=='import'||factory.reassigned||!ts.isImportSpecifier(factory.declNode)||factory.declNode.isTypeOnly||factory.declNode.parent.parent.isTypeOnly)return null;
    const spec=factory.spec;
    if(typeof spec!=='string'||!(spec.startsWith('@/')||spec.startsWith('./')||spec.startsWith('../')))return null;
    if(spec.startsWith('@/')&&filePath.startsWith('mobile-driver/'))return null;
    const base=posix.normalize(spec.startsWith('@/')?spec.slice(2):posix.join(posix.dirname(filePath),spec));
    const stem=base.replace(/\.(ts|js|mjs)$/,'');
    if(!['lib/supabase-admin','lib/supabase/server'].includes(stem))return null;
    const matching=[...new Set([base,stem,...['.ts','.tsx','.js','.mjs'].map(e=>stem+e),...['.ts','.tsx','.js','.mjs'].map(e=>stem+'/index'+e)])].filter(p=>tsPathsSet.has(p));
    if(matching.length!==1)return null;
    const path=matching[0],clientKind=path==='lib/supabase-admin.ts'&&factory.importedName==='createSupabaseAdmin'&&!awaited?'admin':
      path==='lib/supabase/server.ts'&&factory.importedName==='createServerSupabaseClient'&&awaited?'ssr':null;
    if(!clientKind)return null;
    return {clientKind,factoryPath:path,clientBindingLine:client.line,factoryImportLine:factory.line};
  }
  function collectRpcSqlCaller(node,owner){
    if(graphInfo.parseDiagnostics!==0||!/^app\/api\/.+\/route\.ts$/.test(filePath)||filePath.includes('/demo/')||
      node.questionDotToken||!ts.isPropertyAccessExpression(node.expression)||node.expression.questionDotToken||
      node.expression.name.text!=='rpc'||node.arguments.length!==2)return;
    const origin=directClientOrigin(node.expression.expression);
    if(origin?.clientKind!=='admin')return;
    const [name,params]=node.arguments;
    if(!(ts.isStringLiteral(name)||ts.isNoSubstitutionTemplateLiteral(name))||!columnIdentifier(name.text)||
      !ts.isObjectLiteralExpression(params))return;
    const namedKeys=literalMutationColumns(params);
    if(!namedKeys)return;
    rpcSqlCallerFacts.push({...origin,rpc:name.text,namedKeys,owner,line:lineAt(ast,node.expression.name)});
  }
  function topLevelNamedFunction(node){
    if(!node||!ts.isFunctionDeclaration(node)||node.parent!==ast||!node.body||!node.name)return null;
    const matches=ast.statements.filter(s=>ts.isFunctionDeclaration(s)&&s.name?.text===node.name.text);
    return matches.length===1?{name:node.name.text,line:lineAt(ast,node),exported:hasExportModifier(node)}:null;
  }
  function parameterOrigin(recv){
    if(!ts.isIdentifier(recv))return null;
    const r=binder.resolveRef(recv);
    let p=r,propertyKey=null,destructureLine=null;
    if(r?.kind==='const-destructured'&&!r.reassigned&&!r.propMutated&&!r.storageMutated&&r.propKey==='db'&&r.sourceInit&&ts.isIdentifier(r.sourceInit)&&
      ts.isObjectBindingPattern(r.declNode.name)&&r.declNode.name.elements.every(e=>ts.isIdentifier(e.name)&&!e.dotDotDotToken&&!e.initializer)){
      p=binder.resolveRef(r.sourceInit);propertyKey='db';destructureLine=r.line;
    }
    const fn=p?.kind==='param'&&!p.reassigned&&!p.propMutated&&!p.storageMutated?topLevelNamedFunction(p.fnNode):null;
    if(!fn||!Number.isSafeInteger(p.paramIndex)||p.paramIndex<0)return null;
    return {parameter:{functionName:fn.name,functionLine:fn.line,exported:fn.exported,index:p.paramIndex,line:p.line,
      ...(propertyKey?{propertyKey,destructureLine}:{})}};
  }
  function columnCallTarget(node){
    if(!ts.isIdentifier(node.expression))return null;
    const rec=binder.resolveRef(node.expression);
    if(rec?.reassigned)return null;
    if(rec?.kind==='fn'){
      const fn=topLevelNamedFunction(rec.fnNode);
      return fn?{targetPath:filePath,targetName:fn.name,localFunctionLine:fn.line}:null;
    }
    if(rec?.kind!=='import'||!ts.isImportSpecifier(rec.declNode)||rec.declNode.isTypeOnly||rec.declNode.parent.parent.isTypeOnly)return null;
    const spec=rec.spec;if(typeof spec!=='string'||!(spec.startsWith('@/')||spec.startsWith('./')||spec.startsWith('../')))return null;
    if(spec.startsWith('@/')&&filePath.startsWith('mobile-driver/'))return null;
    const base=posix.normalize(spec.startsWith('@/')?spec.slice(2):posix.join(posix.dirname(filePath),spec)),stem=base.replace(/\.(ts|tsx|js|mjs)$/,'');
    if(stem.startsWith('../')||stem.startsWith('/'))return null;
    const matching=[...new Set([base,stem,...['.ts','.tsx','.js','.mjs'].map(e=>stem+e),...['.ts','.tsx','.js','.mjs'].map(e=>stem+'/index'+e)])].filter(p=>tsPathsSet.has(p));
    if(matching.length!==1)return null;
    return {targetPath:matching[0],targetName:rec.importedName,calleeImportLine:rec.line};
  }
  // Explicit factory-bearing object result: every non-null return must be the same fresh literal object.
  function collectColumnObjectProviders(){
    if(graphInfo.parseDiagnostics!==0||filePath.startsWith('tests/')||filePath.startsWith('scripts/'))return;
    for(const node of ast.statements){
      const fn=topLevelNamedFunction(node);if(!fn)continue;
      const returns=[];
      const visit=n=>{if(n!==node.body&&(ts.isFunctionDeclaration(n)||ts.isFunctionExpression(n)||ts.isArrowFunction(n)||ts.isMethodDeclaration(n)))return;
        if(ts.isReturnStatement(n))returns.push(n);ts.forEachChild(n,visit);};
      visit(node.body);
      const objects=[];
      let unsupported=false;
      for(const ret of returns){
        let e=ret.expression;if(!e){unsupported=true;break;}
        if(e.kind===ts.SyntaxKind.NullKeyword)continue;
        if(ts.isConditionalExpression(e)){
          if(e.whenTrue.kind===ts.SyntaxKind.NullKeyword)e=e.whenFalse;
          else if(e.whenFalse.kind===ts.SyntaxKind.NullKeyword)e=e.whenTrue;
          else{unsupported=true;break;}
        }
        if(!ts.isObjectLiteralExpression(e)){unsupported=true;break;}
        objects.push({e,line:lineAt(ast,ret)});
      }
      if(unsupported||objects.length!==1)continue;
      const {e,line}=objects[0];
      if(e.properties.some(p=>!ts.isShorthandPropertyAssignment(p)&&!ts.isPropertyAssignment(p)))continue;
      const keys=e.properties.map(p=>ts.isIdentifier(p.name)||ts.isStringLiteral(p.name)?p.name.text:null);
      if(keys.some(k=>!k)||new Set(keys).size!==keys.length)continue;
      const idx=keys.indexOf('db');if(idx<0)continue;
      const prop=e.properties[idx];
      const origin=directClientOrigin(ts.isShorthandPropertyAssignment(prop)?prop.name:prop.initializer);
      if(!origin)continue;
      columnObjectProviders.push({...origin,functionName:fn.name,functionLine:fn.line,exported:fn.exported,propertyKey:'db',returnLine:line});
    }
  }
  function objectProviderOrigin(arg){
    if(!ts.isIdentifier(arg))return null;
    const r=binder.resolveRef(arg);let init=r?.kind==='const'&&!r.reassigned&&!r.propMutated&&!r.storageMutated?r.initExpr:null;
    if(!init)return null;
    if(ts.isConditionalExpression(init)){
      if(init.whenTrue.kind===ts.SyntaxKind.NullKeyword)init=init.whenFalse;
      else if(init.whenFalse.kind===ts.SyntaxKind.NullKeyword)init=init.whenTrue;
      else return null;
    }
    if(!ts.isAwaitExpression(init)||!ts.isCallExpression(init.expression))return null;
    const call=init.expression,target=columnCallTarget(call);if(!target)return null;
    return {providerPath:target.targetPath,providerName:target.targetName,providerLocalFunctionLine:target.localFunctionLine,
      providerImportLine:target.calleeImportLine,providerCallLine:lineAt(ast,call.expression),objectBindingLine:r.line};
  }
  function collectColumnParameterCalls(node){
    if(graphInfo.parseDiagnostics!==0||filePath.startsWith('tests/')||filePath.startsWith('scripts/'))return;
    if(node.questionDotToken)return;
    const target=columnCallTarget(node);if(!target)return;
    for(const [argumentIndex,arg] of [...node.arguments].entries()){
      const origin=directClientOrigin(arg),forwarded=origin?null:parameterOrigin(arg);
      if(origin)columnParameterCalls.push({...target,...origin,argumentIndex,line:lineAt(ast,node.expression)});
      else if(forwarded&&!forwarded.parameter.propertyKey)columnParameterCalls.push({...target,sourceParameter:forwarded.parameter,argumentIndex,line:lineAt(ast,node.expression)});
      else {
        const objectProvider=objectProviderOrigin(arg);
        if(objectProvider)columnParameterCalls.push({...target,objectProvider,argumentIndex,line:lineAt(ast,node.expression)});
      }
    }
  }
  function directAdminRoot(call){
    let cur=call;
    for(let i=0;i<32&&ts.isCallExpression(cur)&&!cur.questionDotToken&&ts.isPropertyAccessExpression(cur.expression)&&!cur.expression.questionDotToken;i++){
      const method=cur.expression.name.text,recv=cur.expression.expression;
      if(method==='from'){
        if(cur.arguments.length!==1)return null;
        const table=literalColumnValue(cur.arguments[0]),origin=directClientOrigin(recv)??parameterOrigin(recv);
        if(!table||!columnIdentifier(table.text)||!origin)return null;
        return {table:table.text,fromLine:lineAt(ast,cur.arguments[0]),tableLiteralLine:table.line,...origin};
      }
      if(!columnChainMethods.has(method)||!ts.isCallExpression(recv))return null;
      cur=recv;
    }
    return null;
  }
  function literalMutationColumns(arg){
    const rows=arg&&ts.isArrayLiteralExpression(arg)?[...arg.elements]:[arg];
    if(!rows.length||rows.some(r=>!r||!ts.isObjectLiteralExpression(r)))return null;
    const sets=[];
    for(const row of rows){
      const names=[];
      for(const field of row.properties){
        if(!ts.isPropertyAssignment(field)&&!ts.isShorthandPropertyAssignment(field))return null;
        const name=ts.isIdentifier(field.name)||ts.isStringLiteral(field.name)?field.name.text:null;
        if(!columnIdentifier(name)||names.includes(name))return null;
        names.push(name);
      }
      if(!names.length)return null;
      sets.push(names.sort());
    }
    return sets.every(x=>JSON.stringify(x)===JSON.stringify(sets[0]))?sets[0]:null;
  }
  function extractColumnObservation(node,owner){
    if(graphInfo.parseDiagnostics!==0||filePath.startsWith('tests/')||filePath.startsWith('scripts/')||
      !ts.isPropertyAccessExpression(node.expression)||node.expression.questionDotToken||node.questionDotToken)return null;
    const method=node.expression.name.text,projection=method==='select',mutation=['insert','update','upsert'].includes(method),
      filter=['eq','neq','gt','gte','lt','lte','in','is','not','like','ilike','filter','contains','containedBy','overlaps'].includes(method);
    if(!projection&&!mutation&&!filter&&method!=='order')return null;
    const root=directAdminRoot(node);if(!root)return null;
    const literal=literalColumnValue(node.arguments[0]),value=literal?.text??null;
    let columns,reason;
    if(projection){
      if(value===null)reason='nonliteral-projection';
      else if(value.trim()==='*')reason='wildcard-projection';
      else{const names=value.split(',').map(x=>x.trim());if(names.every(columnIdentifier)&&new Set(names).size===names.length)columns=names;
        else reason='complex-projection';}
    }else if(mutation){columns=literalMutationColumns(node.arguments[0]);if(!columns)reason='nonliteral-or-ambiguous-mutation-shape';}
    else if(columnIdentifier(value))columns=[value];else reason='nonliteral-or-complex-column';
    return {...root,owner,line:lineAt(ast,node.expression.name),operation:method,status:columns?'literal-columns':'diagnostic-only',
      ...(columns?{columns,...(literal?{columnLiteralLine:literal.line}:{})}:{reason})};
  }

  // Finite literal tuple map: preserve the pairing of table, projection and order values from each row.
  // Exclusive array binding use rules out observed mutation, alias escape and dynamic enumeration.
  function collectLiteralColumnTupleMap(node,owner){
    if(graphInfo.parseDiagnostics!==0||filePath.startsWith('tests/')||filePath.startsWith('scripts/')||
      !ts.isPropertyAccessExpression(node.expression)||node.expression.name.text!=='map'||node.expression.questionDotToken||node.questionDotToken||
      !ts.isIdentifier(node.expression.expression)||node.arguments.length!==1)return;
    const receiver=node.expression.expression,rec=binder.resolveRef(receiver),init=rec?.kind==='const'&&!rec.reassigned&&!rec.propMutated?rec.initExpr:null;
    const cb=node.arguments[0];if(!init||!ts.isArrayLiteralExpression(init)||!init.elements.length||init.elements.length>100||
      !ts.isArrowFunction(cb)||cb.parameters.length!==1||ts.isBlock(cb.body)||!ts.isArrayBindingPattern(cb.parameters[0].name))return;
    let refs=0;const uses=n=>{if(ts.isIdentifier(n)&&binder.resolveRef(n)===rec)refs++;ts.forEachChild(n,uses);};uses(ast);
    if(refs!==1)return;
    const destruct=cb.parameters[0].name.elements;
    if(destruct.length!==3||destruct.some(e=>!ts.isBindingElement(e)||!ts.isIdentifier(e.name)||e.dotDotDotToken||e.initializer||e.propertyName))return;
    const names=destruct.map(e=>e.name.text);
    if(new Set(names).size!==3)return;
    const rows=[];
    for(const [tupleIndex,el] of [...init.elements].entries()){
      if(!ts.isArrayLiteralExpression(el)||el.elements.length!==3||el.elements.some(v=>!ts.isStringLiteral(v)))return;
      const [table,fields,order]=el.elements.map(v=>v.text);
      if(!columnIdentifier(table)||!columnIdentifier(order))return;
      rows.push({tupleIndex,table,fields,order,rowLine:lineAt(ast,el),tableLiteralLine:lineAt(ast,el.elements[0]),fieldLine:lineAt(ast,el.elements[1]),orderLine:lineAt(ast,el.elements[2])});
    }
    const chain=[];let cur=cb.body,origin=null,fromLine=null;
    const slot=(arg,i)=>ts.isIdentifier(arg)&&arg.text===names[i]&&binder.resolveRef(arg)?.fnNode===cb&&binder.resolveRef(arg)?.kind==='param-destructured';
    for(let i=0;i<20&&ts.isCallExpression(cur)&&!cur.questionDotToken&&ts.isPropertyAccessExpression(cur.expression)&&!cur.expression.questionDotToken;i++){
      const method=cur.expression.name.text,recv=cur.expression.expression;
      if(method==='from'){
        if(cur.arguments.length!==1||!slot(cur.arguments[0],0))return;
        origin=directClientOrigin(recv);fromLine=lineAt(ast,cur.arguments[0]);break;
      }
      if(!['select','order','eq','neq','gt','gte','lt','lte','in','is','like','ilike','limit','range','single','maybeSingle'].includes(method)||!ts.isCallExpression(recv))return;
      if(method==='select'){
        if(cur.arguments.length!==1||!slot(cur.arguments[0],1))return;chain.push({method,kind:'fields',line:lineAt(ast,cur.expression.name)});
      }else if(method==='order'){
        if(!cur.arguments.length||!slot(cur.arguments[0],2))return;chain.push({method,kind:'order',line:lineAt(ast,cur.expression.name)});
      }else if(!['limit','range','single','maybeSingle'].includes(method)){
        const col=literalColumnValue(cur.arguments[0]);if(!col||!columnIdentifier(col.text))return;
        chain.push({method,kind:'filter',line:lineAt(ast,cur.expression.name),column:col.text,literalLine:col.line});
      }
      cur=recv;
    }
    if(!origin||!chain.some(x=>x.kind==='fields'))return;
    for(const row of rows){
      for(const op of chain){
        let columns,reason,columnLiteralLine;
        if(op.kind==='fields'){
          columnLiteralLine=row.fieldLine;
          if(row.fields.trim()==='*')reason='wildcard-projection';
          else{const fields=row.fields.split(',').map(x=>x.trim());if(fields.every(columnIdentifier)&&new Set(fields).size===fields.length)columns=fields;else reason='complex-projection';}
        }else if(op.kind==='order'){columns=[row.order];columnLiteralLine=row.orderLine;}
        else{columns=[op.column];columnLiteralLine=op.literalLine;}
        columnObservations.push({...origin,origin:'literal-tuple-map',table:row.table,tableLiteralLine:row.tableLiteralLine,fromLine,line:op.line,
          owner:owner||'__module__',operation:op.method,status:columns?'literal-columns':'diagnostic-only',
          tupleEvidence:{mapLine:lineAt(ast,node.expression.name),definitionLine:rec.line,rowLine:row.rowLine,tupleIndex:row.tupleIndex},
          ...(columns?{columns,columnLiteralLine}:{reason})});
      }
    }
  }

  // Finite MAP over an exclusive immutable array of table names. The query
  // is a source-level table-use witness, not a row read or runtime assertion.
  function collectFiniteTableMap(node,owner){
    if(graphInfo.parseDiagnostics!==0||filePath.startsWith('tests/')||filePath.startsWith('scripts/')||
      !ts.isPropertyAccessExpression(node.expression)||node.expression.name.text!=='map'||node.expression.questionDotToken||node.questionDotToken||
      !ts.isIdentifier(node.expression.expression)||node.arguments.length!==1)return;
    const rec=binder.resolveRef(node.expression.expression),init=rec?.kind==='const'&&!rec.reassigned&&!rec.propMutated?unwrapTypeExpr(rec.initExpr):null;
    const cb=node.arguments[0];
    if(!init||!ts.isArrayLiteralExpression(init)||!init.elements.length||init.elements.length>100||
      init.elements.some(e=>!ts.isStringLiteral(e)||!columnIdentifier(e.text))||new Set(init.elements.map(e=>e.text)).size!==init.elements.length||
      !ts.isArrowFunction(cb)||cb.parameters.length!==1||!ts.isIdentifier(cb.parameters[0].name)||cb.parameters[0].initializer||cb.parameters[0].dotDotDotToken)return;
    const param=binder.getDecl(cb.parameters[0]);
    if(!param||param.reassigned||param.propMutated||param.urlMutated)return;
    let refs=0;const uses=n=>{if(ts.isIdentifier(n)&&binder.resolveRef(n)===rec)refs++;ts.forEachChild(n,uses);};uses(ast);
    if(refs!==1)return;
    const origins=[];
    const visit=n=>{
      if(n!==cb.body&&ts.isFunctionLike(n))return;
      if(ts.isCallExpression(n)&&!n.questionDotToken&&ts.isPropertyAccessExpression(n.expression)&&!n.expression.questionDotToken&&
        n.expression.name.text==='from'&&n.arguments.length===1&&ts.isIdentifier(n.arguments[0])&&binder.resolveRef(n.arguments[0])===param){
        const origin=directClientOrigin(n.expression.expression);
        if(origin)origins.push({...origin,fromLine:lineAt(ast,n.arguments[0])});
      }
      ts.forEachChild(n,visit);
    };
    visit(cb.body);
    for(const o of origins)for(const [index,el] of [...init.elements].entries())
      finiteTableOps.push({...o,table:el.text,owner:owner||'__module__',tableLiteralLine:lineAt(ast,el),
        definitionLine:rec.line,mapLine:lineAt(ast,node.expression.name),elementIndex:index,via:'finite-table-list'});
  }

  // A local immutable helper whose only lexical uses are explicit literal calls
  // can establish table-use witnesses for each call. Exclude module-level shared
  // helpers to avoid smearing a call across sibling HTTP handlers.
  function collectFiniteTableHelper(decl,owner){
    if(graphInfo.parseDiagnostics!==0||!owner||owner==='__module__'||filePath.startsWith('tests/')||filePath.startsWith('scripts/')||
      !ts.isIdentifier(decl.name)||!decl.initializer||!ts.isArrowFunction(decl.initializer)||
      !ts.isVariableDeclarationList(decl.parent)||!(decl.parent.flags&ts.NodeFlags.Const)||!ts.isBlock(decl.parent.parent.parent))return;
    const fn=decl.initializer,rec=binder.getDecl(decl);
    if(!rec||rec.reassigned||rec.propMutated||fn.parameters.length!==1||!ts.isIdentifier(fn.parameters[0].name)||
      fn.parameters[0].initializer||fn.parameters[0].dotDotDotToken||ts.isBlock(fn.body))return;
    const param=binder.getDecl(fn.parameters[0]);if(!param||param.reassigned||param.propMutated||param.urlMutated)return;
    const calls=[];
    let bad=false;
    const uses=n=>{
      if(ts.isIdentifier(n)&&binder.resolveRef(n)===rec){
        const call=n.parent;
        if(!ts.isCallExpression(call)||call.expression!==n||call.questionDotToken||call.arguments.length!==1||
          !ts.isStringLiteral(call.arguments[0])||!columnIdentifier(call.arguments[0].text))bad=true;
        else calls.push(call);
      }
      ts.forEachChild(n,uses);
    };
    uses(ast);
    if(bad||!calls.length||calls.length>100)return;
    const roots=[];
    const visit=n=>{
      if(n!==fn.body&&ts.isFunctionLike(n))return;
      if(ts.isCallExpression(n)&&!n.questionDotToken&&ts.isPropertyAccessExpression(n.expression)&&!n.expression.questionDotToken&&
        n.expression.name.text==='from'&&n.arguments.length===1&&ts.isIdentifier(n.arguments[0])&&binder.resolveRef(n.arguments[0])===param){
        const origin=directClientOrigin(n.expression.expression);
        if(origin)roots.push({...origin,fromLine:lineAt(ast,n.arguments[0])});
      }
      ts.forEachChild(n,visit);
    };
    visit(fn.body);
    for(const o of roots)for(const [index,call] of calls.entries())
      finiteTableOps.push({...o,table:call.arguments[0].text,owner,tableLiteralLine:lineAt(ast,call.arguments[0]),
        definitionLine:rec.line,mapLine:lineAt(ast,call),elementIndex:index,via:'finite-table-local-call'});
  }

  // Static bootstrap runner file references, separate from standard migration history and execution.
  function bootstrapRunnerRefs(){
    if(filePath!=='scripts/supabase/bootstrap-empty-db.mjs'||graphInfo.parseDiagnostics!==0)return [];
    const imported=(n,spec,name)=>{
      const r=n&&ts.isIdentifier(n)?binder.resolveRef(n):null;
      return r?.kind==='import'&&!r.reassigned&&r.spec===spec&&r.importedName===name&&ts.isImportSpecifier(r.declNode)&&!r.declNode.isTypeOnly&&!r.declNode.parent.parent.isTypeOnly;
    };
    const callOf=(n,spec,name,len)=>n&&ts.isCallExpression(n)&&!n.questionDotToken&&n.arguments.length===len&&imported(n.expression,spec,name);
    const decl=name=>{
      const all=ast.statements.flatMap(s=>ts.isVariableStatement(s)&&(s.declarationList.flags&ts.NodeFlags.Const)?[...s.declarationList.declarations]:[])
        .filter(d=>ts.isIdentifier(d.name)&&d.name.text===name);
      if(all.length!==1)return null;const r=binder.getDecl(all[0]);
      return r?.kind==='const'&&!r.reassigned&&!r.propMutated?r:null;
    };
    const same=(node,rec)=>rec&&ts.isIdentifier(node)&&binder.resolveRef(node)===rec;
    const str=(node,s)=>node&&ts.isStringLiteral(node)&&node.text===s;
    const here=decl('__dirname'),root=decl('REPO_ROOT'),boot=decl('BOOTSTRAP_DIR'),gitOnly=decl('GIT_ONLY_DIR');
    const d=here?.initExpr,url=callOf(d,'node:path','dirname',1)?d.arguments[0]:null,meta=callOf(url,'node:url','fileURLToPath',1)?url.arguments[0]:null;
    if(!meta||!ts.isPropertyAccessExpression(meta)||meta.name.text!=='url'||!ts.isMetaProperty(meta.expression)||meta.expression.keywordToken!==ts.SyntaxKind.ImportKeyword)return [];
    const pathBinding=(r,from,literal)=>callOf(r?.initExpr,'node:path','resolve',2)&&same(r.initExpr.arguments[0],from)&&str(r.initExpr.arguments[1],literal);
    if(!pathBinding(root,here,'../..')||!pathBinding(boot,root,'supabase/bootstrap')||!pathBinding(gitOnly,boot,'git-only-sql'))return [];
    const helpers=ast.statements.filter(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='runPsqlFile');
    if(helpers.length!==1||!helpers[0].body||helpers[0].parameters.length!==4||helpers[0].body.statements.length!==1)return [];
    const fn=helpers[0],st=fn.body.statements[0],exec=ts.isExpressionStatement(st)?st.expression:null;
    if(!callOf(exec,'node:child_process','execFileSync',3)||!ts.isArrayLiteralExpression(exec.arguments[1]))return [];
    const args=exec.arguments[1].elements,fp=args.findIndex(a=>str(a,'-f'));
    const ref=fp>=0&&args[fp+1]&&ts.isIdentifier(args[fp+1])?binder.resolveRef(args[fp+1]):null;
    if(ref?.kind!=='param'||ref.fnNode!==fn||ref.paramIndex!==2)return [];
    const output=[];
    const visit=n=>{
      if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)&&n.arguments.length===4){
        const r=binder.resolveRef(n.expression),file=n.arguments[2];
        if(r?.kind==='fn'&&r.fnNode===fn&&!r.reassigned&&callOf(file,'node:path','resolve',2)&&ts.isStringLiteral(file.arguments[1])){
          const name=file.arguments[1].text,dir=same(file.arguments[0],boot)?'supabase/bootstrap':same(file.arguments[0],gitOnly)?'supabase/bootstrap/git-only-sql':null;
          if(dir&&/^[a-zA-Z0-9_-]+\.sql$/.test(name)){
            const lines=[here.line,root.line,boot.line,...(dir.endsWith('git-only-sql')?[gitOnly.line]:[]),lineAt(ast,fn),lineAt(ast,n)];
            output.push({path:dir+'/'+name,line:lineAt(ast,n),evidenceLines:lines});
          }
        }
      }
      ts.forEachChild(n,visit);
    };visit(ast);
    return output;
  }

  function adminFactoryProof(){
    const kind=filePath==='lib/supabase-admin.ts'?'admin':filePath==='lib/supabase/server.ts'?'ssr':null;
    if(!kind||graphInfo.parseDiagnostics!==0)return null;
    const fns=ast.statements.filter(s=>ts.isFunctionDeclaration(s)&&s.name?.text===(kind==='admin'?'createSupabaseAdmin':'createServerSupabaseClient')&&hasExportModifier(s));
    if(fns.length!==1||!fns[0].body||fns[0].parameters.length!==0)return null;
    const returns=[];
    const visit=n=>{if(n!==fns[0].body&&(ts.isFunctionDeclaration(n)||ts.isFunctionExpression(n)||ts.isArrowFunction(n)||ts.isMethodDeclaration(n)))return;
      if(ts.isReturnStatement(n))returns.push(n);ts.forEachChild(n,visit);};
    visit(fns[0].body);
    if(returns.length!==1||returns[0]!==fns[0].body.statements.at(-1))return null;
    const call=returns[0].expression;
    if(!call||!ts.isCallExpression(call)||!ts.isIdentifier(call.expression)||call.arguments.length!==3)return null;
    const imp=binder.resolveRef(call.expression),opts=call.arguments[2];
    if(imp?.kind!=='import'||imp.reassigned||imp.spec!==(kind==='admin'?'@supabase/supabase-js':'@supabase/ssr')||imp.importedName!==(kind==='admin'?'createClient':'createServerClient')||
      !ts.isImportSpecifier(imp.declNode)||imp.declNode.isTypeOnly||imp.declNode.parent.parent.isTypeOnly||
      !ts.isObjectLiteralExpression(opts)||opts.properties.length!==1||!ts.isPropertyAssignment(opts.properties[0])||
      !(ts.isIdentifier(opts.properties[0].name)||ts.isStringLiteral(opts.properties[0].name))||opts.properties[0].name.text!==(kind==='admin'?'auth':'cookies'))return null;
    return {clientKind:kind,importLine:imp.line,returnLine:lineAt(ast,returns[0])};
  }

  function addResolvedImport(spec, line, localNames) {
    const targetPath = resolveLocal(filePath, spec, tsPathsSet);
    if (!targetPath) return;
    resolvedImports.push({ spec, targetPath, line, localNames });
  }

  function extractBuilderTemplateFromFn(fnNode) {
    if (!fnNode || !fnNode.body) return null;
    const bodyExpr = ts.isBlock(fnNode.body)
      ? fnNode.body.statements.find(st => ts.isReturnStatement(st))?.expression
      : fnNode.body;
    const cur = unwrapTypeExpr(bodyExpr);
    if (!cur || !ts.isTemplateExpression(cur)) return null;
    if (cur.head.text !== '' || cur.templateSpans.length === 0) return null;
    const sp0 = cur.templateSpans[0];
    const lit0 = sp0.literal.text;
    if (!lit0.startsWith('/')) return null;
    const pathHead = lit0.split(/[?#]/, 1)[0];
    const segs = pathHead.split('/').filter(Boolean);
    for (let idx = 1; idx < cur.templateSpans.length; idx++) {
      if (!cur.templateSpans.slice(0, idx).some(s => s.literal.text.includes('?') || s.literal.text.includes('#'))) {
        segs.push('${dyn}');
        const tail = cur.templateSpans[idx].literal.text.split(/[?#]/, 1)[0];
        for (const pSeg of tail.split('/').filter(Boolean)) segs.push(pSeg);
      }
    }
    const staticPath = normalizeUrlPatternSegments(segs);
    if (!staticPath.startsWith('/')) return null;
    return { segments: segs, staticPath, line: lineAt(ast, cur) };
  }

  const scopeRouteLookup = {
    get: name => constBindings.get(name),
    resolveIdent: identNode => {
      const rec = binder.resolveRef(identNode);
      if (!rec) return null;
      if (rec.kind !== 'const' || rec.reassigned || rec.urlMutated || !rec.initExpr) return null;
      if (isProcessEnvAccess(rec.initExpr)) return { kind: 'env-base', line: rec.line };
      const variants = extractRouteVariants(rec.initExpr, scopeRouteLookup, new Map(), ast, binder);
      if (variants.length > 0) {
        const chosen = variants.find(v => v.staticPath && v.staticPath.startsWith('/')) || variants[0];
        if (chosen && chosen.staticPath) {
          return { kind: 'route', route: chosen, variants, line: rec.line };
        }
      }
      return null;
    },
  };

  function fnReadsFileViaParam0(fnNode) {
    if (!fnNode?.body || !fnNode.parameters?.length) return false;
    let found = false;
    function walk(n) {
      if (found || (n !== fnNode && ts.isFunctionLike(n))) return;
      if (ts.isCallExpression(n) && n.arguments.length >= 1) {
        const cTxt = n.expression.getText(ast);
        if (cTxt === 'readFileSync' || cTxt.endsWith('.readFileSync')) {
          function checkParamUse(x) {
            if (found) return;
            if (ts.isIdentifier(x)) {
              const r = binder.resolveRef(x);
              if (r?.kind === 'param' && r.fnNode === fnNode && r.paramIndex === 0) found = true;
              return;
            }
            ts.forEachChild(x, checkParamUse);
          }
          checkParamUse(n.arguments[0]);
        }
      }
      ts.forEachChild(n, walk);
    }
    walk(fnNode.body);
    return found;
  }

  function extractProxyRedirectTarget(expr, visited = new Set()) {
    const cur = unwrapTypeExpr(expr);
    if (!cur) return null;
    if (
      ts.isNewExpression(cur) &&
      ts.isIdentifier(cur.expression) &&
      cur.expression.text === 'URL' &&
      cur.arguments?.length >= 1 &&
      (ts.isStringLiteral(cur.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(cur.arguments[0]))
    ) {
      const pStr = cur.arguments[0].text;
      if (pStr.startsWith('/') && !pStr.startsWith('//')) {
        const parts = parseStaticPathParts(pStr);
        return { path: parts.normalized, segments: parts.segments, defLine: lineAt(ast, cur) };
      }
      return null;
    }
    if (ts.isIdentifier(cur)) {
      const rec = binder.resolveRef(cur);
      if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
        const nv = new Set(visited);
        nv.add(rec);
        return extractProxyRedirectTarget(rec.initExpr, nv);
      }
      return null;
    }
    if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression)) {
      const rec = binder.resolveRef(cur.expression);
      const fnNode = rec?.kind === 'fn' ? rec.fnNode : (rec?.kind === 'const' && !rec.reassigned ? unwrapTypeExpr(rec.initExpr) : null);
      if (fnNode && (ts.isFunctionDeclaration(fnNode) || ts.isArrowFunction(fnNode) || ts.isFunctionExpression(fnNode)) && fnNode.body && !visited.has(fnNode)) {
        const nv = new Set(visited);
        nv.add(fnNode);
        const returns = [];
        function collectRets(n) {
          if (n !== fnNode && ts.isFunctionLike(n)) return;
          if (ts.isReturnStatement(n) && n.expression) returns.push(n.expression);
          ts.forEachChild(n, collectRets);
        }
        if (ts.isBlock(fnNode.body)) collectRets(fnNode.body);
        else returns.push(fnNode.body);
        if (returns.length === 1) return extractProxyRedirectTarget(returns[0], nv);
      }
    }
    return null;
  }

  function recordConstantDeclaration(decl, varLine, isConstVar) {
    if (!isConstVar || !ts.isIdentifier(decl.name) || !decl.initializer) return;
    const rec = binder.getDecl(decl);
    if (rec?.reassigned || rec?.urlMutated) return;
    const name = decl.name.text;
    localBindingLines.set(name, varLine);
    if (isProcessEnvAccess(decl.initializer)) {
      constBindings.set(name, { kind: 'env-base', line: varLine });
      return;
    }
    const variants = extractRouteVariants(decl.initializer, scopeRouteLookup, new Map(), ast, binder);
    if (variants.length > 0) {
      const chosen = variants.find(v => v.staticPath && v.staticPath.startsWith('/')) || variants[0];
      if (chosen && chosen.staticPath) {
        constBindings.set(name, { kind: 'route', route: chosen, variants, line: varLine });
        exportedConstStrings.set(name, chosen.staticPath);
        return;
      }
    }
    if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
      const fn = decl.initializer;
      const bodyExpr = ts.isBlock(fn.body)
        ? fn.body.statements.find(st => ts.isReturnStatement(st))?.expression
        : fn.body;
      const fnVariants = extractRouteVariants(bodyExpr, scopeRouteLookup, new Map(), ast, binder);
      if (fnVariants.length) {
        constHelperReturns.set(name, { variants: fnVariants, line: varLine, declRec: rec });
      }
    }
  }

  // First pass: imports, directives, top-level handlers/actions/functions/consts.
  for (const stmt of ast.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text;
      const line = lineAt(ast, stmt);
      const localNames = [];
      if (spec.endsWith('.css')) {
        const baseDir = posix.dirname(filePath);
        const cssTarget = spec.startsWith('@/')
          ? spec.slice(2)
          : posix.normalize(posix.join(baseDir, spec));
        cssImports.push({ spec, target: cssTarget, line });
      }
      const clause = stmt.importClause;
      if (clause) {
        if (clause.name) {
          localNames.push(clause.name.text);
          importedSymbols.push({ localName: clause.name.text, importedName: 'default', spec, line });
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            localNames.push(clause.namedBindings.name.text);
            importedSymbols.push({ localName: clause.namedBindings.name.text, importedName: '*', spec, line });
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              const impName = el.propertyName ? el.propertyName.text : el.name.text;
              localNames.push(el.name.text);
              importedSymbols.push({ localName: el.name.text, importedName: impName, spec, line });
            }
          }
        }
      }
      addResolvedImport(spec, line, localNames);
    }

    if (ts.isExportDeclaration(stmt)) {
      const line = lineAt(ast, stmt);
      if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        addResolvedImport(stmt.moduleSpecifier.text, line, []);
      }
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          const expName = el.name.text;
          const origName = el.propertyName ? el.propertyName.text : expName;
          if (HTTP_METHODS.has(expName)) {
            handlersExported.push({ method: expName, line, localName: origName });
          }
          if (isUseServer) {
            serverActions.push({ name: expName, line, localName: origName });
          }
        }
      }
    }

    if (ts.isImportEqualsDeclaration(stmt) && ts.isExternalModuleReference(stmt.moduleReference)) {
      const expr = stmt.moduleReference.expression;
      if (ts.isStringLiteral(expr)) {
        addResolvedImport(expr.text, lineAt(ast, stmt), [stmt.name.text]);
      }
    }

    if (ts.isVariableStatement(stmt)) {
      const isExp = hasExportModifier(stmt);
      const isConstStmt = Boolean(stmt.declarationList.flags & ts.NodeFlags.Const);
      for (const decl of stmt.declarationList.declarations) {
        const dLine = lineAt(ast, decl);
        recordConstantDeclaration(decl, dLine, isConstStmt);
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const name = decl.name.text;
          if (filePath === 'proxy.ts' && (name === 'protectedApiPaths' || name === 'protectedApiPrefixes')) {
            if (ts.isArrayLiteralExpression(decl.initializer)) {
              const entries = [];
              for (const el of decl.initializer.elements) {
                if (ts.isStringLiteral(el)) entries.push({ pattern: el.text, line: lineAt(ast, el) });
              }
              proxyLists.set(name, entries);
            }
          }
          if (isConstStmt && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
            const isAction = isExp && isUseServer;
            const isHandler = isExp && HTTP_METHODS.has(name);
            if (isAction) serverActions.push({ name, line: dLine, localName: name });
            if (isHandler) handlersExported.push({ method: name, line: dLine, localName: name });
            const ptKind = classifyStringPassThroughFn(decl.initializer, ast, binder);
            if (ptKind) {
              stringPassThroughLocals.set(decl.initializer, ptKind);
              if (isExp) stringPassThroughExports[name] = ptKind;
            }
            if (isExp) {
              analyzeWrapperFunction(name, decl.initializer, dLine, ast, wrappers, binder);
              const ub = extractBuilderTemplateFromFn(decl.initializer);
              if (ub) urlBuilders.push({ name, ...ub });
            }
            if (filePath.startsWith('tests/') && fnReadsFileViaParam0(decl.initializer)) {
              const fnDecl = binder.getDecl(decl);
              if (fnDecl) testReaderFnDecls.add(fnDecl);
            }
            topLevelFns.push({ name, fnNode: decl.initializer, isExp, line: dLine });
            topLevelFuncNodeMap.set(decl.initializer, name);
            functionScopes.set(name, {
              name,
              kind: isAction ? 'action' : isHandler ? 'handler' : 'helper',
              line: dLine,
              usedIdentifiers: [...collectUsedIdentifiers(decl.initializer)].sort(),
              localCallees: [],
            });
          }
        }
      }
    }

    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const fnName = stmt.name.text;
      const fnLine = lineAt(ast, stmt);
      const isExp = hasExportModifier(stmt);
      const isHandler = isExp && HTTP_METHODS.has(fnName);
      const isAction = isExp && isUseServer;
      if (isHandler) handlersExported.push({ method: fnName, line: fnLine, localName: fnName });
      if (isAction) serverActions.push({ name: fnName, line: fnLine, localName: fnName });
      const ptKind = classifyStringPassThroughFn(stmt, ast, binder);
      if (ptKind) {
        stringPassThroughLocals.set(stmt, ptKind);
        if (isExp) stringPassThroughExports[fnName] = ptKind;
      }
      if (isExp) {
        analyzeWrapperFunction(fnName, stmt, fnLine, ast, wrappers, binder);
        const ub = extractBuilderTemplateFromFn(stmt);
        if (ub) urlBuilders.push({ name: fnName, ...ub });
      }
      if (filePath.startsWith('tests/') && fnReadsFileViaParam0(stmt)) {
        const fnDecl = binder.getDecl(stmt);
        if (fnDecl) testReaderFnDecls.add(fnDecl);
      }
      topLevelFns.push({ name: fnName, fnNode: stmt, isExp, line: fnLine });
      topLevelFuncNodeMap.set(stmt, fnName);
      functionScopes.set(fnName, {
        name: fnName,
        kind: isAction ? 'action' : isHandler ? 'handler' : 'helper',
        line: fnLine,
        usedIdentifiers: [...collectUsedIdentifiers(stmt)].sort(),
        localCallees: [],
      });
    }

    if (filePath === 'next.config.ts' && ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === 'nextConfig' && decl.initializer && ts.isObjectLiteralExpression(decl.initializer)) {
          collectNextRedirects(decl.initializer, ast, nextRedirects);
        }
      }
    }
  }

  for (const stmt of ast.statements) {
    if (ts.isVariableStatement(stmt) && !hasExportModifier(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) exportedConstStrings.delete(decl.name.text);
      }
    }
  }

  for (const item of topLevelFns) {
    if (!item.isExp) continue;
    const emailInfo = analyzeEmailEmitterExport(item.fnNode, ast, binder, stringPassThroughLocals);
    if (emailInfo) emailEmitterExports[item.name] = emailInfo;
  }
  const qrEmitterExports = analyzeQrExports(ast, binder, topLevelFns, stringPassThroughLocals);

  // Deduplicate and deterministically sort exported HTTP handlers by method name.
  const handlerMap = new Map();
  for (const h of handlersExported) {
    if (!handlerMap.has(h.method)) handlerMap.set(h.method, h);
  }
  collectColumnObjectProviders();
  const sortedHandlersExported = [...handlerMap.values()].sort((a, b) => a.method.localeCompare(b.method));

  const actionMap = new Map();
  for (const a of serverActions) {
    if (!actionMap.has(a.name)) actionMap.set(a.name, a);
  }
  const sortedServerActions = [...actionMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  // Second pass: walk AST tracking current top-level owner function scope cleanly.
  const scannerImportedMap = new Map();
  const formMethodChecks = [];

  function resolveImportedCallTarget(expr) {
    if (!expr) return null;
    if (ts.isIdentifier(expr)) {
      const rec = binder.resolveRef(expr);
      if (rec?.kind === 'import') {
        return { localName: expr.text, spec: rec.spec, importedName: rec.importedName };
      }
    } else if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
      const nsRec = binder.resolveRef(expr.expression);
      if (nsRec?.kind === 'import' && nsRec.importedName === '*') {
        return { localName: expr.expression.text, spec: nsRec.spec, importedName: expr.name.text };
      }
    }
    return null;
  }

  function visit(node, currentOwner) {
    const scopeName = topLevelFuncNodeMap.get(node) ?? currentOwner;
    if(ts.isVariableDeclaration(node))collectFiniteTableHelper(node,scopeName);

    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      addResolvedImport(node.argument.literal.text, lineAt(ast, node), []);
    }

    if (ts.isJsxText(node)) {
      const txt = node.getText(ast).trim();
      const n1Match = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/(?:api|auth|regulatory)\/[^\s`"'<>{})]+)/.exec(txt);
      if (n1Match) {
        negativeCandidates.push({
          rule: 'N1',
          reason: 'visible-text-endpoint',
          path: filePath,
          line: lineAt(ast, node),
          sample: txt.slice(0, 120),
          method: n1Match[1],
          targetPath: parseStaticPathParts(n1Match[2]).normalized,
        });
      }
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const txt = node.text;
      if (txt.length <= 240) activeLiterals.push({ value: txt, line: lineAt(ast, node) });

      const n1Match = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/(?:api|auth|regulatory)\/[^\s`"'<>{})]+)/.exec(txt);
      if (n1Match && !isInsideCallNamed(node, 'fetch')) {
        negativeCandidates.push({
          rule: 'N1',
          reason: 'visible-text-endpoint',
          path: filePath,
          line: lineAt(ast, node),
          sample: txt.slice(0, 120),
          method: n1Match[1],
          targetPath: parseStaticPathParts(n1Match[2]).normalized,
        });
      }

      if (filePath.includes('telematics/') && /\/api\//.test(txt) && !isInsideCallNamed(node, 'fetch')) {
        negativeCandidates.push({
          rule: 'N2',
          reason: 'external-provider-endpoint',
          path: filePath,
          line: lineAt(ast, node),
          sample: txt.slice(0, 120),
          targetPath: parseStaticPathParts(txt).normalized,
        });
      }

      if (sortedHandlersExported.length > 0 && ts.isPropertyAssignment(node.parent) && ts.isIdentifier(node.parent.name)) {
        const propName = node.parent.name.text;
        if (/(?:Url|Path|Href|Payload)$/i.test(propName) && /\/(?:api|dashboard|cmr|regulatory)\//.test(txt)) {
          negativeCandidates.push({
            rule: 'N3',
            reason: 'response-emitted-url',
            path: filePath,
            line: lineAt(ast, node),
            sample: `${propName}: ${txt.slice(0, 90)}`,
          });
        }
      }
    }

    if (ts.isTemplateExpression(node) && sortedHandlersExported.length > 0 && ts.isPropertyAssignment(node.parent) && ts.isIdentifier(node.parent.name)) {
      const propName = node.parent.name.text;
      if (/(?:Url|Path|Href|Payload)$/i.test(propName)) {
        negativeCandidates.push({
          rule: 'N3',
          reason: 'response-emitted-url',
          path: filePath,
          line: lineAt(ast, node),
          sample: propName,
        });
      }
    }

    if (filePath === 'proxy.ts' && ts.isStringLiteral(node) && /^\/(?:api|muelles)\//.test(node.text)) {
      const parentDecl = findAncestorVariableName(node);
      if (parentDecl === 'protectedApiPaths' || parentDecl === 'protectedApiPrefixes' || isInsideCallStartsWith(node, 'pathname')) {
        negativeCandidates.push({
          rule: 'N4',
          reason: 'proxy-gate-not-call',
          path: filePath,
          line: lineAt(ast, node),
          sample: node.text,
          targetPath: node.text,
        });
      }
    }

    if (ts.isCallExpression(node)) {
      const callLine = lineAt(ast, node);

      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        addResolvedImport(node.arguments[0].text, callLine, []);
      }

      if (scopeName && ts.isIdentifier(node.expression) && functionScopes.has(node.expression.text)) {
        const calleeRec = binder.resolveRef(node.expression);
        if (calleeRec?.kind === 'fn' || (calleeRec?.kind === 'const' && topLevelFns.some(f => f.fnNode === unwrapTypeExpr(calleeRec.initExpr)))) {
          const sc = functionScopes.get(scopeName);
          if (!sc.localCallees.includes(node.expression.text)) sc.localCallees.push(node.expression.text);
        }
      }

      if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch' && !binder.resolveRef(node.expression)) {
        const arg0 = node.arguments[0];
        const arg1 = node.arguments[1];
        const methodInfo = getMethodVariantsFromFetchInit(arg1, ast, binder);
        const rpc = graphInfo.parseDiagnostics === 0 ? extractDirectSupabaseRestRpc(node, ast, binder) : null;
        if (rpc) dataOps.push({kind:'rpc',name:rpc.name,line:callLine,owner:scopeName||'__module__',restRpc:rpc});
        const extConstant=externalFetchConstant(arg0,ast,binder);
        const variants = extConstant?[]:extractRouteVariants(arg0, scopeRouteLookup, scannerImportedMap, ast);
        if (extConstant) {
          negativeCandidates.push({rule:'N2',reason:'external-fetch-url',path:filePath,line:callLine,
            externalOriginLine:extConstant.line,sample:'external-http-constant'});
        } else if (variants.length > 0) {
          for (const v of variants) {
            if (v.isExternal) {
              negativeCandidates.push({
                rule: 'N2',
                reason: 'external-fetch-url',
                path: filePath,
                line: callLine,
                sample: String(v.raw).slice(0, 100),
              });
              continue;
            }
            if (!v.staticPath || (!v.staticPath.startsWith('/api/') && !v.staticPath.startsWith('/dashboard/'))) {
              continue;
            }
            let rule = 'R2';
            if (v.usedEnvBase) rule = 'R5';
            else if (v.usedConst?.sameFile) rule = 'R4';
            for (const mName of methodInfo.methods) {
              fetchCalls.push({
                rule,
                route: v.staticPath,
                segments: v.segments,
                method: mName,
                methodLiteral: methodInfo.literal,
                conditionalMethod: Boolean(methodInfo.conditional),
                line: callLine,
                constLine: v.usedConst?.line ?? null,
                envBaseVar: v.envBaseVar ?? null,
                owner: scopeName || '__module__',
              });
            }
          }
        } else if (arg0) {
          const wrapperParam = findEnclosingParam0(node);
          if (!(ts.isIdentifier(arg0) && wrapperParam && arg0.text === wrapperParam)) {
            negativeCandidates.push({
              rule: 'N6',
              reason: 'dynamic-endpoint',
              path: filePath,
              line: callLine,
              sample: arg0.getText(ast).slice(0, 80),
            });
          }
        }
      }

      // Check verifiable outbound external contracts (exact imported symbol + payload/arg provenance).
      if (node.arguments.length > 0) {
        const directQrArg0 = getDirectQrcodeArg0(node, binder);
        if (directQrArg0) {
          const provItems = exprCarriesUrlProvenance(directQrArg0, ast, binder, stringPassThroughLocals);
          if (provItems.length > 0) {
            externalContracts.push({
              via: 'qr-url',
              directQrcode: true,
              provenanceItems: provItems,
              sinkLine: callLine,
              owner: scopeName || '__module__',
            });
          }
        } else {
          const impTarget = resolveImportedCallTarget(node.expression);
          if (impTarget && impTarget.spec !== 'qrcode') {
            const emailProps = extractObjectLiteralProps(node.arguments[0], binder);
            if (emailProps) {
              for (const contentKey of EMAIL_CONTENT_KEYS) {
                const contentExpr = emailProps.get(contentKey);
                if (!contentExpr) continue;
                const provItems = exprCarriesUrlProvenance(
                  contentExpr,
                  ast,
                  binder,
                  stringPassThroughLocals,
                  new Set(),
                  { allowHtmlMarkup: contentKey === 'html', allowPlainProse: contentKey === 'text' },
                );
                if (provItems.length > 0) {
                  externalContracts.push({
                    via: 'email-link',
                    emitterSpec: impTarget.spec,
                    emitterImportedName: impTarget.importedName,
                    contentKey,
                    provenanceItems: provItems,
                    sinkLine: callLine,
                    owner: scopeName || '__module__',
                  });
                }
              }
            }

            const argSlots = [];
            for (let argIndex = 0; argIndex < node.arguments.length; argIndex++) {
              const callArg = node.arguments[argIndex];
              const directProv = exprCarriesUrlProvenance(callArg, ast, binder, stringPassThroughLocals);
              if (directProv.length > 0) {
                argSlots.push({ argIndex, propName: null, provenanceItems: directProv });
              }
              const objProps = extractObjectLiteralProps(callArg, binder);
              if (objProps) {
                for (const [propKey, propVal] of objProps.entries()) {
                  const pProv = exprCarriesUrlProvenance(propVal, ast, binder, stringPassThroughLocals);
                  if (pProv.length > 0) {
                    argSlots.push({ argIndex, propName: propKey, provenanceItems: pProv });
                  }
                }
              }
            }
            if (argSlots.length > 0) {
              externalContracts.push({
                via: 'qr-url',
                helperSpec: impTarget.spec,
                helperImportedName: impTarget.importedName,
                argSlots,
                sinkLine: callLine,
                owner: scopeName || '__module__',
              });
            }
          }
        }
      }

      if (ts.isIdentifier(node.expression)) {
        const calleeRec = binder.resolveRef(node.expression);
        if (calleeRec?.kind === 'import') {
          if(graphInfo.parseDiagnostics===0&&!calleeRec.reassigned&&!node.questionDotToken&&
              calleeRec.spec==='@/lib/platform-telemetry'&&calleeRec.importedName==='callTelemetryRpc'&&
              ts.isImportSpecifier(calleeRec.declNode)&&!calleeRec.declNode.isTypeOnly&&!calleeRec.declNode.parent.parent.isTypeOnly&&
              node.arguments.length===2&&ts.isStringLiteral(node.arguments[0])){
            telemetryRpcCalls.push({key:node.arguments[0].text,line:callLine,importLine:calleeRec.line,owner:scopeName||'__module__'});
          }
          const callee = node.expression.text;
          const nonFetch=knownNonFetchPathImport(calleeRec,node,graphInfo.parseDiagnostics);
          const localTransform=literalPathTransformCall(ast,binder,calleeRec,node,graphInfo.parseDiagnostics)||
            literalTelemetryRedactionCall(ast,binder,calleeRec,node,graphInfo.parseDiagnostics,lineAt);
          const arg0 = node.arguments[0];
          const variants = extractRouteVariants(arg0, scopeRouteLookup, scannerImportedMap, ast);
          for (const v of variants) {
            if (explicitWrapperPathVariant(v)) {
              wrapperCalls.push({
                callee,
                calleeSpec: calleeRec.spec,
                calleeImportedName: calleeRec.importedName,
                ...(nonFetch?{nonFetch}:{}),
                ...(localTransform&&v.raw===arg0.text?{localPathTransformCall:localTransform}:{}),
                calleeImportLine:calleeRec.line,
                bindingProven:graphInfo.parseDiagnostics===0&&!calleeRec.reassigned&&!node.questionDotToken&&
                  ts.isImportSpecifier(calleeRec.declNode)&&!calleeRec.declNode.isTypeOnly&&!calleeRec.declNode.parent.parent.isTypeOnly,
                route: v.staticPath,
                segments: v.segments,
                line: callLine,
                owner: scopeName || '__module__',
              });
            }
          }
          actionUses.push({
            callee,
            calleeSpec: calleeRec.spec,
            calleeImportedName: calleeRec.importedName,
            via: 'call',
            line: callLine,
            owner: scopeName || '__module__',
          });
        }
      }

      const columnObservation=extractColumnObservation(node,scopeName||'__module__');
      if(columnObservation)(columnObservation.parameter?columnParameterCandidates:columnObservations).push(columnObservation);
      collectRpcSqlCaller(node,scopeName||'__module__');
      collectColumnParameterCalls(node);
      collectLiteralColumnTupleMap(node,scopeName);
      collectFiniteTableMap(node,scopeName);

      if (!filePath.startsWith('tests/') && !filePath.startsWith('scripts/') && ts.isPropertyAccessExpression(node.expression)) {
        const prop = node.expression.name.text;
        const receiver = node.expression.expression;
        const isNodeBufferImport = (rec, importedName) => rec?.kind === 'import'
          && (rec.spec === 'node:buffer' || rec.spec === 'buffer')
          && rec.importedName === importedName;
        const isBufferFrom = prop === 'from' && (
          (ts.isIdentifier(receiver) && (
            (receiver.text === 'Buffer' && !binder.resolveRef(receiver))
            || isNodeBufferImport(binder.resolveRef(receiver), 'Buffer')
          ))
          || (ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'Buffer'
            && ts.isIdentifier(receiver.expression)
            && ((receiver.expression.text === 'globalThis' && !binder.resolveRef(receiver.expression))
              || isNodeBufferImport(binder.resolveRef(receiver.expression), '*')))
        );
        if (!isBufferFrom && (prop === 'from' || prop === 'rpc') && node.arguments.length >= 1) {
          const arg0 = node.arguments[0];
          if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0) || ts.isIdentifier(arg0)) {
            const sourceClient = prop === 'from' && ts.isPropertyAccessExpression(receiver)
              && receiver.name.text === 'storage' && ts.isIdentifier(receiver.expression)
              ? binder.resolveRef(receiver.expression) : null;
            const factoryCall = sourceClient?.kind === 'const' && !sourceClient.reassigned && !sourceClient.propMutated && !sourceClient.storageMutated ? sourceClient.initExpr : null;
            const factory = factoryCall && ts.isCallExpression(factoryCall) && ts.isIdentifier(factoryCall.expression)
              ? binder.resolveRef(factoryCall.expression) : null;
            const isBucket = factory?.kind === 'import' && !factory.reassigned && factory.spec === '@/lib/supabase-admin'
              && factory.importedName === 'createSupabaseAdmin';
            const isLiteral = ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0);
            const binding = isBucket && ts.isIdentifier(arg0) ? binder.resolveRef(arg0) : null;
            // Only value imports of a directly bound client and a named local constant.
            const valueImport = rec => rec?.kind === 'import' && !rec.reassigned
              && ts.isImportSpecifier(rec.declNode) && !rec.declNode.isTypeOnly
              && !rec.declNode.parent.parent.isTypeOnly;
            if (graphInfo.parseDiagnostics === 0 && valueImport(factory) && valueImport(binding)
                && /^@\/lib\/[A-Za-z0-9_/-]+$/.test(binding.spec)) {
              bucketImports.push({ spec: binding.spec, importedName: binding.importedName, line: lineAt(ast, arg0),
                owner: scopeName || '__module__' });
            }
            const rawName = isLiteral ? (isBucket ? arg0.text : arg0.text.replace(/^[a-z0-9_]+\./, '')) : null;
            if (rawName) {
              dataOps.push({
                kind: isBucket ? 'bucket' : prop === 'from' ? 'table' : 'rpc',
                name: rawName,
                line: lineAt(ast, arg0),
                owner: scopeName || '__module__',
              });
            }
          }
        }
      }

      const frameworkPath=ts.isIdentifier(node.expression)?
        knownNonFetchPathImport(binder.resolveRef(node.expression),node,graphInfo.parseDiagnostics):null;
      const isRedirectCall=frameworkPath?.reason==='next-navigation-path';
      const isRouterCall = ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.name) &&
        (node.expression.name.text === 'push' || node.expression.name.text === 'replace') &&
        /router/i.test(node.expression.expression.getText(ast));
      if (isRedirectCall || isRouterCall) {
        const variants = extractNavVariantsSymbolic(node.arguments[0], scopeRouteLookup, binder, ast);
        for (const v of variants) {
          navEvents.push({
            via: isRedirectCall ? frameworkPath.operation : `router.${node.expression.name.text}`,
            ...(isRedirectCall?{importLine:frameworkPath.importLine}:{}),
            ...v,
            line: callLine,
            owner: scopeName || '__module__',
          });
        }
      }

      if (filePath === 'proxy.ts' && ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'NextResponse' &&
          node.expression.name.text === 'redirect' && node.arguments.length >= 1) {
        const redTarget = extractProxyRedirectTarget(node.arguments[0]);
        if (redTarget) {
          proxyRedirects.push({ ...redTarget, callLine });
        }
      }

      if (filePath.startsWith('tests/') && node.arguments.length >= 1) {
        const calleeTxt = node.expression.getText(ast);
        const isAstTestReader = ts.isIdentifier(node.expression) && testReaderFnDecls.has(binder.resolveRef(node.expression));
        if (calleeTxt === 'readFileSync' || calleeTxt.endsWith('.readFileSync') || isAstTestReader) {
          const arg0 = node.arguments[0];
          if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
            readFileLiterals.push({ value: arg0.text, line: lineAt(ast, arg0) });
          }
        }
      }
    }

    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
      const attrName = node.name.text;
      const tagName = getJsxTagName(node);
      const attrLine = lineAt(ast, node);
      if (attrName === 'action' && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        const target = unwrapBindTarget(node.initializer.expression);
        const rawExpr = unwrapTypeExpr(node.initializer.expression);
        const actionIdent = ts.isIdentifier(rawExpr)
          ? rawExpr
          : (ts.isCallExpression(rawExpr) && ts.isPropertyAccessExpression(rawExpr.expression) && ts.isIdentifier(rawExpr.expression.expression) ? rawExpr.expression.expression : null);
        const actionRec = actionIdent ? binder.resolveRef(actionIdent) : null;
        if (target && actionRec?.kind === 'import') {
          actionUses.push({ callee: target, via: 'form-action', line: attrLine, owner: scopeName || '__module__' });
        } else {
          negativeCandidates.push({
            rule: 'N5',
            reason: 'form-get-navigation',
            path: filePath,
            line: attrLine,
            sample: node.getText(ast).slice(0, 80),
            identifier: ts.isIdentifier(node.initializer.expression) ? node.initializer.expression.text : null,
          });
        }
      } else if (attrName === 'action' && node.initializer && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
        const actionStr = node.initializer.text;
        if (/^(?:https?:)?\/\//i.test(actionStr)) {
          negativeCandidates.push({
            rule: 'N2',
            reason: 'external-form-action',
            path: filePath,
            line: attrLine,
            sample: node.getText(ast).slice(0, 80),
          });
        } else if (tagName === 'form' && actionStr.startsWith('/')) {
          const siblingMethodAttr = node.parent?.properties?.find(
            a => ts.isJsxAttribute(a) && ts.isIdentifier(a.name) && a.name.text.toLowerCase() === 'method',
          );
          const methodExpr = siblingMethodAttr ? getJsxAttrExpr(siblingMethodAttr) : null;
          const parts = parseStaticPathParts(actionStr);
          if (methodExpr) {
            const mInfo = extractHttpMethodLiterals(methodExpr, ast, binder);
            if (mInfo.literal) {
              if (mInfo.methods.length === 1 && mInfo.methods[0] === 'POST') {
                fetchCalls.push({
                  rule: 'R2',
                  via: 'form-post',
                  route: parts.normalized,
                  segments: parts.segments,
                  method: 'POST',
                  methodLiteral: true,
                  conditionalMethod: Boolean(mInfo.conditional),
                  line: attrLine,
                  owner: scopeName || '__module__',
                });
              } else if (mInfo.methods.length === 1 && mInfo.methods[0] === 'GET') {
                negativeCandidates.push({
                  rule: 'N5',
                  reason: 'form-get-navigation',
                  path: filePath,
                  line: attrLine,
                  sample: node.getText(ast).slice(0, 80),
                });
              } else {
                formMethodChecks.push({
                  route: parts.normalized,
                  segments: parts.segments,
                  methods: mInfo.methods,
                  line: attrLine,
                });
              }
            } else {
              fetchCalls.push({
                rule: 'R2',
                via: 'form-method-dynamic',
                route: parts.normalized,
                segments: parts.segments,
                method: 'DYNAMIC',
                methodLiteral: false,
                line: attrLine,
                owner: scopeName || '__module__',
              });
            }
          } else {
            negativeCandidates.push({
              rule: 'N5',
              reason: 'form-get-navigation',
              path: filePath,
              line: attrLine,
              sample: node.getText(ast).slice(0, 80),
            });
          }
        } else {
          negativeCandidates.push({
            rule: 'N5',
            reason: 'form-get-navigation',
            path: filePath,
            line: attrLine,
            sample: node.getText(ast).slice(0, 80),
          });
        }
      }

      if (attrName === 'href' && (tagName === 'Link' || tagName === 'a')) {
        const expr = getJsxAttrExpr(node);
        const variants = extractNavVariantsSymbolic(expr, scopeRouteLookup, binder, ast);
        for (const v of variants) {
          navEvents.push({ via: `${tagName}.href`, ...v, line: attrLine, owner: scopeName || '__module__' });
        }
        // A path-valued prop default is not evidence of its value at a callsite.
        // Narrow only a strict, same-binding lexical guard, and keep it as a
        // component-level conditional navigation witness (never an HTTP call).
        if (!variants.length && graphInfo.parseDiagnostics === 0 && filePath.startsWith('app/')) {
          const guarded = extractGuardedHrefVariant(node, expr, binder, ast);
          if (guarded) navEvents.push({ via: `${tagName}.href`, ...guarded, line: attrLine, owner: scopeName || '__module__' });
        }
      }

      if (attrName === 'src' && (tagName === 'img' || tagName === 'Image')) {
        const expr = getJsxAttrExpr(node);
        const srcAnalysis = resolveBrowserSrcChain(expr, scopeRouteLookup, constHelperReturns, binder, ast);
        for (const v of srcAnalysis.routes) {
          const evLines = [...new Set([...(v.evidenceLines || []), attrLine])].sort((a, b) => a - b);
          browserGets.push({
            tag: tagName,
            ...v,
            attrLine,
            evidenceLines: evLines,
            unambiguous: srcAnalysis.unambiguous,
            owner: scopeName || '__module__',
          });
        }
      }
    }

    ts.forEachChild(node, child => visit(child, scopeName));
  }
  visit(ast, null);
  const transformDefinition=localPathTransformDefinition(filePath,ast,binder,graphInfo.parseDiagnostics)||
    telemetryRedactionDefinition(filePath,ast,binder,graphInfo.parseDiagnostics,lineAt,hasExportModifier);

  return {
    kind: 'ts',
    ...(transformDefinition?{localPathTransformDefinition:transformDefinition}:{}),
    path: filePath,
    parseDiagnostics: graphInfo.parseDiagnostics,
    dynamic: graphInfo.dynamic,
    symbols: graphInfo.symbols,
    importsRaw: graphInfo.imports,
    resolvedImports,
    unresolved: graphInfo.unresolved,
    external: graphInfo.external,
    importedSymbols,
    exportedConstStrings: Object.fromEntries(exportedConstStrings),
    isUseServer,
    handlersExported: sortedHandlersExported,
    accessGuardWitnesses:graphInfo.parseDiagnostics===0?extractAccessGuardWitnesses(filePath,ast,binder,topLevelFns,sortedHandlersExported,tsPathsSet):[],
    accessGuardProviderExports:graphInfo.parseDiagnostics===0&&ACCESS_GUARD_PROVIDERS[filePath]?topLevelFns.filter(f=>f.isExp&&f.fnNode.body&&Object.hasOwn(ACCESS_GUARD_PROVIDERS[filePath],f.name)).map(f=>({name:f.name,line:f.line})):[],
    serverActions: sortedServerActions,
    wrappers,
    fetchCalls,
    formMethodChecks,
    wrapperCalls,
    externalContracts,
    urlBuilders,
    stringPassThroughExports,
    emailEmitterExports,
    qrEmitterExports,
    dataOps,
    columnObservations,
    rpcSqlCallerFacts,
    finiteTableOps,
    columnParameterCandidates,
    columnParameterCalls,
    columnObjectProviders,
    adminFactoryProof:adminFactoryProof(),
    bootstrapRunnerRefs:bootstrapRunnerRefs(),
    bucketImports,
    telemetryRpcCalls,
    telemetryDispatch:filePath==='lib/platform-telemetry.ts'&&graphInfo.parseDiagnostics===0?extractTelemetryDispatch(ast,binder):null,
    exportedBucketLiterals: graphInfo.parseDiagnostics === 0 ? ast.statements.flatMap(stmt =>
      ts.isVariableStatement(stmt) && (stmt.declarationList.flags & ts.NodeFlags.Const) && hasExportModifier(stmt)
        ? stmt.declarationList.declarations.flatMap(decl => {
          const rec = binder.getDecl(decl);
          return ts.isIdentifier(decl.name) && rec?.kind === 'const' && !rec.reassigned && decl.initializer
            && (ts.isStringLiteral(decl.initializer) || ts.isNoSubstitutionTemplateLiteral(decl.initializer))
            && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(decl.initializer.text)
            ? [{ key: decl.name.text, value: decl.initializer.text, line: lineAt(ast, decl.name) }] : [];
        }) : []) : [],
    actionUses,
    navEvents,
    browserGets,
    readFileLiterals,
    activeLiterals,
    cssImports,
    negativeCandidates,
    proxyLists: Object.fromEntries(proxyLists),
    proxyRedirects,
    nextRedirects,
    functionScopes: Object.fromEntries(functionScopes),
    wmsGates: extractWmsCodeGatesAst(filePath, ast),
  };
}

function analyzeWrapperFunction(name, fnNode, fnLine, ast, wrappers, binder = null) {
  if (!fnNode.body || !fnNode.parameters?.length) return;
  const p0 = fnNode.parameters[0].name;
  if (!ts.isIdentifier(p0)) return;
  const p0Name = p0.text;
  const p0Decl = binder ? binder.getDecl(fnNode.parameters[0]) : null;
  if(!p0Decl||p0Decl.reassigned||p0Decl.urlMutated||p0Decl.propMutated)return;
  const directFetches = [];
  const delegates = [];
  function walk(node) {
    if (node !== fnNode && ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node)) {
      const a0 = node.arguments[0];
      const sameParam0 = a0 && ts.isIdentifier(a0) && (
        p0Decl ? binder.resolveRef(a0) === p0Decl : a0.text === p0Name
      );
      if (sameParam0) {
        if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch' && !node.questionDotToken&&!binder.resolveRef(node.expression)) {
          const m = getMethodVariantsFromFetchInit(node.arguments[1], ast, binder);
          directFetches.push({ line: lineAt(ast, node), methods: m.methods, methodLiteral: m.literal, conditionalMethod: Boolean(m.conditional) });
        } else {
          const dRec=ts.isIdentifier(node.expression)?binder.resolveRef(node.expression):null;
          const line=lineAt(ast,node);
          if(!node.questionDotToken&&dRec&&!dRec.reassigned&&dRec.kind==='import'&&ts.isImportSpecifier(dRec.declNode)&&
            !dRec.declNode.isTypeOnly&&!dRec.declNode.parent.parent.isTypeOnly){
            delegates.push({kind:'named-import',callee:dRec.importedName,spec:dRec.spec,importLine:dRec.line,line});
          } else if(!node.questionDotToken&&dRec&&!dRec.reassigned&&
            ((dRec.kind==='fn'&&dRec.declNode.parent===ast&&hasExportModifier(dRec.declNode))||
             (dRec.kind==='const'&&dRec.declNode.parent.parent.parent===ast&&hasExportModifier(dRec.declNode.parent.parent)))){
            delegates.push({kind:'same-module-export',callee:dRec.name,line});
          } else delegates.push({kind:'unproven',line});
        }
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(fnNode.body);
  if (directFetches.length || delegates.length) {
    wrappers.push({ name, line: fnLine, directFetches, delegates });
  }
}

function collectNextRedirects(objNode, ast, out) {
  for (const prop of objNode.properties) {
    if (ts.isMethodDeclaration(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'redirects' && prop.body) {
      function walk(node) {
        if (ts.isObjectLiteralExpression(node)) {
          let sourceVal = null;
          let destVal = null;
          let line = lineAt(ast, node);
          for (const p of node.properties) {
            if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && ts.isStringLiteral(p.initializer)) {
              if (p.name.text === 'source') { sourceVal = p.initializer.text; line = lineAt(ast, p); }
              if (p.name.text === 'destination') destVal = p.initializer.text;
            }
          }
          if (sourceVal && destVal) out.push({ source: sourceVal, destination: destVal, line });
        }
        ts.forEachChild(node, walk);
      }
      walk(prop.body);
    }
  }
}

function unwrapBindTarget(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    ts.isIdentifier(expr.expression.name) &&
    expr.expression.name.text === 'bind' &&
    ts.isIdentifier(expr.expression.expression)
  ) {
    return expr.expression.expression.text;
  }
  return null;
}

function getJsxTagName(attrNode) {
  const parent = attrNode.parent;
  if (parent && ts.isJsxAttributes(parent) && parent.parent) {
    const owner = parent.parent;
    if ((ts.isJsxOpeningElement(owner) || ts.isJsxSelfClosingElement(owner)) && ts.isIdentifier(owner.tagName)) {
      return owner.tagName.text;
    }
  }
  return null;
}

function getJsxAttrExpr(attrNode) {
  if (!attrNode.initializer) return null;
  if (ts.isStringLiteral(attrNode.initializer)) return attrNode.initializer;
  if (ts.isJsxExpression(attrNode.initializer)) return attrNode.initializer.expression ?? null;
  return null;
}

// Implications only: a true conjunction or false disjunction proves both
// operands. A false conjunction / true disjunction proves neither alone.
function impliedNavConstraints(node, truth) {
  if (!node) return [];
  if (node.op === 'not') return impliedNavConstraints(node.child, !truth);
  if (node.op === 'eq' || node.op === 'ne') {
    return [{ equal: node.op === 'eq' ? truth : !truth, value: node.value, line: node.line }];
  }
  if ((node.op === 'and' && truth) || (node.op === 'or' && !truth)) {
    return [...impliedNavConstraints(node.left, truth), ...impliedNavConstraints(node.right, truth)];
  }
  return [];
}

function uniqueGuardedNavPrefix(constraints) {
  const values = [...new Set(constraints.filter(c => c.equal).map(c => c.value))];
  if (values.length !== 1 || !['/dashboard', '/demo'].includes(values[0])) return null;
  if (constraints.some(c => !c.equal && c.value === values[0])) return null;
  return values[0];
}

function extractGuardedHrefVariant(attr, expr, binder, ast) {
  const path = unwrapTypeExpr(expr);
  // Only an exact static suffix. Query/path mixtures, encoded IDs, ambiguous
  // separators, traversal, extra spans and broad dynamic routes stay unresolved.
  if (!path || !ts.isTemplateExpression(path) || path.head.text !== '' || path.templateSpans.length !== 1) return null;
  const span = path.templateSpans[0], ident = span.expression, suffix = span.literal.text;
  if (!ts.isIdentifier(ident) || !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(suffix)) return null;
  const rec = binder.resolveRef(ident);
  if (!rec || !['param', 'param-destructured'].includes(rec.kind) || rec.reassigned || rec.urlMutated ||
      rec.propMutated || rec.storageMutated || !rec.fnNode || !rec.declNode) return null;
  // Limit this initial slice to a top-level exported named component function.
  // Nested/local callbacks, IIFEs and function-valued props need caller proof.
  if (!ts.isFunctionDeclaration(rec.fnNode) || rec.fnNode.parent !== ast || !rec.fnNode.name ||
      !hasExportModifier(rec.fnNode) || !rec.fnNode.body) return null;
  const param = rec.declNode;
  if (rec.kind === 'param') {
    if (!ts.isIdentifier(param.name) || param.name.text !== ident.text || param.dotDotDotToken) return null;
  } else {
    if (!ts.isObjectBindingPattern(param.name) || param.dotDotDotToken) return null;
    const matches = param.name.elements.filter(e => ts.isBindingElement(e) && ts.isIdentifier(e.name) && e.name.text === ident.text);
    if (matches.length !== 1 || matches[0].dotDotDotToken ||
        (matches[0].propertyName && !ts.isIdentifier(matches[0].propertyName) && !ts.isStringLiteral(matches[0].propertyName))) return null;
  }

  const attrs = attr.parent, tag = attrs?.parent;
  if (!attrs || !ts.isJsxAttributes(attrs) || !tag ||
      (!ts.isJsxOpeningElement(tag) && !ts.isJsxSelfClosingElement(tag)) || !ts.isIdentifier(tag.tagName)) return null;
  // Spreads/duplicate attributes or a locally shadowed component can replace href.
  if (attrs.properties.some(a => ts.isJsxSpreadAttribute(a)) ||
      attrs.properties.filter(a => ts.isJsxAttribute(a) && ts.isIdentifier(a.name) && a.name.text === 'href').length !== 1) return null;
  let importLine = null;
  if (tag.tagName.text === 'Link') {
    const link = binder.resolveRef(tag.tagName);
    if (link?.kind !== 'import' || link.spec !== 'next/link' || link.importedName !== 'default' ||
        link.reassigned || link.declNode?.isTypeOnly) return null;
    importLine = link.line;
  } else if (tag.tagName.text !== 'a') return null;

  const strict = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);
  const same = n => ts.isIdentifier(n) && binder.resolveRef(n) === rec;
  // This is intentionally a small proof surface: bound identifier uses must be
  // direct strict-comparison operands or template spans only. Reject any other
  // use (including assignment/capture through an object) and any direct eval.
  let unsafe = false;
  function verifyUses(n) {
    if (unsafe) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'eval') { unsafe = true; return; }
    if (same(n)) {
      const p = n.parent;
      if (!(p && ((ts.isTemplateSpan(p) && p.expression === n) ||
          (ts.isBinaryExpression(p) && strict.has(p.operatorToken.kind) &&
            (p.left === n || p.right === n))))) { unsafe = true; return; }
    }
    ts.forEachChild(n, verifyUses);
  }
  verifyUses(rec.fnNode.body);
  if (unsafe) return null;

  function predicate(n) {
    const cur = unwrapTypeExpr(n);
    if (!cur) return null;
    if (ts.isPrefixUnaryExpression(cur) && cur.operator === ts.SyntaxKind.ExclamationToken) return { op:'not', child:predicate(cur.operand) };
    if (!ts.isBinaryExpression(cur)) return null;
    const op = cur.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
      return { op:op === ts.SyntaxKind.AmpersandAmpersandToken ? 'and':'or', left:predicate(cur.left), right:predicate(cur.right) };
    }
    if (!strict.has(op)) return null;
    const literal = same(cur.left) && ts.isStringLiteral(cur.right) ? cur.right :
      same(cur.right) && ts.isStringLiteral(cur.left) ? cur.left : null;
    return literal ? { op:op === ts.SyntaxKind.EqualsEqualsEqualsToken ? 'eq':'ne', value:literal.text, line:lineAt(ast,cur) } : null;
  }

  // Walk only immediate JSX/branch syntax to a return (or expression-bodied
  // function). Never cross a call, function boundary, or deferred closure.
  const constraints = [];
  let cur = attr, finished = false;
  while (cur?.parent) {
    const p = cur.parent;
    if (ts.isFunctionLike(p)) { finished = p === rec.fnNode && p.body === cur; break; }
    if (ts.isReturnStatement(p)) {
      let fn = p.parent;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      finished = fn === rec.fnNode && p.expression === cur; break;
    }
    if (ts.isConditionalExpression(p)) {
      if (p.whenTrue !== cur && p.whenFalse !== cur) return null;
      constraints.push(...impliedNavConstraints(predicate(p.condition), p.whenTrue === cur));
    } else if (ts.isBinaryExpression(p)) {
      if (p.right !== cur || ![ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) return null;
      constraints.push(...impliedNavConstraints(predicate(p.left), p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken));
    } else if (!ts.isJsxAttributes(p) && !ts.isJsxOpeningElement(p) && !ts.isJsxSelfClosingElement(p) &&
      !ts.isJsxElement(p) && !ts.isJsxFragment(p) && !ts.isJsxExpression(p) && !ts.isParenthesizedExpression(p)) return null;
    cur = p;
  }
  if (!finished) return null;
  const prefix = uniqueGuardedNavPrefix(constraints);
  if (!prefix) return null;
  const resolved = parseStaticPathParts(prefix + suffix);
  return { staticPath:resolved.normalized, segments:resolved.segments, symPrefix:null, tailSegments:[],
    defLine:lineAt(ast,path), guardedHref:true, bindingLine:rec.line, ...(importLine?{importLine}:{}),
    guardLines:[...new Set(constraints.filter(c=>c.equal&&c.value===prefix).map(c=>c.line))].sort((a,b)=>a-b) };
}

function extractNavVariantsSymbolic(expr, constBindings, importedNamesOrBinder, ast) {
  if (!expr) return [];
  const direct = extractRouteVariants(expr, constBindings, new Map(), ast);
  if (direct.length) {
    return direct.filter(v => !v.isExternal && v.staticPath && v.staticPath.startsWith('/')).map(v => ({
      staticPath: v.staticPath,
      segments: v.segments,
      symPrefix: null,
      tailSegments: [],
      defLine: v.line,
    }));
  }
  const isImportedRef = idNode => {
    if (!idNode || !ts.isIdentifier(idNode)) return false;
    if (typeof importedNamesOrBinder?.resolveRef === 'function') {
      return importedNamesOrBinder.resolveRef(idNode)?.kind === 'import';
    }
    return Boolean(importedNamesOrBinder?.has?.(idNode.text));
  };
  if (ts.isIdentifier(expr) && isImportedRef(expr)) {
    return [{ staticPath: null, segments: [], symPrefix: expr.text, tailSegments: [], defLine: lineAt(ast, expr) }];
  }
  if (ts.isTemplateExpression(expr) && !expr.head.text && expr.templateSpans.length > 0) {
    const sp0 = expr.templateSpans[0];
    if (ts.isIdentifier(sp0.expression) && isImportedRef(sp0.expression)) {
      const tailParts = [];
      const firstLitPath = sp0.literal.text.split(/[?#]/, 1)[0];
      for (const s of firstLitPath.split('/').filter(Boolean)) tailParts.push(s);
      let hitQuery = sp0.literal.text.includes('?') || sp0.literal.text.includes('#');
      for (let i = 1; i < expr.templateSpans.length && !hitQuery; i++) {
        tailParts.push('${dyn}');
        const lit = expr.templateSpans[i].literal.text;
        for (const s of lit.split(/[?#]/, 1)[0].split('/').filter(Boolean)) tailParts.push(s);
        if (lit.includes('?') || lit.includes('#')) hitQuery = true;
      }
      return [{ staticPath: null, segments: [], symPrefix: sp0.expression.text, tailSegments: tailParts, defLine: lineAt(ast, expr) }];
    }
  }
  return [];
}

function resolveBrowserSrcChain(expr, constBindings, constHelperReturns, binder, ast) {
  function evalNode(node, visited = new Set()) {
    const cur = unwrapTypeExpr(node);
    if (!cur) return { routes: [], hasEmpty: false, hasUnknown: true };

    if (
      ((ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) && cur.text.trim() === '') ||
      cur.kind === ts.SyntaxKind.NullKeyword ||
      cur.kind === ts.SyntaxKind.FalseKeyword ||
      (ts.isIdentifier(cur) && cur.text === 'undefined' && !binder?.resolveRef?.(cur))
    ) {
      return { routes: [], hasEmpty: true, hasUnknown: false };
    }

    if (ts.isConditionalExpression(cur)) {
      const t = evalNode(cur.whenTrue, visited);
      const f = evalNode(cur.whenFalse, visited);
      return {
        routes: [...t.routes, ...f.routes],
        hasEmpty: t.hasEmpty || f.hasEmpty,
        hasUnknown: t.hasUnknown || f.hasUnknown,
      };
    }

    if (ts.isBinaryExpression(cur)) {
      if (cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        const r = evalNode(cur.right, visited);
        return { routes: r.routes, hasEmpty: true, hasUnknown: r.hasUnknown };
      }
      if (cur.operatorToken.kind === ts.SyntaxKind.BarBarToken || cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
        const l = evalNode(cur.left, visited);
        const r = evalNode(cur.right, visited);
        return {
          routes: [...l.routes, ...r.routes],
          hasEmpty: l.hasEmpty || r.hasEmpty,
          hasUnknown: l.hasUnknown || r.hasUnknown,
        };
      }
      return { routes: [], hasEmpty: false, hasUnknown: true };
    }

    if (ts.isIdentifier(cur)) {
      const rec = binder?.resolveRef ? binder.resolveRef(cur) : null;
      if (rec?.kind === 'const' && !rec.reassigned && !rec.urlMutated && rec.initExpr && !visited.has(rec)) {
        const nv = new Set(visited);
        nv.add(rec);
        const sub = evalNode(rec.initExpr, nv);
        const useLine = lineAt(ast, cur);
        return {
          routes: sub.routes.map(item => ({
            ...item,
            evidenceLines: [...new Set([...(item.evidenceLines || []), rec.line, useLine])],
          })),
          hasEmpty: sub.hasEmpty,
          hasUnknown: sub.hasUnknown,
        };
      }
      if (rec?.kind === 'import') {
        return {
          routes: [{
            staticPath: null,
            segments: [],
            symPrefix: cur.text,
            tailSegments: [],
            defLine: lineAt(ast, cur),
            evidenceLines: [lineAt(ast, cur)],
          }],
          hasEmpty: false,
          hasUnknown: false,
        };
      }
      return { routes: [], hasEmpty: false, hasUnknown: true };
    }

    if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression)) {
      const rec = binder?.resolveRef ? binder.resolveRef(cur.expression) : null;
      const helper = constHelperReturns.get(cur.expression.text);
      if (helper && rec && helper.declRec && rec === helper.declRec && !rec.reassigned && !rec.urlMutated) {
        const callLine = lineAt(ast, cur);
        return {
          routes: helper.variants
            .filter(v => !v.isExternal && v.staticPath && v.staticPath.startsWith('/'))
            .map(v => ({
              staticPath: v.staticPath,
              segments: v.segments,
              symPrefix: null,
              tailSegments: [],
              defLine: helper.line,
              evidenceLines: [helper.line, callLine],
            })),
          hasEmpty: false,
          hasUnknown: helper.variants.some(v => v.isExternal || !v.staticPath || !v.staticPath.startsWith('/')),
        };
      }
      return { routes: [], hasEmpty: false, hasUnknown: true };
    }

    if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur) || ts.isTemplateExpression(cur)) {
      const single = resolveExpressionToRoute(cur, constBindings, new Map(), ast, binder);
      if (single && !single.isExternal && single.staticPath && single.staticPath.startsWith('/')) {
        return {
          routes: [{
            staticPath: single.staticPath,
            segments: single.segments,
            symPrefix: null,
            tailSegments: [],
            defLine: single.line,
            evidenceLines: [single.line],
          }],
          hasEmpty: false,
          hasUnknown: false,
        };
      }
      if (ts.isTemplateExpression(cur) && !cur.head.text && cur.templateSpans.length > 0) {
        const sp0 = cur.templateSpans[0];
        if (ts.isIdentifier(sp0.expression) && binder?.resolveRef?.(sp0.expression)?.kind === 'import') {
          const navSym = extractNavVariantsSymbolic(cur, constBindings, binder, ast);
          if (navSym.length > 0) {
            return {
              routes: navSym.map(v => ({ ...v, evidenceLines: [lineAt(ast, cur)] })),
              hasEmpty: false,
              hasUnknown: false,
            };
          }
        }
      }
      return { routes: [], hasEmpty: false, hasUnknown: true };
    }

    return { routes: [], hasEmpty: false, hasUnknown: true };
  }

  const raw = evalNode(expr);
  const byKey = new Map();
  for (const r of raw.routes) {
    const key = r.symPrefix ? `sym:${r.symPrefix}:${r.tailSegments.join('/')}` : r.staticPath;
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...r, evidenceLines: [...new Set(r.evidenceLines || [])] });
    } else {
      existing.evidenceLines = [...new Set([...existing.evidenceLines, ...(r.evidenceLines || [])])];
    }
  }
  const uniqueRoutes = [...byKey.values()];
  const unambiguous =
    !raw.hasUnknown &&
    uniqueRoutes.length === 1 &&
    !uniqueRoutes[0].symPrefix;
  return {
    routes: uniqueRoutes,
    hasEmpty: raw.hasEmpty,
    hasUnknown: raw.hasUnknown,
    unambiguous,
  };
}

function findEnclosingParam0(node) {
  let cur = node.parent;
  while (cur) {
    if ((ts.isFunctionDeclaration(cur) || ts.isFunctionExpression(cur) || ts.isArrowFunction(cur)) && cur.parameters?.length) {
      if (ts.isIdentifier(cur.parameters[0].name)) return cur.parameters[0].name.text;
      return null;
    }
    cur = cur.parent;
  }
  return null;
}

function isInsideCallNamed(node, fnName) {
  let cur = node.parent;
  while (cur) {
    if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.expression.text === fnName) return true;
    cur = cur.parent;
  }
  return false;
}

function findAncestorVariableName(node) {
  let cur = node.parent;
  while (cur) {
    if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) return cur.name.text;
    cur = cur.parent;
  }
  return null;
}

function isInsideCallStartsWith(node, prefix) {
  let cur = node.parent;
  while (cur) {
    if (ts.isCallExpression(cur) && cur.getText().includes(`${prefix}.startsWith`)) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Strips SQL comments while preserving exact 1-based line coordinates and splits
 * statements outside quotes / dollar-quoted blocks into { startLine, endLine, text }.
 */
function parseSqlStatementsWithLines(source) {
  const n = source.length;
  const statements = [];
  let line = 1;
  let stmtBuf = '';
  let stmtStartLine = null;
  let stmtLastNonWsLine = 1;
  let inSingle = false;
  let dollarTag = null;
  let inLineComment = false;
  let inBlockComment = false;

  const pushChar = (ch, curLine) => {
    if (!stmtBuf && /\s/.test(ch)) return;
    if (!stmtBuf) stmtStartLine = curLine;
    stmtBuf += ch;
    if (!/\s/.test(ch)) stmtLastNonWsLine = curLine;
  };

  for (let i = 0; i < n; i++) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';

    if (ch === '\n') {
      if (inLineComment) inLineComment = false;
      if (stmtBuf) pushChar('\n', line);
      line++;
      continue;
    }

    if (inLineComment) continue;

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (dollarTag !== null) {
      pushChar(ch, line);
      if (ch === '$' && source.startsWith(dollarTag, i)) {
        const restTag = dollarTag.slice(1);
        stmtBuf += restTag;
        stmtLastNonWsLine = line;
        i += dollarTag.length - 1;
        dollarTag = null;
      }
      continue;
    }

    if (inSingle) {
      pushChar(ch, line);
      if (ch === '\'' && next === '\'') {
        stmtBuf += '\'';
        i++;
      } else if (ch === '\'') {
        inSingle = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '\'') {
      inSingle = true;
      pushChar(ch, line);
      continue;
    }
    if (ch === '$') {
      const m = /^\$([A-Za-z0-9_]*)\$/.exec(source.slice(i));
      if (m) {
        dollarTag = m[0];
        pushChar('$', line);
        const rest = dollarTag.slice(1);
        stmtBuf += rest;
        stmtLastNonWsLine = line;
        i += dollarTag.length - 1;
        continue;
      }
    }

    if (ch === ';') {
      const trimmed = stmtBuf.trim();
      if (trimmed) {
        statements.push({
          text: trimmed,
          startLine: stmtStartLine ?? stmtLastNonWsLine,
          endLine: stmtLastNonWsLine,
        });
      }
      stmtBuf = '';
      stmtStartLine = null;
      continue;
    }

    pushChar(ch, line);
  }

  const tail = stmtBuf.trim();
  if (tail) {
    statements.push({
      text: tail,
      startLine: stmtStartLine ?? stmtLastNonWsLine,
      endLine: stmtLastNonWsLine,
    });
  }
  return statements;
}

const WMS_FLAG_TBL_SQL = '(?:(?:"?private"?\\s*\\.\\s*)?"?wms_rollout_flags"?)';
const CANONICAL_FLAG_CREATE_RE = new RegExp(
  `^create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${WMS_FLAG_TBL_SQL}\\s*\\(([\\s\\S]+)\\)$`,
  'i',
);
const CANONICAL_FLAG_ALTER_RLS_RE = new RegExp(
  `^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${WMS_FLAG_TBL_SQL}\\s+(?:enable|force)\\s+row\\s+level\\s+security$`,
  'i',
);
const CANONICAL_FLAG_ALTER_DEFAULT_RE = new RegExp(
  `^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${WMS_FLAG_TBL_SQL}\\s+alter(?:\\s+column)?\\s+"?enabled"?\\s+set\\s+default\\s+(true|false)$`,
  'i',
);
const CANONICAL_FLAG_INSERT_RE = new RegExp(
  `^insert\\s+into\\s+${WMS_FLAG_TBL_SQL}\\s*\\(\\s*"?flag_key"?\\s*,\\s*"?enabled"?\\s*\\)\\s*values\\s*\\(\\s*'([a-z0-9_]+)'\\s*,\\s*(true|false)\\s*\\)(?:\\s+on\\s+conflict(?:\\s*\\(\\s*"?flag_key"?\\s*\\))?\\s+do\\s+(?:(nothing)|update\\s+set\\s+(?:(?:"?updated_at"?\\s*=\\s*now\\(\\)\\s*,\\s*)?"?enabled"?\\s*=\\s*(true|false)(?:\\s*,\\s*"?updated_at"?\\s*=\\s*now\\(\\))?)))?$`,
  'i',
);
const CANONICAL_FLAG_UPDATE_RE = new RegExp(
  `^update\\s+(?:only\\s+)?${WMS_FLAG_TBL_SQL}(?:\\s+(?:as\\s+)?[a-z_][a-z0-9_]*)?\\s+set\\s+(?:(?:"?updated_at"?\\s*=\\s*now\\(\\)\\s*,\\s*)?"?enabled"?\\s*=\\s*(true|false)(?:\\s*,\\s*"?updated_at"?\\s*=\\s*now\\(\\))?)(?:\\s+where\\s+(?:[a-z_][a-z0-9_]*\\s*\\.\\s*)?"?flag_key"?\\s*=\\s*'([a-z0-9_]+)')?$`,
  'i',
);
const CANONICAL_FLAG_DELETE_RE = new RegExp(
  `^delete\\s+from\\s+(?:only\\s+)?${WMS_FLAG_TBL_SQL}(?:\\s+(?:as\\s+)?[a-z_][a-z0-9_]*)?(?:\\s+where\\s+(?:[a-z_][a-z0-9_]*\\s*\\.\\s*)?"?flag_key"?\\s*=\\s*'([a-z0-9_]+)')?$`,
  'i',
);
const WMS_FLAG_TARGET_MUTATION_RE = new RegExp(
  `(?:^|[^a-z0-9_])(insert\\s+into|update(?:\\s+only)?|delete\\s+from|merge\\s+into|truncate(?:\\s+table)?(?:\\s+only)?|drop\\s+table(?:\\s+if\\s+exists)?|alter\\s+table(?:\\s+if\\s+exists)?(?:\\s+only)?|create\\s+table(?:\\s+if\\s+not\\s+exists)?|copy)\\s+${WMS_FLAG_TBL_SQL}\\b`,
  'i',
);

function stripSqlCommentsPreservingQuotes(sql) {
  let out = '';
  let inSingle = false;
  let inLine = false;
  let blockDepth = 0;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inLine) {
      if (ch === '\n') {
        inLine = false;
        out += '\n';
      }
      continue;
    }
    if (blockDepth > 0) {
      if (ch === '/' && next === '*') {
        blockDepth++;
        i++;
      } else if (ch === '*' && next === '/') {
        blockDepth--;
        i++;
        if (blockDepth === 0) out += ' ';
      } else if (ch === '\n') {
        out += '\n';
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === '\'' && next === '\'') {
        out += '\'';
        i++;
      } else if (ch === '\'') {
        inSingle = false;
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      inLine = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockDepth = 1;
      i++;
      continue;
    }
    if (ch === '\'') {
      inSingle = true;
    }
    out += ch;
  }
  return out;
}

function splitSqlSingleQuotes(sql) {
  let unquoted = '';
  const literals = [];
  let cur = '';
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingle) {
      if (ch === '\'' && next === '\'') {
        cur += '\'';
        i++;
      } else if (ch === '\'') {
        inSingle = false;
        unquoted += '\'\'';
        literals.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '\'') {
      inSingle = true;
      cur = '';
    } else {
      unquoted += ch;
    }
  }
  if (inSingle && cur) literals.push(cur);
  return { unquoted, literals };
}

function analyzeWmsRolloutStatements(statements) {
  const ops = [];
  for (const st of statements) {
    const flat = st.text.replace(/\s+/g, ' ').trim();
    if (!/\bwms_rollout_flags\b/i.test(flat)) continue;

    const isDoOrRoutine = /^do\b/i.test(flat) || /^create\s+(?:or\s+replace\s+)?(?:function|procedure)\b/i.test(flat);
    if (isDoOrRoutine) {
      const cleaned = stripSqlCommentsPreservingQuotes(st.text);
      const { unquoted, literals } = splitSqlSingleQuotes(cleaned);
      const unquotedFlat = unquoted.replace(/\s+/g, ' ').trim();
      if (WMS_FLAG_TARGET_MUTATION_RE.test(unquotedFlat)) {
        ops.push({
          op: 'ambiguous-mutation',
          reason: 'procedural DO/function SQL mutates wms_rollout_flags',
          startLine: st.startLine,
          endLine: st.endLine,
        });
        continue;
      }
      const hasMutatingLiteral = literals.some(lit => {
        const litFlat = stripSqlCommentsPreservingQuotes(lit).replace(/\s+/g, ' ').trim();
        if (!/\bwms_rollout_flags\b/i.test(litFlat)) return false;
        if (/^revoke\b/i.test(litFlat)) return false;
        return WMS_FLAG_TARGET_MUTATION_RE.test(litFlat);
      });
      if (hasMutatingLiteral) {
        ops.push({
          op: 'ambiguous-mutation',
          reason: 'dynamic SQL literal in DO/function mutates wms_rollout_flags',
          startLine: st.startLine,
          endLine: st.endLine,
        });
      }
      continue;
    }

    const { unquoted } = splitSqlSingleQuotes(flat);
    const unquotedFlat = unquoted.replace(/\s+/g, ' ').trim();

    if (/^create\s+table\b/i.test(unquotedFlat)) {
      if (!CANONICAL_FLAG_CREATE_RE.test(flat)) {
        ops.push({
          op: 'ambiguous-mutation',
          resetColumnDefault: true,
          reason: 'unrecognized CREATE TABLE on wms_rollout_flags',
          startLine: st.startLine,
          endLine: st.endLine,
        });
        continue;
      }
      const defMatches = [...flat.matchAll(/\b"?enabled"?\s+boolean(?:\s+not\s+null)?\s+default\s+(true|false)\b/gi)];
      const columnDefault = defMatches.length === 1 ? defMatches[0][1].toLowerCase() === 'true' : null;
      ops.push({
        op: 'create-table',
        columnDefault,
        startLine: st.startLine,
        endLine: st.endLine,
      });
      continue;
    }

    if (/^alter\s+table\b/i.test(unquotedFlat)) {
      if (CANONICAL_FLAG_ALTER_RLS_RE.test(flat)) continue;
      const setDef = CANONICAL_FLAG_ALTER_DEFAULT_RE.exec(flat);
      if (setDef) {
        ops.push({
          op: 'alter-default',
          columnDefault: setDef[1].toLowerCase() === 'true',
          startLine: st.startLine,
          endLine: st.endLine,
        });
        continue;
      }
      ops.push({
        op: 'ambiguous-mutation',
        resetColumnDefault: true,
        reason: 'unrecognized ALTER TABLE on wms_rollout_flags',
        startLine: st.startLine,
        endLine: st.endLine,
      });
      continue;
    }

    if (/^revoke\b/i.test(unquotedFlat) || /^grant\b/i.test(unquotedFlat) || /^comment\s+on\b/i.test(unquotedFlat)) {
      continue;
    }

    if (new RegExp(`\\binsert\\s+into\\s+${WMS_FLAG_TBL_SQL}\\b`, 'i').test(unquotedFlat)) {
      const insMatch = CANONICAL_FLAG_INSERT_RE.exec(flat);
      if (!insMatch) {
        ops.push({
          op: 'ambiguous-mutation',
          reason: 'unrecognized INSERT/ON CONFLICT on wms_rollout_flags',
          startLine: st.startLine,
          endLine: st.endLine,
        });
        continue;
      }
      const flagKey = insMatch[1].toLowerCase();
      if (flagKey === 'wms_e2_enabled') {
        const value = insMatch[2].toLowerCase() === 'true';
        const onConflict = insMatch[3]
          ? 'do-nothing'
          : insMatch[4]
            ? 'do-update'
            : null;
        const updateValue = insMatch[4] ? insMatch[4].toLowerCase() === 'true' : null;
        ops.push({
          op: 'insert',
          flag: 'wms_e2_enabled',
          value,
          onConflict,
          updateValue,
          startLine: st.startLine,
          endLine: st.endLine,
        });
      }
      continue;
    }

    if (new RegExp(`\\bupdate\\s+(?:only\\s+)?${WMS_FLAG_TBL_SQL}\\b`, 'i').test(unquotedFlat)) {
      const updMatch = CANONICAL_FLAG_UPDATE_RE.exec(flat);
      if (!updMatch) {
        ops.push({
          op: 'ambiguous-mutation',
          reason: 'unrecognized UPDATE on wms_rollout_flags',
          startLine: st.startLine,
          endLine: st.endLine,
        });
        continue;
      }
      const whereKey = updMatch[2]?.toLowerCase() || null;
      if (!whereKey || whereKey === 'wms_e2_enabled') {
        ops.push({
          op: 'update',
          flag: 'wms_e2_enabled',
          value: updMatch[1].toLowerCase() === 'true',
          startLine: st.startLine,
          endLine: st.endLine,
        });
      }
      continue;
    }

    if (new RegExp(`\\bdelete\\s+from\\s+(?:only\\s+)?${WMS_FLAG_TBL_SQL}\\b`, 'i').test(unquotedFlat)) {
      const delMatch = CANONICAL_FLAG_DELETE_RE.exec(flat);
      if (!delMatch) {
        ops.push({
          op: 'ambiguous-mutation',
          reason: 'unrecognized DELETE on wms_rollout_flags',
          startLine: st.startLine,
          endLine: st.endLine,
        });
        continue;
      }
      const whereKey = delMatch[1]?.toLowerCase() || null;
      if (!whereKey || whereKey === 'wms_e2_enabled') {
        ops.push({
          op: 'delete',
          flag: 'wms_e2_enabled',
          startLine: st.startLine,
          endLine: st.endLine,
        });
      }
      continue;
    }

    if (WMS_FLAG_TARGET_MUTATION_RE.test(unquotedFlat) || !/^(?:select|with\b[\s\S]*\bselect|create\s+policy|analyze|vacuum)\b/i.test(unquotedFlat)) {
      ops.push({
        op: 'ambiguous-mutation',
        resetColumnDefault: true,
        reason: 'unrecognized or ambiguous SQL statement on wms_rollout_flags',
        startLine: st.startLine,
        endLine: st.endLine,
      });
    }
  }
  return ops;
}

function extractSqlFileFacts(filePath, source) {
  const statements = parseSqlStatementsWithLines(source);
  const tablesDefined = [];
  const functionsDefined = [];
  const policies = [];
  const bucketsDefined = [];

  for (const st of statements) {
    // Deliberately limited to literal INSERT of the first row, with id as the first column.
    if (/^supabase\/migrations\/\d+_[^/]+\.sql$/.test(filePath)) {
      const bucket = /^\s*insert\s+into\s+storage\.buckets\s*\(\s*id\s*(?:,[a-z0-9_,\s]+)?\)\s*values\s*\(\s*'([a-z0-9][a-z0-9._-]*)'\s*,/i.exec(st.text);
      if (bucket) bucketsDefined.push({schema: 'storage', name: bucket[1], line: st.startLine});
    }
    const tbl = /^\s*create\s+table\s+(?:if\s+not\s+exists\s+)?(?:([a-z0-9_]+)\.)?([a-z0-9_]+)/i.exec(st.text);
    if (tbl) {
      tablesDefined.push({ schema: tbl[1] || 'public', name: tbl[2], line: st.startLine });
    }
    const fn = /^\s*create\s+(?:or\s+replace\s+)?function\s+(?:([a-z0-9_]+)\.)?([a-z0-9_]+)\s*\(/i.exec(st.text);
    if (fn) {
      functionsDefined.push({ schema: fn[1] || 'public', name: fn[2], line: st.startLine });
    }
    const pol = /^\s*create\s+policy\s+([a-z0-9_]+)\s+on\s+(?:([a-z0-9_]+)\.)?([a-z0-9_]+)/i.exec(st.text.replace(/\s+/g, ' '));
    if (pol) {
      policies.push({ name: pol[1], table: pol[3], line: st.startLine });
    }
  }

  const rolloutOps = analyzeWmsRolloutStatements(statements);

  return {
    kind: 'sql',
    path: filePath,
    tablesDefined,
    functionsDefined,
    bucketsDefined,
    policies,
    rolloutOps,
  };
}

function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && (quote === '\'' || line[i - 1] !== '\\')) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"') quote = ch;
    else if (ch === '#') return line.slice(0, i);
  }
  return line;
}

// Conservative structural check for literal root test declarations; not a YAML interpreter or runtime proof.
function rootCiTestDeclarations(source, invocations) {
  const lines=source.split(/\r?\n/).map((text,i)=>({text:stripYamlComment(text).trimEnd(),line:i+1}));
  const active=lines.filter(x=>x.text.trim());
  // Reject ambiguous root/job layout, anchors, aliases, duplicate defaults/jobs; never guess cwd.
  if(active.some(x=>/^\t|^ +\t|^(?: {0}| {4})defaults\s*:/.test(x.text)||
    (/^(?: {0}| {4})\S/.test(x.text)&&! /^(?: {0}| {4})[a-zA-Z0-9_-]+\s*:/.test(x.text))||
    /^(?: {0}| {2}| {4}| {6}| {8})(?:[^:]*:\s*)?(?:[&*][A-Za-z0-9_-]+|<<\s*:)/.test(x.text)))return [];
  const jobs=active.filter(x=>/^jobs\s*:/.test(x.text));
  if(jobs.length!==1||jobs[0].text!=='jobs:')return [];
  const blocks=[];let current=null;
  for(const x of active.filter(x=>x.line>jobs[0].line)){
    if(/^\S/.test(x.text))break;
    const match=/^  ([a-zA-Z0-9_-]+):$/.exec(x.text);
    if(match){current={name:match[1],lines:[]};blocks.push(current);}
    else if(/^ {1,2}\S/.test(x.text))return [];
    else if(current)current.lines.push(x);
  }
  if(new Set(blocks.map(b=>b.name)).size!==blocks.length)return [];
  const out=[];
  for(const block of blocks){
    const steps=block.lines.filter(x=>/^    steps\s*:/.test(x.text));
    if(steps.length!==1||steps[0].text!=='    steps:')continue;
    const parts=[];let part=null;
    for(const x of block.lines.filter(x=>x.line>steps[0].line)){
      if(/^    \S/.test(x.text))break;
      if(/^      -(?:\s|$)/.test(x.text)){part=[];parts.push(part);}
      if(part)part.push(x);
    }
    const keys=part=>part.map((x,i)=>({text:i===0?x.text.replace(/^      -\s*/,''):x.text.startsWith('        ')&&!x.text.startsWith('         ')?x.text.slice(8):null,line:x.line})).filter(x=>x.text!==null);
    const checkout=parts[0];
    if(!checkout)continue;
    const firstKeys=keys(checkout);
    const uses=firstKeys.filter(x=>/^uses\s*:/.test(x.text));
    // Require first step standard checkout, no path, condition, ref, or repository override.
    if(uses.length!==1||!/^uses:\s+actions\/checkout@v4$/.test(uses[0].text)||
      new Set(firstKeys.map(x=>x.text.split(':')[0].trim())).size!==firstKeys.length||
      firstKeys.some(x=>!/^(?:name:\s+.+|uses:\s+actions\/checkout@v4|with:)$/.test(x.text))||
      checkout.some((x,i)=>i>0&&/^ {9,}\S/.test(x.text)&&!/^ {10}(?:fetch-depth:\s+\d+|persist-credentials:\s+(?:true|false))$/.test(x.text)))continue;
    // A second checkout can change workspace identity; do not credit either test declaration.
    if(parts.slice(1).some(p=>keys(p).some(x=>/^uses:\s+actions\/checkout@/.test(x.text))))continue;
    for(const p of parts.slice(1)){
      const sk=keys(p);
      const run=sk.filter(x=>/^run\s*:/.test(x.text));
      if(run.length!==1||sk.some(x=>!/^(?:name|env|run|if|timeout-minutes|continue-on-error)\s*:/.test(x.text))||
        new Set(sk.map(x=>x.text.split(':')[0].trim())).size!==sk.length||
        p.some(x=>x.line>run[0].line&&/^ {9,}\S/.test(x.text)))continue;
      const match=/^run:\s+(.+)$/.exec(run[0].text);
      if(!match)continue;
      const inv=invocations.find(v=>v.line===run[0].line);
      if(!inv)continue;
      const evidence=[uses[0].line,run[0].line];
      if(inv.kind==='test'){
        for(const target of literalTestPreloads(match[1]))out.push({kind:'preload',target,evidence});
      }else if(inv.kind==='suite'&&/^pnpm[ \t]+test$/.test(match[1])){
        out.push({kind:'suite',target:'package.json',evidence});
      }
    }
  }
  return out;
}

function matchV8CiLine(trimmed) {
  const pyVer = PYTHON_VERIFIER_POSTGRES_RE.exec(trimmed);
  if (pyVer) {
    return { runner: 'python3', script: pyVer[1], args: ['--postgres'], kind: 'verifier' };
  }
  const nodeRun = NODE_STRIP_SCRIPT_RE.exec(trimmed);
  if (nodeRun) {
    return { runner: 'node', target: nodeRun[1], kind: nodeRun[1].startsWith('tests/') ? 'test' : 'script' };
  }
  if (/^pnpm\s+test$/.test(trimmed)) {
    return { runner: 'pnpm', script: 'pnpm test', kind: 'suite' };
  }
  if (/^pnpm\s+(?:lint|typecheck|build)$/.test(trimmed)) {
    return { runner: 'pnpm', script: trimmed, kind: 'check' };
  }
  return null;
}

function findLiteralPyVerifierReferences(ciSource) {
  const byScript = new Map();
  const lines = ciSource.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const active = stripYamlComment(lines[i]);
    if (!active.trim()) continue;
    LITERAL_PY_VERIFIER_RE.lastIndex = 0;
    let m;
    while ((m = LITERAL_PY_VERIFIER_RE.exec(active)) !== null) {
      const sp = m[1];
      if (!byScript.has(sp)) byScript.set(sp, []);
      if (!byScript.get(sp).includes(i + 1)) byScript.get(sp).push(i + 1);
    }
  }
  return byScript;
}

function extractCiWorkflowFacts(filePath, source) {
  const lines = source.split(/\r?\n/);
  const triggers = [];
  let manualLine = null;
  let inOn = false;
  let onIndent = null;
  let migrationFileEnv = null;

  for (let i = 0; i < lines.length; i++) {
    const active = stripYamlComment(lines[i]);
    const trimmed = active.trim();
    if (!trimmed) continue;
    const indent = active.search(/\S/);
    const envMig = /^MIGRATION_FILE\s*:\s*['"]?(supabase\/migrations\/[^'"\s]+)['"]?$/.exec(trimmed);
    if (envMig) migrationFileEnv = { path: envMig[1], line: i + 1 };

    if (/^on\s*:/.test(trimmed) && indent === 0) {
      inOn = true;
      onIndent = 0;
      const inline = trimmed.slice(3).trim();
      if (inline.includes('workflow_dispatch')) {
        triggers.push('workflow_dispatch');
        manualLine = i + 1;
      }
      if (inline.includes('push')) triggers.push('push');
      if (inline.includes('pull_request')) triggers.push('pull_request');
      continue;
    }
    if (inOn) {
      if (indent <= onIndent && trimmed) {
        inOn = false;
      } else {
        const key = /^([A-Za-z0-9_-]+)\s*:/.exec(trimmed)?.[1];
        if (key && indent <= 2 && !triggers.includes(key)) {
          triggers.push(key);
          if (key === 'workflow_dispatch') manualLine = i + 1;
        }
      }
    }
  }

  const invocations = [];
  let currentJob = 'default';
  let inJobs = false;
  let jobsChildIndent = null;
  let stepsIndent = null;
  let stepSeqIndent = null;
  let stepKeyIndent = null;
  let currentStepName = null;
  let runBlockIndent = null;
  let runBlockSafe = true;
  let runBlockPending = [];
  let psqlPrecondState = 0;

  const flushBlock = () => {
    if (runBlockIndent !== null && runBlockSafe && psqlPrecondState === 0) {
      for (const hit of runBlockPending) invocations.push(hit);
    }
    runBlockIndent = null;
    runBlockSafe = true;
    runBlockPending = [];
    psqlPrecondState = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const active = stripYamlComment(lines[i]);
    const trimmed = active.trim();
    if (!trimmed) continue;
    const indent = active.search(/\S/);
    const lineNum = i + 1;

    if (runBlockIndent !== null) {
      if (indent > runBlockIndent) {
        if (runBlockSafe) {
          if (psqlPrecondState === 0 && trimmed === PSQL_PRECOND_LINE_1) {
            psqlPrecondState = 1;
          } else if (psqlPrecondState === 1 && trimmed === PSQL_PRECOND_LINE_2) {
            psqlPrecondState = 2;
          } else if (psqlPrecondState === 2 && trimmed === PSQL_PRECOND_LINE_3) {
            psqlPrecondState = 0;
          } else if (psqlPrecondState !== 0) {
            runBlockSafe = false;
            runBlockPending = [];
          } else {
            const hit = matchV8CiLine(trimmed);
            if (hit) {
              runBlockPending.push({ ...hit, line: lineNum, job: currentJob, step: currentStepName });
            } else if (!SAFE_RM_LINE_RE.test(trimmed)) {
              runBlockSafe = false;
              runBlockPending = [];
            }
          }
        }
        continue;
      }
      flushBlock();
    }

    if (indent === 0) {
      inJobs = /^jobs\s*:/.test(trimmed);
      stepsIndent = null;
      stepSeqIndent = null;
      stepKeyIndent = null;
      continue;
    }

    // A job header dedents out of the previous steps block. Reset that context first,
    // otherwise the new job is skipped and subsequent invocations inherit the prior job.
    if (stepsIndent !== null && indent <= stepsIndent) {
      stepsIndent = null;
      stepSeqIndent = null;
      stepKeyIndent = null;
      currentStepName = null;
    }

    if (inJobs && stepsIndent === null) {
      const jm = /^([A-Za-z0-9_-]+)\s*:\s*$/.exec(trimmed);
      if (jm && (jobsChildIndent === null || indent === jobsChildIndent)) {
        jobsChildIndent = indent;
        currentJob = jm[1];
        continue;
      }
    }

    if (stepsIndent === null) {
      if (/^steps\s*:\s*$/.test(trimmed)) {
        stepsIndent = indent;
        stepSeqIndent = null;
        stepKeyIndent = null;
        currentStepName = null;
      }
      continue;
    }

    const itemMatch = active.match(/^(\s*)-(.*)$/);
    if (itemMatch) {
      const dashIndent = itemMatch[1].length;
      const afterDash = itemMatch[2];
      const validDash = dashIndent >= stepsIndent && (!afterDash.length || /^\s/.test(afterDash));
      if (validDash && (stepSeqIndent === null || dashIndent === stepSeqIndent)) {
        stepSeqIndent = dashIndent;
        stepKeyIndent = null;
        currentStepName = null;
        const rest = afterDash.trim();
        if (rest) {
          const keyIndent = dashIndent + 1 + afterDash.search(/\S/);
          stepKeyIndent = keyIndent;
          const nm = /^name\s*:\s*(.+)$/.exec(rest);
          if (nm) currentStepName = nm[1].replace(/^['"]|['"]$/g, '');
          const rm = /^run\s*:\s*(.*)$/.exec(rest);
          if (rm) {
            const rhs = rm[1].trim();
            if (/^\|[+-]?\d*$/.test(rhs)) {
              runBlockIndent = keyIndent;
              runBlockSafe = true;
              runBlockPending = [];
              psqlPrecondState = 0;
            } else if (rhs && !/^>[+-]?\d*$/.test(rhs)) {
              const hit = matchV8CiLine(rhs);
              if (hit) invocations.push({ ...hit, line: lineNum, job: currentJob, step: currentStepName });
            }
          }
        }
        continue;
      }
    }

    if (stepSeqIndent !== null && indent > stepSeqIndent) {
      if (stepKeyIndent === null) stepKeyIndent = indent;
      if (indent === stepKeyIndent) {
        const nm = /^name\s*:\s*(.+)$/.exec(trimmed);
        if (nm) currentStepName = nm[1].replace(/^['"]|['"]$/g, '');
        const rm = /^run\s*:\s*(.*)$/.exec(trimmed);
        if (rm) {
          const rhs = rm[1].trim();
          if (/^\|[+-]?\d*$/.test(rhs)) {
            runBlockIndent = indent;
            runBlockSafe = true;
            runBlockPending = [];
            psqlPrecondState = 0;
          } else if (rhs && !/^>[+-]?\d*$/.test(rhs)) {
            const hit = matchV8CiLine(rhs);
            if (hit) invocations.push({ ...hit, line: lineNum, job: currentJob, step: currentStepName });
          }
        }
      }
    }
  }
  flushBlock();

  const v7WmsNode = parseCiVerifierInvocations(source);
  const v7AuditNode = parseCiVerifierInvocations(source, /^scripts\/[A-Za-z0-9._/-]*verify-[A-Za-z0-9._-]+\.mjs$/);
  const combinedNode = new Map();
  for (const m of [v7WmsNode, v7AuditNode]) {
    for (const [script, hitLines] of m) {
      for (const ln of hitLines) {
        const key = `${script}:${ln}`;
        if (!combinedNode.has(key)) combinedNode.set(key, { runner: 'node', script, line: ln, kind: 'verifier' });
      }
    }
  }

  const unaccreditedWmsRefs = [];
  const literalRefs = findLiteralCiVerifierReferences(source);
  for (const [script, refLines] of literalRefs) {
    if (!v7WmsNode.has(script)) {
      unaccreditedWmsRefs.push({ script, lines: refLines });
    }
  }
  const accreditedPySet = new Set(invocations.filter(inv => inv.runner === 'python3').map(inv => inv.script));
  const literalPyRefs = findLiteralPyVerifierReferences(source);
  for (const [script, refLines] of literalPyRefs) {
    if (!accreditedPySet.has(script)) {
      unaccreditedWmsRefs.push({ script, lines: refLines });
    }
  }

  const mobileDeclaration=mobileCiTypecheckDeclaration(filePath,source);
  return {
    kind: 'ci',
    path: filePath,
    triggers,
    manual: triggers.includes('workflow_dispatch') && triggers.length === 1,
    hasWorkflowDispatch: triggers.includes('workflow_dispatch'),
    manualLine,
    migrationFileEnv,
    nodeVerifiers: [...combinedNode.values()].sort((a, b) => a.line - b.line),
    v8Invocations: invocations,
    rootTestDeclarations: rootCiTestDeclarations(source,invocations),
    ...(mobileDeclaration?{mobileTypecheckDeclaration:mobileDeclaration}:{}),
    unaccreditedWmsRefs,
  };
}

function extractCssFacts(filePath, source) {
  const imports = [];
  const re = /@import\s+['"]([^'"]+)['"]/g;
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let m;
    while ((m = re.exec(lines[i])) !== null) {
      imports.push({ spec: m[1], line: i + 1 });
    }
  }
  return { kind: 'css', path: filePath, cssImports: imports };
}

function extractMarkdownDocMentions(filePath, source) {
  const docMentions = [];
  const lines = source.split(/\r?\n/);
  const re = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/(?:api|auth|regulatory)\/[A-Za-z0-9_.\-\[\]\/<>?=&]+)/g;
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    let m;
    while ((m = re.exec(lineText)) !== null) {
      const rawPath = m[2].replace(/<[^>]+>/g, 'dyn');
      const parts = parseStaticPathParts(rawPath);
      docMentions.push({
        method: m[1],
        targetPath: parts.normalized,
        segments: parts.segments,
        path: filePath,
        line: i + 1,
        sample: lineText.trim().slice(0, 120),
      });
    }
  }
  return { kind: 'doc', path: filePath, docMentions };
}

export function analyzeFileFacts(filePath, blobSha, source, tsPathsSet) {
  if (ENTRY_CONFIG.has(filePath)) return { path: filePath, blob: blobSha, ...extractEntryConfigFacts(filePath, source) };
  if (/\.ya?ml$/.test(filePath)) {
    return { path: filePath, blob: blobSha, ...extractCiWorkflowFacts(filePath, source) };
  }
  if (/^docs\/(?!ai\/).*\.md$/i.test(filePath)) {
    return { path: filePath, blob: blobSha, ...extractMarkdownDocMentions(filePath, source) };
  }
  if (filePath.endsWith('.sql')) {
    if(/^supabase\/bootstrap\/(?:git-only-sql\/)?[^/]+\.sql$/.test(filePath))return {path:filePath,blob:blobSha,kind:'bootstrap-sql',origin:filePath.includes('/git-only-sql/')?'git-only-bootstrap':'empty-db-bootstrap'};
    return { path: filePath, blob: blobSha, ...extractSqlFileFacts(filePath, source) };
  }
  if (filePath.endsWith('.css')) {
    return { path: filePath, blob: blobSha, ...extractCssFacts(filePath, source) };
  }
  if (filePath.endsWith('.json')) {
    let parsed = null;
    try { parsed = JSON.parse(source); } catch { parsed = null; }
    return { path: filePath, blob: blobSha, kind: 'json', parsedKeys: parsed && typeof parsed === 'object' ? Object.keys(parsed) : [] };
  }
  if (filePath.endsWith('.py')) {
    return { path: filePath, blob: blobSha, kind: 'py' };
  }
  const registration=extractLiteralTestRegistration(filePath,source);
  return { path: filePath, blob: blobSha, ...extractTsFileFacts(filePath, source, tsPathsSet),
    ...(registration?{testRegistration:registration}:{}) };
}

function buildEntryRecord(fields) {
  const entry = {
    id: fields.id,
    kind: fields.kind,
    path: fields.path,
    line: fields.line ?? 1,
    blob: fields.blob ?? null,
    pattern: fields.pattern ?? null,
    methods: fields.methods ?? [],
    module: fields.module ?? classifyModule(fields.path || ''),
    area: fields.area ?? classifyArea(fields.path || '', fields.kind),
    ...(fields.extra || {}),
  };
  entry.operationId = operationId(entry);
  if (Array.isArray(OPERATION_ALIASES[entry.operationId]) && OPERATION_ALIASES[entry.operationId].length > 0) {
    entry.aliases = [...OPERATION_ALIASES[entry.operationId]];
  }
  return entry;
}

function matchRoutePatternMeta(urlSegments, pattern) {
  const patSegs = pattern === '/' ? [] : pattern.slice(1).split('/');
  const ranks = [];
  let catchAll = false;
  for (let i = 0; i < patSegs.length; i++) {
    const pSeg = patSegs[i];
    if (/^\[\[\.\.\.[^\]]+\]\]$/.test(pSeg)) {
      catchAll = true;
      if (urlSegments.length < i) return null;
      for (let j = i; j < urlSegments.length; j++) ranks.push(1);
      if (urlSegments.length === i) ranks.push(1);
      break;
    }
    if (/^\[\.\.\.[^\]]+\]$/.test(pSeg)) {
      catchAll = true;
      if (urlSegments.length <= i) return null;
      for (let j = i; j < urlSegments.length; j++) ranks.push(2);
      break;
    }
    if (i >= urlSegments.length) return null;
    const uSeg = urlSegments[i];
    if (pSeg.startsWith('[') && pSeg.endsWith(']')) {
      ranks.push(3);
    } else if (pSeg === uSeg) {
      ranks.push(4);
    } else {
      return null;
    }
  }
  if (!catchAll && urlSegments.length !== patSegs.length) return null;
  if (!catchAll) ranks.push(5);
  return ranks;
}

function compareRouteSpecificity(ranksA, ranksB) {
  const minLen = Math.min(ranksA.length, ranksB.length);
  for (let i = 0; i < minLen; i++) {
    if (ranksA[i] !== ranksB[i]) return ranksA[i] - ranksB[i];
  }
  return ranksA.length - ranksB.length;
}

function matchHandlerResolution(urlSegments, handlerEntries) {
  let bestRanks = null;
  let bestGroup = null;
  let bestPatterns = [];
  const groups = new Map();
  for (const h of handlerEntries) {
    if (!groups.has(h.pattern)) groups.set(h.pattern, []);
    groups.get(h.pattern).push(h);
  }
  for (const [pattern, list] of groups) {
    const ranks = matchRoutePatternMeta(urlSegments, pattern);
    if (!ranks) continue;
    const cmp = bestRanks ? compareRouteSpecificity(ranks, bestRanks) : 1;
    if (cmp > 0) {
      bestRanks = ranks;
      bestGroup = list;
      bestPatterns = [pattern];
    } else if (cmp === 0) {
      bestPatterns.push(pattern);
    }
  }
  const patterns=bestPatterns.sort();
  return {handlers:bestGroup&&patterns.length===1?[...bestGroup].sort((a,b)=>a.id.localeCompare(b.id)):[],
    reason:patterns.length>1?'ambiguous-handler-pattern':patterns.length===1?'matched':'no-matching-handler',patterns};
}

function matchHandlersByUrl(urlSegments,handlerEntries){return matchHandlerResolution(urlSegments,handlerEntries).handlers;}

function resolveBestRouteTarget(urlSegments, routeEntries) {
  const groups = new Map();
  for (const r of routeEntries) {
    if (!r.pattern) continue;
    if (!groups.has(r.pattern)) groups.set(r.pattern, []);
    groups.get(r.pattern).push(r);
  }
  let bestPattern = null;
  let bestRanks = null;
  let bestGroup = null;
  let ambiguous = false;
  for (const [pattern, list] of groups) {
    const ranks = matchRoutePatternMeta(urlSegments, pattern);
    if (!ranks) continue;
    const cmp = bestRanks ? compareRouteSpecificity(ranks, bestRanks) : 1;
    if (cmp > 0) {
      bestPattern = pattern;
      bestRanks = ranks;
      bestGroup = list;
      ambiguous = false;
    } else if (cmp === 0) {
      ambiguous = true;
    }
  }
  if (!bestGroup || ambiguous) {
    return { target: null, methodMismatch: false, winningPattern: null, exportedMethods: [] };
  }
  const nonHandlers = bestGroup
    .filter(e => e.kind !== 'handler')
    .sort((a, b) => (a.kind === 'page' ? 0 : 1) - (b.kind === 'page' ? 0 : 1) || a.id.localeCompare(b.id));
  if (nonHandlers.length > 0) {
    return { target: nonHandlers[0], methodMismatch: false, winningPattern: bestPattern, exportedMethods: [] };
  }
  const handlers = bestGroup
    .filter(e => e.kind === 'handler')
    .sort((a, b) => a.id.localeCompare(b.id));
  const getHit = handlers.find(h => h.method === 'GET') || null;
  const exportedMethods = [...new Set(handlers.map(h => h.method))].sort();
  if (getHit) {
    return { target: getHit, methodMismatch: false, winningPattern: bestPattern, exportedMethods };
  }
  return { target: null, methodMismatch: true, winningPattern: bestPattern, exportedMethods };
}

function matchUrlToRouteEntries(urlSegments, routeEntries) {
  return resolveBestRouteTarget(urlSegments, routeEntries).target;
}

function computeFileAnalyses(treeMap, readBlob, options = {}) {
  const analyzeBlob = typeof options.analyzeBlob === 'function' ? options.analyzeBlob : null;
  const eligible = [...treeMap.values()]
    .filter(item => item.type === 'blob' && /^100(?:644|755)$/.test(item.mode) && isEligibleSourcePath(item.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  const tsPathsSet = new Set(
    eligible
      .filter(f => /\.(ts|tsx|js|mjs)$/.test(f.path))
      .map(f => f.path),
  );

  const tsPathsDigest = createHash('sha256').update([...tsPathsSet].join('\n')).digest('hex').slice(0, 16);
  const analyses = new Map();
  const unindexedSourceCandidates=[...treeMap.values()].filter(item=>item.type==='blob'&&/^100(?:644|755)$/.test(item.mode)&&
    /^(app|lib|mobile-driver)\/.*\.(jsx|mts|cts|cjs)$/.test(item.path)&&!CREDENTIAL_PATH_RE.test(item.path)&&!IGNORED_PATH_RE.test(item.path)&&!isEligibleSourcePath(item.path)&&
    /^[a-f0-9]{40}$/.test(item.blobSha||item.sha||'')).map(item=>({path:item.path,blob:item.blobSha??item.sha,
      reason:/^app\/(?:.*\/)?(?:route|page|layout)\.[^.]+$/.test(item.path)?'route-like-source-unindexed':'source-extension-unindexed'})).sort((a,b)=>a.path.localeCompare(b.path));
  const skipped = unindexedSourceCandidates.map(x=>x.path);

  for (const file of eligible) {
    if (file.bytes > MAX_ANALYZED_BYTES) {
      skipped.push(file.path);
      continue;
    }
    const fileBlob = file.blobSha ?? file.sha;
    let facts;
    if (analyzeBlob) {
      facts = analyzeBlob(file.path, fileBlob, tsPathsDigest, () =>
        analyzeFileFacts(file.path, fileBlob, readBlob(fileBlob, file.path), tsPathsSet),
      );
    } else {
      facts = analyzeFileFacts(file.path, fileBlob, readBlob(fileBlob, file.path), tsPathsSet);
    }
    analyses.set(file.path, facts);
  }

  return { eligible, tsPathsSet, analyses, skipped:skipped.sort(), unindexedSourceCandidates };
}

// Enrich fresh or cached per-file facts only after both source blobs have been analyzed.
export function resolveBucketImports(analyses, sourcePaths) {
  const resolved = new Map(analyses);
  const extensions = ['.ts','.tsx','.js','.jsx','.mjs','.mts','.cts','.cjs','.d.ts'];
  const candidatesFor = base => [base, ...extensions.map(e => base+e),
    ...extensions.map(e => base+'/index'+e)].filter(p => sourcePaths.has(p));
  const factories = candidatesFor('lib/supabase-admin');
  if (factories.length !== 1 || !analyses.has(factories[0])) return resolved;
  for (const [path, from] of analyses) {
    for (const use of from.bucketImports || []) {
      if (!/^@\/lib\/[A-Za-z0-9_/-]+$/.test(use.spec) || path.startsWith('mobile-driver/')) continue;
      const base = posix.normalize(use.spec.slice(2));
      if (!base.startsWith('lib/')) continue;
      // Do not guess if multiple files can resolve the same extensionless import,
      // including a file omitted from analysis due to its size.
      const candidates = candidatesFor(base);
      if (candidates.length !== 1) continue;
      const target = candidates[0];
      const facts = analyses.get(target);
      const hits = facts?.exportedBucketLiterals?.filter(x => x.key === use.importedName) || [];
      if (hits.length !== 1 || !/^[a-f0-9]{40}$/.test(facts?.blob || '')) continue;
      const [hit] = hits;
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(hit.value) || !Number.isSafeInteger(hit.line) || hit.line < 1) continue;
      const current = resolved.get(path);
      resolved.set(path, { ...current, dataOps: [...current.dataOps, {
        kind: 'bucket', name: hit.value, line: use.line, owner: use.owner,
        constantEvidence: { path: target, blob: facts.blob, line: hit.line, role: 'bucket-constant' },
      }] });
    }
  }
  return resolved;
}

// Enrich literal imported telemetry calls only using fresh cross-file proof.
export function resolveTelemetryRpcDispatch(analyses, sourcePaths) {
  const resolved=new Map(analyses),helper='lib/platform-telemetry.ts';
  const base='lib/platform-telemetry',extensions=['.ts','.tsx','.js','.jsx','.mjs','.mts','.cts','.cjs','.d.ts'];
  const candidates=[base,...extensions.map(e=>base+e),...extensions.map(e=>base+'/index'+e)].filter(p=>sourcePaths.has(p));
  if(candidates.length!==1||candidates[0]!==helper)return resolved;
  const facts=analyses.get(helper),proof=facts?.telemetryDispatch;
  if(!proof||!/^[a-f0-9]{40}$/.test(facts.blob||'')||!Array.isArray(proof.entries)||
      !Array.isArray(proof.evidence)||!proof.evidence.length||proof.evidence.some(e=>!Number.isSafeInteger(e.line)||e.line<1))return resolved;
  const entries=new Map();
  for(const entry of proof.entries){
    if(!/^[a-z_][a-z0-9_]*$/.test(entry.key)||entry.key==='__proto__'||!/^[a-z_][a-z0-9_]*$/.test(entry.name)||!Number.isSafeInteger(entry.line)||entry.line<1||entries.has(entry.key))return resolved;
    entries.set(entry.key,entry);
  }
  for(const [path,f] of analyses){
    if(path.startsWith('mobile-driver/')||!sourcePaths.has(path))continue;
    for(const use of f.telemetryRpcCalls||[]){
      const entry=entries.get(use.key);
      if(!entry||!Number.isSafeInteger(use.line)||use.line<1||!Number.isSafeInteger(use.importLine)||use.importLine<1||!/^[a-f0-9]{40}$/.test(f.blob||''))continue;
      const current=resolved.get(path);
      resolved.set(path,{...current,dataOps:[...(current.dataOps||[]),{
        kind:'rpc',name:entry.name,line:use.line,owner:use.owner,restRpc:{via:'supabase-rest-rpc-dispatch',dispatchKey:use.key,
          sourceEvidence:[{role:'rpc-dispatch-import',line:use.importLine}]},
        relationEvidence:[{path:helper,blob:facts.blob,line:entry.line,role:'rpc-dispatch-map'},
          ...proof.evidence.map(e=>({...e,path:helper,blob:facts.blob}))],
      }]});
    }
  }
  return resolved;
}

// Only after exact factory proof in this Git tree, fold finite list/tuple table
// witnesses into R7. Do not infer the contents or state of any table.
const ACE_FACTORY_PATHS={admin:'lib/supabase-admin.ts',ssr:'lib/supabase/server.ts'};
function resolveColumnFactories(treeMap,effective){
  const factoryResolutionByKind={},factoryEvidenceByKind={};
  const exts=['.ts','.tsx','.js','.jsx','.mjs','.mts','.cts','.cjs','.d.ts'];
  for(const [kind,path] of Object.entries(ACE_FACTORY_PATHS)){
    const stem=path.slice(0,-3);
    const candidates=[stem,...exts.map(e=>stem+e),...exts.map(e=>stem+'/index'+e),stem+'/package.json']
      .filter(p=>treeMap.has(p)).map(p=>{const e=treeMap.get(p);return {path:p,blob:e.blobSha,type:e.type,mode:e.mode};});
    const valid=candidates.every(e=>/^[a-f0-9]{40}$/.test(e.blob||'')&&
      (e.type==='blob'&&['100644','100755','120000'].includes(e.mode)||e.type==='commit'&&e.mode==='160000'));
    const [only]=candidates,f=effective.get(path),proof=f?.adminFactoryProof;
    const verified=valid&&candidates.length===1&&only.path===path&&only.type==='blob'&&['100644','100755'].includes(only.mode)&&
      f?.blob===only.blob&&proof?.clientKind===kind&&[proof.importLine,proof.returnLine].every(n=>Number.isSafeInteger(n)&&n>0);
    factoryResolutionByKind[kind]={path,candidates,status:!valid?'invalid-tree':verified?'verified':candidates.length>1?'ambiguous':'unproven',withheldDirectCount:0};
    if(verified)factoryEvidenceByKind[kind]={path,blob:f.blob,importLine:proof.importLine,returnLine:proof.returnLine};
  }
  return {factoryResolutionByKind,factoryEvidenceByKind};
}

function addProvenFiniteTableOps(effective,factoryEvidenceByKind){
  const next=new Map(effective);
  for(const [p,facts] of effective){
    const rows=[...(facts.finiteTableOps||[])];
    for(const c of facts.columnObservations||[])if(c.origin==='literal-tuple-map'&&c.tupleEvidence){
      rows.push({...c,via:'finite-table-tuple',definitionLine:c.tupleEvidence.definitionLine,mapLine:c.tupleEvidence.mapLine,elementIndex:c.tupleEvidence.tupleIndex});
    }
    const seen=new Set(),ops=[];
    for(const row of rows){
      const proof=factoryEvidenceByKind[row.clientKind];
      if(!proof||proof.path!==row.factoryPath||!/^[a-f0-9]{40}$/.test(proof.blob||'')||!/^[a-f0-9]{40}$/.test(facts.blob||'')||
        ![row.tableLiteralLine,row.fromLine,row.definitionLine,row.mapLine,row.clientBindingLine,row.factoryImportLine,proof.importLine,proof.returnLine].every(n=>Number.isSafeInteger(n)&&n>0)||
        !Number.isSafeInteger(row.elementIndex)||row.elementIndex<0)continue;
      const key=JSON.stringify([row.via,row.table,row.owner,row.fromLine,row.mapLine,row.elementIndex]);if(seen.has(key))continue;seen.add(key);
      const points=[[row.tableLiteralLine,'finite-table-literal'],[row.definitionLine,'finite-list-definition'],[row.mapLine,row.via==='finite-table-local-call'?'finite-helper-call':'finite-map-call'],
        [row.clientBindingLine,'client-binding'],[row.factoryImportLine,'factory-import']];
      ops.push({kind:'table',name:row.table,owner:row.owner,line:row.fromLine,finiteTable:row.via,
        relationEvidence:[...points.map(([line,role])=>({path:p,blob:facts.blob,line,role})),
          {path:row.factoryPath,blob:proof.blob,line:proof.importLine,role:'factory-provider-import'},
          {path:row.factoryPath,blob:proof.blob,line:proof.returnLine,role:'factory-return'}]});
    }
    if(ops.length)next.set(p,{...facts,dataOps:[...(facts.dataOps||[]),...ops]});
  }
  return next;
}

function collectEntriesFromAnalyses(eligible, analyses) {
  const entries = [];
  const dataItems = new Map();
  const ensureData = (dataType, name) => {
    const key = `${dataType}:${name}`;
    if (!dataItems.has(key)) {
      dataItems.set(key, { dataType, name, sqlDefs: [], codeRefs: [], rlsPolicies: [] });
    }
    return dataItems.get(key);
  };

  for (const file of eligible) {
    const p = file.path;
    const fileBlob = file.blobSha ?? file.sha;
    const facts = analyses.get(p);
    if (!facts || facts.kind === 'doc') continue;

    if (/^app\/demo\/(?:.*\/)?page\.(?:tsx|ts|jsx|js)$/.test(p)) {
      const pattern = routePatternFromPath(p, 'demo');
      entries.push(buildEntryRecord({
        id: `demo:${pattern}`,
        kind: 'demo',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern,
        area: 'demo',
      }));
    } else if (/^app\/(?:.*\/)?page\.(?:tsx|ts|jsx|js)$/.test(p)) {
      const pattern = routePatternFromPath(p, 'page');
      entries.push(buildEntryRecord({
        id: `page:${pattern}`,
        kind: 'page',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern,
      }));
    } else if (/^app\/(?:.*\/)?route\.(?:ts|tsx|js|mjs)$/.test(p)) {
      const pattern = routePatternFromPath(p, 'handler');
      const sorted = facts.handlersExported || [];
      const routeMethods = sorted.map(h => h.method);
      if (sorted.length > 0) {
        for (const h of sorted) {
          entries.push(buildEntryRecord({
            id: `api:${h.method} ${pattern}`,
            kind: 'handler',
            path: p,
            line: h.line,
            blob: fileBlob,
            pattern,
            methods: [h.method],
            extra: {
              method: h.method,
              localName: h.localName,
              routeMethods,
              externalToApiDir: !p.startsWith('app/api/'),
            },
          }));
        }
      } else {
        entries.push(buildEntryRecord({
          id: `api:HANDLER ${pattern}`,
          kind: 'handler',
          path: p,
          line: 1,
          blob: fileBlob,
          pattern,
          methods: [],
          extra: {
            method: 'HANDLER',
            routeMethods: [],
            externalToApiDir: !p.startsWith('app/api/'),
          },
        }));
      }
    } else if (facts.kind === 'ts' && facts.isUseServer && facts.serverActions?.length) {
      const mod = classifyModule(p);
      for (const act of facts.serverActions) {
        entries.push(buildEntryRecord({
          id: `action:${p}#${act.name}`,
          kind: 'action',
          path: p,
          line: act.line,
          blob: fileBlob,
          pattern: act.name,
          extra: {
            actionName: act.name,
            localName: act.localName || act.name,
            actionScope: mod,
          },
        }));
      }
    } else if (/^mobile-driver\/(?:App|RootApp|TripApp)\.tsx$/.test(p)) {
      entries.push(buildEntryRecord({
        id: `mobile:${p}`,
        kind: 'mobile',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: posix.basename(p),
      }));
    } else if (p.startsWith('supabase/migrations/') && facts.kind === 'sql') {
      entries.push(buildEntryRecord({
        id: `policy:${p}`,
        kind: 'policy',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: posix.basename(p),
        extra: {
          name: posix.basename(p),
          tablesDefined: facts.tablesDefined.map(t => t.name),
          functionsDefined: facts.functionsDefined.map(f => f.name),
          rlsPoliciesCount: facts.policies.length,
        },
      }));
      for (const t of facts.tablesDefined) {
        ensureData('table', t.name).sqlDefs.push({ path: p, line: t.line, blob: fileBlob, schema: t.schema });
      }
      for (const f of facts.functionsDefined) {
        ensureData('rpc', f.name).sqlDefs.push({ path: p, line: f.line, blob: fileBlob, schema: f.schema });
      }
      for (const b of facts.bucketsDefined || []) {
        ensureData('bucket', b.name).sqlDefs.push({ path: p, line: b.line, blob: fileBlob, schema: b.schema });
      }
      for (const pol of facts.policies) {
        if (pol.table) {
          ensureData('table', pol.table).rlsPolicies.push({ name: pol.name, path: p, line: pol.line });
        }
      }
    } else if (/^tests\/[^/]+\.test\.ts$/.test(p)) {
      entries.push(buildEntryRecord({
        id: `test:${p}`,
        kind: 'test',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: p,
      }));
    } else if (facts.kind === 'ci') {
      entries.push(buildEntryRecord({
        id: `ci:${p}`,
        kind: 'ci',
        path: p,
        line: facts.manualLine || 1,
        blob: fileBlob,
        pattern: p,
        extra: {
          triggers: facts.triggers,
          manual: facts.manual,
          hasWorkflowDispatch: facts.hasWorkflowDispatch,
          manualLine: facts.manualLine,
        },
      }));
    } else if (p === 'proxy.ts' || p === 'next.config.ts' || p === 'vercel.json' || facts.kind === 'entry-config') {
      entries.push(buildEntryRecord({
        id: `config:${p}`,
        kind: 'config',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: p,
        extra: facts.kind === 'entry-config' ? { configReferences: facts.configReferences, ...(facts.parseError ? { parseError: true } : {}) } : undefined,
      }));
    } else if (facts.kind === 'css') {
      entries.push(buildEntryRecord({
        id: `asset:${p}`,
        kind: 'asset',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: p,
      }));
    } else if (p.startsWith('scripts/') || facts.kind==='bootstrap-sql') {
      entries.push(buildEntryRecord({
        id: `script:${p}`,
        kind: 'script',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: p,
      }));
    } else {
      entries.push(buildEntryRecord({
        id: `code:${p}`,
        kind: 'code',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: p,
      }));
    }

    if (facts.dataOps?.length) {
      for (const op of facts.dataOps) {
        ensureData(op.kind, op.name).codeRefs.push({ path: p, line: op.line, blob: fileBlob });
      }
    }
  }

  for (const item of [...dataItems.values()].sort((a, b) => `${a.dataType}:${a.name}`.localeCompare(`${b.dataType}:${b.name}`))) {
    const primarySql = item.sqlDefs[0];
    const primaryCode = item.codeRefs[0];
    const ownerPath = primarySql?.path || primaryCode?.path || '';
    entries.push(buildEntryRecord({
      id: `${item.dataType}:${item.name}`,
      kind: 'data',
      path: primarySql ? primarySql.path : (primaryCode?.path || null),
      line: primarySql ? primarySql.line : (primaryCode?.line || 1),
      blob: primarySql ? primarySql.blob : (primaryCode?.blob || null),
      pattern: item.name,
      module: ownerPath ? classifyModule(ownerPath) : 'shared',
      area: 'data',
      extra: {
        dataType: item.dataType,
        name: item.name,
        definitionCount: item.sqlDefs.length,
        rlsPolicyCount: item.rlsPolicies.length,
        rlsPolicies: item.rlsPolicies.slice(0, 12),
      },
    }));
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  return entries;
}

export function catalogEntries(treeInput, readBlob, options = {}) {
  const treeMap = normalizeTreeMap(treeInput);
  const { eligible, analyses } = computeFileAnalyses(treeMap, readBlob, options);
  const preFactory = addRegulatoryDownload(resolveTelemetryRpcDispatch(resolveBucketImports(analyses, new Set(treeMap.keys())),new Set(treeMap.keys())), treeMap, readBlob);
  const {factoryResolutionByKind,factoryEvidenceByKind}=resolveColumnFactories(treeMap,preFactory);
  const effective=addProvenFiniteTableOps(preFactory,factoryEvidenceByKind);
  return collectEntriesFromAnalyses(eligible, effective);
}

function buildEntryIndexes(entries, analyses) {
  const byId = new Map();
  const byPathFirst = new Map();
  const byPathAll = new Map();
  const actionsByFile = new Map();
  const handlersByFile = new Map();
  const handlerEntries = [];
  const routeEntries = [];
  const policyBasenameMap = new Map();
  const dataByKey = new Map();
  const sqlDefsByDataKey = new Map();

  for (const e of entries) {
    byId.set(e.id, e);
    if (e.path && e.kind !== 'data') {
      if (!byPathAll.has(e.path)) byPathAll.set(e.path, []);
      byPathAll.get(e.path).push(e);
    }
    if (e.kind === 'handler') {
      handlerEntries.push(e);
      routeEntries.push(e);
      if (!handlersByFile.has(e.path)) handlersByFile.set(e.path, new Map());
      handlersByFile.get(e.path).set(e.method, e);
    } else if (e.kind === 'page' || e.kind === 'demo') {
      routeEntries.push(e);
    } else if (e.kind === 'action') {
      if (!actionsByFile.has(e.path)) actionsByFile.set(e.path, new Map());
      actionsByFile.get(e.path).set(e.actionName, e);
    } else if (e.kind === 'policy') {
      policyBasenameMap.set(e.name, e);
    } else if (e.kind === 'data') {
      dataByKey.set(e.id, e);
    }

    if (e.path && e.kind !== 'data' && e.kind !== 'action' && !byPathFirst.has(e.path)) {
      byPathFirst.set(e.path, e);
    }
  }

  for (const [p, facts] of Object.entries(analyses instanceof Map ? Object.fromEntries(analyses) : analyses)) {
    if (facts.kind === 'sql') {
      for (const t of facts.tablesDefined) {
        const k = `table:${t.name}`;
        if (!sqlDefsByDataKey.has(k)) sqlDefsByDataKey.set(k, []);
        sqlDefsByDataKey.get(k).push({ path: p, line: t.line, blob: facts.blob, policyId: `policy:${p}` });
      }
      for (const b of facts.bucketsDefined || []) {
        const k = `bucket:${b.name}`;
        if (!sqlDefsByDataKey.has(k)) sqlDefsByDataKey.set(k, []);
        sqlDefsByDataKey.get(k).push({ path: p, line: b.line, blob: facts.blob, policyId: `policy:${p}` });
      }
      for (const f of facts.functionsDefined) {
        const k = `rpc:${f.name}`;
        if (!sqlDefsByDataKey.has(k)) sqlDefsByDataKey.set(k, []);
        sqlDefsByDataKey.get(k).push({ path: p, line: f.line, blob: facts.blob, policyId: `policy:${p}` });
      }
    }
  }

  return {
    byId,
    byPathFirst,
    byPathAll,
    actionsByFile,
    handlersByFile,
    handlerEntries,
    routeEntries,
    policyBasenameMap,
    dataByKey,
    sqlDefsByDataKey,
  };
}

function expandTransitiveScope(facts, rootFnName) {
  const scopes = facts.functionScopes || {};
  const owners = new Set();
  const usedIdentifiers = new Set();
  const queue = rootFnName ? [rootFnName] : [];
  while (queue.length > 0) {
    const fn = queue.pop();
    if (owners.has(fn)) continue;
    owners.add(fn);
    const sc = scopes[fn];
    if (!sc) continue;
    for (const idName of sc.usedIdentifiers || []) usedIdentifiers.add(idName);
    for (const callee of sc.localCallees || []) {
      if (!owners.has(callee)) queue.push(callee);
    }
  }
  return { owners, usedIdentifiers };
}

function computeFileFunctionClosureMap(facts) {
  const closures = new Map();
  const rootEntries = [];
  if (facts.isUseServer && facts.serverActions?.length) {
    for (const a of facts.serverActions) {
      rootEntries.push({ kind: 'action', name: a.name, localName: a.localName || a.name });
    }
  } else if (facts.handlersExported?.length) {
    for (const h of facts.handlersExported) {
      rootEntries.push({ kind: 'handler', method: h.method, localName: h.localName || h.method });
    }
  }
  for (const r of rootEntries) {
    const key = r.kind === 'action' ? `action:${r.name}` : `handler:${r.method}`;
    closures.set(key, { ...r, ...expandTransitiveScope(facts, r.localName) });
  }
  return closures;
}

function resolveOwnersForItem(closures, itemOwner, fallbackAllEntries) {
  if (closures.size === 0) return fallbackAllEntries;
  if (!itemOwner || itemOwner === '__module__') return fallbackAllEntries;
  const matched = [];
  for (const [, cl] of closures) {
    if (cl.owners.has(itemOwner)) matched.push(cl);
  }
  return matched.length ? matched : fallbackAllEntries;
}

function resolveImportedSymbolInfo(analysesObj, tsPathsSet, fromPath, localName) {
  const facts = analysesObj[fromPath];
  if (!facts?.importedSymbols) return null;
  const imp = facts.importedSymbols.find(s => s.localName === localName);
  if (!imp) return null;
  const targetPath = resolveLocal(fromPath, imp.spec, tsPathsSet);
  if (!targetPath) return null;
  return { ...imp, targetPath, targetFacts: analysesObj[targetPath] ?? null };
}

function resolveImportBySpecAndName(analysesObj, tsPathsSet, fromPath, spec, importedName) {
  if (!spec || !importedName) return null;
  const targetPath = resolveLocal(fromPath, spec, tsPathsSet);
  if (!targetPath) return null;
  return { spec, importedName, targetPath, targetFacts: analysesObj[targetPath] ?? null };
}

// Return all proven first-argument fetch sinks. A missing branch or cycle cannot
// silently select the first reachable sink or promote an ambiguous wrapper.
function resolveWrapperChain(analysesObj,tsPathsSet,startPath,startFnName,depth=1,visited=new Set(),work={remaining:256}){
  const fail=()=>({chains:[],incomplete:true});
  if(depth>4)return fail();
  const key=`${startPath}#${startFnName}`;
  if(visited.has(key))return fail();
  const seen=new Set(visited);seen.add(key);
  const facts=analysesObj[startPath],matches=facts?.wrappers?.filter(w=>w.name===startFnName)||[];
  if(matches.length!==1)return fail();
  const w=matches[0];
  const maxSinks=128;
  const chains=w.directFetches.slice(0,maxSinks).map(d=>({depth,directFetch:d,wrapperPath:startPath,wrapperBlob:facts.blob,trail:[]}));
  let incomplete=w.directFetches.length>maxSinks;
  for(const del of w.delegates){
    // Bound branch expansion as well as result count; unresolved branches
    // must not make a large static wrapper graph unbounded.
    if(work.remaining<=0||chains.length>=maxSinks){incomplete=true;break;}
    work.remaining--;
    let targetPath=null,targetName=del.callee;
    if(del.kind==='same-module-export')targetPath=startPath;
    else if(del.kind==='named-import'){
      const imp=resolveImportBySpecAndName(analysesObj,tsPathsSet,startPath,del.spec,del.callee);
      if(imp)targetPath=imp.targetPath;
    }
    if(!targetPath){incomplete=true;continue;}
    const next=resolveWrapperChain(analysesObj,tsPathsSet,targetPath,targetName,depth+1,seen,work);
    incomplete ||= next.incomplete;
    const witness={path:startPath,line:del.line,blob:facts.blob,role:'wrapper-forward',
      ...(del.importLine?{importLine:del.importLine}:{})};
    for(const c of next.chains){if(chains.length>=maxSinks){incomplete=true;break;}chains.push({...c,trail:[witness,...c.trail]});}
  }
  return {chains,incomplete:incomplete||chains.length===0};
}

// Enumerate the resolver's actual fallbacks, adding source extensions it does
// not index. This is a conservative source-witness check, not a new resolver.
function wrapperModuleCandidates(from,spec) {
  const candidates=new Set();
  resolveLocal(from,spec,{has:path=>{candidates.add(path);return false;}});
  const [base]=candidates;
  for(const path of [...candidates]){
    if(path===base)continue;
    if(/\.(ts|tsx|js|mjs)$/.test(path))for(const suffix of ['.jsx','.mts','.cts','.cjs','.d.ts']){
      candidates.add(path.replace(/\.(ts|tsx|js|mjs)$/,suffix));
    }
  }
  return candidates;
}

function resolvedWrapperModuleEvidence(from,imp,paths,treeMap) {
  if(!imp?.spec||!imp.targetPath||resolveLocal(from,imp.spec,paths)!==imp.targetPath||
      !/^[a-f0-9]{40}$/.test(imp.targetFacts?.blob||''))return {};
  const selected=treeMap?.get(imp.targetPath);
  if(selected?.type!=='blob'||!['100644','100755'].includes(selected.mode)||selected.blobSha!==imp.targetFacts.blob)return {};
  const alternatives=[...wrapperModuleCandidates(from,imp.spec)].filter(path=>path!==imp.targetPath&&treeMap.has(path)).sort();
  if(alternatives.length){
    const competingSources=alternatives.map(path=>{
      const obj=treeMap.get(path);
      return {path,objectId:obj.blobSha,type:obj.type,mode:obj.mode};
    });
    if(!competingSources.every(validCompetingModuleSource))return {};
    return {ambiguousModuleEvidence:{role:'competing-import-modules',spec:imp.spec,
      selectedPath:imp.targetPath,selectedBlob:imp.targetFacts.blob,competingSources}};
  }
  return {resolvedModuleEvidence:{path:imp.targetPath,blob:imp.targetFacts.blob,role:'resolved-import-module'}};
}
function validCompetingModuleSource(e){
  return e&&typeof e.path==='string'&&e.path.length>0&&/^[a-f0-9]{40}$/.test(e.objectId||'')&&
    ((e.type==='blob'&&['100644','100755','120000'].includes(e.mode))||(e.type==='commit'&&e.mode==='160000'));
}

// Ambiguity records competing committed objects, including symlinks/gitlinks,
// not proof that any competing file exports the called symbol.
export function validAmbiguousModuleEvidence(row){
  const e=row.ambiguousModuleEvidence,i=row.importEvidence;
  if(row.resolvedModuleEvidence||row.kind!=='wrapper-candidate'||row.status!=='unproven-wrapper'||
    !['wrapper-chain-unproven','wrapper-chain-incomplete'].includes(row.reason)||row.targetIds?.length!==0||
    !i||i.path!==row.path||i.blob!==row.blob||!Number.isSafeInteger(i.line)||i.line<=0||
    !e||e.role!=='competing-import-modules'||typeof e.spec!=='string'||typeof e.selectedPath!=='string'||
    !/^[a-f0-9]{40}$/.test(e.selectedBlob||'')||!Array.isArray(e.competingSources)||!e.competingSources.length)return false;
  const candidates=wrapperModuleCandidates(row.path,e.spec);
  if(!candidates.has(e.selectedPath)||resolveLocal(row.path,e.spec,{has:path=>path===e.selectedPath})!==e.selectedPath)return false;
  const names=e.competingSources.map(x=>x?.path);
  return new Set(names).size===names.length&&e.competingSources.every(x=>validCompetingModuleSource(x)&&
    x.path!==e.selectedPath&&candidates.has(x.path));
}
// A uniquely resolved local module is source evidence, not proof of an exported
// function or of a fetch. Keep it only on an otherwise unproven wrapper row.
export function validResolvedWrapperModuleEvidence(row) {
  const e=row.resolvedModuleEvidence,i=row.importEvidence;
  return row.kind==='wrapper-candidate'&&row.status==='unproven-wrapper'&&
    ['wrapper-chain-unproven','wrapper-chain-incomplete'].includes(row.reason)&&row.targetIds?.length===0&&
    i&&i.path===row.path&&i.blob===row.blob&&Number.isSafeInteger(i.line)&&i.line>0&&
    e&&e.role==='resolved-import-module'&&typeof e.path==='string'&&e.path.length>0&&
    !e.path.startsWith('/')&&!e.path.split('/').includes('..')&&/^[a-f0-9]{40}$/.test(e.blob||'');
}

// Exact declaration witness, not a local-module name whitelist.
function localPathTransformObservation(row,wc,imp,moduleEvidence,chainResult){
  const def=imp?.targetFacts?.localPathTransformDefinition,call=wc.localPathTransformCall;
  const moduleWitness=moduleEvidence?.resolvedModuleEvidence;
  if(!call||!def||!moduleWitness||moduleEvidence.ambiguousModuleEvidence||chainResult.chains.length||
    imp.targetPath!=='lib/auth-flow.ts'||imp.importedName!==def.operation||def.operation!=='safeInternalPath'||
    moduleWitness.path!==imp.targetPath||moduleWitness.blob!==imp.targetFacts.blob||!wc.bindingProven)return null;
  const observation={...row,kind:'local-path-transform-variant',status:'known-non-fetch',reason:'local-literal-path-validation',
    declaredOperation:def.operation,declaredModule:moduleWitness.path,
    localPathTransformEvidence:{scope:'literal-arguments-static-definition',spec:imp.spec,
      argumentLines:call.argumentLines,definition:{path:moduleWitness.path,blob:moduleWitness.blob,...def}}};
  return isKnownNonFetchPathKind(observation)?observation:null;
}

export function validLocalPathTransformEvidence(row){
  const e=row?.localPathTransformEvidence,d=e?.definition,i=row?.importEvidence;
  const lines=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(x=>Number.isSafeInteger(x)&&x>0)&&a.every((x,j)=>j===0||x>=a[j-1]);
  if(row?.kind!=='local-path-transform-variant'||row.status!=='known-non-fetch'||row.reason!=='local-literal-path-validation'||
    typeof row.path!=='string'||!row.path.startsWith('tests/')||row.sourceScope!=='test'||!Number.isSafeInteger(row.line)||row.line<1||!Array.isArray(row.sourceIds)||!row.sourceIds.length||
    row.declaredOperation!=='safeInternalPath'||row.declaredModule!=='lib/auth-flow.ts'||row.targetIds?.length!==0||
    row.resolvedModuleEvidence||row.ambiguousModuleEvidence||row.wrapperEvidence||row.wrapperChainEvidence||
    !i||i.path!==row.path||i.blob!==row.blob||!/^[a-f0-9]{40}$/.test(i.blob||'')||!Number.isSafeInteger(i.line)||i.line<=0||
    e?.scope!=='literal-arguments-static-definition'||typeof e.spec!=='string'||!/^\.\.?\//.test(e.spec)||
    !d||d.path!==row.declaredModule||d.operation!==row.declaredOperation||!/^[a-f0-9]{40}$/.test(d.blob||'')||
    resolveLocal(row.path,e.spec,{has:path=>path===d.path})!==d.path||!lines(e.argumentLines,2)||
    e.argumentLines[0]<row.line||!Number.isSafeInteger(d.definitionLine)||d.definitionLine<=0||
    !lines(d.parameterLines,2)||!lines(d.checkLines,4)||!lines(d.resultLines,2))return false;
  return d.definitionLine<=d.parameterLines[0]&&d.parameterLines[1]<=d.checkLines[0]&&d.checkLines[3]<=d.resultLines[0];
}

// Scope classifies the source location, not the effects or reachability of a call.
export function httpObservationSourceScope(path,sourceEntry) {
  if(sourceEntry?.kind==='test'||path.startsWith('tests/'))return 'test';
  if(sourceEntry?.kind==='demo'||sourceEntry?.area==='demo')return 'demo';
  if(sourceEntry?.kind==='script'||sourceEntry?.area==='scripts'||path.startsWith('scripts/'))return 'script-source-not-runtime-proof';
  return 'source-not-runtime-proof';
}

// These are variant observations, not the count of distinct runtime requests.
export function summarizeHttpObservations(rows) {
  const validEvidence=r=>r&&typeof r.path==='string'&&/^[a-f0-9]{40}$/.test(r.blob||'')&&Number.isSafeInteger(r.line)&&r.line>0;
  const valid=rows.filter(r=>validEvidence(r)&&(!r.wrapperEvidence||validEvidence(r.wrapperEvidence))&&
    (!r.wrapperChainEvidence||(Array.isArray(r.wrapperChainEvidence)&&r.wrapperChainEvidence.length>0&&r.wrapperChainEvidence.every(e=>validEvidence(e)&&e.role==='wrapper-forward'&&(e.importLine===undefined||Number.isSafeInteger(e.importLine)&&e.importLine>0))))&&
    (!r.importEvidence||(validEvidence(r.importEvidence)&&r.importEvidence.path===r.path&&r.importEvidence.blob===r.blob))&&
    (!r.resolvedModuleEvidence||validResolvedWrapperModuleEvidence(r))&&
    (!r.ambiguousModuleEvidence||validAmbiguousModuleEvidence(r))&&
    (r.kind!=='local-path-transform-variant'&&r.localPathTransformEvidence===undefined||validLocalPathTransformEvidence(r))&&
    (r.kind!=='local-path-redaction-variant'&&r.localPathRedactionEvidence===undefined||validTelemetryRedactionEvidence(r))&&
    (r.status!=='known-non-fetch'||(r.targetIds?.length===0&&validEvidence(r.importEvidence)&&isKnownNonFetchPathKind(r)))&&
    (!r.evidenceLines||(Array.isArray(r.evidenceLines)&&r.evidenceLines.every(line=>Number.isSafeInteger(line)&&line>0))));
  valid.sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const byStatus={},byReason={},byScope={},byKind={};
  for(const r of valid){byStatus[r.status]=(byStatus[r.status]||0)+1;byReason[r.reason]=(byReason[r.reason]||0)+1;const scope=r.sourceScope||'unclassified';byScope[scope]=(byScope[scope]||0)+1;const kind=r.kind||'unclassified';byKind[kind]=(byKind[kind]||0)+1;}
  return {scope:'direct-wrapper-browser-and-form-static-observations',coverageComplete:false,
    observationCount:valid.length,distinctSourceLocations:new Set(valid.map(r=>JSON.stringify([r.path,r.blob,r.line]))).size,
    invalidObservationCount:rows.length-valid.length,byStatus,byReason,byScope,byKind,observations:valid};
}

export function relate(entries, analysesInput, { nativeNavigation = null, pwa = null, sqlLineage = null, treeMap = null } = {}) {
  const analysesObj = analysesInput instanceof Map ? Object.fromEntries(analysesInput) : (analysesInput || {});
  const tsPathsSet = new Set(Object.keys(analysesObj).filter(p => /\.(ts|tsx|js|mjs)$/.test(p)));
  const idx = buildEntryIndexes(entries, analysesObj);
  const relations = [];
  const warnings = [];
  const negatives = [];
  const httpObservations = [];
  const relSeen = new Set();

  const addRelation = rel => {
    if (!rel.from || !rel.to || (rel.from === rel.to && !['R10 nav','R18 sql-fk'].includes(rel.rule))) return false;
    if (!idx.byId.has(rel.from) || !idx.byId.has(rel.to)) return false;
    const evKey = rel.evidence.map(e => `${e.path}:${e.line}`).join(',');
    const declarationKey=rel.rule==='R18 sql-fk'?JSON.stringify([rel.constraintName,rel.sourceColumns,rel.targetColumns,rel.clauseIndex]):'';
    const key = `${rel.from}|${rel.to}|${rel.kind}|${rel.rule}|${evKey}|${declarationKey}`;
    if (relSeen.has(key)) return false;
    relSeen.add(key);
    relations.push(rel);
    return true;
  };

  const docMentions = [];
  for (const [p, facts] of Object.entries(analysesObj).sort((a, b) => a[0].localeCompare(b[0]))) {
    const sourceEntry = idx.byPathFirst.get(p);

    if (facts.kind === 'doc') {
      for (const dm of facts.docMentions || []) {
        docMentions.push(dm);
        negatives.push({
          rule: 'N1',
          reason: 'doc-mention-not-caller',
          path: dm.path,
          line: dm.line,
          sample: dm.sample,
          method: dm.method,
          targetPath: dm.targetPath,
        });
      }
      continue;
    }

    if (facts.kind === 'ts') {
      const observationScope=httpObservationSourceScope(p,sourceEntry);
      for (const neg of facts.negativeCandidates || []) {
        if (['dynamic-endpoint','external-fetch-url'].includes(neg.reason)) httpObservations.push({sourceScope:observationScope,
          path:p,blob:facts.blob,line:neg.line,kind:'fetch-url-observation',status:neg.reason==='external-fetch-url'?'external-not-internal':'unresolved',
          reason:neg.reason,sourceIds:[],targetIds:[],
          ...(Number.isSafeInteger(neg.externalOriginLine)&&neg.externalOriginLine>0?{externalOriginLine:neg.externalOriginLine}:{}),
        });
        if (neg.rule === 'N5' && neg.identifier) {
          const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, neg.identifier);
          if (imp && imp.targetFacts?.isUseServer) continue;
        }
        if (neg.rule === 'N1' && neg.method && neg.targetPath) {
          const parts = parseStaticPathParts(neg.targetPath);
          docMentions.push({
            method: neg.method,
            targetPath: parts.normalized,
            segments: parts.segments,
            path: neg.path,
            line: neg.line,
            sample: neg.sample,
          });
        }
        negatives.push(neg);
      }

      const fileEntries = idx.byPathAll.get(p) || [];
      const closures = computeFileFunctionClosureMap(facts);
      const actionOrHandlerEntries = (clList) => clList.map(cl => {
        if (cl.kind === 'action') return idx.actionsByFile.get(p)?.get(cl.name);
        if (cl.kind === 'handler') return idx.handlersByFile.get(p)?.get(cl.method);
        return null;
      }).filter(Boolean);

      const getSourceIdsForOwner = ownerFn => {
        if (closures.size > 0) {
          const matched = resolveOwnersForItem(closures, ownerFn, [...closures.values()]);
          const resolvedEntries = actionOrHandlerEntries(matched);
          if (resolvedEntries.length) return resolvedEntries.map(e => e.id);
        }
        return sourceEntry ? [sourceEntry.id] : [];
      };

      const resolveImportTargetEntries = targetPath => {
        const list = idx.byPathAll.get(targetPath);
        if (list && list.length) return list;
        const single = idx.byPathFirst.get(targetPath);
        return single ? [single] : [];
      };

      // R1 import (or R8 test when caller is tests/*.test.ts) using REAL AST statement lines.
      const importList = facts.resolvedImports?.length
        ? facts.resolvedImports
        : (facts.importsRaw || []).map(targetPath => ({ targetPath, line: 1, localNames: [] }));

      for (const imp of importList) {
        const targets = resolveImportTargetEntries(imp.targetPath);
        if (!targets.length) continue;

        if (closures.size > 0 && fileEntries.length > 0) {
          // Attribute imports strictly to exported actions or HTTP handlers that reference imported symbols.
          let attributed = false;
          for (const cl of closures.values()) {
            const usesAny = imp.localNames.length === 0 || imp.localNames.some(ln => cl.usedIdentifiers.has(ln));
            if (!usesAny) continue;
            const ownerEntry = cl.kind === 'action'
              ? idx.actionsByFile.get(p)?.get(cl.name)
              : idx.handlersByFile.get(p)?.get(cl.method);
            if (!ownerEntry) continue;
            attributed = true;
            for (const targetEntry of targets) {
              const rule = p.startsWith('tests/') ? 'R8 test' : 'R1 import';
              const kind = p.startsWith('tests/') ? 'test' : 'import';
              addRelation({
                from: ownerEntry.id,
                to: targetEntry.id,
                kind,
                rule,
                status: 'mapped',
                evidence: [{ path: p, line: imp.line, blob: facts.blob }],
              });
            }
          }
          if (!attributed) {
            for (const ownerEntry of fileEntries) {
              for (const targetEntry of targets) {
                addRelation({
                  from: ownerEntry.id,
                  to: targetEntry.id,
                  kind: p.startsWith('tests/') ? 'test' : 'import',
                  rule: p.startsWith('tests/') ? 'R8 test' : 'R1 import',
                  status: 'mapped',
                  evidence: [{ path: p, line: imp.line, blob: facts.blob }],
                });
              }
            }
          }
        } else if (sourceEntry) {
          for (const targetEntry of targets) {
            if (targetEntry.kind === 'action' && imp.localNames.length > 0 && !imp.localNames.includes(targetEntry.localName) && !imp.localNames.includes(targetEntry.actionName)) {
              continue;
            }
            addRelation({
              from: sourceEntry.id,
              to: targetEntry.id,
              kind: p.startsWith('tests/') ? 'test' : 'import',
              rule: p.startsWith('tests/') ? 'R8 test' : 'R1 import',
              status: 'mapped',
              evidence: [{ path: p, line: imp.line, blob: facts.blob }],
            });
          }
        }
      }

      // R1 CSS asset imports with real AST import lines
      for (const cssImp of facts.cssImports || []) {
        const assetEntry = idx.byId.get(`asset:${cssImp.target}`) || idx.byPathFirst.get(cssImp.target);
        if (!assetEntry) continue;
        for (const fromId of getSourceIdsForOwner(null)) {
          addRelation({
            from: fromId,
            to: assetEntry.id,
            kind: 'asset',
            rule: 'R1 import',
            status: 'mapped',
            evidence: [{ path: p, line: cssImp.line, blob: facts.blob }],
          });
        }
      }

      // Helper to resolve matching HTTP method handler(s) by pattern + method.
      // Never falls back to a sibling HTTP method when a literal method is absent on the target route.
      const resolveHandlerTargets = (urlSegments, method, methodLiteral) => {
        const match = matchHandlerResolution(urlSegments, idx.handlerEntries), matches=match.handlers;
        if (!matches.length) return { handlers: [], status: 'unresolved', methodMismatch: false, exportedMethods: [],reason:match.reason,patterns:match.patterns };
        if (methodLiteral) {
          const exact = matches.find(h => h.method === method);
          if (exact) return { handlers: [exact], status: 'mapped', methodMismatch: false, exportedMethods: matches.map(h => h.method),reason:'literal-method-matched',patterns:match.patterns };
          return { handlers: [], status: 'unresolved', methodMismatch: true, exportedMethods: matches.map(h => h.method),reason:'unexported-http-method',patterns:match.patterns };
        }
        return { handlers: matches, status: 'partial', methodMismatch: false, exportedMethods: matches.map(h => h.method),reason:'method-not-static',patterns:match.patterns };
      };

      // R2 / R4 / R5 direct fetch calls
      for (const fc of facts.fetchCalls || []) {
        const fromIds = getSourceIdsForOwner(fc.owner);
        const resolved = resolveHandlerTargets(fc.segments, fc.method, fc.methodLiteral);
        httpObservations.push({sourceScope:observationScope,path:p,blob:facts.blob,line:fc.line,kind:'direct-fetch-variant',
          method:fc.method,methodLiteral:fc.methodLiteral,conditionalMethod:Boolean(fc.conditionalMethod),
          targetPath:fc.route,rule:fc.rule,via:fc.via||'fetch',
          status:fromIds.length?resolved.status:'unresolved',reason:fromIds.length?resolved.reason:'missing-source-entry',
          sourceIds:[...fromIds].sort(),targetIds:fromIds.length?resolved.handlers.map(h=>h.id).sort():[],
          candidatePatterns:resolved.patterns,exportedMethods:[...new Set(resolved.exportedMethods)].sort()});
        if (!fromIds.length) continue;
        if (resolved.methodMismatch) {
          negatives.push({
            rule: 'N6',
            reason: 'unexported-http-method',
            via: fc.via || 'fetch',
            path: p,
            line: fc.line,
            method: fc.method,
            targetPath: fc.route,
            exportedMethods: resolved.exportedMethods,
            sample: `${fc.method} ${fc.route} (exported: ${resolved.exportedMethods.join(',')})`,
          });
          continue;
        }
        if (!resolved.handlers.length) {
          negatives.push({
            rule: 'N2',
            reason: 'unmatched-fetch-target',
            path: p,
            line: fc.line,
            sample: fc.route,
          });
          continue;
        }
        const ruleLabel = fc.rule === 'R5' ? 'R5 api-base' : fc.rule === 'R4' ? 'R4 const-endpoint' : 'R2 fetch';
        const ev = [{ path: p, line: fc.line, blob: facts.blob }];
        if (fc.constLine && fc.constLine !== fc.line) {
          ev.unshift({ path: p, line: fc.constLine, blob: facts.blob });
        }
        for (const fromId of fromIds) {
          for (const handler of resolved.handlers) {
            addRelation({
              from: fromId,
              to: handler.id,
              kind: 'call',
              rule: ruleLabel,
              ...(fc.via ? { via: fc.via } : {}),
              ...(fc.conditionalMethod ? { conditionalMethod: true } : {}),
              method: fc.method,
              status: resolved.status,
              evidence: ev,
            });
          }
        }
      }

      // Diagnostic-only check for non-GET/non-POST literal <form method="..."> attributes (never links sibling handlers).
      for (const fm of facts.formMethodChecks || []) {
        const matches = matchHandlersByUrl(fm.segments, idx.handlerEntries);
        for (const mName of fm.methods) {
          const methodCheck=resolveHandlerTargets(fm.segments,mName,true);
          httpObservations.push({sourceScope:observationScope,path:p,blob:facts.blob,line:fm.line,kind:'form-method-diagnostic',
            method:mName,targetPath:fm.route,status:'diagnostic-only',reason:methodCheck.reason,sourceIds:[],targetIds:[],
            candidatePatterns:methodCheck.patterns,exportedMethods:[...new Set(methodCheck.exportedMethods)].sort()});
          if (mName === 'POST') {
            const resolved = resolveHandlerTargets(fm.segments, 'POST', true);
            if (resolved.methodMismatch) {
              negatives.push({
                rule: 'N6',
                reason: 'unexported-http-method',
                via: 'form',
                path: p,
                line: fm.line,
                method: 'POST',
                targetPath: fm.route,
                exportedMethods: resolved.exportedMethods,
                sample: `POST ${fm.route} (exported: ${resolved.exportedMethods.join(',')})`,
              });
            }
          } else if (mName !== 'GET') {
            const exported = matches.some(h => h.method === mName);
            negatives.push({
              rule: exported ? 'N5' : 'N6',
              reason: exported ? 'form-non-post-method' : 'unexported-http-method',
              via: 'form',
              path: p,
              line: fm.line,
              method: mName,
              targetPath: fm.route,
              ...(matches.length ? { exportedMethods: matches.map(h => h.method) } : {}),
              sample: `<form action="${fm.route}" method="${mName.toLowerCase()}">`,
            });
          }
        }
      }

      const verifyUrlProvenanceTransforms = (fromFile, provItem, targetContext) => {
        let currentKind = 'passthrough';
        for (const vt of provItem.viaTransforms || []) {
          let tk = null;
          if (vt.kind === 'inline' || vt.kind === 'local') {
            tk = vt.transformKind;
          } else if (vt.kind === 'import') {
            const imp = resolveImportBySpecAndName(analysesObj, tsPathsSet, fromFile, vt.spec, vt.importedName);
            tk = imp?.targetFacts?.stringPassThroughExports?.[imp.importedName] ?? null;
          } else {
            return false;
          }
          if (vt.requiresPassthroughInner && currentKind !== 'passthrough') return false;
          if (tk !== 'passthrough' && tk !== 'html-escape') return false;
          if (tk === 'html-escape' && targetContext !== 'email-html') return false;
          currentKind = combineTransformKinds(currentKind, tk);
          if (!currentKind) return false;
        }
        return true;
      };

      const resolveProvenanceTarget = (fromFile, provItem, baseEvidence, targetContext) => {
        if (!verifyUrlProvenanceTransforms(fromFile, provItem, targetContext)) return null;
        if (provItem.kind === 'new-url') {
          return {
            segments: provItem.segments,
            evidence: [{ path: fromFile, line: provItem.line, blob: facts.blob }, ...baseEvidence],
          };
        }
        if (provItem.kind === 'builder-call') {
          const bImp = resolveImportBySpecAndName(analysesObj, tsPathsSet, fromFile, provItem.spec, provItem.importedName);
          const builder = bImp?.targetFacts?.urlBuilders?.find(b => b.name === bImp.importedName);
          if (!builder) return null;
          return {
            segments: builder.segments,
            evidence: [
              { path: fromFile, line: provItem.line, blob: facts.blob },
              ...baseEvidence,
              { path: bImp.targetPath, line: builder.line, blob: bImp.targetFacts.blob },
            ],
          };
        }
        return null;
      };

      // R13 external-contract (verified email transport + body key; verified qrcode direct or helper param->QR flow).
      for (const ec of facts.externalContracts || []) {
        const fromIds = getSourceIdsForOwner(ec.owner);
        if (!fromIds.length) continue;

        if (ec.via === 'email-link') {
          const emImp = resolveImportBySpecAndName(analysesObj, tsPathsSet, p, ec.emitterSpec, ec.emitterImportedName);
          const emitterInfo = emImp?.targetFacts?.emailEmitterExports?.[emImp.importedName];
          if (!emitterInfo || !emitterInfo.contentKeys?.includes(ec.contentKey)) continue;
          const targetContext = ec.contentKey === 'html' ? 'email-html' : 'email-text';
          const baseEv = [{ path: p, line: ec.sinkLine, blob: facts.blob }];
          if (emitterInfo.transportLine) {
            baseEv.push({ path: emImp.targetPath, line: emitterInfo.transportLine, blob: emImp.targetFacts.blob });
          }
          for (const provItem of ec.provenanceItems || []) {
            const target = resolveProvenanceTarget(p, provItem, baseEv, targetContext);
            if (!target?.segments?.length) continue;
            const resolved = resolveHandlerTargets(target.segments, 'GET', true);
            if (!resolved.handlers.length || resolved.methodMismatch) continue;
            for (const fromId of fromIds) {
              for (const handler of resolved.handlers) {
                addRelation({
                  from: fromId,
                  to: handler.id,
                  kind: 'external-contract',
                  rule: 'R13 external-contract',
                  via: 'email-link',
                  method: 'GET',
                  status: 'mapped',
                  evidence: target.evidence,
                });
              }
            }
          }
        } else if (ec.via === 'qr-url' && ec.directQrcode) {
          const baseEv = [{ path: p, line: ec.sinkLine, blob: facts.blob }];
          for (const provItem of ec.provenanceItems || []) {
            const target = resolveProvenanceTarget(p, provItem, baseEv, 'qr-url');
            if (!target?.segments?.length) continue;
            const resolved = resolveHandlerTargets(target.segments, 'GET', true);
            if (!resolved.handlers.length || resolved.methodMismatch) continue;
            for (const fromId of fromIds) {
              for (const handler of resolved.handlers) {
                addRelation({
                  from: fromId,
                  to: handler.id,
                  kind: 'external-contract',
                  rule: 'R13 external-contract',
                  via: 'qr-url',
                  method: 'GET',
                  status: 'mapped',
                  evidence: target.evidence,
                });
              }
            }
          }
        } else if (ec.via === 'qr-url' && ec.helperSpec) {
          const hImp = resolveImportBySpecAndName(analysesObj, tsPathsSet, p, ec.helperSpec, ec.helperImportedName);
          const flows = hImp?.targetFacts?.qrEmitterExports?.[hImp.importedName];
          if (!flows?.length) continue;
          for (const slot of ec.argSlots || []) {
            const matchedFlow = flows.find(fl => fl.paramIndex === slot.argIndex && (fl.propName ?? null) === (slot.propName ?? null));
            if (!matchedFlow) continue;
            const baseEv = [
              { path: p, line: ec.sinkLine, blob: facts.blob },
              { path: hImp.targetPath, line: matchedFlow.line, blob: hImp.targetFacts.blob },
            ];
            if (matchedFlow.sinkLine !== matchedFlow.line) {
              baseEv.push({ path: hImp.targetPath, line: matchedFlow.sinkLine, blob: hImp.targetFacts.blob });
            }
            for (const provItem of slot.provenanceItems || []) {
              const target = resolveProvenanceTarget(p, provItem, baseEv, 'qr-url');
              if (!target?.segments?.length) continue;
              const resolved = resolveHandlerTargets(target.segments, 'GET', true);
              if (!resolved.handlers.length || resolved.methodMismatch) continue;
              for (const fromId of fromIds) {
                for (const handler of resolved.handlers) {
                  addRelation({
                    from: fromId,
                    to: handler.id,
                    kind: 'external-contract',
                    rule: 'R13 external-contract',
                    via: 'qr-url',
                    method: 'GET',
                    status: 'mapped',
                    evidence: target.evidence,
                  });
                }
              }
            }
          }
        }
      }

      // R3 wrapper calls
      for (const wc of facts.wrapperCalls || []) {
        const fromIds = getSourceIdsForOwner(wc.owner);
        const row={sourceScope:observationScope,path:p,blob:facts.blob,line:wc.line,kind:'wrapper-candidate',targetPath:wc.route,
          sourceIds:[...fromIds].sort(),targetIds:[],...(wc.bindingProven?{importEvidence:{path:p,blob:facts.blob,line:wc.calleeImportLine}}:{})};
        if(wc.nonFetch){
          httpObservations.push({...row,kind:wc.nonFetch.kind??'framework-path-variant',status:'known-non-fetch',reason:wc.nonFetch.reason,
            declaredOperation:wc.nonFetch.operation,...(wc.nonFetch.module?{declaredModule:wc.nonFetch.module}:{}),importEvidence:{path:p,blob:facts.blob,line:wc.nonFetch.importLine}});
          continue;
        }
        if (!fromIds.length) {httpObservations.push({...row,status:'unproven-wrapper',reason:'missing-source-entry'});continue;}
        if(!wc.bindingProven){httpObservations.push({...row,status:'unproven-wrapper',reason:'wrapper-binding-unproven'});continue;}
        const imp = wc.calleeSpec
          ? resolveImportBySpecAndName(analysesObj, tsPathsSet, p, wc.calleeSpec, wc.calleeImportedName)
          : resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, wc.callee);
        if (!imp) {httpObservations.push({...row,status:'unproven-wrapper',reason:'wrapper-import-unresolved'});continue;}
        const chainResult=resolveWrapperChain(analysesObj,tsPathsSet,imp.targetPath,imp.importedName);
        if(chainResult.incomplete||!chainResult.chains.length){
          const moduleEvidence=resolvedWrapperModuleEvidence(p,imp,tsPathsSet,treeMap);
          const localTransform=localPathTransformObservation(row,wc,imp,moduleEvidence,chainResult)||
            telemetryRedactionObservation(row,wc,imp,moduleEvidence,chainResult);
          if(localTransform){httpObservations.push(localTransform);continue;}
          httpObservations.push({...row,...moduleEvidence,status:'unproven-wrapper',
            reason:chainResult.chains.length?'wrapper-chain-incomplete':'wrapper-chain-unproven'});
          if(!chainResult.chains.length)continue;
        }
        for(const chain of chainResult.chains){
        const dfMethods = chain.directFetch.methods || (chain.directFetch.method ? [chain.directFetch.method] : ['DYNAMIC']);
        for (const mName of dfMethods) {
          const resolved = resolveHandlerTargets(wc.segments, mName, chain.directFetch.methodLiteral);
          const observedStatus=resolved.handlers.length?(chain.depth===1&&!chainResult.incomplete&&resolved.status==='mapped'?'mapped':'partial'):'unresolved';
          httpObservations.push({...row,kind:'wrapper-fetch-variant',method:mName,methodLiteral:chain.directFetch.methodLiteral,
            conditionalMethod:Boolean(chain.directFetch.conditionalMethod),status:observedStatus,
            reason:observedStatus==='partial'&&resolved.status==='mapped'?(chainResult.incomplete?'wrapper-chain-incomplete':'multi-hop-wrapper-partial'):resolved.reason,
            targetIds:resolved.handlers.map(h=>h.id).sort(),candidatePatterns:resolved.patterns,exportedMethods:[...new Set(resolved.exportedMethods)].sort(),
            wrapperEvidence:{path:chain.wrapperPath,line:chain.directFetch.line,blob:chain.wrapperBlob},...(chain.trail.length?{wrapperChainEvidence:chain.trail}:{}),hops:chain.depth});
          if (resolved.methodMismatch) {
            negatives.push({
              rule: 'N6',
              reason: 'unexported-http-method',
              via: 'wrapper',
              path: p,
              line: wc.line,
              method: mName,
              targetPath: wc.route,
              exportedMethods: resolved.exportedMethods,
              sample: `${wc.callee} -> ${mName} ${wc.route} (exported: ${resolved.exportedMethods.join(',')})`,
            });
            continue;
          }
          if (!resolved.handlers.length) continue;
          const status = chain.depth === 1 && !chainResult.incomplete && resolved.status === 'mapped' ? 'mapped' : 'partial';
          for (const fromId of fromIds) {
            for (const handler of resolved.handlers) {
              addRelation({
                from: fromId,
                to: handler.id,
                kind: 'call',
                rule: 'R3 wrapper',
                method: mName,
                hops: chain.depth,
                ...(chain.directFetch.conditionalMethod ? { conditionalMethod: true } : {}),
                status,
                evidence: [
                  { path: p, line: wc.line, blob: facts.blob },
                  { path:p,line:wc.calleeImportLine,blob:facts.blob,role:'wrapper-call-import' },
                  ...chain.trail.flatMap(e=>[e,...(e.importLine?[{path:e.path,blob:e.blob,line:e.importLine,role:'wrapper-forward-import'}]:[])]),
                  { path: chain.wrapperPath, line: chain.directFetch.line, blob: chain.wrapperBlob },
                ],
              });
            }
          }
        }
        }
      }

      // R6 server-action uses
      for (const au of facts.actionUses || []) {
        const fromIds = getSourceIdsForOwner(au.owner);
        if (!fromIds.length) continue;
        const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, au.callee);
        if (!imp || !imp.targetFacts?.isUseServer) {
          if (au.via === 'form-action') {
            negatives.push({
              rule: 'N5',
              reason: 'form-get-navigation',
              path: p,
              line: au.line,
              sample: `action={${au.callee}}`,
            });
          }
          continue;
        }
        const actionEntry = idx.actionsByFile.get(imp.targetPath)?.get(imp.importedName);
        if (!actionEntry) continue;
        for (const fromId of fromIds) {
          addRelation({
            from: fromId,
            to: actionEntry.id,
            kind: 'action',
            rule: 'R6 server-action',
            via: au.via,
            status: 'mapped',
            evidence: [
              { path: p, line: au.line, blob: facts.blob },
              { path: imp.targetPath, line: actionEntry.line, blob: imp.targetFacts.blob },
            ],
          });
        }
      }

      // R7 data ops -> data node (+ policy defs), strictly scoped by owning action or handler!
      for (const op of facts.dataOps || []) {
        const dataKey = `${op.kind}:${op.name}`;
        const dataEntry = idx.dataByKey.get(dataKey);
        if (!dataEntry) continue;
        const defs = idx.sqlDefsByDataKey.get(dataKey) || [];
        const status = defs.length === 1 && !op.restRpc ? 'mapped' : 'partial';
        const fromIds = op.source ? (fileEntries.some(entry=>entry.id===op.source) ? [op.source] : []) : getSourceIdsForOwner(op.owner);
        for (const fromId of fromIds) {
          addRelation({
            from: fromId,
            to: dataEntry.id,
            kind: 'data',
            rule: 'R7 data',
            status,
            ...(op.finiteTable?{via:op.finiteTable}:{}),
            ...(op.restRpc ? {via:op.restRpc.via||'supabase-rest-rpc',
              ...(Array.isArray(op.restRpc.namedArguments)?{namedArguments:op.restRpc.namedArguments}:{}),
              ...(typeof op.restRpc.dispatchKey==='string'?{dispatchKey:op.restRpc.dispatchKey}:{})} : {}),
            evidence: [
              { path: p, line: op.line, blob: facts.blob },
              ...(op.restRpc?.sourceEvidence || []).map(e=>({...e,path:p,blob:facts.blob})),
              ...(op.constantEvidence ? [op.constantEvidence] : []),
              ...(op.relationEvidence ?? []),
              ...(defs[0] ? [{ path: defs[0].path, line: defs[0].line, blob: defs[0].blob }] : []),
            ],
          });
        }
      }

      // R10 nav (redirect, permanentRedirect, router.push/replace, Link/a href) — kind: 'nav', never 'call'
      for (const nv of facts.navEvents || []) {
        const fromIds = getSourceIdsForOwner(nv.owner);
        if (!fromIds.length) continue;
        const navigationEvidence=[{path:p,line:nv.line,blob:facts.blob},...(nv.importLine?[{path:p,line:nv.importLine,blob:facts.blob,role:'framework-navigation-import'}]:[])];
        if (nv.guardedHref) {
          // A shared component's own conditional link does not establish that
          // every importing page (particularly /demo) can exercise that branch.
          // Require a unique exact page identity; never fall back to a dynamic
          // route, catch-all, API or importer-level edge.
          const matches = idx.routeEntries.filter(e => ['page','demo'].includes(e.kind) && e.pattern === nv.staticPath);
          if (matches.length !== 1 || !nv.guardLines?.length) continue;
          for (const fromId of fromIds.filter(id=>idx.byId.get(id)?.kind === 'code')) {
            addRelation({from:fromId,to:matches[0].id,kind:'nav',rule:'R10 nav',via:nv.via,status:'mapped',
              conditionalNavigation:true,reachability:'source-only',evidence:[...navigationEvidence,
                {path:p,line:nv.bindingLine,blob:facts.blob,role:'guarded-navigation-binding'},
                ...nv.guardLines.map(line=>({path:p,line,blob:facts.blob,role:'guarded-navigation-comparison'})),
                {path:matches[0].path,line:matches[0].line,blob:matches[0].blob,role:'exact-navigation-target'}]});
          }
          continue;
        }
        let navSegs = nv.segments;
        if (nv.symPrefix) {
          const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, nv.symPrefix);
          const resolvedStr = imp?.targetFacts?.exportedConstStrings?.[imp.importedName];
          if (!resolvedStr) continue;
          navSegs = [...parseStaticPathParts(resolvedStr).segments, ...nv.tailSegments];
        }
        if (!navSegs.length) {
          const rootTarget = idx.byId.get('page:/');
          if (rootTarget && nv.staticPath === '/') {
            for (const fromId of fromIds) {
              addRelation({
                from: fromId,
                to: rootTarget.id,
                kind: 'nav',
                rule: 'R10 nav',
                via: nv.via,
                status: 'mapped',
                evidence: navigationEvidence,
              });
            }
          }
          continue;
        }
        const resolution = resolveBestRouteTarget(navSegs, idx.routeEntries);
        if (!resolution.target) {
          if (resolution.methodMismatch) {
            const targetPath = nv.staticPath || `/${navSegs.join('/')}`;
            negatives.push({
              rule: 'N6',
              reason: 'unexported-http-method',
              via: nv.via || 'nav',
              path: p,
              line: nv.line,
              method: 'GET',
              targetPath,
              exportedMethods: resolution.exportedMethods,
              winningPattern: resolution.winningPattern,
              sample: `${nv.via || 'nav'} -> GET ${targetPath} (exported: ${resolution.exportedMethods.join(',')})`,
            });
          }
          continue;
        }
        const target = resolution.target;
        for (const fromId of fromIds) {
          addRelation({
            from: fromId,
            to: target.id,
            kind: 'nav',
            rule: 'R10 nav',
            via: nv.via,
            status: 'mapped',
            evidence: navigationEvidence,
          });
        }
      }

      // R11 browser-get (<img src> / <Image src>)
      // Only resolves to mapped (confirmed-internal) when the lexical chain proves all non-empty branches reach a single GET handler.
      for (const bg of facts.browserGets || []) {
        const fromIds = getSourceIdsForOwner(bg.owner);
        const row={sourceScope:observationScope,path:p,blob:facts.blob,line:bg.attrLine||bg.defLine,kind:'browser-get-variant',method:'GET',sourceIds:[...fromIds].sort(),
          targetIds:[],targetPath:bg.staticPath||null};
        if (!fromIds.length) {httpObservations.push({...row,status:'unresolved',reason:'missing-source-entry'});continue;}
        let bgSegs = bg.segments;
        if (bg.symPrefix) {
          const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, bg.symPrefix);
          const resolvedStr = imp?.targetFacts?.exportedConstStrings?.[imp.importedName];
          if (!resolvedStr) {httpObservations.push({...row,status:'unresolved',reason:'browser-url-import-unresolved'});continue;}
          bgSegs = [...parseStaticPathParts(resolvedStr).segments, ...bg.tailSegments];
        }
        if (!bgSegs.length) {httpObservations.push({...row,status:'unresolved',reason:'browser-url-unresolved'});continue;}
        const resolved = resolveHandlerTargets(bgSegs, 'GET', true);
        const observedStatus=resolved.handlers.length?(bg.unambiguous&&!bg.symPrefix&&resolved.handlers.length===1?'mapped':'partial'):'unresolved';
        const evLines=bg.evidenceLines?.length?bg.evidenceLines:[bg.defLine||bg.attrLine].filter(Boolean);
        httpObservations.push({...row,targetPath:bg.staticPath||'/'+bgSegs.join('/'),status:observedStatus,
          reason:observedStatus==='partial'?'browser-url-partial':resolved.reason,targetIds:resolved.handlers.map(h=>h.id).sort(),
          candidatePatterns:resolved.patterns,exportedMethods:[...new Set(resolved.exportedMethods)].sort(),evidenceLines:evLines});
        if (resolved.methodMismatch) {
          negatives.push({
            rule: 'N6',
            reason: 'unexported-http-method',
            via: 'browser-get',
            path: p,
            line: bg.attrLine || bg.defLine,
            method: 'GET',
            targetPath: bg.staticPath || `/${bgSegs.join('/')}`,
            exportedMethods: resolved.exportedMethods,
            sample: `<${bg.tag} src="${bg.staticPath || ''}"> (exported: ${resolved.exportedMethods.join(',')})`,
          });
          continue;
        }
        if (!resolved.handlers.length) continue;
        const ev = evLines.map(ln => ({ path: p, line: ln, blob: facts.blob }));
        const relStatus = bg.unambiguous && !bg.symPrefix && resolved.handlers.length === 1 ? 'mapped' : 'partial';
        for (const fromId of fromIds) {
          for (const handler of resolved.handlers) {
            addRelation({
              from: fromId,
              to: handler.id,
              kind: 'browser-get',
              rule: 'R11 browser-get',
              via: 'img-src',
              status: relStatus,
              evidence: ev,
            });
          }
        }
      }

      // R8 test readFileSync literals and active migration citations
      if (sourceEntry && p.startsWith('tests/')) {
        for (const rfl of facts.readFileLiterals || []) {
          const norm = rfl.value.replace(/^\.\.\//, '').replace(/^\.\//, '');
          const targets = idx.byPathAll.get(norm)
            || idx.byPathAll.get(`app/${norm}`)
            || (idx.byId.has(`policy:${norm}`) ? [idx.byId.get(`policy:${norm}`)] : []);
          for (const target of targets) {
            addRelation({
              from: sourceEntry.id,
              to: target.id,
              kind: 'test',
              rule: 'R8 test',
              status: 'partial',
              evidence: [{ path: p, line: rfl.line, blob: facts.blob }],
            });
          }
        }
        for (const lit of facts.activeLiterals || []) {
          const matchedPolicy = idx.policyBasenameMap.get(lit.value);
          if (matchedPolicy) {
            addRelation({
              from: sourceEntry.id,
              to: matchedPolicy.id,
              kind: 'test',
              rule: 'R8 test',
              status: 'partial',
              evidence: [{ path: p, line: lit.line, blob: facts.blob }],
            });
          }
          const matchedScript = idx.byId.get(`script:${lit.value}`);
          if (matchedScript) {
            addRelation({
              from: sourceEntry.id,
              to: matchedScript.id,
              kind: 'test',
              rule: 'R8 test',
              status: 'partial',
              evidence: [{ path: p, line: lit.line, blob: facts.blob }],
            });
          }
        }
      }

      // R12 gate: proxy.ts and next.config.ts (kind: 'gate', never 'call')
      if (p === 'proxy.ts' && sourceEntry) {
        for (const [, list] of Object.entries(facts.proxyLists || {})) {
          for (const item of list) {
            const segs = parseStaticPathParts(item.pattern).segments;
            let targets = idx.handlerEntries.filter(h => (
              item.pattern.endsWith('/')
                ? h.pattern.startsWith(item.pattern)
                : h.pattern === item.pattern || h.pattern.startsWith(item.pattern + '/')
            ));
            if (!targets.length) {
              targets = matchHandlersByUrl(segs, idx.handlerEntries);
            }
            for (const t of targets) {
              addRelation({
                from: sourceEntry.id,
                to: t.id,
                kind: 'gate',
                rule: 'R12 gate',
                status: 'mapped',
                evidence: [{ path: p, line: item.line, blob: facts.blob }],
              });
            }
          }
        }
        for (const red of facts.proxyRedirects || []) {
          const target = matchUrlToRouteEntries(red.segments, idx.routeEntries);
          if (target) {
            const evLines = [...new Set([red.defLine, red.callLine].filter(Boolean))].sort((a, b) => a - b);
            addRelation({
              from: sourceEntry.id,
              to: target.id,
              kind: 'gate',
              rule: 'R12 gate',
              via: 'proxy-redirect',
              status: 'mapped',
              evidence: evLines.map(ln => ({ path: p, line: ln, blob: facts.blob })),
            });
          }
        }
      }
      if (p === 'next.config.ts' && sourceEntry) {
        for (const red of facts.nextRedirects || []) {
          const destSegs = parseStaticPathParts(red.destination).segments;
          const target = matchUrlToRouteEntries(destSegs, idx.routeEntries);
          if (target) {
            addRelation({
              from: sourceEntry.id,
              to: target.id,
              kind: 'gate',
              rule: 'R12 gate',
              status: 'mapped',
              evidence: [{ path: p, line: red.line, blob: facts.blob }],
            });
          }
        }
      }
    }

    if (facts.kind === 'ci' && sourceEntry) {
      for (const nv of facts.nodeVerifiers || []) {
        const target = idx.byId.get(`script:${nv.script}`);
        if (target) {
          addRelation({
            from: sourceEntry.id,
            to: target.id,
            kind: 'ci',
            rule: 'R9 ci',
            status: 'mapped',
            evidence: [{ path: p, line: nv.line, blob: facts.blob }],
          });
        }
      }
      for (const inv of facts.v8Invocations || []) {
        if (inv.kind === 'test' && inv.target) {
          const tEntry = idx.byId.get(`test:${inv.target}`);
          if (tEntry) {
            addRelation({
              from: sourceEntry.id,
              to: tEntry.id,
              kind: 'ci',
              rule: 'R9 ci',
              status: 'mapped',
              evidence: [{ path: p, line: inv.line, blob: facts.blob }],
            });
          }
        } else if ((inv.kind === 'verifier' || inv.kind === 'script') && (inv.script || inv.target)) {
          const sp = inv.script || inv.target;
          const sEntry = idx.byId.get(`script:${sp}`);
          if (sEntry) {
            addRelation({
              from: sourceEntry.id,
              to: sEntry.id,
              kind: 'ci',
              rule: 'R9 ci',
              status: 'mapped',
              evidence: [{ path: p, line: inv.line, blob: facts.blob }],
            });
          }
        } else if (inv.kind === 'suite' && inv.script === 'pnpm test') {
          const testsDir = entries.filter(e => e.kind === 'test');
          for (const te of testsDir) {
            addRelation({
              from: sourceEntry.id,
              to: te.id,
              kind: 'ci',
              rule: 'R9 ci',
              status: 'mapped',
              evidence: [{ path: p, line: inv.line, blob: facts.blob }],
            });
          }
        }
      }
      if (facts.migrationFileEnv) {
        const polEntry = idx.byId.get(`policy:${facts.migrationFileEnv.path}`);
        if (polEntry) {
          addRelation({
            from: sourceEntry.id,
            to: polEntry.id,
            kind: 'ci',
            rule: 'R9 ci',
            status: 'mapped',
            evidence: [{ path: p, line: facts.migrationFileEnv.line, blob: facts.blob }],
          });
        }
      }
      for (const ref of facts.unaccreditedWmsRefs || []) {
        warnings.push({
          type: 'ci-unaccredited-verifier',
          path: p,
          script: ref.script,
          lines: ref.lines,
        });
      }
    }

    if (facts.kind === 'css' && sourceEntry) {
      for (const ci of facts.cssImports || []) {
        const cssTarget = posix.normalize(posix.join(posix.dirname(p), ci.spec));
        const targetEntry = idx.byId.get(`asset:${cssTarget}`);
        if (targetEntry) {
          addRelation({
            from: sourceEntry.id,
            to: targetEntry.id,
            kind: 'asset',
            rule: 'R1 import',
            status: 'mapped',
            evidence: [{ path: p, line: ci.line, blob: facts.blob }],
          });
        }
      }
    }
  }

  for (const [dataKey, defs] of idx.sqlDefsByDataKey) {
    const status = defs.length === 1 ? 'mapped' : 'partial';
    for (const def of defs) {
      addRelation({
        from: dataKey,
        to: def.policyId,
        kind: 'policy',
        rule: 'R7 data',
        status,
        evidence: [{ path: def.path, line: def.line, blob: def.blob }],
      });
    }
  }

  // R16: root package declaration -> indexed preload -> literal registered resolver.
  // These are static harness dependencies, not HTTP consumers or test executions.
  const pkg=idx.byId.get('config:package.json');
  if(pkg&&!pkg.parseError){
    for(const ref of pkg.configReferences||[]){
      if(ref.kind!=='test-preload')continue;
      const loader=idx.byId.get('script:'+ref.value);
      if(!loader||!analysesObj[loader.path]||analysesObj[loader.path].blob!==loader.blob)continue;
      addRelation({from:pkg.id,to:loader.id,kind:'test-harness',rule:'R16 test-harness',status:'mapped',
        via:'root-package-test-script',evidence:[{path:pkg.path,blob:pkg.blob,line:ref.line}]});
      const registration=analysesObj[loader.path].testRegistration;
      const resolver=registration&&idx.byId.get('script:'+registration.path);
      if(resolver&&analysesObj[resolver.path]?.blob===resolver.blob){
        addRelation({from:loader.id,to:resolver.id,kind:'test-harness',rule:'R16 test-harness',status:'mapped',
          via:'literal-node-register',evidence:[...registration.importLines,registration.line]
            .map(line=>({path:loader.path,blob:loader.blob,line}))});
      }
    }
  }

  for(const [path,facts] of Object.entries(analysesObj)){
    if(facts.kind!=='ci')continue;
    const ci=idx.byId.get('ci:'+path);
    if(!ci||facts.blob!==ci.blob)continue;
    const mobilePkg=idx.byId.get('config:mobile-driver/package.json');
    const mobileLink=declaredMobileTypecheckRelation(ci,facts,mobilePkg,analysesObj['mobile-driver/package.json']);
    if(mobileLink)addRelation(mobileLink);
    for(const declaration of facts.rootTestDeclarations||[]){
      const target=declaration.kind==='preload'?idx.byId.get('script:'+declaration.target):
        declaration.kind==='suite'&&pkg&&relations.some(r=>r.rule==='R16 test-harness'&&r.from===pkg.id)?pkg:null;
      if(!target||!Array.isArray(declaration.evidence)||declaration.evidence.length!==2||
        declaration.evidence.some(line=>!Number.isSafeInteger(line)||line<1))continue;
      addRelation({from:ci.id,to:target.id,kind:'test-harness',rule:'R16 test-harness',status:'mapped',
        via:declaration.kind==='preload'?'declared-root-ci-preload':'declared-root-ci-package-suite',
        evidence:declaration.evidence.map(line=>({path:ci.path,blob:ci.blob,line}))});
    }
  }

  if (nativeNavigation?.kind === 'native-navigation' && nativeNavigation.httpConsumer === false) {
    const from = idx.byPathFirst.get(nativeNavigation.from);
    const to = idx.byPathFirst.get(nativeNavigation.to);
    const config = idx.byId.get('config:mobile-driver/app.json'), pkg=idx.byId.get('config:mobile-driver/package.json'), boot=idx.byPathFirst.get('mobile-driver/index.js');
    if (pkg&&!pkg.parseError&&boot&&from?.kind === 'code' && to?.kind === 'mobile' && config && !config.parseError && Array.isArray(nativeNavigation.evidence)
      && nativeNavigation.evidence.some(e => e.role === 'mobile-main' && e.path === pkg.path && e.blob === pkg.blob)
      && ['root-import','root-registration'].every(role=>nativeNavigation.evidence.some(e=>e.role===role&&e.path===boot.path&&e.blob===boot.blob))
      && nativeNavigation.evidence.some(e => e.role === 'scheme' && e.path === config.path && e.blob === config.blob)
      && nativeNavigation.evidence.some(e => e.role === 'qr' && e.path === from.path && e.blob === from.blob)
      && nativeNavigation.evidence.some(e => e.role === 'listen' && e.path === to.path && e.blob === to.blob)) {
      addRelation({from: from.id, to: to.id, kind: 'native-navigation', rule: 'R14 native-entry',
        status: 'mapped', evidence: nativeNavigation.evidence});
    }
  }

  if (pwa?.kind === 'pwa-entry-navigation' && pwa.launchPath === '/' && pwa.httpConsumer === false
      && pwa.links?.length === 2) {
    const [a, b] = pwa.links;
    const layout = idx.byId.get('code:app/layout.tsx');
    const config = idx.byId.get('config:public/manifest.webmanifest');
    const root = idx.byId.get('page:/');
    const ev = (list, expected) => list?.length === expected.length && expected.every(([node, role], i) => {
      const e = list[i];
      return node && e.role === role && e.path === node.path && e.blob === node.blob
        && Number.isSafeInteger(e.line) && e.line > 0;
    });
    if (layout && config && !config.parseError && root && a.from === layout.path && a.to === config.path
        && b.from === config.path && b.to === root.path
        && a.kind === 'manifest-reference' && b.kind === 'pwa-start-navigation'
        && ev(a.evidence, [[layout, 'metadata']]) && ev(b.evidence, [[config, 'start-url'], [root, 'declared-page']])) {
      for (const [link, from, to] of [[a, layout, config], [b, config, root]]) {
        addRelation({from: from.id, to: to.id, kind: link.kind, rule: 'R15 pwa-entry',
          status: 'mapped', evidence: link.evidence});
      }
    }
  }

  // R17: qualified explicit SQL trigger declaration links. Never treat as an API/RPC caller
  // or as actual enabled/applied database state. Bare catalogue IDs require unique schema/signature proof.
  const triggerLineage=sqlLineage?.triggerLineage;
  if(triggerLineage?.explicitOrderComparable&&triggerLineage.databaseState==='not-verified'&&
      Array.isArray(triggerLineage.tableDeclarations)&&triggerLineage.tableIssues?.length===0){
    for(const g of triggerLineage.triggers||[]){
      const decl=g.latestExplicitDeclaration;
      if(!decl||decl.kind!=='create'||decl.identity!==g.identity||decl.tableIdentity!==g.tableIdentity)continue;
      const tableName=decl.tableIdentity.split('.')[1],routineName=decl.routineIdentity.split('.')[1]?.replace(/\(\)$/,'');
      const table=idx.byId.get('table:'+tableName),routine=idx.byId.get('rpc:'+routineName);
      if(!table||!routine)continue;
      const defs=triggerLineage.tableDeclarations.filter(t=>t.name===tableName);
      const tableRefs=idx.sqlDefsByDataKey.get(table.id)||[];
      if(defs.length!==1||tableRefs.length!==1||defs[0].schema+'.'+defs[0].name!==decl.tableIdentity||
        defs[0].path!==tableRefs[0].path||defs[0].blob!==tableRefs[0].blob||defs[0].line!==tableRefs[0].line)continue;
      const routines=sqlLineage.routines.filter(r=>r.name===routineName);
      const f=routines.length===1&&routines[0].identity===decl.routineIdentity?routines[0].latestExplicitDefinition:null;
      const routineRefs=idx.sqlDefsByDataKey.get(routine.id)||[];
      if(!f?.trigger||!routineRefs.some(r=>r.path===f.path&&r.blob===f.blob&&r.line===f.line))continue;
      const valid=e=>analysesObj[e.path]?.blob===e.blob&&/^[a-f0-9]{40}$/.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0;
      if(![decl,defs[0],f].every(valid))continue;
      addRelation({from:table.id,to:routine.id,kind:'sql-trigger',rule:'R17 sql-trigger',status:'mapped',
        via:'explicit-top-level-trigger-ddl',triggerIdentity:decl.identity,tableIdentity:decl.tableIdentity,routineIdentity:decl.routineIdentity,
        events:decl.events,timing:decl.timing,level:decl.level,conditionPresent:decl.conditionPresent,
        evidence:[[decl,'trigger-declaration'],[defs[0],'table-definition'],[f,'routine-definition']].map(([e,role])=>({path:e.path,blob:e.blob,line:e.line,role}))});
    }
  }

  // R18: explicit FK declaration evidence, including composite column order and self references.
  // Anonymous/generated constraint names remain history-only, not active-state claims.
  const fk=sqlLineage?.foreignKeyLineage;
  const foreignKeyGraph={scope:'explicit-static-fk-declarations',databaseState:'not-verified',complete:false,
    status:'unavailable',candidateCount:0,linkedCount:0,namedLinked:0,unnamedHistoryLinked:0,unlinked:[]};
  if(fk?.explicitOrderComparable&&fk.databaseState==='not-verified'&&Array.isArray(fk.tableDeclarations)&&fk.tableIssues?.length===0){
    foreignKeyGraph.status='declaration-evidence-only';
    const candidates=[...fk.named.flatMap(g=>g.latestExplicitDeclaration?[g.latestExplicitDeclaration]:[]),
      ...fk.declarations.filter(x=>!x.constraintName)];
    foreignKeyGraph.candidateCount=candidates.length;
    const defFor=identity=>{
      const name=identity.split('.')[1],entry=idx.byId.get('table:'+name);
      if(!entry)return {reason:'table-not-in-local-catalog'};
      const defs=fk.tableDeclarations.filter(t=>t.name===name),refs=idx.sqlDefsByDataKey.get(entry.id)||[];
      if(defs.length!==1||refs.length!==1||defs[0].schema+'.'+defs[0].name!==identity||
        defs[0].path!==refs[0].path||defs[0].blob!==refs[0].blob||defs[0].line!==refs[0].line)return {reason:'nonunique-or-unproven-table-definition'};
      return {entry,def:defs[0]};
    };
    for(const d of candidates){
      const a=defFor(d.sourceIdentity),b=defFor(d.targetIdentity);
      const valid=e=>analysesObj[e.path]?.blob===e.blob&&/^[a-f0-9]{40}$/.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0;
      const unlinked=reason=>foreignKeyGraph.unlinked.push({sourceIdentity:d.sourceIdentity,targetIdentity:d.targetIdentity,constraintName:d.constraintName,
        sourceColumns:d.sourceColumns,targetColumns:d.targetColumns,path:d.path,blob:d.blob,line:d.line,clauseIndex:d.clauseIndex,reason,
        endpointEvidence:{
          source:describeForeignKeyEndpoint(d.sourceIdentity,fk.tableDeclarations,valid),
          target:describeForeignKeyEndpoint(d.targetIdentity,fk.tableDeclarations,valid),
          sourceCatalogReason:a.reason??null,targetCatalogReason:b.reason??null,
          declarationEvidenceValid:valid(d),
          databaseState:'not-verified'
        }});
      if(!a.entry||!b.entry){unlinked(a.reason?'source-'+a.reason:'target-'+b.reason);continue;}
      if(![d,a.def,b.def].every(valid)){unlinked('invalid-source-evidence');continue;}
      const linked=addRelation({from:a.entry.id,to:b.entry.id,kind:'sql-foreign-key',rule:'R18 sql-fk',status:d.constraintName?'mapped':'partial',
        via:'explicit-top-level-fk-ddl',declarationState:d.constraintName?'named-latest-explicit':'unnamed-history-only',
        sourceIdentity:d.sourceIdentity,targetIdentity:d.targetIdentity,constraintName:d.constraintName,sourceColumns:d.sourceColumns,targetColumns:d.targetColumns,
        actions:d.actions,clauseIndex:d.clauseIndex,
        evidence:[[d,'fk-declaration'],[a.def,'source-table-definition'],[b.def,'target-table-definition']].map(([e,role])=>({path:e.path,blob:e.blob,line:e.line,role}))});
      if(linked){foreignKeyGraph.linkedCount++;if(d.constraintName)foreignKeyGraph.namedLinked++;else foreignKeyGraph.unnamedHistoryLinked++;}
      else unlinked('duplicate-or-invalid-relation');
    }
  }

  // R19: bootstrap declarations are explicit Git evidence, never standard-migration definitions.
  const bootstrapTables=sqlLineage?.columnLineage?.bootstrapTables||[];
  for(const d of bootstrapTables){
    const from=idx.byId.get('table:'+d.name),to=idx.byId.get('script:'+d.path);
    if(!from||!to||analysesObj[d.path]?.kind!=='bootstrap-sql'||to.blob!==d.blob||
      !Number.isSafeInteger(d.line)||d.line<1||!/^public\.[a-z_][a-z0-9_]*$/.test(d.tableIdentity))continue;
    addRelation({from:from.id,to:to.id,kind:'sql-bootstrap',rule:'R19 sql-bootstrap',status:'partial',
      via:'bootstrap-table-declaration',tableIdentity:d.tableIdentity,origin:d.origin,
      evidence:[{path:d.path,blob:d.blob,line:d.line,role:'bootstrap-table-declaration'}]});
  }
  for(const [path,facts] of Object.entries(analysesObj)){
    const from=idx.byId.get('script:'+path);
    for(const d of facts.bootstrapRunnerRefs||[]){
      const to=idx.byId.get('script:'+d.path);
      if(!from||!to||analysesObj[d.path]?.kind!=='bootstrap-sql'||from.blob!==facts.blob||
        !Array.isArray(d.evidenceLines)||d.evidenceLines.some(line=>!Number.isSafeInteger(line)||line<1))continue;
      addRelation({from:from.id,to:to.id,kind:'sql-bootstrap',rule:'R19 sql-bootstrap',status:'mapped',
        via:'declared-bootstrap-runner-file',origin:analysesObj[d.path].origin,
        evidence:d.evidenceLines.map(line=>({path,blob:facts.blob,line,role:'bootstrap-runner-source'}))});
    }
  }

  const incomingByTo = new Map();
  const outgoingByFrom = new Map();
  for (const e of entries) {
    incomingByTo.set(e.id, []);
    outgoingByFrom.set(e.id, []);
  }
  for (const r of relations) {
    outgoingByFrom.get(r.from)?.push(r);
    incomingByTo.get(r.to)?.push(r);
  }

  const docMentionsForEntry = handlerEntry => {
    const matched = [];
    const seen = new Set();
    for (const dm of docMentions) {
      if (dm.method !== handlerEntry.method) continue;
      if (matchHandlersByUrl(dm.segments, [handlerEntry]).length === 0) continue;
      const key = `${dm.path}:${dm.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matched.push({ path: dm.path, line: dm.line, role: 'doc-only-mention', sample: dm.sample });
    }
    return matched.sort((a, b) => `${a.path}:${a.line}`.localeCompare(`${b.path}:${b.line}`));
  };

  const toCallerEvidence = (rels, roleLabel) => {
    const ev = [];
    const seen = new Set();
    for (const r of rels) {
      for (const item of r.evidence || []) {
        const key = `${item.path}:${item.line}:${roleLabel}:${r.rule}:${r.from}`;
        if (seen.has(key)) continue;
        seen.add(key);
        ev.push({
          path: item.path,
          line: item.line,
          role: roleLabel,
          rule: r.rule,
          ...(r.via ? { via: r.via } : {}),
          from: r.from,
        });
      }
    }
    return ev.sort((a, b) => `${a.path}:${a.line}:${a.rule}:${a.from}`.localeCompare(`${b.path}:${b.line}:${b.rule}:${b.from}`));
  };

  const unresolved = [];
  const classifiedEntries = entries.map(entry => {
    const inc = incomingByTo.get(entry.id) || [];
    const out = outgoingByFrom.get(entry.id) || [];
    let status = 'unresolved';
    let reason = 'no-relations';
    let callerClassification = null;
    let callerEvidence = null;

    if (entry.kind === 'handler') {
      const internalMapped = inc.filter(r => (r.kind === 'call' || r.kind === 'nav' || r.kind === 'browser-get') && r.status === 'mapped');
      const externalContractMapped = inc.filter(r => r.kind === 'external-contract' && r.status === 'mapped');
      const partialCallers = inc.filter(r => (r.kind === 'call' || r.kind === 'nav' || r.kind === 'browser-get' || r.kind === 'external-contract') && r.status === 'partial');
      if (internalMapped.length > 0) {
        status = 'mapped';
        reason = null;
        callerClassification = 'confirmed-internal';
        callerEvidence = toCallerEvidence(internalMapped, 'confirmed-internal');
      } else if (externalContractMapped.length > 0) {
        status = 'mapped';
        reason = null;
        callerClassification = 'confirmed-external-contract';
        callerEvidence = toCallerEvidence(externalContractMapped, 'confirmed-external-contract');
      } else if (partialCallers.length > 0) {
        status = 'partial';
        reason = 'partial-caller-only';
        callerClassification = 'partial-link';
        callerEvidence = toCallerEvidence(partialCallers, 'partial-link');
      } else {
        status = 'unresolved';
        reason = 'no-internal-caller';
        const docs = docMentionsForEntry(entry);
        if (docs.length > 0) {
          callerClassification = 'doc-only-mention';
          callerEvidence = docs;
        } else {
          callerClassification = 'unknown';
          callerEvidence = [];
        }
      }
    } else if (entry.kind === 'data') {
      const codeRefs = inc.filter(r => r.rule === 'R7 data');
      const polDefs = out.filter(r => r.rule === 'R7 data');
      if (codeRefs.length > 0 && polDefs.length === 1) {
        status = 'mapped';
        reason = null;
      } else if (codeRefs.length > 0 && polDefs.length > 1) {
        status = 'partial';
        reason = 'multiple-sql-definitions';
      } else if (codeRefs.length > 0 && polDefs.length === 0) {
        status = 'partial';
        reason = out.some(r=>r.rule==='R19 sql-bootstrap'&&r.via==='bootstrap-table-declaration')?'bootstrap-only-definition':'missing-sql-definition';
      } else if (inc.some(r=>r.rule==='R17 sql-trigger'&&r.status==='mapped')||out.some(r=>r.rule==='R17 sql-trigger'&&r.status==='mapped')) {
        status='partial';
        reason='sql-trigger-declaration-only-no-code-caller';
      } else if ([...inc,...out].some(r=>r.rule==='R18 sql-fk')) {
        status='partial';
        reason='sql-foreign-key-declaration-only-no-code-caller';
      } else {
        status = 'unresolved';
        reason = 'no-code-caller';
      }
    } else if (entry.kind === 'action') {
      const hasCaller = inc.some(r => r.kind === 'action' || r.kind === 'import');
      const hasOut = out.length > 0;
      if (hasCaller && hasOut) {
        status = 'mapped';
        reason = null;
      } else if (hasCaller || hasOut) {
        status = 'partial';
        reason = hasCaller ? 'missing-action-data-or-imports' : 'no-ui-action-caller';
      } else {
        status = 'unresolved';
        reason = 'no-caller-or-deps';
      }
    } else if (entry.kind === 'test') {
      const mappedTargets = out.filter(r => r.status === 'mapped');
      if (mappedTargets.length > 0) {
        status = 'mapped';
        reason = null;
      } else if (out.length > 0) {
        status = 'partial';
        reason = 'readfilesync-or-literal-only';
      } else {
        status = 'unresolved';
        reason = 'no-catalog-targets';
      }
    } else if (entry.kind === 'ci') {
      const realOut = out.filter(r => r.rule === 'R9 ci' || r.rule === 'R16 test-harness');
      if (realOut.length > 0) {
        status = 'mapped';
        reason = null;
      } else {
        status = 'partial';
        reason = entry.manual ? 'manual-workflow-without-repo-script' : 'command-only-steps';
      }
    } else if (entry.kind === 'config') {
      const gateOut = out.filter(r => r.rule === 'R12 gate');
      const otherOut = out.filter(r => r.status === 'mapped');
      if (gateOut.length > 0 || otherOut.length > 0) {
        status = 'mapped';
        reason = null;
      } else {
        status = 'unresolved';
        reason = entry.parseError ? 'invalid-entry-config'
          : entry.configReferences?.length ? 'config-references-only'
          : entry.path === 'vercel.json' ? 'deploy-branch-config-only' : 'no-config-targets';
      }
    } else if (entry.kind === 'asset') {
      if (inc.length > 0) {
        status = 'mapped';
        reason = null;
      } else {
        status = 'unresolved';
        reason = 'no-css-importer';
      }
    } else if (entry.kind === 'policy') {
      const hasData = inc.some(r => r.kind === 'policy');
      const hasTestOrCi = inc.some(r => r.kind === 'test' || r.kind === 'ci');
      if (hasData || hasTestOrCi) {
        status = 'mapped';
        reason = null;
      } else {
        status = 'partial';
        reason = 'alter-or-seed-policy';
      }
    } else {
      const allRels = [...out, ...inc];
      if (allRels.some(r => r.status === 'mapped')) {
        status = 'mapped';
        reason = null;
      } else if (allRels.length > 0) {
        status = 'partial';
        reason = 'partial-links-only';
      } else {
        status = 'unresolved';
        reason = entry.kind === 'mobile' ? 'no-mobile-calls' : 'no-relations';
      }
    }

    if (status === 'unresolved') {
      unresolved.push({
        id: entry.id,
        kind: entry.kind,
        path: entry.path,
        line: entry.line,
        module: entry.module,
        reason,
        ...(callerClassification ? { callerClassification, callerEvidence } : {}),
      });
    }
    return {
      ...entry,
      status,
      ...(reason ? { reason } : {}),
      ...(callerClassification ? { callerClassification, callerEvidence } : {}),
    };
  });

  relations.sort((a, b) =>
    `${a.from}|${a.to}|${a.kind}|${a.rule}`.localeCompare(`${b.from}|${b.to}|${b.kind}|${b.rule}`),
  );
  unresolved.sort((a, b) => a.id.localeCompare(b.id));
  negatives.sort((a, b) => `${a.path}:${a.line}:${a.rule}`.localeCompare(`${b.path}:${b.line}:${b.rule}`));

  return {
    entries: classifiedEntries,
    relations,
    unresolved,
    negatives,
    warnings,
    httpCallsiteLedger:summarizeHttpObservations(httpObservations),
    foreignKeyGraph,
  };
}

function summarizeByKind(entries) {
  const kinds = ['page', 'demo', 'handler', 'action', 'mobile', 'data', 'policy', 'test', 'ci', 'config', 'asset', 'script', 'code'];
  const out = {};
  for (const k of kinds) {
    out[k] = { total: 0, mapped: 0, partial: 0, unresolved: 0 };
  }
  out.page.dashboard = 0;
  out.page.other = 0;
  const handlerAllFiles = new Set();
  const handlerApiFiles = new Set();
  const handlerExternalFiles = new Set();
  const handlerCallerBreakdown = {
    'confirmed-internal': 0,
    'confirmed-external-contract': 0,
    'partial-link': 0,
    'doc-only-mention': 0,
    unknown: 0,
  };
  const actionFiles = new Set();
  let tablesCount = 0;
  let rpcsCount = 0;
  let bucketsCount = 0;

  for (const e of entries) {
    const bucket = out[e.kind] || (out[e.kind] = { total: 0, mapped: 0, partial: 0, unresolved: 0 });
    bucket.total++;
    if (e.status === 'mapped') bucket.mapped++;
    else if (e.status === 'partial') bucket.partial++;
    else bucket.unresolved++;

    if (e.kind === 'page') {
      if (e.area === 'dashboard') out.page.dashboard++;
      else out.page.other++;
    } else if (e.kind === 'handler') {
      if (e.path) handlerAllFiles.add(e.path);
      if (e.externalToApiDir) {
        if (e.path) handlerExternalFiles.add(e.path);
      } else {
        if (e.path) handlerApiFiles.add(e.path);
      }
      if (e.callerClassification && Object.hasOwn(handlerCallerBreakdown, e.callerClassification)) {
        handlerCallerBreakdown[e.callerClassification]++;
      }
    } else if (e.kind === 'action') {
      actionFiles.add(e.path);
    } else if (e.kind === 'data') {
      if (e.dataType === 'rpc') rpcsCount++;
      else if (e.dataType === 'bucket') bucketsCount++;
      else tablesCount++;
    }
  }
  out.handler.files = handlerAllFiles.size;
  out.handler.apiFiles = handlerApiFiles.size;
  out.handler.externalFiles = handlerExternalFiles.size;
  out.handler.byCallerClassification = handlerCallerBreakdown;
  out.action.files = actionFiles.size;
  out.data.tables = tablesCount;
  out.data.rpcs = rpcsCount;
  out.data.buckets = bucketsCount;
  return out;
}

function migrationSortKey(filePath) {
  const base = posix.basename(filePath);
  const m = /^(\d{8}(?:\d{6})?)_(.+)\.sql$/.exec(base);
  const ver = m ? m[1] : base;
  return `${ver.padEnd(14, '0')}_${base}`;
}

function evaluateOrderedSqlRolloutFlags(eligible, analyses) {
  const sqlFiles = eligible
    .filter(f => f.path.startsWith('supabase/migrations/') && f.path.endsWith('.sql'))
    .sort((a, b) => migrationSortKey(a.path).localeCompare(migrationSortKey(b.path)));

  let defined = false;
  let columnDefault = null;
  let effectiveEnabled = null;
  let firstDefineGate = null;
  let statementCount = 0;
  const issues = [];
  const trace = [];

  for (const file of sqlFiles) {
    const fileBlob = file.blobSha ?? file.sha;
    const facts = analyses.get(file.path);
    if (!facts?.rolloutOps?.length) continue;

    for (const op of facts.rolloutOps) {
      statementCount++;
      trace.push({ path: file.path, op: op.op, lines: [op.startLine, op.endLine] });

      if (op.op === 'create-table') {
        defined = true;
        columnDefault = op.columnDefault;
        if (op.columnDefault !== false) {
          issues.push(`${file.path}:${op.startLine}: wms_rollout_flags.enabled default is not false`);
        }
      } else if (op.op === 'alter-default') {
        defined = true;
        columnDefault = op.columnDefault;
        if (op.columnDefault !== false) {
          issues.push(`${file.path}:${op.startLine}: wms_rollout_flags.enabled altered to default ${String(op.columnDefault)}`);
        }
      } else if (op.op === 'insert') {
        defined = true;
        if (op.value !== false || (op.onConflict === 'do-update' && op.updateValue !== false)) {
          issues.push(
            `${file.path}:${op.startLine}: insert/upsert on wms_e2_enabled is not strictly false (value=${String(op.value)}, onConflict=${String(op.onConflict)}, updateValue=${String(op.updateValue)})`,
          );
        }
        if (op.onConflict === 'do-update') {
          effectiveEnabled = op.updateValue;
        } else if (effectiveEnabled === null || op.value !== false) {
          effectiveEnabled = op.value;
        }
        if (!firstDefineGate) {
          firstDefineGate = {
            kind: 'database',
            path: file.path,
            line: op.startLine,
            lines: [op.startLine, op.endLine],
            flag: op.flag,
            blob: fileBlob,
          };
        }
      } else if (op.op === 'update') {
        defined = true;
        effectiveEnabled = op.value;
        if (effectiveEnabled !== false) {
          issues.push(`${file.path}:${op.startLine}: later migration sets wms_e2_enabled=${String(op.value)}`);
        }
      } else if (op.op === 'delete') {
        defined = true;
        effectiveEnabled = null;
        issues.push(`${file.path}:${op.startLine}: migration deletes wms_e2_enabled rollout flag`);
      } else if (op.op === 'ambiguous-mutation') {
        defined = true;
        if (op.resetColumnDefault) columnDefault = null;
        effectiveEnabled = null;
        issues.push(`${file.path}:${op.startLine}: ${op.reason}`);
      }
    }
  }

  if (!defined) {
    return { defined: false, gate: null, issues: [] };
  }

  const verifiedOff = Boolean(
    defined &&
    columnDefault === false &&
    effectiveEnabled === false &&
    issues.length === 0,
  );
  const gate = {
    ...(firstDefineGate || {
      kind: 'database',
      path: trace[0]?.path || 'supabase/migrations',
      line: trace[0]?.lines?.[0] || 1,
      lines: trace[0]?.lines || [1, 1],
      flag: 'wms_e2_enabled',
    }),
    columnDefaultFalse: columnDefault === false,
    defaultEnabled: effectiveEnabled,
    effectiveEnabled,
    orderedSqlStatements: statementCount,
    migrationsEvaluated: sqlFiles.length,
    verifiedOff,
    ...(issues.length ? { issues } : {}),
  };
  return { defined: true, gate, issues };
}

function resolveWmsReleasePhaseStrict({ sha, treeMap, lsTreeRaw, readBlob, explicitPhase }) {
  const effectiveLsRaw = lsTreeRaw || [...treeMap.values()]
    .map(item => `${item.mode} ${item.type} ${item.blobSha ?? item.sha} ${item.bytes}\t${item.path}`)
    .join('\0');
  const v7Files = effectiveLsRaw ? inventory(effectiveLsRaw) : [];

  if (explicitPhase !== undefined && explicitPhase !== null) {
    if (explicitPhase !== 'pre-wms' && explicitPhase !== 'wms-e2') {
      throw new Error(`Invalid explicit WMS phase (expected pre-wms or wms-e2): ${String(explicitPhase)}`);
    }
    // Fail-closed: never silence policyReport or release-evidence validation errors.
    const pol = policyReport(v7Files, 'wms', explicitPhase);
    const prof = resolveProfileEvidence({ sha, module: 'wms', wmsPhase: explicitPhase, lsTreeRaw: effectiveLsRaw, readBlob });
    return {
      schemaPhase: pol.policyPhase,
      phaseSource: 'explicit-flag',
      profile: prof.profile.profile,
      evidencePaths: prof.evidence.map(e => e.path),
      policyMigrationsCount: pol.policyMigrations.length,
    };
  }

  // No --wms-phase flag supplied: resolve solely by full release evidence (policyReport + resolveProfileEvidence),
  // requiring exact uniqueness; reject both missing and ambiguous release evidence.
  const outcomes = [];
  for (const candidate of ['pre-wms', 'wms-e2']) {
    try {
      const pol = policyReport(v7Files, 'wms', candidate);
      const prof = resolveProfileEvidence({ sha, module: 'wms', wmsPhase: candidate, lsTreeRaw: effectiveLsRaw, readBlob });
      outcomes.push({ ok: true, phase: candidate, pol, prof });
    } catch (err) {
      outcomes.push({ ok: false, phase: candidate, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const passed = outcomes.filter(o => o.ok);
  if (passed.length !== 1) {
    const details = outcomes
      .map(o => `${o.phase}: ${o.ok ? 'PASS' : o.error}`)
      .join(' | ');
    throw new Error(`Ambiguous or unverified WMS release evidence for ${sha}: ${details}`);
  }

  const winner = passed[0];
  return {
    schemaPhase: winner.pol.policyPhase,
    phaseSource: 'release-evidence',
    profile: winner.prof.profile.profile,
    evidencePaths: winner.prof.evidence.map(e => e.path),
    policyMigrationsCount: winner.pol.policyMigrations.length,
  };
}

function findDuplicateMigrationVersions(files) {
  const byVersion = new Map();
  for (const file of files) {
    const base = /^supabase\/migrations\/([^/]+\.sql)$/.exec(file.path)?.[1];
    if (!base) continue;
    const match = /^(\d{8}(?:\d{6})?)_([a-z0-9_]+)\.sql$/.exec(base);
    if (!match) continue;
    const version = match[1];
    if (!byVersion.has(version)) byVersion.set(version, []);
    byVersion.get(version).push(file.path);
  }
  const dups = [];
  for (const [version, paths] of [...byVersion.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (paths.length > 1) dups.push({ version, paths: paths.sort() });
  }
  return dups;
}

function buildUnverifiedWmsSummary(wmsMode, reason) {
  return {
    verificationStatus: 'unverified',
    wmsMode,
    schemaPhase: 'unverified',
    phaseSource: 'unverified',
    profile: 'wms:unverified',
    e2DefaultOff: null,
    e2DefaultOffVerified: false,
    unverifiedReason: reason,
    e2OffIssues: [reason],
    runtimeGates: [],
  };
}

function buildCoverageSummary({ entries, summary, unresolved, skipped, warnings, wms, unindexedSourceCandidates=[] }) {
  const unconfirmedHttpConsumers = entries.filter(e => e.kind === 'handler'
    && HTTP_METHODS.has(e.method) && !['confirmed-internal', 'confirmed-external-contract'].includes(e.callerClassification));
  const entryConfiguration = entries.filter(e => e.kind === 'config' && Array.isArray(e.configReferences));

  const totalPartialEntries = Object.values(summary).reduce((s, row) => s + (row?.partial || 0), 0);
  const totalUnresolvedEntries = Object.values(summary).reduce((s, row) => s + (row?.unresolved || 0), 0);
  const totalMappedEntries = Object.values(summary).reduce((s, row) => s + (row?.mapped || 0), 0);
  const wmsVerified = wms.verificationStatus === 'verified';
  const gaps = [];
  if (!wmsVerified) gaps.push(`wms:${wms.unverifiedReason || 'unverified'}`);
  if (skipped.length > 0) gaps.push(`not-analyzed:${skipped.length}`);
  if (totalUnresolvedEntries > 0) gaps.push(`unresolved-entries:${totalUnresolvedEntries}`);
  if (totalPartialEntries > 0) gaps.push(`partial-entries:${totalPartialEntries}`);
  if (warnings.length > 0) gaps.push(`warnings:${warnings.length}`);

  return {
    // Static catalog never claims full runtime/DB/authorization coverage.
    complete: false,
    status: wmsVerified && skipped.length === 0 ? 'diagnostic-static-only' : 'incomplete-diagnostic',
    mode: wms.wmsMode,
    unconfirmedHttpConsumers: {
      count: unconfirmedHttpConsumers.length,
      ids: unconfirmedHttpConsumers.map(e => e.id),
    },
    entryConfiguration: {
      files: entryConfiguration.length,
      references: entryConfiguration.reduce((sum, e) => sum + e.configReferences.length, 0),
      parseFailures: entryConfiguration.filter(e => e.parseError).length,
    },
    notAnalyzed: {
      count: skipped.length,
      paths: skipped,
      extensionCandidates:unindexedSourceCandidates,
    },
    unresolved: {
      count: totalUnresolvedEntries,
      relationListCount: unresolved.length,
      partialCount: totalPartialEntries,
    },
    verified: {
      wms: wmsVerified,
      wmsStatus: wms.verificationStatus,
      schemaPhase: wms.schemaPhase,
      e2DefaultOff: wms.e2DefaultOff,
      mappedEntries: totalMappedEntries,
      runtimeExecution: false,
      sqlDatabase: false,
      ...(wms.unverifiedReason ? { wmsUnverifiedReason: wms.unverifiedReason } : {}),
    },
    gaps,
  };
}

function extractWmsFactSummary({ sha, treeMap, lsTreeRaw, eligible, analyses, readBlob, wmsPhase, wmsMode = 'strict' }) {
  if (wmsMode !== 'strict' && wmsMode !== 'diagnostic') {
    throw new Error(`Invalid WMS mode (expected strict or diagnostic): ${String(wmsMode)}`);
  }

  // Explicit --wms-phase MUST remain fail-closed in every mode (including wrong/crossed phase).
  if (wmsPhase !== undefined && wmsPhase !== null) {
    const phaseInfo = resolveWmsReleasePhaseStrict({ sha, treeMap, lsTreeRaw, readBlob, explicitPhase: wmsPhase });
    return finalizeVerifiedWmsFacts({ phaseInfo, eligible, analyses });
  }

  if (wmsMode === 'strict') {
    const phaseInfo = resolveWmsReleasePhaseStrict({ sha, treeMap, lsTreeRaw, readBlob, explicitPhase: null });
    return finalizeVerifiedWmsFacts({ phaseInfo, eligible, analyses });
  }

  // Diagnostic mode without explicit --wms-phase: preserve strict check when clean;
  // otherwise surface unverified WMS without inferring schemaPhase or E2 OFF.
  const dups = findDuplicateMigrationVersions(eligible);
  if (dups.length > 0) {
    const desc = dups.map(d => `${d.version} (${d.paths.join(', ')})`).join('; ');
    return buildUnverifiedWmsSummary('diagnostic', `Duplicate active migration version: ${desc}`);
  }

  try {
    const phaseInfo = resolveWmsReleasePhaseStrict({ sha, treeMap, lsTreeRaw, readBlob, explicitPhase: null });
    const verified = finalizeVerifiedWmsFacts({ phaseInfo, eligible, analyses });
    return { ...verified, wmsMode: 'diagnostic' };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return buildUnverifiedWmsSummary('diagnostic', reason);
  }
}

function finalizeVerifiedWmsFacts({ phaseInfo, eligible, analyses }) {
  const runtimeGates = [];
  for (const file of eligible) {
    const fileBlob = file.blobSha ?? file.sha;
    const facts = analyses.get(file.path);
    if (!facts?.wmsGates?.length) continue;
    for (const g of facts.wmsGates) {
      runtimeGates.push({ ...g, blob: fileBlob });
    }
  }

  const sqlState = evaluateOrderedSqlRolloutFlags(eligible, analyses);
  if (sqlState.defined && sqlState.gate) {
    runtimeGates.push(sqlState.gate);
  }
  runtimeGates.sort((a, b) => `${a.kind}:${a.path}`.localeCompare(`${b.kind}:${b.path}`));

  const e2OffIssues = [];
  if (phaseInfo.schemaPhase === 'wms-e2' && !sqlState.defined) {
    e2OffIssues.push('Missing database rollout flag wms_e2_enabled in wms-e2 SQL migrations');
  }
  if (!runtimeGates.some(g => g.kind === 'env')) {
    e2OffIssues.push('Missing AST env rollout gate in lib/wms-e2-rollout.ts');
  }
  if (!runtimeGates.some(g => g.kind === 'route')) {
    e2OffIssues.push('Missing AST route rollout gate in app/api/wms/route.ts');
  }
  for (const g of runtimeGates) {
    if (!g.verifiedOff) {
      e2OffIssues.push(`${g.kind}:${g.path}:${g.line} failed E2 OFF verification (${g.reason || (g.issues || []).join('; ')})`);
    }
  }

  return {
    verificationStatus: 'verified',
    wmsMode: 'strict',
    schemaPhase: phaseInfo.schemaPhase,
    phaseSource: phaseInfo.phaseSource,
    profile: phaseInfo.profile,
    e2DefaultOff: e2OffIssues.length === 0,
    e2DefaultOffVerified: true,
    e2OffIssues,
    runtimeGates,
  };
}

function pickNegativeSample(negatives, limit = 20) {
  if (negatives.length <= limit) return negatives;
  const byRule = new Map();
  for (const item of negatives) {
    if (!byRule.has(item.rule)) byRule.set(item.rule, []);
    byRule.get(item.rule).push(item);
  }
  const picked = [];
  const rules = [...byRule.keys()].sort();
  let round = 0;
  while (picked.length < limit) {
    let addedInRound = false;
    for (const r of rules) {
      const list = byRule.get(r);
      if (round < list.length) {
        picked.push(list[round]);
        addedInRound = true;
        if (picked.length >= limit) break;
      }
    }
    if (!addedInRound) break;
    round++;
  }
  return picked.sort((a, b) => `${a.path}:${a.line}:${a.rule}`.localeCompare(`${b.path}:${b.line}:${b.rule}`));
}

// All methods get a row, preserving unverified methods independently from
// HTTP consumers. Never turn a textual witness into an authorization guarantee.
function buildAccessGuardLedger(entries,effective,sourceTree){
  const validLine=n=>Number.isSafeInteger(n)&&n>0;
  const sourceCandidate=(path)=>{
    if(!ACCESS_GUARD_PROVIDERS[path])return null;
    const stem=path.replace(/\.ts$/,''),exts=['.ts','.tsx','.js','.jsx','.mjs','.mts','.cts','.cjs','.d.ts'];
    const matches=[stem,...exts.map(e=>stem+e),...exts.map(e=>stem+'/index'+e)].filter(p=>sourceTree.has(p));
    if(matches.length!==1||matches[0]!==path)return null;
    const f=effective.get(path);
    return f&&/^[a-f0-9]{40}$/.test(f.blob||'')?f:null;
  };
  const rows=[];
  for(const e of entries.filter(e=>e.kind==='handler'&&HTTP_METHODS.has(e.method)).sort((a,b)=>a.id.localeCompare(b.id))){
    const facts=effective.get(e.path),witnesses=[];
    for(const w of facts?.accessGuardWitnesses||[]){
      if(w.method!==e.method||w.handlerLine!==e.line||!['direct-guard','direct-local-delegate'].includes(w.via)||
        !['top-level-block','nested-block'].includes(w.region)||![401,403].includes(w.denialStatus)||
        ![w.bindingLine,w.callLine,w.importLine,w.guardLine,w.denialLine].every(validLine)||
        w.via==='direct-local-delegate'&&![w.delegateCallLine,w.delegateDefinitionLine].every(validLine)||
        !ACCESS_GUARD_PROVIDERS[w.providerPath]||!Object.hasOwn(ACCESS_GUARD_PROVIDERS[w.providerPath],w.providerName)||ACCESS_GUARD_PROVIDERS[w.providerPath][w.providerName]!==w.category)continue;
      const provider=sourceCandidate(w.providerPath);
      const exported=provider?.accessGuardProviderExports?.filter(x=>x.name===w.providerName)||[];
      if(!provider||facts.blob!==e.blob||exported.length!==1||!validLine(exported[0].line))continue;
      witnesses.push({...w,providerBlob:provider.blob,providerLine:exported[0].line});
    }
    rows.push({id:e.id,path:e.path,blob:e.blob,line:e.line,method:e.method,
      status:witnesses.length?'static-guard-witness':'not-statically-verified',witnesses});
  }
  return {scope:'explicit-local-rejection-witnesses',coverageComplete:false,runtimeAuthorization:'not-verified',
    methodCount:rows.length,witnessedMethods:rows.filter(r=>r.witnesses.length).length,
    witnessCount:rows.reduce((n,r)=>n+r.witnesses.length,0),rows};
}

export function buildCatalogFromTree({ sha, treeSha = null, rawLsTree = null, treeMap: suppliedTreeMap = null, readBlob, analyzeBlob = null, wmsPhase = null, wmsMode = 'strict' }) {
  const treeMap = suppliedTreeMap ? normalizeTreeMap(suppliedTreeMap) : parseGitTree(rawLsTree);
  const { eligible, analyses, skipped, unindexedSourceCandidates } = computeFileAnalyses(treeMap, readBlob, { analyzeBlob });
  const preFactory = addRegulatoryDownload(resolveTelemetryRpcDispatch(resolveBucketImports(analyses, new Set(treeMap.keys())),new Set(treeMap.keys())), treeMap, readBlob);
  const {factoryResolutionByKind,factoryEvidenceByKind}=resolveColumnFactories(treeMap,preFactory);
  const effective=addProvenFiniteTableOps(preFactory,factoryEvidenceByKind);
  const rawEntries = collectEntriesFromAnalyses(eligible, effective);
  const qrInputs = qrSourcePaths.map(path => [path, treeMap.get(path)]);
  const nativeNavigation = ![...treeMap.keys()].some(nativeRootAlternative) && qrInputs.every(([, obj]) => obj?.type === 'blob'
    && ['100644', '100755'].includes(obj.mode) && Number.isSafeInteger(obj.bytes) && obj.bytes <= 262144)
    ? identify(Object.fromEntries(qrInputs.map(([path, obj]) => [
      path, { code: readBlob(obj.blobSha), blob: obj.blobSha }
    ]))) : null;
  const path = 'public/manifest.webmanifest';
  const paths = [...treeMap.keys()];
  const blobs = {};
  for (const [file, obj] of treeMap) {
    if (file !== path && file !== 'app/layout.tsx' && !/^app\/(?:\([^/]+\)\/)*page\.(?:tsx?|jsx?)$/.test(file)) continue;
    if (obj.type !== 'blob' || !['100644','100755'].includes(obj.mode) || obj.bytes > 262144) continue;
    blobs[file] = {code: readBlob(obj.blobSha), blob: obj.blobSha};
  }
  const pwa = identifyPwa(blobs, paths);
  const sqlLineage = lineageFromTree(treeMap, readBlob);
  const { entries, relations, unresolved, negatives, warnings, httpCallsiteLedger, foreignKeyGraph } = relate(rawEntries, effective, { nativeNavigation, pwa, sqlLineage, treeMap });
  const summary = summarizeByKind(entries);
  const wms = extractWmsFactSummary({ sha, treeMap, lsTreeRaw: rawLsTree, eligible, analyses, readBlob, wmsPhase, wmsMode });
  const effectiveWarnings = wms.verificationStatus === 'unverified'
    ? [
      ...warnings,
      {
        kind: 'wms',
        path: 'supabase/migrations',
        reason: 'wms-verification-unverified',
        detail: wms.unverifiedReason,
      },
    ].sort((a, b) => `${a.path}:${a.reason}`.localeCompare(`${b.path}:${b.reason}`))
    : warnings;
  const coverage = buildCoverageSummary({ entries, summary, unresolved, skipped, warnings: effectiveWarnings, wms, unindexedSourceCandidates });
  const accessGuardLedger=buildAccessGuardLedger(entries,effective,treeMap);
  const columnRows=[];
  let withheldCount=0;
  for(const [path,facts] of effective){
    for(const row of facts.columnObservations||[]){
      if(!factoryEvidenceByKind[row.clientKind]||row.factoryPath!==factoryEvidenceByKind[row.clientKind].path){
        withheldCount++; const resolution=factoryResolutionByKind[row.clientKind];
        if(resolution)resolution.withheldDirectCount++; continue;
      }
      if(!/^[a-f0-9]{40}$/.test(facts.blob||'')||![row.line,row.fromLine,row.clientBindingLine,row.factoryImportLine].every(n=>Number.isSafeInteger(n)&&n>0))continue;
      columnRows.push({path,blob:facts.blob,origin:'direct-factory',...row});
    }
  }
  // Resolve only actual literal call sites passing a verified direct client into a named top-level function.
  // This credits the query shape once per evidenced client kind, not all potential runtime calls.
  const callsByTarget=new Map(),forwardingCalls=[],objectCallsByTarget=new Map();
  for(const [path,facts] of effective){
    for(const call of facts.columnParameterCalls||[]){
      if(call.objectProvider){
        const p=call.objectProvider,providerFacts=effective.get(p.providerPath);
        const providers=(providerFacts?.columnObjectProviders||[]).filter(f=>f.functionName===p.providerName&&f.propertyKey==='db'&&
          (p.providerPath===path&&p.providerLocalFunctionLine===f.functionLine||f.exported&&p.providerImportLine&&p.providerLocalFunctionLine===undefined));
        if(providers.length!==1||!/^[a-f0-9]{40}$/.test(facts.blob||'')||!/^[a-f0-9]{40}$/.test(providerFacts.blob||''))continue;
        const provider=providers[0],factory=factoryEvidenceByKind[provider.clientKind];
        if(!factory||factory.path!==provider.factoryPath||
          ![call.line,p.providerCallLine,p.objectBindingLine,provider.functionLine,provider.returnLine,provider.clientBindingLine,provider.factoryImportLine].every(n=>Number.isSafeInteger(n)&&n>0))continue;
        const key=JSON.stringify([call.targetPath,call.targetName,call.argumentIndex,'db']);
        if(!objectCallsByTarget.has(key))objectCallsByTarget.set(key,[]);
        objectCallsByTarget.get(key).push({...call,path,blob:facts.blob,clientKind:provider.clientKind,factoryPath:provider.factoryPath,providerEvidence:{
          path:p.providerPath,blob:providerFacts.blob,functionLine:provider.functionLine,returnLine:provider.returnLine,propertyKey:'db',
          clientBindingLine:provider.clientBindingLine,factoryImportLine:provider.factoryImportLine,providerCallLine:p.providerCallLine,objectBindingLine:p.objectBindingLine,
          ...(p.providerImportLine?{providerImportLine:p.providerImportLine}:{})}});
        continue;
      }
      if(call.sourceParameter){
        if(/^[a-f0-9]{40}$/.test(facts.blob||'')&&[call.line,call.sourceParameter.line,call.sourceParameter.functionLine].every(n=>Number.isSafeInteger(n)&&n>0))
          forwardingCalls.push({...call,path,blob:facts.blob});
        continue;
      }
      if(!factoryEvidenceByKind[call.clientKind]||call.factoryPath!==factoryEvidenceByKind[call.clientKind].path||
        !/^[a-f0-9]{40}$/.test(facts.blob||'')||![call.line,call.clientBindingLine,call.factoryImportLine].every(n=>Number.isSafeInteger(n)&&n>0))continue;
      const key=JSON.stringify([call.targetPath,call.targetName,call.argumentIndex]);
      if(!callsByTarget.has(key))callsByTarget.set(key,[]);
      callsByTarget.get(key).push({...call,path,blob:facts.blob});
    }
  }
  // Exactly one forwarding hop from an already evidenced direct call. No recursive/unknown propagation.
  const directCalls=new Map([...callsByTarget].map(([key,rows])=>[key,[...rows]]));
  for(const call of forwardingCalls){
    const p=call.sourceParameter,sourceKey=JSON.stringify([call.path,p.functionName,p.index]),targetKey=JSON.stringify([call.targetPath,call.targetName,call.argumentIndex]);
    if(sourceKey===targetKey)continue;
    const roots=(directCalls.get(sourceKey)||[]).filter(c=>c.path===call.path&&c.localFunctionLine===p.functionLine||p.exported&&c.calleeImportLine&&c.localFunctionLine===undefined);
    for(const root of roots){
      if(!callsByTarget.has(targetKey))callsByTarget.set(targetKey,[]);
      callsByTarget.get(targetKey).push({...call,clientKind:root.clientKind,factoryPath:root.factoryPath,rootProof:root,
        forwarding:[{path:call.path,blob:call.blob,line:call.line,argumentIndex:call.argumentIndex,parameterLine:p.line,functionLine:p.functionLine,
          ...(call.calleeImportLine?{calleeImportLine:call.calleeImportLine}:{})}]});
    }
  }
  let parameterCandidateCount=0,unprovenParameterObservationCount=0;
  for(const [path,facts] of effective){
    for(const candidate of facts.columnParameterCandidates||[]){
      parameterCandidateCount++;
      const p=candidate.parameter;
      const candidates=p.propertyKey?(objectCallsByTarget.get(JSON.stringify([path,p.functionName,p.index,p.propertyKey]))||[]):(callsByTarget.get(JSON.stringify([path,p.functionName,p.index]))||[]);
      const matches=candidates.filter(c=>c.path===path&&c.localFunctionLine===p.functionLine||p.exported&&c.calleeImportLine&&c.localFunctionLine===undefined);
      if(!matches.length||!/^[a-f0-9]{40}$/.test(facts.blob||'')||![candidate.line,candidate.fromLine,p.line].every(n=>Number.isSafeInteger(n)&&n>0)){unprovenParameterObservationCount++;continue;}
      for(const kind of [...new Set(matches.map(c=>c.clientKind))].sort()){
        const evidence=matches.filter(c=>c.clientKind===kind).map(c=>{
          if(c.providerEvidence)return {path:c.path,blob:c.blob,line:c.line,argumentIndex:c.argumentIndex,objectProvider:c.providerEvidence,...(c.calleeImportLine?{calleeImportLine:c.calleeImportLine}:{})};
          const root=c.rootProof??c;
          return {path:root.path,blob:root.blob,line:root.line,argumentIndex:root.argumentIndex,clientBindingLine:root.clientBindingLine,factoryImportLine:root.factoryImportLine,
            ...(root.calleeImportLine?{calleeImportLine:root.calleeImportLine}:{}),...(c.forwarding?{forwarding:c.forwarding}:{})};
        });
        const {parameter,...row}=candidate;
        columnRows.push({path,blob:facts.blob,origin:p.propertyKey?'proven-object-parameter-call':'proven-parameter-call',clientKind:kind,factoryPath:factoryEvidenceByKind[kind].path,
          parameterLine:p.line,functionLine:p.functionLine,...(p.propertyKey?{propertyKey:p.propertyKey,destructureLine:p.destructureLine}:{}),callEvidence:evidence,...row});
      }
    }
  }
  columnRows.sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||a.clientKind.localeCompare(b.clientKind));
  const columnUseLedger={scope:'proven-client-static-column-observations',coverageComplete:false,databaseState:'not-verified',
    parameterCandidateCount,unprovenParameterObservationCount,
    status:Object.keys(factoryEvidenceByKind).length===2?'static-factory-proof':Object.keys(factoryEvidenceByKind).length===1?'partial-factory-proof':'factory-unverified',withheldCount,
    factoryEvidence:factoryEvidenceByKind.admin??null,factoryEvidenceByKind,factoryResolutionByKind,
    observationCount:columnRows.length,literalCount:columnRows.filter(r=>r.status==='literal-columns').length,observations:columnRows};

  const ddl=sqlLineage.columnLineage;
  const columnLinks=[];
  for(const row of columnRows){
    if(row.status!=='literal-columns')continue;
    for(const column of row.columns){
      const base={path:row.path,blob:row.blob,line:row.line,fromLine:row.fromLine,table:row.table,column,operation:row.operation,clientKind:row.clientKind,origin:row.origin,tableLiteralLine:row.tableLiteralLine,...(['proven-parameter-call','proven-object-parameter-call'].includes(row.origin)?{parameterLine:row.parameterLine,functionLine:row.functionLine,...(row.propertyKey?{propertyKey:row.propertyKey,destructureLine:row.destructureLine}:{}),callEvidence:row.callEvidence}:{clientBindingLine:row.clientBindingLine,factoryImportLine:row.factoryImportLine}),...(row.columnLiteralLine?{columnLiteralLine:row.columnLiteralLine}:{}),...(row.tupleEvidence?{tupleEvidence:row.tupleEvidence}:{})};
      const emit=(status,reason,tableIdentity=null,definition=null,shapeEvidence=null)=>{
        const candidateEvidence=status==='unresolved'?columnDeclarationCandidates(ddl,row.table,column):[];
        columnLinks.push({...base,status,...(reason?{reason}:{}),
          ...(tableIdentity?{tableIdentity}:{}),...(definition?{definition:{path:definition.path,blob:definition.blob,line:definition.line,origin:definition.origin}}:{}),
          ...(shapeEvidence?{shapeEvidence}:{}),...(candidateEvidence.length?{candidateEvidence}:{})});
      };
      if(!ddl?.explicitOrderComparable||ddl.databaseState!=='not-verified'){emit('unresolved','migration-column-lineage-unavailable');continue;}
      const tables=sqlLineage.foreignKeyLineage?.tableDeclarations?.filter(t=>t.name===row.table)||[];
      if(tables.length>1||tables.length===1&&!tables[0].schema){emit('unresolved','ambiguous-standard-table-declaration');continue;}
      if(tables.length===1){
        const identity=tables[0].schema+'.'+row.table;
        if(tables[0].schema!=='public'){emit('unresolved','nonpublic-schema-not-proven',identity);continue;}
        const matches=ddl.columns.filter(c=>c.tableIdentity===identity&&c.column===column);
        if(matches.length!==1||!matches[0].latestExplicitDeclaration){emit('unresolved',matches[0]?.reason||'no-explicit-migration-column',identity);continue;}
        emit('unique-migration-declaration',null,identity,matches[0].latestExplicitDeclaration,matches[0].shapeEvidence);continue;
      }
      // A Git-only/bootstrap declaration is additional static evidence, never standard migration/application proof.
      const bt=ddl.bootstrapTables.filter(t=>t.name===row.table);
      if(bt.length!==1||bt[0].tableIdentity!=='public.'+row.table||ddl.bootstrapIssues.length){emit('unresolved',bt.length>1?'ambiguous-bootstrap-table-declaration':'no-unique-table-declaration');continue;}
      const matches=ddl.bootstrap.filter(c=>c.tableIdentity===bt[0].tableIdentity&&c.column===column),declares=matches.filter(c=>c.kind==='declare');
      if(declares.length!==1||matches.some(c=>c.kind==='drop')){emit('unresolved','no-unique-bootstrap-column',bt[0].tableIdentity);continue;}
      // Bootstrap sequence is separate, never a proof of live schema or migration application.
      const shape=ddl.shapeIssues?.some(e=>e.origin?.endsWith('bootstrap'))?null:explicitColumnShapeEvidence(matches.slice(matches.indexOf(declares[0])));
      emit('bootstrap-only-declaration',null,bt[0].tableIdentity,declares[0],shape);
    }
  }
  const linkCounts=Object.create(null),linkReasons=Object.create(null);
  for(const r of columnLinks){linkCounts[r.status]=(linkCounts[r.status]||0)+1;if(r.reason)linkReasons[r.reason]=(linkReasons[r.reason]||0)+1;}
  const columnLinkLedger={scope:'proven-client-static-column-to-explicit-ddl-candidates',databaseState:'not-verified',coverageComplete:false,
    referenceCount:columnLinks.length,shapeOrderComparable:ddl?.shapeOrderComparable===true,shapeEvidenceCount:columnLinks.filter(r=>r.shapeEvidence).length,
    byStatus:Object.fromEntries(Object.entries(linkCounts)),unresolvedByReason:Object.fromEntries(Object.entries(linkReasons)),links:columnLinks};
  return {
    formatVersion: CATALOG_FORMAT_VERSION,
    sha,
    tree: treeSha,
    toolVersion: TOOL_VERSION,
    aliases: {
      count: Object.keys(OPERATION_ALIASES).length,
      items: [],
    },
    entries,
    relations,
    unresolved,
    negatives: {
      count: negatives.length,
      sample: pickNegativeSample(negatives, 20),
    },
    wms,
    sqlLineage,
    httpCallsiteLedger,
    accessGuardLedger,
    foreignKeyGraph,
    columnUseLedger,
    columnLinkLedger,
    rpcSqlWitnessLedger:buildRpcSqlWitnessLedger({treeMap,readBlob,sqlLineage,analyses:effective,factoryEvidenceByKind}),
    coverage,
    warnings: effectiveWarnings,
    skipped,
    summary,
  };
}

function makeSyntheticTree(files) {
  const blobs = new Map();
  const chunks = [];
  for (const [p, content] of Object.entries(files).sort((a, b) => a[0].localeCompare(b[0]))) {
    const buf = Buffer.from(content, 'utf8');
    const blobSha = createHash('sha1').update(`blob ${buf.byteLength}\0`).update(buf).digest('hex');
    blobs.set(blobSha, content);
    chunks.push(`100644 blob ${blobSha} ${String(buf.byteLength).padStart(7, ' ')}\t${p}\0`);
  }
  return {
    rawLsTree: chunks.join(''),
    readBlob: sha => blobs.get(sha),
  };
}

function buildSyntheticCatalog(files) {
  const tree = makeSyntheticTree(files);
  const sha = 'a'.repeat(40);
  const treeSha = 'b'.repeat(40);
  return buildCatalogFromTree({
    sha,
    treeSha,
    rawLsTree: tree.rawLsTree,
    readBlob: tree.readBlob,
    wmsMode: 'diagnostic',
  });
}

function runSelfTests() {
  selfTestSqlLineage(assert);
  {
    const route='app/api/example/route.ts',fac='lib/supabase-admin.ts',migration='supabase/migrations/20260102000000_rpc.sql';
    const setup='import { createSupabaseAdmin } from "@/lib/supabase-admin";\nconst db=createSupabaseAdmin();\n';
    const factory='import { createClient } from "@supabase/supabase-js"; export function createSupabaseAdmin(){return createClient(url,key,{auth:{}});}';
    const sql="begin; create or replace function public.issue(p_id uuid) returns jsonb language plpgsql security invoker set search_path = '' as $$ begin insert into public.jobs(id) values(p_id); return '{}'::jsonb; end; $$; revoke all on function public.issue(uuid) from public, anon, authenticated; grant execute on function public.issue(uuid) to service_role; commit;";
    const files={[route]:setup+'db.rpc("issue",{p_id:secret});',[fac]:factory,'supabase/migrations/20260101000000_base.sql':'CREATE TABLE public.jobs (id uuid);',[migration]:sql};
    const ledger=x=>buildSyntheticCatalog({...files,...x}).rpcSqlWitnessLedger;
    const good=ledger({});
    assert.equal(good.witnessCount,1);assert.equal(good.linkedShapeCount,1);
    assert.equal(good.links[0].operation,'insert-target');assert.equal(good.links[0].column,'id');
    assert.equal(JSON.stringify(good).includes('secret'),false);
    for(const text of ['db.rpc(name,{p_id:secret});','db.rpc("issue",{...payload});','db.rpc("issue",{[key]:x});','db.rpc("issue",{p_id:x,p_id:y});','db.rpc?.("issue",{p_id:x});','function test(db){ db.rpc("issue",{p_id:x}); }','db.rpc=other; db.rpc("issue",{p_id:x});'])
      assert.equal(ledger({[route]:setup+text}).witnessCount,0,text);
    assert.equal(ledger({[route]:setup+'db.rpc("issue",{other:x});'}).witnessCount,0);
    assert.equal(ledger({[fac]:factory.replace('@supabase/supabase-js','./fake')}).witnessCount,0);
    for(const mutant of [sql.replace('security invoker','security definer'),sql.replace('to service_role','to authenticated'),sql.replace('insert into public.jobs','execute query; insert into public.jobs'),sql.replace('public.issue','other.issue'),sql.replace('insert into public.jobs(id) values(p_id);','-- insert into public.jobs(id) values(p_id);\n')])
      assert.equal(ledger({[migration]:mutant}).witnessCount,0,mutant);
    assert.equal(ledger({'supabase/migrations/20260103000000_dup.sql':sql}).witnessCount,0);
    assert.equal(ledger({'supabase/migrations/20260102000000_duplicate_version.sql':'SELECT 1;'}).witnessCount,0);
    assert.equal(ledger({'supabase/migrations/20260101000000_base.sql':'CREATE TABLE public.jobs (different uuid);'}).linkedShapeCount,0);
    const returning=sql.replace('insert into public.jobs(id) values(p_id);','insert into public.jobs(id) values(p_id) returning jobs.id into k; k := p_id;');
    assert.equal(ledger({[migration]:returning}).links.filter(r=>r.operation==='returning-forwarded').length,0);
    const aggregate=sql.replace('insert into public.jobs(id) values(p_id);','select jsonb_agg(to_jsonb(k) order by k.id) into a from public.jobs k where k.id=p_id;');
    assert.equal(ledger({[migration]:aggregate}).links.filter(r=>r.operation==='aggregate-order').length,1);
    assert.equal(ledger({[migration]:aggregate.replace('order by k.id','order by q.id')}).links.filter(r=>r.operation==='aggregate-order').length,0);
    assert.equal(ledger({[migration]:sql.replace('returns jsonb','returns setof public.jobs')}).witnessCount,0);
  }
  // Guarded shared-component navigation: actual TypeScript AST/binding and
  // exact route resolution. A source-level edge is not caller reachability.
  {
    const source='app/dashboard/Guarded.tsx',target='app/dashboard/integraciones/almacenes/page.tsx';
    const id='code:'+source, dest='page:/dashboard/integraciones/almacenes';
    const fixture='export default function Page(){return null;}';
    const base={
      [target]:fixture,
      'app/demo/integraciones/almacenes/page.tsx':fixture,
      'app/dashboard/integraciones/page.tsx':'import Guarded from "../Guarded";export default function Page(){return <Guarded/>;}',
      'app/demo/integraciones/page.tsx':'import Guarded from "../../dashboard/Guarded";export default function Page(){return <Guarded basePath="/demo" simulation/>;}',
      'app/dashboard/[...rest]/page.tsx':fixture,
    };
    const link='<Link href={`${basePath}/integraciones/almacenes`}>Stock</Link>';
    const declaration='import Link from "next/link";\nexport default function Guarded({basePath="/dashboard",simulation=false}:{basePath?:string;simulation?:boolean}){\n';
    const original=declaration+'return <nav>{simulation || basePath !== "/dashboard" ? <button disabled>Stock</button> : '+link+'}</nav>;\n}';
    const catalog=(src,files=base)=>buildSyntheticCatalog({...files,[source]:src});
    const guarded=c=>c.relations.filter(r=>r.evidence?.some(e=>e.role==='guarded-navigation-comparison'));
    const good=guarded(catalog(original));
    assert.equal(good.length,1);
    assert.deepEqual([good[0].from,good[0].to,good[0].kind,good[0].rule],[id,dest,'nav','R10 nav']);
    assert.equal(good[0].conditionalNavigation,true);assert.equal(good[0].reachability,'source-only');
    assert.ok(good[0].evidence.some(e=>e.path===source&&e.line===2&&e.role==='guarded-navigation-binding'));
    assert.ok(good[0].evidence.some(e=>e.path===source&&e.line===3&&e.role==='guarded-navigation-comparison'));
    assert.ok(good[0].evidence.some(e=>e.path===target&&e.role==='exact-navigation-target'));
    assert.ok(good[0].evidence.every(e=>/^[a-f0-9]{40}$/.test(e.blob)));
    for (const body of [
      'return basePath === "/dashboard" ? '+link+' : null;',
      'return !("/dashboard" !== basePath) && '+link+';',
      'return simulation && basePath === "/dashboard" && '+link+';',
      'return <nav>{simulation || "/dashboard" !== basePath ? null : '+link+'}</nav>;',
    ]) assert.equal(guarded(catalog(declaration+body+'}')).length,1,body);
    for (const body of [
      'return '+link+';', // default is not a callsite fact
      'return basePath !== "/dashboard" ? '+link+' : null;',
      'return basePath == "/dashboard" ? '+link+' : null;',
      'return simulation || basePath === "/dashboard" ? '+link+' : null;',
      'return simulation && basePath !== "/dashboard" ? null : '+link+';',
      'return basePath === "/dashboard" && basePath === "/demo" ? '+link+' : null;',
      'return basePath === "/dashboard" && basePath !== "/dashboard" ? '+link+' : null;',
      'basePath="/demo";return basePath==="/dashboard"?'+link+':null;',
      'return basePath==="/dashboard"?(()=>'+link+'):null;',
      'return simulation ? null : (basePath=>basePath==="/dashboard"?'+link+':null)("/demo");',
      'return simulation === "/dashboard" ? '+link+' : null;',
      'return basePath==="/dashboard"?<Link {...simulation} href={`${basePath}/integraciones/almacenes`}/>:null;',
      'return basePath==="/dashboard"?<Link href="/else" href={`${basePath}/integraciones/almacenes`}/>:null;',
      'return basePath==="/dashboard"?<Link href={`${basePath}/integraciones/${simulation}`}/>:null;',
      'return basePath==="/dashboard"?<Link href={`${basePath}//integraciones/almacenes`}/>:null;',
      'return basePath==="/dashboard"?<Link href={`${basePath}/../integraciones/almacenes`}/>:null;',
      'const Link=(p:any)=>null;return basePath==="/dashboard"?'+link+':null;',
      'eval("basePath = simulation");return basePath==="/dashboard"?'+link+':null;',
    ]) assert.equal(guarded(catalog(declaration+body+'}')).length,0,body);
    const demo=guarded(catalog(declaration+'return basePath==="/demo"?'+link+':null;}'));
    assert.equal(demo.length,1);assert.equal(demo[0].to,'demo:/demo/integraciones/almacenes');
    const without={...base};delete without[target];
    assert.equal(guarded(catalog(original,without)).length,0,'no dynamic fallback');
    const duplicate={...base,'app/(alternate)/dashboard/integraciones/almacenes/page.tsx':fixture};
    assert.equal(guarded(catalog(original,duplicate)).length,0,'ambiguous exact target');
  }
  {
    const route='app/api/guard-probe/route.ts',provider='lib/auth-context.ts',mobile='lib/mobile-transport-auth.ts';
    const files={
      [provider]:'export async function getAuthenticatedContext(){return null;} export async function getAuthenticatedOrReviewContext(){return null;}',
      [mobile]:'export async function authorizeMobileStop(){return null;}',
      [route]:[
        'import {NextResponse as N} from "next/server";',
        'import {getAuthenticatedContext as auth,getAuthenticatedOrReviewContext as review} from "@/lib/auth-context";',
        'import {authorizeMobileStop as token} from "@/lib/mobile-transport-auth";',
        'export async function GET(){const a=await auth();if(!a)return N.json({},{status:401});return N.json({});}',
        'async function write(req:any){const a=await token(req,"stop");if(!a){return N.json({},{status:403});}return N.json({});}',
        'export async function POST(req:any){return write(req);}',
        'export async function DELETE(){const a=await review();return N.json({ok:!!a});}',
        'export async function PUT(auth:any){const a=await auth();if(!a)return N.json({},{status:401});return N.json({});}',
        'export async function PATCH(){let a=await auth();if(!a)return N.json({},{status:401});return N.json({});}',
        'export async function HEAD(){const a=await auth();if(!a)return N.json({},{status:200});return N.json({});}',
      ].join('\n')
    };
    const ledger=buildSyntheticCatalog(files).accessGuardLedger;
    assert.equal(ledger.methodCount,6);assert.equal(ledger.witnessedMethods,2);assert.equal(ledger.witnessCount,2);
    assert.equal(ledger.coverageComplete,false);assert.equal(ledger.runtimeAuthorization,'not-verified');
    const get=ledger.rows.find(r=>r.method==='GET').witnesses[0],post=ledger.rows.find(r=>r.method==='POST').witnesses[0];
    assert.equal(get.via,'direct-guard');assert.equal(get.category,'session-context');assert.equal(get.denialStatus,401);
    assert.equal(post.via,'direct-local-delegate');assert.equal(post.category,'mobile-stop-token');assert.equal(post.denialStatus,403);
    assert.equal(post.delegateCallLine,6);assert.equal(post.delegateDefinitionLine,5);
    assert.ok(ledger.rows.filter(r=>!['GET','POST'].includes(r.method)).every(r=>r.status==='not-statically-verified'));
    assert.equal(buildSyntheticCatalog({...files,[provider]:'export const other=1;'}).accessGuardLedger.witnessedMethods,1);
    assert.equal(buildSyntheticCatalog({...files,'lib/auth-context.js':files[provider]}).accessGuardLedger.witnessedMethods,1);
    const typeOnly=files[route].replace('import {getAuthenticatedContext','import type {getAuthenticatedContext');
    assert.equal(buildSyntheticCatalog({...files,[route]:typeOnly}).accessGuardLedger.witnessedMethods,1);
    assert.deepEqual(ledger,JSON.parse(JSON.stringify(ledger)));
  }
  {
    const c=buildSyntheticCatalog({'app/legacy/page.jsx':'export default function Page(){return null;}',
      'app/api/new/route.jsx':'export async function GET(){return Response.json({});}',
      'lib/helper.mts':'export const x=1;','app/secrets/hidden.jsx':'ignored',
      'app/ok/page.tsx':'export default function Page(){return null;}'});
    assert.equal(c.coverage.complete,false);assert.equal(c.coverage.status,'incomplete-diagnostic');
    assert.equal(c.coverage.notAnalyzed.count,3);
    assert.deepEqual(c.coverage.notAnalyzed.extensionCandidates.map(x=>x.path),['app/api/new/route.jsx','app/legacy/page.jsx','lib/helper.mts']);
    assert.ok(c.coverage.notAnalyzed.extensionCandidates.every(x=>/^[a-f0-9]{40}$/.test(x.blob)));
    assert.ok(!c.entries.some(e=>e.id==='api:GET /api/new'||e.id==='page:/legacy'));
    assert.ok(c.entries.some(e=>e.id==='page:/ok'));
  }
  {
    const boot='supabase/bootstrap/git-only-sql/example.sql',runner='scripts/supabase/bootstrap-empty-db.mjs',route='app/api/example/route.ts';
    const code='import {execFileSync} from "node:child_process";import {dirname,resolve} from "node:path";import {fileURLToPath} from "node:url";const __dirname=dirname(fileURLToPath(import.meta.url));const REPO_ROOT=resolve(__dirname,"../..");const BOOTSTRAP_DIR=resolve(REPO_ROOT,"supabase/bootstrap");const GIT_ONLY_DIR=resolve(BOOTSTRAP_DIR,"git-only-sql");function runPsqlFile(psqlBin,cleanDbUrl,filePath,cleanEnv){execFileSync(psqlBin,["-f",filePath],{});}function main(){runPsqlFile(a,b,resolve(GIT_ONLY_DIR,"example.sql"),c);}';
    const files={[boot]:'CREATE TABLE public.jobs (id uuid);',[runner]:code,[route]:'export async function GET(){return db.from("jobs").select("id");}'};
    const c=buildSyntheticCatalog(files),rows=c.relations.filter(r=>r.rule==='R19 sql-bootstrap');
    assert.equal(rows.length,2);
    assert.ok(rows.some(r=>r.from==='table:jobs'&&r.to==='script:'+boot&&r.status==='partial'));
    assert.ok(rows.some(r=>r.from==='script:'+runner&&r.to==='script:'+boot&&r.status==='mapped'));
    assert.equal(c.entries.find(e=>e.id==='table:jobs').reason,'bootstrap-only-definition');
    assert.equal(c.sqlLineage.activeMigrations,0);
    assert.ok(!c.relations.some(r=>r.rule==='R7 data'&&r.to==='policy:'+boot));
    assert.equal(buildSyntheticCatalog({...files,[runner]:code.replace('"../.."','".."')}).relations.filter(r=>r.rule==='R19 sql-bootstrap').length,1);
    assert.equal(buildSyntheticCatalog({...files,[runner]:code.replace('["-f",filePath]','["-f",cleanDbUrl]')}).relations.filter(r=>r.rule==='R19 sql-bootstrap').length,1);
  }
  {
    const route='app/api/example/route.ts',paths=new Set([route,'lib/supabase-admin.ts']);
    const setup='import { createSupabaseAdmin } from "@/lib/supabase-admin";\nconst db=createSupabaseAdmin();\n';
    const rows=code=>analyzeFileFacts(route,'1'.repeat(40),code,paths).columnObservations;
    const c=rows(setup+'db.from("jobs").select("id, tenant_id").eq("id",secret).order("created_at");');
    assert.equal(c.length,3);assert.ok(c.every(r=>r.table==='jobs'&&r.status==='literal-columns'));
    assert.deepEqual(c.find(r=>r.operation==='select').columns,['id','tenant_id']);
    assert.deepEqual(c.find(r=>r.operation==='eq').columns,['id']);
    assert.equal(JSON.stringify(c).includes('secret'),false);
    assert.deepEqual(rows(setup+'db.from("jobs").insert({id: x, tenant_id: y}).select("id");').find(r=>r.operation==='insert').columns,['id','tenant_id']);
    assert.equal(rows(setup+'db.from("jobs").select("*");')[0].reason,'wildcard-projection');
    assert.equal(rows(setup+'db.from("jobs").select("id,party(name)");')[0].reason,'complex-projection');
    assert.equal(rows(setup+'db.from("jobs").update({...data,id:x});')[0].reason,'nonliteral-or-ambiguous-mutation-shape');
    assert.equal(rows(setup+'db.from("jobs").upsert([{id:x},{tenant_id:y}]);')[0].status,'diagnostic-only');
    assert.equal(rows(setup+'db.storage.from("jobs").select("id");').length,0);
    assert.equal(rows(setup+'db.from("private.jobs").select("id");').length,0);
    assert.equal(rows(setup+'function f(db){db.from("jobs").select("id");}').length,0);
    assert.equal(rows(setup+'db.from=other; db.from("jobs").select("id");').length,0);
    assert.equal(rows(setup.replace('@/lib/supabase-admin','./fake')+'db.from("jobs").select("id");').length,0);
    assert.equal(rows(setup+'db.from("jobs").eq(field,secret);')[0].reason,'nonliteral-or-complex-column');
    const factory='import { createClient } from "@supabase/supabase-js"; export function createSupabaseAdmin(){return createClient(url,key,{auth:{}});}';
    const cat=buildSyntheticCatalog({[route]:setup+'db.from("jobs").select("id");','lib/supabase-admin.ts':factory});
    assert.equal(cat.columnUseLedger.observationCount,1);assert.equal(cat.columnUseLedger.coverageComplete,false);
    assert.equal(cat.columnUseLedger.status,'partial-factory-proof');
    const invalid=buildSyntheticCatalog({[route]:setup+'db.from("jobs").select("id");','lib/supabase-admin.ts':factory.replace('@supabase/supabase-js','./fake')});
    assert.equal(invalid.columnUseLedger.observationCount,0);assert.equal(invalid.columnUseLedger.withheldCount,1);
    const migration='supabase/migrations/20260101000000_columns.sql',boot='supabase/bootstrap/git-only-sql/fixture.sql';
    const testFiles={ [route]:setup+'db.from("jobs").select("id, name, missing");db.from("legacy").select("id");',
      'lib/supabase-admin.ts':factory,[migration]:'CREATE TABLE public.jobs (id uuid, name text);',
      [boot]:'CREATE TABLE public.legacy (id uuid);'};
    const linked=buildSyntheticCatalog(testFiles).columnLinkLedger;
    assert.equal(linked.referenceCount,4);assert.equal(linked.byStatus['unique-migration-declaration'],2);
    assert.equal(linked.byStatus['bootstrap-only-declaration'],1);assert.equal(linked.byStatus.unresolved,1);
    assert.equal(linked.links.find(r=>r.table==='legacy').definition.origin,'git-only-bootstrap');
    assert.equal(linked.links.find(r=>r.column==='missing').reason,'no-explicit-migration-column');
    assert.equal(linked.databaseState,'not-verified');
    assert.equal(linked.shapeEvidenceCount,3);assert.equal(linked.shapeOrderComparable,true);
    const altered=buildSyntheticCatalog({...testFiles,[migration]:testFiles[migration]+' ALTER TABLE public.jobs ALTER COLUMN id SET DEFAULT gen_random_uuid();'}).columnLinkLedger;
    const beforeId=linked.links.find(r=>r.table==='jobs'&&r.column==='id'),afterId=altered.links.find(r=>r.table==='jobs'&&r.column==='id');
    assert.equal(afterId.status,'unique-migration-declaration');assert.equal(afterId.shapeEvidence.witnesses.length,2);
    assert.notEqual(afterId.shapeEvidence.signature,beforeId.shapeEvidence.signature);
    assert.equal(afterId.shapeEvidence.witnesses[1].action,'set-default');assert.equal(altered.referenceCount,linked.referenceCount);
    const bootAltered=buildSyntheticCatalog({...testFiles,[boot]:testFiles[boot]+' ALTER TABLE public.legacy ALTER COLUMN id SET DEFAULT gen_random_uuid();'}).columnLinkLedger;
    assert.equal(bootAltered.links.find(r=>r.table==='legacy').status,'bootstrap-only-declaration');
    assert.equal(bootAltered.links.find(r=>r.table==='legacy').shapeEvidence.witnesses.length,2);
    // CI compares a Git catalogue rebuilt in memory with its serialized JSON. Keep plain-object parity.
    assert.deepEqual(linked,JSON.parse(JSON.stringify(linked)));
    const ambiguous=buildSyntheticCatalog({...testFiles,[migration]:testFiles[migration]+' CREATE TABLE jobs (id uuid);'}).columnLinkLedger;
    assert.equal(ambiguous.unresolvedByReason['ambiguous-standard-table-declaration'],3);
    const ambId=ambiguous.links.find(r=>r.table==='jobs'&&r.column==='id');
    assert.equal(ambId.status,'unresolved');assert.equal(ambId.definition,undefined);
    assert.deepEqual(ambId.candidateEvidence.map(e=>e.qualification).sort(),['qualified','unqualified']);
    assert.ok(ambId.candidateEvidence.every(e=>e.path===migration&&e.origin==='standard-migration'));
    assert.equal(ambiguous.links.find(r=>r.column==='missing').candidateEvidence,undefined);
    const repeated=buildSyntheticCatalog({...testFiles,[migration]:testFiles[migration]+' ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS id uuid;'}).columnLinkLedger;
    assert.equal(repeated.unresolvedByReason['multiple-explicit-declarations'],1);
    assert.equal(repeated.byStatus['unique-migration-declaration'],1);
    const repId=repeated.links.find(r=>r.table==='jobs'&&r.column==='id');
    assert.equal(repId.candidateEvidence.length,2);
    assert.equal(repId.status,'unresolved');assert.equal(repId.definition,undefined);
    assert.deepEqual(repeated,JSON.parse(JSON.stringify(repeated)));
    const rel='lib/loader.ts',ssr='lib/supabase/server.ts';
    const relative='import { createSupabaseAdmin } from "./supabase-admin"; const db=createSupabaseAdmin(); const fields="id,name"; db.from("jobs").select(fields);';
    const server='import { createServerClient } from "@supabase/ssr"; export async function createServerSupabaseClient(){return createServerClient(url,key,{cookies:{}});}';
    const serverUse='import { createServerSupabaseClient } from "@/lib/supabase/server"; async function f(){const db=await createServerSupabaseClient();db.from("jobs").select("id");}';
    const both=buildSyntheticCatalog({...testFiles,[rel]:relative,[ssr]:server,[route]:serverUse});
    assert.equal(both.columnUseLedger.observationCount,2);
    assert.deepEqual(both.columnUseLedger.observations.map(r=>r.clientKind).sort(),['admin','ssr']);
    assert.deepEqual(both.columnUseLedger.observations.find(r=>r.clientKind==='admin').columns,['id','name']);
    assert.ok(both.columnUseLedger.factoryEvidenceByKind.ssr);
    assert.equal(both.columnLinkLedger.byStatus['unique-migration-declaration'],3);
    const ambiguousFactory=buildSyntheticCatalog({...testFiles,[rel]:relative,'lib/supabase-admin.js':'export function createSupabaseAdmin(){}'});
    assert.equal(ambiguousFactory.columnUseLedger.observations.some(r=>r.path===rel),false);
    const wrongServer=buildSyntheticCatalog({...testFiles,[ssr]:server.replace('cookies:{}','auth:{}'),[route]:serverUse});
    assert.equal(wrongServer.columnUseLedger.observationCount,0);assert.equal(wrongServer.columnUseLedger.withheldCount,1);
    const local=setup+'function fetchJobs(client){client.from("jobs").select("id");} fetchJobs(db); fetchJobs(db);';
    const localCat=buildSyntheticCatalog({...testFiles,[route]:local});
    assert.equal(localCat.columnUseLedger.observationCount,1);
    assert.equal(localCat.columnUseLedger.observations[0].origin,'proven-parameter-call');
    assert.equal(localCat.columnUseLedger.observations[0].callEvidence.length,2);
    assert.equal(localCat.columnLinkLedger.referenceCount,1);
    const remote='export function readJobs(client){client.from("jobs").select("name");}';
    const caller=setup+'import {readJobs} from "@/lib/read-jobs"; readJobs(db);';
    const remoteCat=buildSyntheticCatalog({...testFiles,[route]:caller,'lib/read-jobs.ts':remote});
    assert.equal(remoteCat.columnUseLedger.observations[0].path,'lib/read-jobs.ts');
    assert.equal(remoteCat.columnUseLedger.observations[0].callEvidence[0].path,route);
    assert.equal(remoteCat.columnUseLedger.observations[0].callEvidence[0].argumentIndex,0);
    assert.equal(remoteCat.columnLinkLedger.byStatus['unique-migration-declaration'],1);
    const noCall=buildSyntheticCatalog({...testFiles,[route]:caller.replace('readJobs(db)','readJobs(fake)'),'lib/read-jobs.ts':remote});
    assert.equal(noCall.columnUseLedger.observationCount,0);assert.equal(noCall.columnUseLedger.unprovenParameterObservationCount,1);
    const mutated=buildSyntheticCatalog({...testFiles,[route]:caller,'lib/read-jobs.ts':remote.replace('client.from','client=other;client.from')});
    assert.equal(mutated.columnUseLedger.observationCount,0);
    const typeOnly=buildSyntheticCatalog({...testFiles,[route]:caller.replace('import {readJobs}','import type {readJobs}'),'lib/read-jobs.ts':remote});
    assert.equal(typeOnly.columnUseLedger.observationCount,0);
    const notExported=buildSyntheticCatalog({...testFiles,[route]:caller,'lib/read-jobs.ts':remote.replace('export ','')});
    assert.equal(notExported.columnUseLedger.observationCount,0);
    const chain=setup+'function outer(client){inner(client);} function inner(client){client.from("jobs").select("id");} outer(db);';
    const forwarded=buildSyntheticCatalog({...testFiles,[route]:chain});
    assert.equal(forwarded.columnUseLedger.observationCount,1);
    assert.equal(forwarded.columnUseLedger.observations[0].callEvidence[0].forwarding.length,1);
    assert.equal(forwarded.columnUseLedger.observations[0].callEvidence[0].forwarding[0].argumentIndex,0);
    const noRoot=buildSyntheticCatalog({...testFiles,[route]:chain.replace('outer(db)','outer(fake)')});
    assert.equal(noRoot.columnUseLedger.observationCount,0);
    const extraHop=buildSyntheticCatalog({...testFiles,[route]:chain.replace('inner(client);','middle(client);').replace('function inner','function middle(client){inner(client);} function inner')});
    assert.equal(extraHop.columnUseLedger.observationCount,0);
    const tuple=setup+'const specs=[["jobs","id, name","id"],["legacy","*","id"]]; specs.map(([table,fields,order])=>db.from(table).select(fields).eq("id",secret).order(order).limit(10));';
    const tc=buildSyntheticCatalog({...testFiles,[route]:tuple}),t=tc.columnUseLedger.observations.filter(r=>r.origin==='literal-tuple-map');
    assert.equal(t.length,6);assert.equal(tc.columnLinkLedger.referenceCount,6);
    assert.deepEqual(t.find(r=>r.table==='jobs'&&r.operation==='select').columns,['id','name']);
    assert.equal(t.find(r=>r.table==='legacy'&&r.operation==='select').reason,'wildcard-projection');
    assert.equal(t.find(r=>r.table==='legacy').tupleEvidence.tupleIndex,1);
    const tupleLinks=tc.relations.filter(r=>r.rule==='R7 data'&&r.via==='finite-table-tuple');
    assert.equal(tupleLinks.length,2);
    assert.deepEqual(tupleLinks.map(r=>r.to).sort(),['table:jobs','table:legacy']);
    const list=setup+'const tables=["jobs","legacy"] as const; export async function GET(){await Promise.all(tables.map(async table=>{const {error}=await db.from(table).select("*",{head:true});return {table,error};}));return Response.json({});} export async function POST(){return Response.json({});}';
    const listCat=buildSyntheticCatalog({...testFiles,[route]:list});
    const finite=c=>c.relations.filter(r=>r.rule==='R7 data'&&r.via==='finite-table-list');
    const links=finite(listCat);assert.equal(links.length,2);
    assert.ok(links.every(r=>r.from==='api:GET /api/example'));
    assert.deepEqual(links.map(r=>r.to).sort(),['table:jobs','table:legacy']);
    assert.ok(links.every(r=>r.evidence.some(e=>e.role==='finite-table-literal')&&r.evidence.some(e=>e.role==='factory-return')));
    assert.equal(finite(buildSyntheticCatalog({...testFiles,[route]:list.replace('export async function GET','const copy=tables; export async function GET')})).length,0);
    assert.equal(finite(buildSyntheticCatalog({...testFiles,[route]:list.replace('"jobs","legacy"','something,"legacy"')})).length,0);
    assert.equal(finite(buildSyntheticCatalog({...testFiles,[route]:list.replace('const {error}=await db.from(table)','table="other";const {error}=await db.from(table)')})).length,0);
    assert.equal(finite(buildSyntheticCatalog({...testFiles,[route]:list,'lib/supabase-admin.ts':factory.replace('@supabase/supabase-js','./fake')})).length,0);
    const finiteLocal=setup+'export async function GET(){const count=(table:string)=>db.from(table).select("id",{head:true}); await Promise.all([count("jobs").eq("id","x"),count("legacy")]);return Response.json({});} export async function POST(){return Response.json({});}';
    const localEdges=c=>c.relations.filter(r=>r.rule==='R7 data'&&r.via==='finite-table-local-call');
    const localLinks=localEdges(buildSyntheticCatalog({...testFiles,[route]:finiteLocal}));
    assert.equal(localLinks.length,2);assert.ok(localLinks.every(r=>r.from==='api:GET /api/example'));
    assert.ok(localLinks.every(r=>r.evidence.some(e=>e.role==='finite-helper-call')));
    assert.equal(localEdges(buildSyntheticCatalog({...testFiles,[route]:finiteLocal.replace('await Promise.all','const alias=count;await Promise.all')})).length,0);
    assert.equal(localEdges(buildSyntheticCatalog({...testFiles,[route]:finiteLocal.replace('count("jobs")','count(dynamicTable)')})).length,0);
    assert.equal(localEdges(buildSyntheticCatalog({...testFiles,[route]:finiteLocal.replace('db.from(table)','other.from(table)')})).length,0);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:tuple.replace('specs.map','specs.push(["jobs","id","id"]); specs.map')}).columnUseLedger.observationCount,0);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:tuple.replace('specs.map','const alias=specs; specs.map')}).columnUseLedger.observationCount,0);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:tuple.replace('"jobs","id, name"','dynamicTable,"id, name"')}).columnUseLedger.observationCount,0);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:tuple.replace('db.from(table)','other.from(table)')}).columnUseLedger.observationCount,0);
    const provider='import { createSupabaseAdmin } from "@/lib/supabase-admin"; export async function resolve(){const db=createSupabaseAdmin(); return cond?{db,access:x}:null;} export async function load(context){const {db,access}=context; db.from("jobs").select("id");}';
    const consume='import {resolve,load} from "@/lib/provider"; async function f(){const ctx=cond?await resolve():null; if(ctx)await load(ctx);}';
    for(const alternative of ['lib/supabase-admin.jsx','lib/supabase-admin/index.mts','lib/supabase-admin/package.json','lib/supabase-admin.tsx']){
      const competing={...testFiles,[ssr]:server,[rel]:serverUse,[alternative]:'export function unrelated(){}'};
      for(const fixture of [setup+'db.from("jobs").select("id");',tuple,list,finiteLocal,local,chain]){
        const rejected=buildSyntheticCatalog({...competing,[route]:fixture});
        assert.equal(rejected.columnUseLedger.factoryResolutionByKind.admin.status,'ambiguous');
        assert.equal(rejected.columnUseLedger.factoryResolutionByKind.ssr.status,'verified');
        assert.equal(rejected.columnUseLedger.status,'partial-factory-proof');
        assert.equal(rejected.columnUseLedger.observations.filter(r=>r.clientKind==='admin').length,0);
        assert.equal(rejected.columnUseLedger.observations.filter(r=>r.clientKind==='ssr').length,1);
        assert.equal(rejected.relations.filter(r=>r.rule==='R7 data'&&r.via?.startsWith('finite-table')).length,0);
        assert.deepEqual(rejected.columnUseLedger,JSON.parse(JSON.stringify(rejected.columnUseLedger)));
      }
      const rejected=buildSyntheticCatalog({...competing,[route]:consume,'lib/provider.ts':provider});
      assert.equal(rejected.columnUseLedger.observations.filter(r=>r.clientKind==='admin').length,0);
      assert.equal(rejected.columnUseLedger.observations.filter(r=>r.clientKind==='ssr').length,1);
    }
    const obj=buildSyntheticCatalog({...testFiles,[route]:consume,'lib/provider.ts':provider});
    assert.equal(obj.columnUseLedger.observationCount,1);
    const o=obj.columnUseLedger.observations[0];assert.equal(o.origin,'proven-object-parameter-call');assert.equal(o.callEvidence[0].objectProvider.path,'lib/provider.ts');
    assert.equal(obj.columnLinkLedger.byStatus['unique-migration-declaration'],1);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:consume,'lib/provider.ts':provider.replace('return cond?{db,access:x}:null','return cond?{db,access:x}:{db:fake}')}).columnUseLedger.observationCount,0);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:consume.replace('if(ctx)','ctx.db=fake; if(ctx)'),'lib/provider.ts':provider}).columnUseLedger.observationCount,0);
    assert.equal(buildSyntheticCatalog({...testFiles,[route]:consume,'lib/provider.ts':provider.replace('const {db,access}=context','context.db=fake; const {db,access}=context')}).columnUseLedger.observationCount,0);
  }
  {
    const file='supabase/migrations/20260101000000_fk.sql',more='supabase/migrations/20260102000000_next.sql';
    const tables='CREATE TABLE public.b (id uuid, tenant_id uuid);\nCREATE TABLE public.a (id uuid, tenant_id uuid, first uuid REFERENCES public.b(id), second uuid REFERENCES public.b(id), parent uuid REFERENCES public.a(id), CONSTRAINT tenant_fk FOREIGN KEY (tenant_id, id) REFERENCES public.b(tenant_id,id) ON DELETE SET NULL (id), by_user uuid REFERENCES auth.users(id));';
    const catalog=files=>buildSyntheticCatalog(files);
    const fk=c=>c.relations.filter(r=>r.rule==='R18 sql-fk');
    const base=catalog({[file]:tables}),rows=fk(base);
    assert.equal(rows.length,4);assert.equal(base.foreignKeyGraph.candidateCount,5);assert.equal(base.foreignKeyGraph.linkedCount,4);
    assert.equal(base.foreignKeyGraph.namedLinked,1);assert.equal(base.foreignKeyGraph.unnamedHistoryLinked,3);
    assert.equal(base.foreignKeyGraph.unlinked[0].reason,'target-table-not-in-local-catalog');
    const auth=base.foreignKeyGraph.unlinked[0].endpointEvidence;
    assert.equal(auth.source.status,'unique-qualified-declaration');
    assert.equal(auth.target.status,'qualified-auth-reference-no-local-definition');
    assert.equal(auth.targetCatalogReason,'table-not-in-local-catalog');
    assert.equal(auth.declarationEvidenceValid,true);
    assert.equal(auth.databaseState,'not-verified');
    const doubleUnknown=catalog({[file]:tables,[more]:'CREATE TABLE a (id uuid);'}).foreignKeyGraph.unlinked.find(r=>r.targetIdentity==='auth.users');
    assert.equal(doubleUnknown.endpointEvidence.source.status,'multiple-standard-declarations');
    assert.equal(doubleUnknown.endpointEvidence.target.status,'qualified-auth-reference-no-local-definition');
    assert.equal(doubleUnknown.endpointEvidence.source.candidates.length,2);
    assert.ok(doubleUnknown.endpointEvidence.sourceCatalogReason);

    assert.equal(base.foreignKeyGraph.databaseState,'not-verified');
    assert.ok(rows.some(r=>r.from==='table:a'&&r.to==='table:a'&&r.status==='partial'));
    const named=rows.find(r=>r.constraintName==='tenant_fk');
    assert.equal(named.declarationState,'named-latest-explicit');assert.deepEqual(named.sourceColumns,['tenant_id','id']);assert.deepEqual(named.actions.deleteColumns,['id']);
    assert.ok(rows.filter(r=>r.to==='table:b'&&!r.constraintName).every(r=>r.declarationState==='unnamed-history-only'));
    assert.equal(base.entries.find(e=>e.id==='table:b').reason,'sql-foreign-key-declaration-only-no-code-caller');
    assert.equal(fk(catalog({[file]:tables,[more]:'ALTER TABLE public.a DROP CONSTRAINT tenant_fk;'})).length,3);
    assert.equal(fk(catalog({[file]:tables,[more]:'DROP TABLE public.b; CREATE TABLE private.b (id uuid);'})).length,1);
    assert.equal(fk(catalog({[file]:tables.replace('CREATE TABLE public.b','CREATE TABLE b')})).length,1);
  }
  {
    const table='CREATE TABLE public.jobs (id uuid);',fn='CREATE FUNCTION private.guard() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;';
    const trg='CREATE TRIGGER job_guard BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION private.guard();';
    const file='supabase/migrations/20260101000000_trigger.sql',more='supabase/migrations/20260102000000_next.sql';
    const c=files=>buildSyntheticCatalog(files);
    const r17=cat=>cat.relations.filter(r=>r.rule==='R17 sql-trigger');
    const base=c({[file]:table+'\n'+fn+'\n'+trg});
    const rows=r17(base);
    assert.equal(rows.length,1);assert.equal(rows[0].from,'table:jobs');assert.equal(rows[0].to,'rpc:guard');
    assert.equal(rows[0].triggerIdentity,'public.jobs#job_guard');assert.equal(rows[0].routineIdentity,'private.guard()');
    assert.deepEqual(rows[0].evidence.map(e=>[e.line,e.role]),[[3,'trigger-declaration'],[1,'table-definition'],[2,'routine-definition']]);
    assert.equal(base.entries.find(e=>e.id==='rpc:guard').reason,'sql-trigger-declaration-only-no-code-caller');
    assert.equal(base.sqlLineage.triggerLineage.databaseState,'not-verified');
    assert.equal(r17(c({[file]:table+'\n'+fn+'\n'+trg,[more]:'DROP TRIGGER job_guard ON public.jobs;'})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn+'\n'+trg,[more]:'CREATE TABLE private.jobs (id uuid);'})).length,0);
    assert.equal(r17(c({[file]:table.replace('public.jobs','jobs')+'\n'+fn+'\n'+trg})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn+'\n'+trg,[more]:'CREATE FUNCTION public.guard() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;'})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn+'\n'+trg,[more]:'CREATE FUNCTION private.guard(p uuid) RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;'})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn.replace('RETURNS trigger','RETURNS text')+'\n'+trg})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn+"\nDO $$ BEGIN EXECUTE 'CREATE TRIGGER job_guard BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION private.guard()'; END $$;"})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn+'\n'+trg,[more]:'CREATE TABLE "private"."jobs" (id uuid);'})).length,0);
    assert.equal(r17(c({[file]:table+'\n'+fn+'\n'+trg,[more]:'ALTER TRIGGER job_guard ON public.jobs RENAME TO new_guard;'})).length,0);
  }
  {
    const ci=['name: CI','on: [pull_request]','jobs:','  first:','    steps:',
      '      - name: First test','        run: node --experimental-strip-types --test tests/a.test.ts',
      '  second:','    steps:','      - name: Second suite','        run: pnpm test',
      '  third:','    steps:','      - name: Third test','        run: |',
      '          node --experimental-strip-types --test tests/b.test.ts'].join('\n');
    const inv=extractCiWorkflowFacts('.github/workflows/test.yml',ci).v8Invocations;
    assert.deepEqual(inv.map(x=>[x.kind,x.job,x.step,x.line]),[
      ['test','first','First test',7],['suite','second','Second suite',11],['test','third','Third test',16]
    ]);
    const separated=ci.replace('  second:','  second:\n    runs-on: ubuntu-latest');
    assert.deepEqual(extractCiWorkflowFacts('.github/workflows/test.yml',separated).v8Invocations.map(x=>x.job),['first','second','third']);
    const unsafe=ci.replace('          node --experimental-strip-types --test tests/b.test.ts','          cd mobile-driver\n          node --experimental-strip-types --test tests/b.test.ts');
    assert.deepEqual(extractCiWorkflowFacts('.github/workflows/test.yml',unsafe).v8Invocations.map(x=>x.job),['first','second']);
  }
  {
    const loader='scripts/test-register.mjs', resolver='scripts/test-resolver.mjs';
    const command='node --experimental-test-module-mocks --import ./scripts/test-register.mjs --experimental-strip-types --test tests/*.test.ts';
    const pkg=JSON.stringify({scripts:{test:command}});
    const register='import { register } from "node:module";\nimport { pathToFileURL } from "node:url";\nregister("./test-resolver.mjs", pathToFileURL("./scripts/"));';
    const files={'package.json':pkg,[loader]:register,[resolver]:'export function resolve() {}'};
    const links=(overrides={})=>buildSyntheticCatalog({...files,...overrides}).relations.filter(r=>r.rule==='R16 test-harness');
    const actual=links();
    assert.equal(actual.length,2);
    assert.ok(actual.some(r=>r.from==='config:package.json'&&r.to==='script:'+loader&&r.kind==='test-harness'&&r.evidence[0].line===1));
    assert.ok(actual.some(r=>r.from==='script:'+loader&&r.to==='script:'+resolver&&r.evidence.length===3&&r.evidence[2].line===3));
    assert.equal(links({'package.json':'{"scripts":{"test":"bad","test":'+JSON.stringify(command)+'}}'}).length,0);
    assert.equal(links({'package.json':JSON.stringify({scripts:{test:command.replace('--import','&& --import')}})}).length,0);
    assert.equal(links({'package.json':JSON.stringify({scripts:{test:command.replace(' --import','\n--import')}})}).length,0);
    assert.equal(links({[loader]:register.replace('node:module','./fake.mjs')}).length,1);
    assert.equal(links({[loader]:register+'\nregister = other;'}).length,1);
    assert.equal(links({[loader]:register.replace('./scripts/','../scripts/')}).length,1);
    assert.equal(links({[loader]:register.replace('./test-resolver.mjs','./missing.mjs')}).length,1);
    assert.equal(links({[loader]:register.replace('register(','register?.(')}).length,1);
    assert.deepEqual(literalTestPreloads(command,true),[loader]);
    assert.deepEqual(literalTestPreloads(command.replace('tests/*.test.ts','tests/a.test.ts')), [loader]);
    assert.deepEqual(literalTestPreloads(command.replace('./scripts/test-register.mjs','./scripts/../test-register.mjs'),true),[]);
    assert.deepEqual(literalTestPreloads(command.replace('--test','--test --test'),true),[]);
    assert.deepEqual(literalTestPreloads(command.replace('--test','--import ./scripts/test-register.mjs --test'),true),[]);
    const workflow='.github/workflows/ci.yml', test='tests/a.test.ts';
    const direct=command.replace('tests/*.test.ts',test);
    const yaml=['name: CI','on: [pull_request]','jobs:','  validate:','    runs-on: ubuntu-latest','    steps:',
      '      - name: Checkout','        uses: actions/checkout@v4','        with:','          fetch-depth: 0','          persist-credentials: false',
      '      - name: Direct test','        run: '+direct,'      - name: Suite','        run: pnpm test',
      '      - name: Mobile','        working-directory: mobile-driver','        run: pnpm test'].join('\n');
    const config=(y,overrides={})=>buildSyntheticCatalog({...files,[test]:'export {}',[workflow]:y,...overrides});
    const ciLinks=(y,overrides={})=>config(y,overrides).relations.filter(r=>r.rule==='R16 test-harness'&&r.from==='ci:'+workflow);
    const cl=ciLinks(yaml);
    assert.equal(cl.length,2);
    assert.ok(cl.some(r=>r.to==='script:'+loader&&r.evidence[0].line===8&&r.evidence[1].line===13));
    assert.ok(cl.some(r=>r.to==='config:package.json'&&r.evidence[1].line===15));
    assert.ok(config(yaml).relations.some(r=>r.rule==='R9 ci'&&r.to==='test:'+test));
    assert.equal(ciLinks(yaml.replace('        run: pnpm test','        working-directory: mobile-driver\n        run: pnpm test')).length,1);
    assert.equal(ciLinks(yaml.replace('        run: pnpm test','        run: pnpm test\n        working-directory: mobile-driver')).length,1);
    assert.equal(ciLinks(yaml.replace('        run: pnpm test','        run: pnpm test\n        "working-directory": wrong')).length,1);
    assert.equal(ciLinks(yaml.replace('          fetch-depth: 0','          path: other\n          fetch-depth: 0')).length,0);
    assert.equal(ciLinks(yaml.replace('jobs:','defaults:\n  run:\n    working-directory: other\njobs:')).length,0);
    assert.equal(ciLinks(yaml.replace('    runs-on: ubuntu-latest','    defaults:\n      run:\n        working-directory: other\n    runs-on: ubuntu-latest')).length,0);
    assert.equal(ciLinks(yaml.replace('actions/checkout@v4','another/checkout@v4')).length,0);
    assert.equal(ciLinks(yaml.replace('        run: pnpm test','        run: pnpm test\n          extra command')).length,1);
    assert.equal(ciLinks(yaml.replace('        run: pnpm test','        run: |\n          pnpm test')).length,1);
    assert.equal(ciLinks(yaml,{'package.json':'{"scripts":{"test":"echo no"}}'}).length,1);
  }
  {
    // Exact audited workflow/package fixtures, scoped declarations only.
    const workflow='.github/workflows/mobile-apk.yml',packagePath='mobile-driver/package.json';
    const yaml="name: Mobile APK\n\non:\n  workflow_dispatch:\n  push:\n    branches: [main]\n    paths:\n      - \".github/workflows/mobile-apk.yml\"\n  pull_request:\n    paths:\n      - \"mobile-driver/**\"\n      - \".github/workflows/mobile-apk.yml\"\n\npermissions:\n  contents: read\n\njobs:\n  build-apk:\n    runs-on: ubuntu-latest\n    timeout-minutes: 45\n    env:\n      CI: \"1\"\n      NODE_ENV: production\n      EXPO_PUBLIC_FORNEXA_API_URL: \"https://fornexasc.com\"\n\n    steps:\n      - name: Checkout\n        uses: actions/checkout@v4\n\n      - name: Setup pnpm\n        uses: pnpm/action-setup@v4\n        with:\n          version: 10\n          run_install: false\n\n      - name: Setup Node.js\n        uses: actions/setup-node@v4\n        with:\n          node-version: 20\n          cache: pnpm\n          cache-dependency-path: mobile-driver/pnpm-lock.yaml\n\n      - name: Setup Java\n        uses: actions/setup-java@v5\n        with:\n          distribution: temurin\n          java-version: \"17\"\n\n      - name: Install Mobile dependencies\n        working-directory: mobile-driver\n        run: pnpm install --frozen-lockfile\n\n      - name: Typecheck Mobile\n        working-directory: mobile-driver\n        run: pnpm typecheck\n\n      - name: Generate Android project\n        working-directory: mobile-driver\n        run: pnpm exec expo prebuild --platform android --clean\n\n      - name: Capture signing report\n        working-directory: mobile-driver/android\n        run: ./gradlew signingReport --no-daemon | tee ../../android-signing-report.txt\n\n      - name: Build release APK\n        working-directory: mobile-driver/android\n        run: ./gradlew assembleRelease --no-daemon\n\n      - name: Stage APK\n        run: |\n          mkdir -p artifacts\n          cp mobile-driver/android/app/build/outputs/apk/release/app-release.apk artifacts/FORNEXA-Mobile-0.7.0.apk\n          cp android-signing-report.txt artifacts/android-signing-report.txt\n          sha256sum artifacts/FORNEXA-Mobile-0.7.0.apk | tee artifacts/FORNEXA-Mobile-0.7.0.sha256\n\n      - name: Upload APK artifact\n        uses: actions/upload-artifact@v4\n        with:\n          name: FORNEXA-Mobile-0.7.0\n          path: artifacts/\n          if-no-files-found: error\n          retention-days: 14\n";
    const pkg="{\n  \"name\": \"fornexa-mobile\",\n  \"version\": \"0.7.0\",\n  \"private\": true,\n  \"main\": \"index.js\",\n  \"scripts\": {\n    \"start\": \"expo start\",\n    \"android\": \"expo run:android\",\n    \"doctor\": \"npx expo-doctor\",\n    \"typecheck\": \"tsc --noEmit\",\n    \"build:apk\": \"eas build --platform android --profile preview\"\n  },\n  \"dependencies\": {\n    \"expo\": \"~55.0.0\",\n    \"expo-camera\": \"~55.0.21\",\n    \"expo-image-picker\": \"~55.0.22\",\n    \"expo-location\": \"~55.1.12\",\n    \"expo-status-bar\": \"~55.0.6\",\n    \"react\": \"19.2.0\",\n    \"react-native\": \"0.83.10\",\n    \"react-native-safe-area-context\": \"~5.6.2\",\n    \"react-native-signature-canvas\": \"^5.0.1\",\n    \"react-native-webview\": \"13.16.0\"\n  },\n  \"devDependencies\": {\n    \"@types/react\": \"~19.2.0\",\n    \"typescript\": \"~5.9.2\"\n  }\n}\n";
    const declaration=mobileCiTypecheckDeclaration(workflow,yaml);
    assert.deepEqual(declaration,{kind:'mobile-typecheck',target:packagePath,evidence:[28,54,55]});
    assert.deepEqual(mobileTypecheckScript(pkg),{line:10,value:'tsc --noEmit'});
    assert.deepEqual(mobileCiTypecheckDeclaration(workflow,yaml.replace('name: Typecheck Mobile','name: Verificacion movil')),declaration);
    assert.deepEqual(mobileCiTypecheckDeclaration(workflow,'\n'+yaml).evidence,[29,55,56]);
    assert.deepEqual(mobileCiTypecheckDeclaration(workflow,yaml.replace(/\n/g,'\r\n')),declaration);
    assert.equal(mobileCiTypecheckDeclaration('.github/workflows/other.yml',yaml),null);
    const invalidWorkflow=[
      ['        working-directory: mobile-driver\n        run: pnpm typecheck','        working-directory: .\n        run: pnpm typecheck'],
      ['        working-directory: mobile-driver\n        run: pnpm typecheck','        run: pnpm typecheck'],
      ['        run: pnpm typecheck','        working-directory: mobile-driver\n        run: pnpm typecheck'],
      ['        run: pnpm typecheck','        if: false\n        run: pnpm typecheck'],
      ['        run: pnpm typecheck','        run: >-\n          pnpm typecheck'],
      ['        run: pnpm typecheck','        run: pnpm test'],
      ['        run: pnpm typecheck','        run: cd .. && pnpm typecheck'],
      ['        run: pnpm typecheck','        run: pnpm typecheck\n        run: echo nope'],
      ['        run: pnpm typecheck','        env: {PATH: /tmp}\n        run: pnpm typecheck'],
      ['      - name: Typecheck Mobile','      - name: Mutation\n        run: cp other/package.json mobile-driver/package.json\n      - name: Typecheck Mobile'],
      ['        uses: actions/checkout@v4','        uses: actions/checkout@v4\n        with:\n          path: sub'],
      ['      - name: Typecheck Mobile','      - name: Checkout again\n        uses: actions/checkout@v4\n      - name: Typecheck Mobile'],
      ['    timeout-minutes:','    defaults: {run: {working-directory: mobile-driver}}\n    timeout-minutes:'],
      ['permissions:','defaults: {run: {working-directory: mobile-driver}}\npermissions:'],
      ['      CI: "1"','      PATH: /tmp\n      CI: "1"'],
      ['        working-directory: mobile-driver\n        run: pnpm typecheck','        working-directory: *dir\n        run: pnpm typecheck'],
      ['        run: pnpm install --frozen-lockfile','        run: pnpm install --frozen-lockfile && cp ../package.json package.json'],
      ['      - name: Generate Android project','      - name: Another check\n        working-directory: mobile-driver\n        run: pnpm typecheck\n      - name: Generate Android project'],
      ['          run_install: false','          run_install: true'],
      ['          version: 10','          version: 10\n          version: 11'],
      ['        working-directory: mobile-driver\n        run: pnpm typecheck','        run: pnpm typecheck\n        working-directory: mobile-driver'],
      ['jobs:','jobs:\n  fake: {steps: []}'],
    ];
    for(const [from,to] of invalidWorkflow){assert.ok(yaml.includes(from));assert.equal(mobileCiTypecheckDeclaration(workflow,yaml.replace(from,to)),null,from);}
    assert.equal(mobileCiTypecheckDeclaration(workflow,yaml+'\njobs: {}'),null);
    const invalidPackage=[
      pkg.replace('tsc --noEmit','echo yes'),
      pkg.replace('"typecheck": "tsc --noEmit",','"typecheck": "echo bad",\n    "typecheck": "tsc --noEmit",'),
      pkg.replace('"typecheck": "tsc --noEmit",','"type\\u0063heck": "echo bad",\n    "typecheck": "tsc --noEmit",'),
      pkg.replace('"scripts": {','"scripts": {},\n  "scripts": {'),
      pkg.replace('"scripts": {','"scr\\u0069pts": {'),
      pkg.replace('"typecheck":','"postinstall": "cp /tmp/foo package.json",\n    "typecheck":'),
      pkg.replace('"typecheck":','"pretypecheck": "exit 1",\n    "typecheck":'),
      pkg.replace('"typecheck": "tsc --noEmit",','"compile": "tsc --noEmit",'),
      '{"scripts":{"x":1},"other":{"typecheck":"tsc --noEmit"}}',
      '{"scripts":{"typecheck":"tsc --noEmit"},"other":{"x":1,"x":2}}',
      '{"scripts":{"typecheck":"tsc --noEmit"},"other": [{"typecheck":"decoy"}]}'.replace('"typecheck":"tsc --noEmit"','"type\\u0063heck":"tsc --noEmit"'),
    ];
    for(const bad of invalidPackage)assert.equal(mobileTypecheckScript(bad),null,bad);
    const f=buildSyntheticCatalog({[workflow]:yaml,[packagePath]:pkg,'package.json':'{"scripts":{"test":"node --test tests/a.test.ts"}}','tests/a.test.ts':'export {}'});
    const links=f.relations.filter(r=>r.via==='declared-mobile-ci-typecheck');
    assert.equal(links.length,1);
    assert.equal(links[0].from,'ci:'+workflow);assert.equal(links[0].to,'config:'+packagePath);
    assert.deepEqual(links[0].evidence.map(e=>[e.path,e.line,e.role]),[[workflow,28,'checkout'],[workflow,54,'working-directory'],[workflow,55,'typecheck-invocation'],[packagePath,10,'package-script']]);
    const idx=new Map(f.entries.map(e=>[e.id,e]));
    assert.ok(validMobileTypecheckEvidence(links[0],idx.get(links[0].from),idx.get(links[0].to)));
    assert.ok(!f.relations.some(r=>r.from==='ci:'+workflow&&r.rule==='R9 ci'&&r.to.startsWith('test:')));
    assert.ok(!f.relations.some(r=>r.from==='ci:'+workflow&&r.via==='declared-root-ci-package-suite'));
    const linkCount=(y,p)=>buildSyntheticCatalog({[workflow]:y,[packagePath]:p}).relations.filter(r=>r.via==='declared-mobile-ci-typecheck').length;
    assert.equal(linkCount(yaml,pkg),1);
    for(const [from,to] of invalidWorkflow)assert.equal(linkCount(yaml.replace(from,to),pkg),0);
    for(const bad of invalidPackage)assert.equal(linkCount(yaml,bad),0);
    assert.equal(buildSyntheticCatalog({[workflow]:yaml,'package.json':pkg}).relations.filter(r=>r.via==='declared-mobile-ci-typecheck').length,0);
  }
  {
    const migration = 'supabase/migrations/20260101000000_routine.sql';
    const code = "CREATE FUNCTION public.example_routine(p uuid) RETURNS text AS $$ SELECT 'x'; $$ LANGUAGE sql;";
    const catalog = buildSyntheticCatalog({[migration]:code});
    assert.equal(catalog.sqlLineage.declarationCount,1);
    assert.equal(catalog.sqlLineage.routines[0].identity,'public.example_routine(uuid)');
    assert.equal(catalog.sqlLineage.routines[0].latestExplicitDefinition.path,migration);
    assert.equal(catalog.sqlLineage.databaseState,'not-verified');
  }
  // 1. R10 specificity before GET filtering: static POST vs dynamic GET, dynamic POST vs catch-all GET,
  //    dual GET/POST, catch-all only GET/POST ([...slug] vs [[...slug]]), page redirects, and R12 gates.
  const r10Catalog = buildSyntheticCatalog({
    'package.json': JSON.stringify({ name: 'synthetic-r10' }),
    'app/layout.tsx': 'export default function RootLayout({ children }: any) { return children; }\n',
    'app/api/orders/export/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/orders/[id]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/files/[id]/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/files/[...rest]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/items/route.ts': [
      'export async function GET() { return Response.json({}); }',
      'export async function POST() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/api/docs-post/[...slug]/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/docs-get/[...slug]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/docs-opt/[[...slug]]/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/dual-gate-ok/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/gate-post-only/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/gate-dyn/[id]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/dashboard/target-page/page.tsx': 'export default function TargetPage() { return null; }\n',
    'app/dashboard/nav-spec/page.tsx': [
      'import Link from "next/link";',
      'import { permanentRedirect, redirect } from "next/navigation";',
      'export default function NavSpec({ cond, router }: any) {',
      '  if (cond === 1) redirect("/api/orders/export");',
      '  if (cond === 2) router.push("/api/files/doc-42");',
      '  if (cond === 3) permanentRedirect("/dashboard/target-page");',
      '  return (',
      '    <div>',
      '      <Link href="/api/orders/export">static-post</Link>',
      '      <Link href="/api/files/doc-99">dyn-post</Link>',
      '      <Link href="/api/items">dual</Link>',
      '      <Link href="/api/docs-post/a/b">catch-post</Link>',
      '      <Link href="/api/docs-post">catch-too-short</Link>',
      '      <Link href="/api/docs-get/a/b">catch-get</Link>',
      '      <Link href="/api/docs-opt">opt-catch-post</Link>',
      '    </div>',
      '  );',
      '}',
    ].join('\n') + '\n',
    'proxy.ts': [
      'import { NextResponse } from "next/server";',
      'export const protectedApiPaths = ["/api/dual-gate-ok", "/api/orders"];',
      'export function proxy(req: Request) {',
      '  const u = new URL(req.url);',
      '  if (u.pathname === "/old-page") return NextResponse.redirect(new URL("/dashboard/target-page", req.url));',
      '  if (u.pathname === "/gate-api") return NextResponse.redirect(new URL("/api/dual-gate-ok", req.url));',
      '  return NextResponse.next();',
      '}',
    ].join('\n') + '\n',
    'next.config.ts': [
      'const nextConfig = {',
      '  async redirects() {',
      '    return [',
      '      { source: "/legacy-page", destination: "/dashboard/target-page", permanent: true },',
      '      { source: "/legacy-post-only", destination: "/api/gate-post-only", permanent: false },',
      '    ];',
      '  },',
      '};',
      'export default nextConfig;',
    ].join('\n') + '\n',
  });

  // Static POST vs dynamic GET: must NOT fall through to /api/orders/[id]; must emit N6 with 0 links.
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:POST /api/orders/export')?.status, 'unresolved');
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:GET /api/orders/[id]')?.status, 'unresolved');
  assert.equal(r10Catalog.relations.filter(r => r.to === 'api:POST /api/orders/export' && r.rule !== 'R12 gate').length, 0);
  assert.equal(r10Catalog.relations.filter(r => r.to === 'api:GET /api/orders/[id]' && r.rule !== 'R12 gate').length, 0);
  assert.ok(r10Catalog.relations.some(r => r.from === 'config:proxy.ts' && r.to === 'api:GET /api/orders/[id]' && r.kind === 'gate' && r.rule === 'R12 gate'));
  assert.ok(
    r10Catalog.negatives.sample.some(
      n =>
        n.rule === 'N6' &&
        n.reason === 'unexported-http-method' &&
        n.targetPath === '/api/orders/export' &&
        n.winningPattern === '/api/orders/export' &&
        n.method === 'GET' &&
        Array.isArray(n.exportedMethods) &&
        n.exportedMethods.join(',') === 'POST',
    ),
    'Static POST /api/orders/export should emit N6 without falling through to GET /api/orders/[id]',
  );

  // Dynamic POST vs catch-all GET: must NOT fall through to /api/files/[...rest]; must emit N6 with 0 links.
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:POST /api/files/[id]')?.status, 'unresolved');
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:GET /api/files/[...rest]')?.status, 'unresolved');
  assert.equal(r10Catalog.relations.filter(r => r.to === 'api:POST /api/files/[id]').length, 0);
  assert.equal(r10Catalog.relations.filter(r => r.to === 'api:GET /api/files/[...rest]').length, 0);
  assert.ok(
    r10Catalog.negatives.sample.some(
      n =>
        n.rule === 'N6' &&
        n.reason === 'unexported-http-method' &&
        n.targetPath === '/api/files/doc-42' &&
        n.winningPattern === '/api/files/[id]',
    ),
    'Dynamic POST /api/files/[id] should emit N6 without falling through to GET /api/files/[...rest]',
  );

  // Dual GET/POST: only GET gets R10 nav; POST stays unresolved.
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:GET /api/items')?.status, 'mapped');
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:POST /api/items')?.status, 'unresolved');
  assert.ok(
    r10Catalog.relations.some(r => r.from === 'page:/dashboard/nav-spec' && r.to === 'api:GET /api/items' && r.rule === 'R10 nav'),
  );

  // Catch-all only ([...slug] requires >= 1 seg; [[...slug]] accepts 0 segs).
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:GET /api/docs-get/[...slug]')?.status, 'mapped');
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:POST /api/docs-post/[...slug]')?.status, 'unresolved');
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:POST /api/docs-opt/[[...slug]]')?.status, 'unresolved');
  assert.ok(r10Catalog.negatives.sample.some(n => n.rule === 'N6' && n.targetPath === '/api/docs-post/a/b'));
  assert.ok(!r10Catalog.negatives.sample.some(n => n.rule === 'N6' && n.targetPath === '/api/docs-post'));
  assert.ok(r10Catalog.negatives.sample.some(n => n.rule === 'N6' && n.targetPath === '/api/docs-opt'));

  // Page redirects + R12 gate preservation without counting gates as callers.
  assert.ok(
    r10Catalog.relations.some(
      r => r.from === 'page:/dashboard/nav-spec' && r.to === 'page:/dashboard/target-page' && r.rule === 'R10 nav' && r.via === 'permanentRedirect',
    ),
  );
  assert.ok(
    r10Catalog.relations.some(
      r => r.from === 'config:proxy.ts' && r.to === 'page:/dashboard/target-page' && r.kind === 'gate' && r.rule === 'R12 gate',
    ),
  );
  assert.ok(
    r10Catalog.relations.some(
      r => r.from === 'config:next.config.ts' && r.to === 'page:/dashboard/target-page' && r.kind === 'gate' && r.rule === 'R12 gate',
    ),
  );
  assert.ok(
    r10Catalog.relations.some(
      r => r.from === 'config:proxy.ts' && r.to === 'api:GET /api/dual-gate-ok' && r.kind === 'gate' && r.rule === 'R12 gate',
    ),
  );
  assert.equal(r10Catalog.entries.find(e => e.id === 'api:GET /api/dual-gate-ok')?.status, 'unresolved');
  assert.equal(r10Catalog.relations.filter(r => r.from === 'config:next.config.ts' && r.to === 'api:GET /api/gate-dyn/[id]').length, 0);

  // 2. R13 conservative HTML class escapes, passthrough vs html-escape separation, URL preservation & mapping proof.
  const r13Catalog = buildSyntheticCatalog({
    'package.json': JSON.stringify({ name: 'synthetic-r13' }),
    'app/layout.tsx': 'export default function RootLayout({ children }: any) { return children; }\n',
    'lib/email-service.ts': [
      'const STATIC_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", \'"\': "&quot;", "\x27": "&#039;" };',
      'const MUTATED_MAP: Record<string, string> = { "&": "&amp;" };',
      'MUTATED_MAP["&"] = "/evil";',
      'export function escapeEmailHtml(value: string) {',
      '  return value.replace(/[&<>"\x27]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", \'"\': "&quot;", "\x27": "&#039;" })[character] ?? character);',
      '}',
      'export function escapeUnicodeHtml(value: string) {',
      '  return value.replace(/[\\x26\\u003c\\u003e\\u{22}\\u{27}]/gu, ch => STATIC_ENTITIES[ch] || ch);',
      '}',
      'export function escapeAltHtml(value: string) {',
      '  return value.replace(/&|<|>|"|\x27/g, c => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c));',
      '}',
      'export function escapeIdentity(value: string) {',
      '  return value.replace(/[&<>"\x27]/g, c => c);',
      '}',
      'export function badUnicodeSlash(value: string) { return value.replace(/[\\u002f]/g, "/"); }',
      'export function badRangeEscape(value: string) { return value.replace(/[&-\x27]/g, c => c); }',
      'export function badNegatedClass(value: string) { return value.replace(/[^&]/g, c => c); }',
      'export function badBroadWordClass(value: string) { return value.replace(/[\\w]/g, c => c); }',
      'export function badRouteEntityMap(value: string) { return value.replace(/[&]/g, c => ({ "&": "/evil" })[c] ?? c); }',
      'export function badMutatedMap(value: string) { return value.replace(/[&]/g, c => MUTATED_MAP[c] ?? c); }',
      'export function badDynamicMap(value: string, dyn: Record<string, string>) { return value.replace(/[&]/g, c => dyn[c] ?? c); }',
      'export function badIncompleteNoFallback(value: string) { return value.replace(/[&<]/g, c => ({ "&": "&amp;" })[c]); }',
      'export function badWrongFallback(value: string) { return value.replace(/[&<]/g, c => ({ "&": "&amp;" })[c] ?? "X"); }',
      'export function badRouteAppendFn(value: string) { return value + "/extra"; }',
      'export async function sendEmail(input: { html?: string; text?: string }) {',
      '  return fetch("https://api.resend.com/emails", {',
      '    method: "POST",',
      '    body: JSON.stringify({ html: input.html, text: input.text }),',
      '  });',
      '}',
    ].join('\n') + '\n',
    'lib/regulatory-documents.ts': [
      'export function buildRegulatoryDownloadUrl(origin: string, token: string) {',
      '  return `${origin}/regulatory/d/${token}`;',
      '}',
    ].join('\n') + '\n',
    'lib/deca-pdf.ts': [
      'import * as QRCode from "qrcode";',
      'import { escapeEmailHtml } from "./email-service";',
      'export function generateOkQr(input: { publicUrl: string }) {',
      '  return QRCode.create(input.publicUrl, { errorCorrectionLevel: "M" });',
      '}',
      'export function badQrEscapedHelper(input: { publicUrl: string }) {',
      '  return QRCode.toString(escapeEmailHtml(input.publicUrl));',
      '}',
      'export function badQrConcatHelper(input: { publicUrl: string }) {',
      '  return QRCode.toString(`${input.publicUrl}/extra`);',
      '}',
    ].join('\n') + '\n',
    'app/auth/confirm/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/regulatory/d/[token]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-pos-unicode/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-pos-alt/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-pos-identity-html/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-pos-identity-text/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-pos-identity-qr/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-slash/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-range/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-negation/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-broad/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-route-replace/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-mut-map/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-dyn-fn/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-incomplete-map/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-wrong-fallback/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-non-global-all/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-escape-in-text/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-escape-in-qr/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-escape-in-qr-helper/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-inline-escape-qr/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-tpl-extra/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-href-extra/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-plus-extra/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-encodeuri-escaped/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-qr-tpl-extra/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/r13-neg-qr-concat-helper/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/auth/recovery/route.ts': [
      'import {',
      '  escapeEmailHtml,',
      '  escapeUnicodeHtml,',
      '  escapeAltHtml,',
      '  escapeIdentity,',
      '  badUnicodeSlash,',
      '  badRangeEscape,',
      '  badNegatedClass,',
      '  badBroadWordClass,',
      '  badRouteEntityMap,',
      '  badMutatedMap,',
      '  badDynamicMap,',
      '  badIncompleteNoFallback,',
      '  badWrongFallback,',
      '  badRouteAppendFn,',
      '  sendEmail,',
      '} from "@/lib/email-service";',
      'import QRCode from "qrcode";',
      'import { buildRegulatoryDownloadUrl } from "@/lib/regulatory-documents";',
      'import { generateOkQr, badQrEscapedHelper, badQrConcatHelper } from "@/lib/deca-pdf";',
      'export async function POST(dynRep: (s: string) => string) {',
      '  const origin = "https://app.example";',
      '  const confirm = new URL("/auth/confirm", origin);',
      '  confirm.searchParams.set("type", "recovery");',
      '  const safeHref = escapeEmailHtml(confirm.toString());',
      '  await sendEmail({ html: `<a href="${safeHref}" style="color:#fff">Confirm</a>` });',
      '  const qrBuilderUrl = buildRegulatoryDownloadUrl(origin, "tok-qr-ok");',
      '  generateOkQr({ publicUrl: qrBuilderUrl });',
      '  await sendEmail({ html: escapeUnicodeHtml(new URL("/api/r13-pos-unicode", origin).toString()) });',
      '  await sendEmail({ html: escapeAltHtml(new URL("/api/r13-pos-alt", origin).toString()) });',
      '  await sendEmail({ html: escapeIdentity(new URL("/api/r13-pos-identity-html", origin).toString()) });',
      '  await sendEmail({ text: escapeIdentity(new URL("/api/r13-pos-identity-text", origin).toString()) });',
      '  await QRCode.toString(escapeIdentity(new URL("/api/r13-pos-identity-qr", origin).toString()));',
      '  await sendEmail({ html: badUnicodeSlash(new URL("/api/r13-neg-slash", origin).toString()) });',
      '  await sendEmail({ html: badRangeEscape(new URL("/api/r13-neg-range", origin).toString()) });',
      '  await sendEmail({ html: badNegatedClass(new URL("/api/r13-neg-negation", origin).toString()) });',
      '  await sendEmail({ html: badBroadWordClass(new URL("/api/r13-neg-broad", origin).toString()) });',
      '  await sendEmail({ html: badRouteEntityMap(new URL("/api/r13-neg-route-replace", origin).toString()) });',
      '  await sendEmail({ html: new URL("/api/r13-neg-route-replace", origin).toString().replace(/&/g, "/evil") });',
      '  await sendEmail({ html: badMutatedMap(new URL("/api/r13-neg-mut-map", origin).toString()) });',
      '  await sendEmail({ html: badDynamicMap(new URL("/api/r13-neg-dyn-fn", origin).toString(), {}) });',
      '  await sendEmail({ html: new URL("/api/r13-neg-dyn-fn", origin).toString().replace(/[&]/g, dynRep) });',
      '  await sendEmail({ html: badIncompleteNoFallback(new URL("/api/r13-neg-incomplete-map", origin).toString()) });',
      '  await sendEmail({ html: badWrongFallback(new URL("/api/r13-neg-wrong-fallback", origin).toString()) });',
      '  await sendEmail({ html: new URL("/api/r13-neg-non-global-all", origin).toString().replaceAll(/&/, "&amp;") });',
      '  await sendEmail({ text: escapeEmailHtml(new URL("/api/r13-neg-escape-in-text", origin).toString()) });',
      '  await QRCode.toString(escapeEmailHtml(new URL("/api/r13-neg-escape-in-qr", origin).toString()));',
      '  badQrEscapedHelper({ publicUrl: new URL("/api/r13-neg-escape-in-qr-helper", origin).toString() });',
      '  await QRCode.toString(new URL("/api/r13-neg-inline-escape-qr", origin).toString().replace(/&/g, "&amp;"));',
      '  const tplExtra = `${new URL("/api/r13-neg-tpl-extra", origin).href}/extra`;',
      '  await sendEmail({ html: `<a href="${tplExtra}">Bad</a>` });',
      '  await sendEmail({ html: `<a href="${new URL("/api/r13-neg-href-extra", origin).href}/extra">Bad</a>` });',
      '  await sendEmail({ html: badRouteAppendFn(new URL("/api/r13-neg-plus-extra", origin).toString()) });',
      '  await sendEmail({ html: `${escapeEmailHtml(new URL("/api/r13-neg-plus-extra", origin).toString())}/extra` });',
      '  await sendEmail({ html: encodeURI(escapeEmailHtml(new URL("/api/r13-neg-encodeuri-escaped", origin).toString())) });',
      '  await QRCode.toString(`${new URL("/api/r13-neg-qr-tpl-extra", origin).href}/extra`);',
      '  badQrConcatHelper({ publicUrl: new URL("/api/r13-neg-qr-concat-helper", origin).toString() });',
      '  return Response.json({ ok: true });',
      '}',
    ].join('\n') + '\n',
  });

  // Preserved real recovery & QR + verified HTML class & passthrough positives
  for (const posId of [
    'api:GET /auth/confirm',
    'api:GET /regulatory/d/[token]',
    'api:GET /api/r13-pos-unicode',
    'api:GET /api/r13-pos-alt',
    'api:GET /api/r13-pos-identity-html',
    'api:GET /api/r13-pos-identity-text',
    'api:GET /api/r13-pos-identity-qr',
  ]) {
    const entry = r13Catalog.entries.find(e => e.id === posId);
    assert.equal(entry?.status, 'mapped', `expected ${posId} mapped`);
    assert.equal(entry?.callerClassification, 'confirmed-external-contract', `expected external-contract for ${posId}`);
  }

  // Every R13 negative MUST stay unresolved / unknown with zero R13 edges
  for (const negId of [
    'api:GET /api/r13-neg-slash',
    'api:GET /api/r13-neg-range',
    'api:GET /api/r13-neg-negation',
    'api:GET /api/r13-neg-broad',
    'api:GET /api/r13-neg-route-replace',
    'api:GET /api/r13-neg-mut-map',
    'api:GET /api/r13-neg-dyn-fn',
    'api:GET /api/r13-neg-incomplete-map',
    'api:GET /api/r13-neg-wrong-fallback',
    'api:GET /api/r13-neg-non-global-all',
    'api:GET /api/r13-neg-escape-in-text',
    'api:GET /api/r13-neg-escape-in-qr',
    'api:GET /api/r13-neg-escape-in-qr-helper',
    'api:GET /api/r13-neg-inline-escape-qr',
    'api:GET /api/r13-neg-tpl-extra',
    'api:GET /api/r13-neg-href-extra',
    'api:GET /api/r13-neg-plus-extra',
    'api:GET /api/r13-neg-encodeuri-escaped',
    'api:GET /api/r13-neg-qr-tpl-extra',
    'api:GET /api/r13-neg-qr-concat-helper',
  ]) {
    const entry = r13Catalog.entries.find(e => e.id === negId);
    assert.equal(entry?.status, 'unresolved', `expected ${negId} unresolved`);
    assert.equal(entry?.callerClassification, 'unknown', `expected ${negId} unknown`);
    assert.equal(
      r13Catalog.relations.filter(r => r.to === negId && r.rule === 'R13 external-contract').length,
      0,
      `expected 0 R13 edges to ${negId}`,
    );
  }

  // A tie between distinct route patterns is not evidence of a caller.
  {
    const handler = (pattern, method) => ({ id: `api:${method} ${pattern}`, kind: 'handler', pattern, method });
    const dynamic = handler('/api/sample/[first]', 'GET');
    const rival = handler('/api/sample/[second]', 'POST');
    const staticWinner = handler('/api/sample/fixed', 'GET');
    const samePatternPost = handler(dynamic.pattern, 'POST');
    const catchAll = handler('/api/sample/[...tail]', 'GET');
    const optional = handler('/api/sample/[[...tail]]', 'GET');
    const path = ['api', 'sample', 'fixed'];
    for (const pair of [[dynamic, rival], [rival, dynamic]]) {
      assert.deepEqual(matchHandlersByUrl(path, pair), [], 'tied patterns must not map an HTTP caller');
      assert.deepEqual(resolveBestRouteTarget(path, pair), {
        target: null, methodMismatch: false, winningPattern: null, exportedMethods: [],
      }, 'tied patterns must not map a navigation target or report a method mismatch');
    }
    for (const rows of [[dynamic, rival, staticWinner], [staticWinner, dynamic, rival]]) {
      assert.deepEqual(matchHandlersByUrl(path, rows), [staticWinner], 'literal route must win despite a lower-ranked tie');
      assert.equal(resolveBestRouteTarget(path, rows).target, staticWinner);
    }
    assert.deepEqual(matchHandlersByUrl(path, [samePatternPost, dynamic]), [dynamic, samePatternPost]);
    assert.deepEqual(resolveBestRouteTarget(path, [samePatternPost, dynamic]).exportedMethods, ['GET', 'POST']);
    assert.equal(resolveBestRouteTarget(path, [rival]).methodMismatch, true);
    assert.equal(resolveBestRouteTarget(path, [{ ...dynamic, kind: 'page' }, samePatternPost]).target.kind, 'page');
    assert.equal(resolveBestRouteTarget(path, [catchAll, dynamic]).target, dynamic);
    assert.equal(resolveBestRouteTarget(path, [optional, catchAll]).target, catchAll);
    assert.deepEqual(matchHandlersByUrl(['missing'], [dynamic]), []);
  }


  {
    const analyze=(src)=>analyzeFileFacts('lib/example.ts','0'.repeat(40),src,new Set(['lib/example.ts'])).dataOps.map(x=>[x.kind,x.name]);
    const fixtures=[
      ['Buffer.from("pdf", "ascii");',[]],
      ['globalThis.Buffer.from("pdf");',[]],
      ['import { Buffer as B } from "node:buffer"; B.from("pdf");',[]],
      ['import { Buffer as B } from "buffer"; B.from("pdf");',[]],
      ['import * as bytes from "node:buffer"; bytes.Buffer.from("pdf");',[]],
      ['const Buffer=client; Buffer.from("rows");',[['table','rows']]],
      ['function f(Buffer) { Buffer.from("rows"); }',[['table','rows']]],
      ['import { Buffer } from "other"; Buffer.from("rows");',[['table','rows']]],
      ['import { Buffer as B } from "node:buffer"; function f(B) { B.from("rows"); }',[['table','rows']]],
      ['function f(globalThis) { globalThis.Buffer.from("rows"); }',[['table','rows']]],
      ['supabase.from("transport_evidence");',[['table','transport_evidence']]],
      ['supabase.storage.from("transport-evidence");',[['table','transport-evidence']]],
      ['supabase.rpc("get_rows");',[['rpc','get_rows']]],
    ];
    for(const [src,expected] of fixtures)assert.deepEqual(analyze(src),expected,src);
  }

  // Separate a proven Storage bucket from the table storing its object paths.
  {
    const analyze = src => analyzeFileFacts('lib/example.ts', '0'.repeat(40), src, new Set(['lib/example.ts'])).dataOps.map(x => [x.kind, x.name]);
    const setup = 'import { createSupabaseAdmin as factory } from "@/lib/supabase-admin"; const admin = factory(); ';
    const suffix = 'admin.storage.from("transport-evidence");';
    const bucket = [['bucket','transport-evidence']];
    const unverified = [['table','transport-evidence']]; // Legacy generic receiver, not proof of a real SQL table.
    for (const [prefix,expected] of [
      ['',bucket],
      ['admin.storage = other;',unverified],
      ['admin.storage.from = other;',unverified],
      ['delete admin.storage;',unverified],
      ['delete admin.storage.from;',unverified],
      ['admin["storage"].from = other;',unverified],
      ['admin[key].from = other;',unverified],
      ['const alias = admin; alias.storage.from = other;',unverified],
      ['function f(admin) { admin.storage.from = other; }',bucket],
      ['admin.auth.from = other;',bucket],
    ]) assert.deepEqual(analyze(setup + prefix + suffix),expected,prefix);
    assert.deepEqual(analyze('import { createSupabaseAdmin } from "other"; const admin=createSupabaseAdmin(); '+suffix),unverified);
    assert.deepEqual(analyze('import { createSupabaseAdmin } from "@/lib/supabase-admin"; let admin=createSupabaseAdmin(); '+suffix),unverified);
    assert.deepEqual(analyze(setup+'admin.from("transport_evidence"); admin.rpc("get_rows");'),[['table','transport_evidence'],['rpc','get_rows']]);
    const migration = 'supabase/migrations/20260808_mobile_cmr.sql';
    const sql = "CREATE TABLE public.transport_evidence (id uuid);\nINSERT INTO storage.buckets (id, name) VALUES ('transport-evidence', 'transport-evidence');\n";
    const route = 'app/api/mobile/evidence/route.ts';
    const catalog = buildSyntheticCatalog({
      'lib/supabase-admin.ts': 'export function createSupabaseAdmin(){ return {} as any; }',
      [route]: 'import { createSupabaseAdmin } from "@/lib/supabase-admin";\nexport async function POST(){ const admin=createSupabaseAdmin(); admin.storage.from("transport-evidence"); admin.from("transport_evidence"); }\n',
      [migration]: sql,
    });
    const dataEdges = catalog.relations.filter(r=>r.from==='api:POST /api/mobile/evidence' && r.rule==='R7 data');
    assert.deepEqual(dataEdges.map(r=>r.to).sort(), ['bucket:transport-evidence','table:transport_evidence']);
    assert.ok(dataEdges.every(r=>r.status==='mapped'));
    assert.equal(dataEdges.find(r=>r.to==='bucket:transport-evidence').evidence.at(-1).line,2);
    assert.equal(dataEdges.find(r=>r.to==='table:transport_evidence').evidence.at(-1).line,1);
    assert.ok(catalog.relations.some(r=>r.from==='bucket:transport-evidence' && r.to==='policy:'+migration && r.rule==='R7 data'));
    assert.ok(!catalog.entries.some(e=>e.id==='table:transport-evidence'));
    assert.equal(catalog.summary.data.tables, 1);
    assert.equal(catalog.summary.data.buckets, 1);
  }

  // Literal external URL constants are not unresolved internal endpoints; bare strings are not wrapper URLs.
  {
    const source='lib/external-data.ts',other='lib/local-helper.ts';
    const build=(code)=>buildSyntheticCatalog({[source]:code,[other]:'export function handle(x:any){return x;}'});
    const rows=c=>c.httpCallsiteLedger.observations.filter(r=>r.path===source);
    const ext=rows(build('const URL_SOURCE="https://example.invalid/data.json";\nexport async function read(){return fetch(URL_SOURCE);}'));
    assert.equal(ext.length,1);
    assert.equal(ext[0].status,'external-not-internal');
    assert.equal(ext[0].externalOriginLine,1);
    assert.equal(ext[0].line,2);
    const changed=rows(build('let URL_SOURCE="https://example.invalid/data.json";\nexport async function read(){return fetch(URL_SOURCE);}'));
    assert.ok(!changed.some(r=>r.externalOriginLine));
    const shadow=rows(build('const URL_SOURCE="https://example.invalid/data.json";\nexport async function read(unused:string,URL_SOURCE:string){return fetch(URL_SOURCE);}'));
    assert.ok(shadow.some(r=>r.reason==='dynamic-endpoint'));
    assert.ok(!shadow.some(r=>r.externalOriginLine));
    const candidates=rows(build('import {handle} from "@/lib/local-helper";\nexport function run(){handle("page");handle("tests/example.ts");handle("/api/example");}'));
    assert.equal(candidates.filter(r=>r.kind==='wrapper-candidate').length,1);
    assert.equal(candidates.find(r=>r.kind==='wrapper-candidate').targetPath,'/api/example');
  }

  // All direct sinks and independently forwarded branches must survive wrapper resolution.
  {
    const source='app/wrappers/page.tsx',target='app/api/example/route.ts',wrapper='lib/wrappers.ts',second='lib/second.ts';
    const build=(helper,caller='useBoth("/api/example");')=>buildSyntheticCatalog({
      [target]:'export async function GET(){return Response.json({});} export async function POST(){return Response.json({});}',
      [source]:'import {useBoth} from "@/lib/wrappers"; export default function Page(){'+caller+'return null;}',
      [wrapper]:helper,[second]:'export async function forward(path:string){return fetch(path,{method:"POST"});}'
    });
    const direct=build('export async function useBoth(path:string){await fetch(path);return fetch(path,{method:"POST"});}');
    const proved=c=>c.httpCallsiteLedger.observations.filter(r=>r.path===source&&r.kind==='wrapper-fetch-variant');
    assert.deepEqual(proved(direct).map(r=>r.method).sort(),['GET','POST']);
    assert.ok(proved(direct).every(r=>r.status==='mapped'));
    assert.equal(direct.relations.filter(r=>r.from==='page:/wrappers'&&r.rule==='R3 wrapper').length,2);
    const multi=build('import {forward as second} from "./second"; export async function useBoth(path:string){await fetch(path);return second(path);}');
    assert.deepEqual(proved(multi).map(r=>r.method).sort(),['GET','POST']);
    const forwarded=proved(multi).find(r=>r.method==='POST');
    assert.equal(forwarded.status,'partial');assert.equal(forwarded.hops,2);
    assert.equal(forwarded.wrapperChainEvidence[0].path,wrapper);
    assert.equal(forwarded.wrapperEvidence.path,second);
    const unknown=build('export async function useBoth(path:string){await fetch(path);return unknownForward(path);}');
    assert.equal(proved(unknown)[0].status,'partial');
    assert.ok(unknown.httpCallsiteLedger.observations.some(r=>r.path===source&&r.reason==='wrapper-chain-incomplete'));
    const reassigned=build('export async function useBoth(path:string){path="/api/other";return fetch(path);}');
    assert.equal(proved(reassigned).length,0);
    const shadowed=build('import {forward} from "./second"; export async function useBoth(path:string){function forward(x:string){return x;}return forward(path);}');
    assert.equal(proved(shadowed).length,0);
    const cyclic=build('export function useBoth(path:string){return again(path);} export function again(path:string){return useBoth(path);}');
    assert.equal(proved(cyclic).length,0);
    const large=build('export async function useBoth(path:string){'+Array.from({length:129},()=> 'await fetch(path);').join('\n')+'}');
    assert.equal(proved(large).length,128);assert.ok(proved(large).every(r=>r.status==='partial'));
    assert.ok(large.httpCallsiteLedger.observations.some(r=>r.path===source&&r.reason==='wrapper-chain-incomplete'));
    const manyUnknown=build('import {forward as second} from "./second"; export async function useBoth(path:string){await fetch(path);'+Array.from({length:257},()=> 'unknownForward(path);').join('\n')+'return second(path);}');
    assert.deepEqual(proved(manyUnknown).map(r=>r.method),['GET']);
    assert.equal(proved(manyUnknown)[0].status,'partial');
    assert.ok(manyUnknown.httpCallsiteLedger.observations.some(r=>r.path===source&&r.reason==='wrapper-chain-incomplete'));
    const optional=build('export async function useBoth(path:string){return fetch(path);}','useBoth?.("/api/example");');
    assert.equal(proved(optional).length,0);
    assert.ok(optional.httpCallsiteLedger.observations.some(r=>r.path===source&&r.reason==='wrapper-binding-unproven'));
  }

  // Lexically proven navigation/invalidation imports are not fetch wrappers.
  {
    const source='app/nav-proof/page.tsx',target='app/api/example/route.ts',other='lib/local-helper.ts';
    const c=buildSyntheticCatalog({
      [target]:'export async function GET(){return Response.json({});}',
      'app/destination/page.tsx':'export default function Destination(){return null;}',
      [other]:'export function redirect(path:string){return path;}',
      [source]:[
        'import {redirect as go, permanentRedirect as forever} from "next/navigation";',
        'import {revalidatePath as invalidate} from "next/cache";',
        'import {redirect} from "@/lib/local-helper";',
        'import type {redirect as typeOnly} from "next/navigation";',
        'export default function Page(){',
        'go("/api/example");',
        'forever("/destination");',
        'invalidate("/destination");',
        'redirect("/api/example");',
        'typeOnly("/api/example");',
        'return null;}',

        'export function local(go:any){go("/api/example");return null;}',
        'export function shadow(redirect:any){redirect("/api/example");return null;}',
        'export function optional(){go?.("/api/example");return null;}',
      ].join('\n')
    });
    const rows=c.httpCallsiteLedger.observations.filter(r=>r.path===source);
    const known=rows.filter(r=>r.status==='known-non-fetch');
    assert.equal(known.length,3);
    assert.deepEqual(known.map(r=>r.declaredOperation).sort(),['permanentRedirect','redirect','revalidatePath']);
    assert.ok(known.every(r=>r.targetIds.length===0&&r.importEvidence.path===source&&r.importEvidence.blob===r.blob));
    assert.equal(c.httpCallsiteLedger.invalidObservationCount,0);
    assert.ok(rows.some(r=>r.status==='unproven-wrapper'&&r.targetPath==='/api/example'));
    const nav=c.relations.filter(r=>r.from==='page:/nav-proof'&&r.rule==='R10 nav');
    assert.ok(nav.some(r=>r.to==='api:GET /api/example'&&r.via==='redirect'));
    assert.ok(nav.some(r=>r.to==='page:/destination'&&r.via==='permanentRedirect'));
    assert.ok(!c.relations.some(r=>r.from==='page:/nav-proof'&&r.rule==='R3 wrapper'));
    assert.equal(nav.filter(r=>r.to==='api:GET /api/example').length,1);
    assert.deepEqual(nav.find(r=>r.to==='api:GET /api/example').evidence.map(e=>e.line),[6,1]);
    const invalid=summarizeHttpObservations([{...known[0],importEvidence:{...known[0].importEvidence,blob:'0'.repeat(40)}}]);
    assert.equal(invalid.invalidObservationCount,1);
  }

  // Built-in file paths, even when they resemble API paths, are not HTTP.
  {
    const source='lib/fs-path-proof.ts',target='app/api/example/route.ts',other='lib/fake-fs.ts';
    const c=buildSyntheticCatalog({
      [target]:'export async function GET(){return Response.json({});}',
      [other]:'export function readFileSync(path:string){return fetch(path);}',
      [source]:[
        'import {existsSync as exists, unlinkSync as remove, readFileSync as read, writeFileSync as write, statSync as unknown, readFileSync as altered} from "node:fs";',
        'import type {readFileSync as typeOnly} from "node:fs";',
        'import {readFileSync as fake} from "@/lib/fake-fs";',
        'export function run(){exists("/api/example");remove("/api/example");read("/api/example","utf8");write("/api/example","data");',
        'unknown("/api/example");read?.("/api/example");typeOnly("/api/example");altered=fake;altered("/api/example");return fake("/api/example");}',
        'export function shadow(read:any){read("/api/example");}',
      ].join('\n'),
    });
    const rows=c.httpCallsiteLedger.observations.filter(r=>r.path===source);
    const known=rows.filter(r=>r.status==='known-non-fetch');
    assert.deepEqual(known.map(r=>r.declaredOperation).sort(),['existsSync','readFileSync','unlinkSync','writeFileSync']);
    assert.ok(known.every(r=>r.kind==='builtin-file-path-variant'&&r.declaredModule==='node:fs'&&r.reason==='node-fs-file-path'&&r.targetIds.length===0&&r.importEvidence.line===1&&r.importEvidence.blob===r.blob));
    assert.equal(c.httpCallsiteLedger.invalidObservationCount,0);
    assert.ok(rows.some(r=>r.status==='mapped'&&r.kind==='wrapper-fetch-variant'&&r.targetIds.includes('api:GET /api/example')));
    assert.ok(rows.some(r=>r.status==='unproven-wrapper'&&r.reason==='wrapper-binding-unproven'));
    for(const bad of [{...known[0],declaredModule:'fake-fs'},{...known[0],declaredOperation:'statSync'},{...known[0],targetIds:['api:GET /api/example']},{...known[0],importEvidence:undefined}])assert.equal(summarizeHttpObservations([bad]).invalidObservationCount,1);
    const broken=buildSyntheticCatalog({[source]:'import {readFileSync as read} from "node:fs"; read("/api/example"); const = ;'});
    assert.equal(broken.httpCallsiteLedger.observations.filter(r=>r.status==='known-non-fetch').length,0);
  }

  // A local path transform needs the literal call AND exact exported AST,
  // not a path-like argument or function name. No HTTP edge is implied.
  {
    const modulePath='lib/auth-flow.ts',source='tests/auth-flow.test.ts';
    const moduleSource=AUTH_FLOW_SOURCE_FIXTURE;
    const actualSource=AUTH_FLOW_TEST_SOURCE_FIXTURE;
    const fixtureBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
    assert.equal(fixtureBlob(moduleSource),'c70690ea03abfc382f57482e66e17861bcfa669a');
    assert.equal(fixtureBlob(actualSource),'40abe319ff190c8132a5619f35484deecbbf1501');
    const actual=buildSyntheticCatalog({[modulePath]:moduleSource,[source]:actualSource});
    const rows=actual.httpCallsiteLedger.observations.filter(r=>r.path===source&&r.kind==='local-path-transform-variant');
    assert.deepEqual(rows.map(r=>r.line),[38,40,42]);
    assert.ok(rows.every(r=>r.status==='known-non-fetch'&&r.targetIds.length===0&&validLocalPathTransformEvidence(r)&&
      r.importEvidence.line===4&&r.localPathTransformEvidence.definition.definitionLine===21));
    assert.equal(actual.httpCallsiteLedger.invalidObservationCount,0);
    const caller='tests/path-transform.test.ts',handler='app/api/example/route.ts';
    const call='import {safeInternalPath} from "../lib/auth-flow"; export function f(){return safeInternalPath("/api/example","/fallback");}';
    const files={[modulePath]:moduleSource,[caller]:call,[handler]:'export async function GET(){return Response.json({});}'};
    const catalog=buildSyntheticCatalog(files);
    const local=catalog.httpCallsiteLedger.observations.filter(r=>r.path===caller&&r.kind==='local-path-transform-variant');
    assert.equal(local.length,1);const row=local[0];assert.ok(validLocalPathTransformEvidence(row));
    assert.equal(row.localPathTransformEvidence.definition.blob,catalog.entries.find(e=>e.path===modulePath).blob);
    assert.deepEqual(row.targetIds,[]);
    assert.ok(!catalog.relations.some(r=>r.from==='test:'+caller&&r.rule==='R3 wrapper'));
    const proofCount=(overrides)=>buildSyntheticCatalog({...files,...overrides}).httpCallsiteLedger.observations.filter(r=>r.path===caller&&r.kind==='local-path-transform-variant').length;
    const bodyMutants=[
      moduleSource.replace('&& !value.startsWith("//")','&& value.startsWith("//")'),
      moduleSource.replace('&& !value.includes("\\\\")','&& !value.includes("x")'),
      moduleSource.replace('&& !/[\\u0000-\\u001f\\u007f]/.test(value)','&& !/[a-z]/.test(value)'),
      moduleSource.replace('? value\n    : fallback;','? fallback\n    : value;'),
      moduleSource.replace('return value?.startsWith("/")','fetch(value); return value?.startsWith("/")'),
      moduleSource.replace('export function safeInternalPath','function safeInternalPath'),
      moduleSource.replace('export function safeInternalPath','export async function safeInternalPath'),
      moduleSource+'\nfetch("/outside");',
      moduleSource+'\nimport {x} from "./unknown";',
      moduleSource+'\nexport function patch(){safeInternalPath=other;}',
      moduleSource+'\nexport function safeInternalPath(value:string,fallback:string){return value;}',
      moduleSource.replace('fallback: string) {','fallback: string="/login") {'),
      moduleSource.replace('const RECOVERY_TOKEN_COOKIE = "fornexa_recovery_token"','const RECOVERY_TOKEN_COOKIE = unknown()'),
    ];
    for(const bad of bodyMutants){assert.notEqual(bad,moduleSource);assert.equal(proofCount({[modulePath]:bad}),0,bad);}
    const actualHttp=buildSyntheticCatalog({...files,[modulePath]:'export function safeInternalPath(value:string,fallback:string){return fetch(value);}'});
    assert.ok(actualHttp.httpCallsiteLedger.observations.some(r=>r.path===caller&&r.kind==='wrapper-fetch-variant'&&r.status==='mapped'&&r.targetIds.includes('api:GET /api/example')));
    const callerMutants=[
      call.replace('safeInternalPath} from','safeInternalPath as alias} from').replace('return safeInternalPath','return alias'),
      call.replace('import {','import type {'),
      call.replace('safeInternalPath("/api/example","/fallback")','safeInternalPath?.("/api/example","/fallback")'),
      call.replace('safeInternalPath("/api/example","/fallback")','safeInternalPath("/api/example",unknown())'),
      call.replace('return safeInternalPath','const path="/api/example";return safeInternalPath').replace('safeInternalPath("/api/example"','safeInternalPath(path'),
      call.replace('function f()','function f(safeInternalPath:any)'),
      call.replace('return safeInternalPath','safeInternalPath=other;return safeInternalPath'),
      call.replace('"/fallback"','`/fallback`'),
      call.replace('"/fallback"','"/fallback","extra"'),
      call+'\nconst = ;',
    ];
    for(const bad of callerMutants){assert.notEqual(bad,call);assert.equal(proofCount({[caller]:bad}),0,bad);}
    assert.equal(proofCount({'lib/auth-flow.tsx':moduleSource}),0);
    assert.equal(proofCount({'lib/auth-flow.d.ts':moduleSource}),0);
    assert.equal(proofCount({'lib/other.ts':moduleSource,[caller]:call.replace('../lib/auth-flow','../lib/other')}),0);
    const product='app/path-transform/page.tsx';
    const productCatalog=buildSyntheticCatalog({[modulePath]:moduleSource,[product]:call.replace('../lib/auth-flow','../../lib/auth-flow')});
    assert.equal(productCatalog.httpCallsiteLedger.observations.filter(r=>r.path===product&&r.kind==='local-path-transform-variant').length,0);
    for(const bad of [
      {...row,localPathTransformEvidence:undefined},
      {...row,targetIds:['api:GET /api/example']},
      {...row,status:'mapped'},
      {...row,importEvidence:{...row.importEvidence,blob:'0'.repeat(40)}},
      {...row,localPathTransformEvidence:{...row.localPathTransformEvidence,spec:'../lib/other'}},
      {...row,localPathTransformEvidence:{...row.localPathTransformEvidence,argumentLines:[1]}},
      {...row,localPathTransformEvidence:{...row.localPathTransformEvidence,definition:{...row.localPathTransformEvidence.definition,blob:'bad'}}},
    ])assert.equal(summarizeHttpObservations([bad]).invalidObservationCount,1);
  }

  selfTestTelemetryRedaction(assert,buildSyntheticCatalog,summarizeHttpObservations);

  // Unproven wrappers may identify the unique local module without proving a fetch.
  {
    const source='lib/uncertain-caller.ts',modulePath='lib/uncertain-helper.ts';
    const files={
      'app/api/example/route.ts':'export async function GET(){return Response.json({});}',
      [modulePath]:'export function helper(path:string){return path.trim();}',
      [source]:'import {helper} from "./uncertain-helper"; export function call(){return helper("/api/example");}',
    };
    const catalog=buildSyntheticCatalog(files);
    const rows=catalog.httpCallsiteLedger.observations.filter(r=>r.path===source&&r.status==='unproven-wrapper');
    assert.equal(rows.length,1);
    const row=rows[0];
    assert.equal(row.reason,'wrapper-chain-unproven');
    assert.deepEqual(row.targetIds,[]);
    assert.equal(row.resolvedModuleEvidence?.path,modulePath);
    assert.ok(/^[a-f0-9]{40}$/.test(row.resolvedModuleEvidence?.blob||''));
    assert.equal(row.resolvedModuleEvidence?.role,'resolved-import-module');
    assert.ok(row.importEvidence?.path===source&&row.importEvidence?.blob===row.blob);
    assert.equal(catalog.httpCallsiteLedger.invalidObservationCount,0);
    assert.ok(!catalog.relations.some(r=>r.rule==='R3 wrapper'&&r.from==='code:'+source));
    const ambiguous=buildSyntheticCatalog({...files,'lib/uncertain-helper.tsx':files[modulePath]});
    const uncertain=ambiguous.httpCallsiteLedger.observations.filter(r=>r.path===source&&r.status==='unproven-wrapper');
    assert.equal(uncertain.length,1);assert.equal(uncertain[0].resolvedModuleEvidence,undefined);
    assert.equal(uncertain[0].ambiguousModuleEvidence?.competingSources[0]?.path,'lib/uncertain-helper.tsx');
    for(const alternative of ['lib/uncertain-helper.jsx','lib/uncertain-helper.mts','lib/uncertain-helper.cts',
      'lib/uncertain-helper.cjs','lib/uncertain-helper.d.ts','lib/uncertain-helper/index.jsx']){
      const candidate=buildSyntheticCatalog({...files,[alternative]:'export function helper(path){return path;}'});
      const conflicts=candidate.httpCallsiteLedger.observations.filter(r=>r.path===source&&r.status==='unproven-wrapper');
      assert.equal(conflicts.length,1);assert.equal(conflicts[0].resolvedModuleEvidence,undefined);
      assert.equal(conflicts[0].ambiguousModuleEvidence?.competingSources[0]?.path,alternative);
      assert.equal(candidate.httpCallsiteLedger.invalidObservationCount,0);
      assert.equal(summarizeHttpObservations([{...conflicts[0],resolvedModuleEvidence:row.resolvedModuleEvidence}]).invalidObservationCount,1);
    }

    for(const bad of [{...row,resolvedModuleEvidence:{...row.resolvedModuleEvidence,blob:'bad'}},
      {...row,resolvedModuleEvidence:{...row.resolvedModuleEvidence,path:'../outside.ts'}},
      {...row,importEvidence:undefined},{...row,targetIds:['api:GET /api/example']}]){
      assert.equal(summarizeHttpObservations([bad]).invalidObservationCount,1);
    }
  }

  // Ledger of observed variants: ties and method mismatches are not resolved callers.
  {
    const source='lib/http-probes.ts';
    const files={
      'app/api/example/[id]/route.ts':'export async function GET(){return Response.json({});}',
      'app/api/example/[other]/route.ts':'export async function GET(){return Response.json({});}',
      'app/api/example/static/route.ts':'export async function POST(){return Response.json({});}',
      [source]:[
        'export async function run(other:string,url:string){',
        'await fetch("/api/example/abc");',
        'await fetch("/api/example/static");',
        'await fetch("/api/example/static",{method:"POST"});',
        'await fetch("/api/missing");',
        'await fetch(url);',
        'await fetch("https://example.invalid/path");',
        '}',
      ].join('\n'),
    };
    const catalog=buildSyntheticCatalog(files);
    const ledger=catalog.httpCallsiteLedger,rows=ledger.observations.filter(r=>r.path===source);
    assert.equal(ledger.coverageComplete,false);
    const at=line=>rows.find(r=>r.line===line);
    assert.equal(at(2).reason,'ambiguous-handler-pattern');
    assert.deepEqual(at(2).targetIds,[]);
    assert.equal(at(2).candidatePatterns.length,2);
    assert.equal(at(3).reason,'unexported-http-method');
    assert.equal(at(4).status,'mapped');
    assert.deepEqual(at(4).targetIds,['api:POST /api/example/static']);
    assert.equal(at(5).reason,'no-matching-handler');
    assert.equal(at(6).reason,'dynamic-endpoint');
    assert.equal(at(7).status,'external-not-internal');
    assert.ok(rows.every(r=>/^[a-f0-9]{40}$/.test(r.blob)));
    assert.ok(rows.every(r=>r.sourceScope==='source-not-runtime-proof'));
    assert.ok(!catalog.relations.some(r=>r.from==='code:'+source&&r.to.startsWith('api:GET /api/example/[')));
    const o={path:source,line:1,blob:'1'.repeat(40),status:'mapped',reason:'literal-method-matched'};
    const counts=summarizeHttpObservations([o,{...o,method:'POST'},{...o,line:2,method:'GET'},{...o,blob:'bad'}]);
    assert.equal(counts.observationCount,3);
    assert.equal(counts.distinctSourceLocations,2);
    assert.equal(counts.invalidObservationCount,1);
    assert.equal(counts.byStatus.mapped,3);
    assert.equal(counts.byScope.unclassified,3);
  }

  // Scripts are an explicit source scope, but still contribute real HTTP
  // observations and negative diagnostics; scope never certifies execution.
  {
    const scriptPath='scripts/http-scope-probe.ts',testPath='tests/http-scope-probe.test.ts',libPath='lib/http-scope-probe.ts';
    const probe='export async function probe(){await fetch("/api/example");await fetch("/api/missing");}';
    const catalog=buildSyntheticCatalog({
      'app/api/example/route.ts':'export async function GET(){return Response.json({});}',
      [scriptPath]:probe,[testPath]:probe,[libPath]:probe,
    });
    const ledger=catalog.httpCallsiteLedger;
    assert.equal(ledger.invalidObservationCount,0);
    for(const [path,scope] of [[scriptPath,'script-source-not-runtime-proof'],[testPath,'test'],[libPath,'source-not-runtime-proof']]){
      const rows=ledger.observations.filter(r=>r.path===path);
      assert.equal(rows.length,2);
      assert.ok(rows.every(r=>r.sourceScope===scope));
      assert.ok(rows.some(r=>r.status==='mapped'&&r.targetIds.includes('api:GET /api/example')));
      assert.ok(rows.some(r=>r.status==='unresolved'&&r.reason==='no-matching-handler'));
    }
    assert.equal(ledger.byScope['script-source-not-runtime-proof'],2);
    assert.equal(ledger.coverageComplete,false);
  }

  // Finite telemetry dispatcher: imported literal keys resolve to data candidates, not HTTP callers.
  {
    const helper='lib/platform-telemetry.ts',route='app/api/example/route.ts',migration='supabase/migrations/20260101000000_telemetry.sql';
    const defs=['page','auth','request','read'].map(k=>'CREATE FUNCTION public.telemetry_'+k+'(p_payload jsonb) RETURNS text AS $$ SELECT null; $$ LANGUAGE sql;').join('\n');
    const source=[
      'const TELEMETRY_RPC={page:"telemetry_page",auth:"telemetry_auth",request:"telemetry_request",read:"telemetry_read"} as const;',
      'type TelemetryKind=keyof typeof TELEMETRY_RPC;',
      'function env(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;const key=process.env.SUPABASE_SECRET_KEY;return {url,key};}',
      'export async function callTelemetryRpc(kind:TelemetryKind,payload:any){const {url,key}=env();',
      'if(!url||!key)return null;',
      'const response=await fetch(\x60\x24{url}/rest/v1/rpc/\x24{TELEMETRY_RPC[kind]}\x60,{method:"POST",body:JSON.stringify(payload)});return response;}'
    ].join('\n');
    const caller='import {callTelemetryRpc as dispatch} from "@/lib/platform-telemetry";\nexport async function POST(){await dispatch("page",{});await dispatch("auth",{});return Response.json({});}';
    const build=(h=source,r=caller,extra={})=>buildSyntheticCatalog({[helper]:h,[route]:r,[migration]:defs,...extra});
    const edges=c=>c.relations.filter(r=>r.via==='supabase-rest-rpc-dispatch');
    const positive=edges(build());
    assert.equal(positive.length,2);
    assert.deepEqual(positive.map(r=>r.to).sort(),['rpc:telemetry_auth','rpc:telemetry_page']);
    assert.ok(positive.every(r=>r.status==='partial'&&r.from==='api:POST /api/example'));
    assert.ok(positive.every(r=>r.evidence.some(e=>e.path===helper&&e.role==='rpc-dispatch-map'&&/^[a-f0-9]{40}$/.test(e.blob))));
    assert.deepEqual(positive.map(r=>r.dispatchKey).sort(),['auth','page']);
    assert.ok(positive.every(r=>r.namedArguments===undefined));
    const changed=edges(build(source.replace('telemetry_auth','telemetry_auth_changed')));
    assert.ok(changed.some(r=>r.to==='rpc:telemetry_auth_changed'));
    for(const h of [
      source.replace('SUPABASE_URL;','OTHER_URL;'),
      source.replace('method:"POST"','method:"GET"'),
      source.replace('method:"POST"','method:"POST",...opts'),
      source.replace('TELEMETRY_RPC[kind]','TELEMETRY_RPC["auth"]'),
      source.replace('page:"telemetry_page"','__proto__:"telemetry_page"'),
      'const outside=()=>TELEMETRY_RPC;\n'+source,
      source+'\nTELEMETRY_RPC.auth="other";',
      source.replace('return {url,key};','return {url:other,key};'),
      source.replace('return {url,key};','return {url,["url"]:other};'),
      source.replace('const {url,key}=env();','const {url=other,key}=env();'),
      source.replace('const {url,key}=env();','const {url,key}=other();'),
    ]) assert.deepEqual(edges(build(h)),[]);
    assert.deepEqual(edges(build(source,caller.replace('as dispatch','as shadow').replace('await dispatch','await local'))),[]);
    assert.deepEqual(edges(build(source,caller.replace('import {','import type {'))),[]);
    assert.deepEqual(edges(build(source,caller.replace('"page",{}','key,{}').replace('"auth",{}','key,{}'))),[]);
    assert.deepEqual(edges(build(source,caller,{'lib/platform-telemetry.jsx':source})),[]);
  }

  // A Supabase REST RPC request is a data relation, not an internal HTTP consumer.
  {
    const path='lib/example-rest-rpc.ts',migration='supabase/migrations/20260101000000_rpc.sql';
    const prefix='const url=process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;';
    const action='fetch(\x60\x24{url}/rest/v1/rpc/fornexa_validate_review_token\x60,{method:"POST",body:JSON.stringify({p_token:value})})';
    const src=(setup=prefix,expr=action,params='value:string')=>'export function validate('+params+'){'+setup+'\nreturn '+expr+';}';
    const sql='CREATE FUNCTION public.fornexa_validate_review_token(p_token text) RETURNS boolean AS $$ SELECT true; $$ LANGUAGE sql;';
    const build=(code)=>buildSyntheticCatalog({[path]:code,[migration]:sql});
    const edge=c=>c.relations.filter(r=>r.from==='code:'+path&&r.to==='rpc:fornexa_validate_review_token'&&r.rule==='R7 data');
    const before=build(src()),proof=edge(before);
    assert.equal(proof.length,1);
    assert.equal(proof[0].status,'partial');
    assert.equal(proof[0].via,'supabase-rest-rpc');
    assert.deepEqual(proof[0].namedArguments,['p_token']);
    assert.deepEqual(proof[0].evidence.slice(1,4).map(e=>e.role),['supabase-origin','rpc-method','rpc-named-arguments']);
    assert.ok(proof[0].evidence.slice(0,4).every(e=>e.path===path&&/^[a-f0-9]{40}$/.test(e.blob)));
    assert.ok(!before.relations.some(r=>r.from==='code:'+path&&r.kind==='call'));
    for(const code of [
      src(prefix,action,'value:string,fetch:any'),src(prefix,action,'value:string,process:any'),
      src(prefix,action,'value:string,JSON:any'),
      src(prefix.replace('const url','let url')),src(prefix+' url="https://other.invalid";'),
      src(prefix.replace('SUPABASE_URL;','OTHER_URL;')),
      src(prefix,action.replace('/rest/v1/rpc/','/api/')),
      src(prefix,action.replace('method:"POST"','method:"GET"')),
      src(prefix,action.replace('method:"POST"','method:"POST",...opts')),
      src(prefix,action.replace('method:"POST"','method:"POST",method:"POST"')),
      src(prefix,action.replace('p_token:value','...value')),
      src(prefix,action.replace('p_token:value','p_token:value,p_token:value')),
      src(prefix,action.replace('JSON.stringify','other.stringify')),
      src(prefix,action.replace('fornexa_validate_review_token','fornexa_validate_review_token?x=y')),
    ]) assert.deepEqual(edge(build(code)),[]);
  }

  // Imported bucket names: resolve source and definition independently of cached caller facts.
  {
    const route = 'app/api/example/route.ts', lib = 'lib/preset.ts';
    const migration = 'supabase/migrations/20260101000000_bucket.sql';
    const factory = 'import {createSupabaseAdmin as make} from "@/lib/supabase-admin";';
    const imported = 'import {STORE as S} from "@/lib/preset";';
    const source = (body, imports = factory + imported) => imports + '\nexport async function GET(){const admin=make(); '+body+'}';
    const call = 'admin.storage.from(S).download("object");';
    const declaration = 'export const STORE="first";';
    const baseFiles = {
      'lib/supabase-admin.ts': 'export function createSupabaseAdmin(){return {} as any;}',
      [route]: source(call), [lib]: declaration,
      [migration]: "INSERT INTO storage.buckets (id, name) VALUES ('first','first');",
    };
    const edges = c => c.relations.filter(r=>r.from==='api:GET /api/example' && r.to.startsWith('bucket:') && r.rule==='R7 data');
    const before = buildSyntheticCatalog(baseFiles), confirmed = edges(before);
    assert.equal(confirmed.length,1);
    assert.equal(confirmed[0].to,'bucket:first');
    assert.equal(confirmed[0].status,'mapped');
    assert.equal(confirmed[0].evidence[0].line,2);
    assert.deepEqual(confirmed[0].evidence[1], {path:lib,blob:before.entries.find(e=>e.path===lib).blob,line:1,role:'bucket-constant'});
    assert.equal(confirmed[0].evidence.at(-1).path,migration);
    assert.ok(!before.entries.some(e=>e.id==='table:first'));
    // Changed definition must invalidate the cross-file result, even if caller stays identical.
    const changed = buildSyntheticCatalog({...baseFiles,[lib]:'export const STORE="second";'});
    assert.deepEqual(edges(changed).map(e=>[e.to,e.status]),[['bucket:second','partial']]);
    assert.deepEqual(before.entries.filter(e=>e.kind==='handler'),changed.entries.filter(e=>e.kind==='handler'));
    for (const [label,overrides] of [
      ['not exported',{[lib]:'const STORE="first";'}],
      ['mutable',{[lib]:'export let STORE="first";'}],
      ['computed',{[lib]:'export const STORE=choose();'}],
      ['reassigned',{[lib]:'export const STORE="first"; STORE="second";'}],
      ['ambiguous import',{'lib/preset.tsx':declaration}],
      ['unindexed competing JSX',{'lib/preset.jsx':declaration}],
      ['ambiguous factory',{'lib/supabase-admin.tsx':baseFiles['lib/supabase-admin.ts']}],
      ['shadowed constant',{[route]:source('function f(S){'+call+'}') }],
      ['shadowed client',{[route]:source('function f(admin){'+call+'}') }],
      ['mutated client',{[route]:source('admin.storage.from=other;'+call)}],
      ['type-only constant',{[route]:source(call,factory+'import type {STORE as S} from "@/lib/preset";')}],
      ['type-only factory',{[route]:source(call,'import type {createSupabaseAdmin as make} from "@/lib/supabase-admin";'+imported)}],
      ['table receiver',{[route]:source('admin.from(S);')}],
      ['helper receiver',{[route]:source('other.storage.from(S);')}],
    ]) assert.deepEqual(edges(buildSyntheticCatalog({...baseFiles,...overrides})),[],label);
    const multi = buildSyntheticCatalog({...baseFiles,[route]:source(call+'\nadmin.storage.from(S).remove(["object"]);')});
    assert.equal(edges(multi).length,2);
    assert.ok(edges(multi).every(r=>r.evidence[1].role==='bucket-constant'));
    // Same per-file caller facts can be reused with a new definition; no cached mutation.
    const factoryPath = 'lib/supabase-admin.ts';
    const paths = new Set([route,lib,factoryPath]);
    const factoryFacts = analyzeFileFacts(factoryPath,'4'.repeat(40),baseFiles[factoryPath],paths);
    const caller = analyzeFileFacts(route,'1'.repeat(40),baseFiles[route],paths);
    const a=analyzeFileFacts(lib,'2'.repeat(40),declaration,paths);
    const b=analyzeFileFacts(lib,'3'.repeat(40),'export const STORE="second";',paths);
    const resolve = facts => resolveBucketImports(new Map([[route,caller],[lib,facts],[factoryPath,factoryFacts]]),paths).get(route).dataOps;
    assert.deepEqual(caller.dataOps,[]);
    assert.deepEqual(resolve(a).map(x=>[x.name,x.constantEvidence.blob]),[['first','2'.repeat(40)]]);
    assert.deepEqual(resolve(b).map(x=>[x.name,x.constantEvidence.blob]),[['second','3'.repeat(40)]]);
    assert.deepEqual(caller.dataOps,[]);
    assert.deepEqual(resolveBucketImports(new Map([[route,caller],[lib,a],[factoryPath,factoryFacts]]),new Set([...paths,'lib/preset/index.ts'])).get(route).dataOps,[]);
  }

  // R7: exact public GET follows the returned storage client, not an HTTP consumer.
  {
    const route = 'app/regulatory/d/[token]/route.ts', lib = 'lib/regulatory-documents.ts', factory = 'lib/supabase-admin.ts';
    const migration = 'supabase/migrations/20260905051522_deca_regulatory_storage.sql';
    const libCode = [
      'import {createSupabaseAdmin} from "@/lib/supabase-admin";',
      'export const REGULATORY_DOCUMENT_BUCKET="regulatory-documents";',
      'export async function resolveRegulatoryPublicArtifact(raw:string){',
      ' if(!raw)return null; const admin=createSupabaseAdmin();',
      ' const {data:artifact}=await admin.from("regulatory_document_artifacts").select("id,storage_path");',
      ' if(!artifact)return null; return {admin,artifact};',
      '}',
    ].join('\n');
    const routeCode = [
      'import {REGULATORY_DOCUMENT_BUCKET as B,resolveRegulatoryPublicArtifact as load} from "@/lib/regulatory-documents";',
      'export async function GET(){',
      ' const resolved=await load("synthetic");',
      ' if(!resolved)return null;',
      ' const {admin,artifact}=resolved;',
      ' const {data:file}=await admin.storage.from(B).download(artifact.storage_path);',
      ' return file;',
      '}',
    ].join('\n');
    const files = {
      [route]:routeCode,[lib]:libCode,[factory]:'export function createSupabaseAdmin(){return {} as any;}',
      [migration]:"INSERT INTO storage.buckets (id,name) VALUES ('regulatory-documents','regulatory-documents');",
    };
    const handler='api:GET /regulatory/d/[token]';
    const edge=c=>c.relations.filter(r=>r.from===handler&&r.to==='bucket:regulatory-documents'&&r.rule==='R7 data');
    const positive=buildSyntheticCatalog(files);
    assert.equal(edge(positive).length,1);
    assert.equal(edge(positive)[0].status,'mapped');
    assert.equal(edge(positive)[0].evidence[0].line,6);
    assert.deepEqual(edge(positive)[0].evidence.slice(1,-1).map(e=>e.role),
      ['bucket-constant','factory','helper-return','awaited-helper','null-guard','destructured-client']);
    assert.equal(edge(positive)[0].evidence.at(-1).path,migration);
    assert.ok(!positive.entries.some(e=>e.id==='table:regulatory-documents'));
    const getCaller=c=>c.entries.find(e=>e.id===handler)?.callerClassification;
    for(const [label,overrides] of [
      ['wrong constant',{[lib]:libCode.replace('"regulatory-documents"','"other"')}],
      ['wrong factory',{[lib]:libCode.replace('@/lib/supabase-admin','@/lib/other')}],
      ['helper mutation',{[lib]:libCode.replace('return {admin,artifact};','admin.storage=other; return {admin,artifact};')}],
      ['helper alias escape',{[lib]:libCode.replace('return {admin,artifact};','const alias=admin; return {admin,artifact};')}],
      ['wrong returned client',{[lib]:libCode.replace('return {admin,artifact};','return {admin:other,artifact};')}],
      ['mutated result',{[route]:routeCode.replace('const {admin,artifact}=resolved;','resolved.admin=other; const {admin,artifact}=resolved;')}],
      ['mutated storage',{[route]:routeCode.replace('const {data:file}=','admin.storage.from=other; const {data:file}=')}],
      ['missing guard',{[route]:routeCode.replace('if(!resolved)return null;','')}],
      ['wrong bucket binding',{[route]:routeCode.replace('from(B)','from(other)')}],
      ['wrong helper import',{[route]:routeCode.replace('@/lib/regulatory-documents','@/lib/other')}],
      ['ambiguous helper',{'lib/regulatory-documents.tsx':libCode}],
      ['ambiguous factory',{'lib/supabase-admin.jsx':files[factory]}],
      ['no SQL definition',{[migration]:'select 1;'}],
    ]){
      const neg=buildSyntheticCatalog({...files,...overrides});
      assert.deepEqual(edge(neg),[],label);
      assert.equal(getCaller(neg),getCaller(positive),label);
    }
    const multi=buildSyntheticCatalog({...files,[route]:routeCode+'\nexport function POST(){return null;}'});
    assert.equal(edge(multi).length,1);
    assert.ok(!multi.relations.some(r=>r.from==='api:POST /regulatory/d/[token]'&&r.to==='bucket:regulatory-documents'));
  }

  // Native/PWA entry contracts are not HTTP consumers.
  {
    const files = {
      "app/dashboard/viajes/[id]/MobileAccessPanel.tsx": "import {useEffect} from \"react\";\nimport QRCode from \"qrcode\";\nfunction mobileAccessLink(token:string){return `fornexa-mobile://trip/${token}`;}\nexport default function MobileAccessPanel(){useEffect(()=>{QRCode.toDataURL(mobileAccessLink(\"synthetic\"));},[]); return null;}\n",
      "mobile-driver/RootApp.tsx": "import {useEffect} from \"react\";\nimport {Linking} from \"react-native\";\nfunction tripTokenFromUrl(value:string){const url=new URL(value); if(url.protocol!==\"fornexa-mobile:\") return \"\"; return url.pathname;}\nexport default function RootApp(){useEffect(()=>{function openUrl(url:string){const token=tripTokenFromUrl(url);} Linking.getInitialURL().then(openUrl); Linking.addEventListener(\"url\",({url})=>openUrl(url));},[]); return null;}\n",
      "mobile-driver/app.json": "{\"expo\":{\"scheme\":\"fornexa-mobile\"}}",
      "mobile-driver/package.json": '{"main":"index.js"}',
      "mobile-driver/index.js": 'import {registerRootComponent} from "expo"; import RootApp from "./RootApp"; registerRootComponent(RootApp);',
      "app/layout.tsx": "export const metadata={manifest:\"/manifest.webmanifest\"};\nexport default function RootLayout(){return null;}\n",
      "app/page.tsx": "export default function Home(){return null;}\n",
      "public/manifest.webmanifest": "{\"start_url\":\"/\"}",
      "app/api/trips/route.ts": "export async function GET(){return Response.json({});}\n"
    };
    const nav = c => c.relations.filter(r => r.rule === 'R14 native-entry' || r.rule === 'R15 pwa-entry');
    const original = buildSyntheticCatalog(files);
    assert.deepEqual(nav(original).map(r=>r.rule).sort(), ['R14 native-entry','R15 pwa-entry','R15 pwa-entry']);
    assert.equal(original.entries.filter(e=>e.id==='config:public/manifest.webmanifest').length,1);
    assert.equal(original.entries.filter(e=>e.id==='config:mobile-driver/app.json').length,1);
    const handler = c => c.entries.find(e=>e.id==='api:GET /api/trips');
    assert.equal(handler(original)?.callerClassification,'unknown');
    const nativeEdge=nav(original).find(r=>r.rule==='R14 native-entry');
    assert.ok(nativeEdge.evidence.some(e=>e.role==='mobile-main'&&e.path==='mobile-driver/package.json'));
    assert.ok(nativeEdge.evidence.some(e=>e.role==='root-registration'&&e.path==='mobile-driver/index.js'));
    assert.equal(original.entries.filter(e=>e.id==='config:mobile-driver/package.json').length,1);
    for(const variants of [
      {'mobile-driver/package.json':'{"main":"alternate.js"}'},
      {'mobile-driver/package.json':'{"main":"alternate.js","main":"index.js"}'},
      {'mobile-driver/index.js':'import {registerRootComponent} from "expo"; import RootApp from "./RootApp"; registerRootComponent(()=>null);'},
      {'mobile-driver/index.js':'import {registerRootComponent} from "other"; import RootApp from "./RootApp"; registerRootComponent(RootApp);'},
      {'mobile-driver/RootApp.android.tsx':'export default function Unverified(){return null;}'},
      {'mobile-driver/RootApp/index.js':'export default function Unverified(){return null;}'},
    ]) { const c=buildSyntheticCatalog({...files,...variants}); assert.deepEqual(nav(c).map(r=>r.rule),['R15 pwa-entry','R15 pwa-entry']); assert.equal(handler(c)?.callerClassification,'unknown'); }
    for(const missing of ['mobile-driver/package.json','mobile-driver/index.js']){const absent={...files};delete absent[missing];assert.deepEqual(nav(buildSyntheticCatalog(absent)).map(r=>r.rule),['R15 pwa-entry','R15 pwa-entry']);}
    const newScheme = buildSyntheticCatalog({...files,'mobile-driver/app.json':'{"expo":{"scheme":"different"}}'});
    assert.deepEqual(nav(newScheme).map(r=>r.rule).sort(),['R15 pwa-entry','R15 pwa-entry']);
    const newStart = buildSyntheticCatalog({...files,'public/manifest.webmanifest':'{"start_url":"/dashboard"}'});
    assert.deepEqual(nav(newStart).map(r=>r.rule),['R14 native-entry']);
    const duplicate = buildSyntheticCatalog({...files,'pages/index.tsx':'export default function Alt(){return null;}'});
    assert.deepEqual(nav(duplicate).map(r=>r.rule),['R14 native-entry']);
    for (const c of [newScheme,newStart,duplicate]) {
      assert.equal(handler(c)?.callerClassification,'unknown');
      assert.equal(c.entries.filter(e=>e.id==='config:public/manifest.webmanifest').length,1);
    }
  }

  console.log('context-relations self-test: PASS');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes('--self-test')) {
  runSelfTests();
}
