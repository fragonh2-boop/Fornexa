// ACE v8: deterministic per-SHA architecture catalog and relation engine (pure, git-free).
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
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
  positive: Object.freeze(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12']),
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

function isEligibleSourcePath(filePath) {
  if (CREDENTIAL_PATH_RE.test(filePath)) return false;
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(filePath)) return true;
  if (IGNORED_PATH_RE.test(filePath)) return false;
  if (filePath === 'proxy.ts' || filePath === 'next.config.ts' || filePath === 'vercel.json') return true;
  if (/^(app|lib|mobile-driver)\/.*\.(ts|tsx|js|mjs)$/.test(filePath)) return true;
  if (/^tests\/[^/]+\.test\.ts$/.test(filePath) || /^tests\/(?:helpers|fixtures)\/.*\.(ts|tsx|mjs|js)$/.test(filePath)) return true;
  if (/^scripts\/.*\.(ts|tsx|mjs|js|py)$/.test(filePath)) return true;
  if (/^supabase\/migrations\/[^/]+\.sql$/.test(filePath)) return true;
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

function resolveExpressionToRoute(expr, constMap, importedConsts, ast) {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) {
    return resolveExpressionToRoute(expr.expression, constMap, importedConsts, ast);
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
    const local = constMap.get(expr.text);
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
        const binding = constMap.get(name);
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

function extractRouteVariants(expr, constMap, importedConsts, ast) {
  if (!expr) return [];
  if (ts.isParenthesizedExpression(expr)) return extractRouteVariants(expr.expression, constMap, importedConsts, ast);
  if (ts.isConditionalExpression(expr)) {
    return [
      ...extractRouteVariants(expr.whenTrue, constMap, importedConsts, ast),
      ...extractRouteVariants(expr.whenFalse, constMap, importedConsts, ast),
    ];
  }
  const single = resolveExpressionToRoute(expr, constMap, importedConsts, ast);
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

function getMethodFromFetchInit(initNode) {
  if (!initNode || !ts.isObjectLiteralExpression(initNode)) {
    return { method: 'GET', literal: true };
  }
  for (const prop of initNode.properties) {
    if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      const key = prop.name.text;
      if (key === 'method') {
        if (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer)) {
          return { method: prop.initializer.text.toUpperCase(), literal: true };
        }
        return { method: 'DYNAMIC', literal: false };
      }
    }
  }
  return { method: 'GET', literal: true };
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

function extractTsFileFacts(filePath, source, tsPathsSet) {
  const ast = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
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
  const handlersExported = [];
  const serverActions = [];
  const wrappers = [];
  const fetchCalls = [];
  const wrapperCalls = [];
  const dataOps = [];
  const actionUses = [];
  const navEvents = [];
  const browserGets = [];
  const readFileLiterals = [];
  const activeLiterals = [];
  const cssImports = [];
  const negativeCandidates = [];
  const proxyLists = new Map();
  const nextRedirects = [];

  const functionScopes = new Map(); // ownerName -> { kind: 'action'|'handler'|'helper', name, line, usedIdentifiers: [], localCallees: [] }
  const topLevelFuncNodeMap = new Map(); // Ast node -> scope key
  const localBindingLines = new Map();

  function addResolvedImport(spec, line, localNames) {
    const targetPath = resolveLocal(filePath, spec, tsPathsSet);
    if (!targetPath) return;
    resolvedImports.push({ spec, targetPath, line, localNames });
  }

  function recordConstantDeclaration(decl, varLine) {
    if (!ts.isIdentifier(decl.name) || !decl.initializer) return;
    const name = decl.name.text;
    localBindingLines.set(name, varLine);
    if (isProcessEnvAccess(decl.initializer)) {
      constBindings.set(name, { kind: 'env-base', line: varLine });
      return;
    }
    const variants = extractRouteVariants(decl.initializer, constBindings, new Map(), ast);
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
      const fnVariants = extractRouteVariants(bodyExpr, constBindings, new Map(), ast);
      if (fnVariants.length) {
        constHelperReturns.set(name, { variants: fnVariants, line: varLine });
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
      for (const decl of stmt.declarationList.declarations) {
        const dLine = lineAt(ast, decl);
        recordConstantDeclaration(decl, dLine);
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
          if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
            const isAction = isExp && isUseServer;
            const isHandler = isExp && HTTP_METHODS.has(name);
            if (isAction) serverActions.push({ name, line: dLine, localName: name });
            if (isHandler) handlersExported.push({ method: name, line: dLine, localName: name });
            if (isExp) analyzeWrapperFunction(name, decl.initializer, dLine, ast, wrappers);
            topLevelFuncNodeMap.set(decl.initializer, name);
            functionScopes.set(name, {
              name,
              kind: isAction ? 'action' : isHandler ? 'handler' : 'helper',
              line: dLine,
              usedIdentifiers: [...collectUsedIdentifiers(decl.initializer)].sort(),
              localCallees: [],
            });
            collectLocalBindings(decl.initializer, constBindings, constHelperReturns, ast);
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
      if (isExp) analyzeWrapperFunction(fnName, stmt, fnLine, ast, wrappers);
      topLevelFuncNodeMap.set(stmt, fnName);
      functionScopes.set(fnName, {
        name: fnName,
        kind: isAction ? 'action' : isHandler ? 'handler' : 'helper',
        line: fnLine,
        usedIdentifiers: [...collectUsedIdentifiers(stmt)].sort(),
        localCallees: [],
      });
      collectLocalBindings(stmt, constBindings, constHelperReturns, ast);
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

  // Deduplicate and deterministically sort exported HTTP handlers by method name.
  const handlerMap = new Map();
  for (const h of handlersExported) {
    if (!handlerMap.has(h.method)) handlerMap.set(h.method, h);
  }
  const sortedHandlersExported = [...handlerMap.values()].sort((a, b) => a.method.localeCompare(b.method));

  const actionMap = new Map();
  for (const a of serverActions) {
    if (!actionMap.has(a.name)) actionMap.set(a.name, a);
  }
  const sortedServerActions = [...actionMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  // Second pass: walk AST tracking current top-level owner function scope cleanly.
  const importedNamesSet = new Set(importedSymbols.map(s => s.localName));
  const scannerImportedMap = new Map();

  function visit(node, currentOwner) {
    const scopeName = topLevelFuncNodeMap.get(node) ?? currentOwner;

    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      addResolvedImport(node.argument.literal.text, lineAt(ast, node), []);
    }

    if (ts.isJsxText(node)) {
      const txt = node.getText(ast).trim();
      const n1Match = /\b(?:GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[^\s`"'<>{}]+)/.exec(txt);
      if (n1Match) {
        negativeCandidates.push({
          rule: 'N1',
          reason: 'visible-text-endpoint',
          path: filePath,
          line: lineAt(ast, node),
          sample: txt.slice(0, 120),
          targetPath: parseStaticPathParts(n1Match[1]).normalized,
        });
      }
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const txt = node.text;
      if (txt.length <= 240) activeLiterals.push({ value: txt, line: lineAt(ast, node) });

      const n1Match = /\b(?:GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[^\s`"'<>{}]+)/.exec(txt);
      if (n1Match && !isInsideCallNamed(node, 'fetch')) {
        negativeCandidates.push({
          rule: 'N1',
          reason: 'visible-text-endpoint',
          path: filePath,
          line: lineAt(ast, node),
          sample: txt.slice(0, 120),
          targetPath: parseStaticPathParts(n1Match[1]).normalized,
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
        const sc = functionScopes.get(scopeName);
        if (!sc.localCallees.includes(node.expression.text)) sc.localCallees.push(node.expression.text);
      }

      if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch') {
        const arg0 = node.arguments[0];
        const arg1 = node.arguments[1];
        const methodInfo = getMethodFromFetchInit(arg1);
        const variants = extractRouteVariants(arg0, constBindings, scannerImportedMap, ast);
        if (variants.length > 0) {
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
            fetchCalls.push({
              rule,
              route: v.staticPath,
              segments: v.segments,
              method: methodInfo.method,
              methodLiteral: methodInfo.literal,
              line: callLine,
              constLine: v.usedConst?.line ?? null,
              envBaseVar: v.envBaseVar ?? null,
              owner: scopeName || '__module__',
            });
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

      if (ts.isIdentifier(node.expression) && importedNamesSet.has(node.expression.text)) {
        const callee = node.expression.text;
        const arg0 = node.arguments[0];
        const variants = extractRouteVariants(arg0, constBindings, scannerImportedMap, ast);
        for (const v of variants) {
          if (!v.isExternal && v.staticPath && v.staticPath.startsWith('/')) {
            wrapperCalls.push({
              callee,
              route: v.staticPath,
              segments: v.segments,
              line: callLine,
              owner: scopeName || '__module__',
            });
          }
        }
        actionUses.push({
          callee,
          via: 'call',
          line: callLine,
          owner: scopeName || '__module__',
        });
      }

      if (!filePath.startsWith('tests/') && !filePath.startsWith('scripts/') && ts.isPropertyAccessExpression(node.expression)) {
        const prop = node.expression.name.text;
        if ((prop === 'from' || prop === 'rpc') && node.arguments.length >= 1) {
          const arg0 = node.arguments[0];
          if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
            const rawName = arg0.text.replace(/^[a-z0-9_]+\./, '');
            if (rawName) {
              dataOps.push({
                kind: prop === 'from' ? 'table' : 'rpc',
                name: rawName,
                line: lineAt(ast, arg0),
                owner: scopeName || '__module__',
              });
            }
          }
        }
      }

      const isRedirectCall = ts.isIdentifier(node.expression) && (
        node.expression.text === 'redirect' || node.expression.text === 'permanentRedirect'
      );
      const isRouterCall = ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.name) &&
        (node.expression.name.text === 'push' || node.expression.name.text === 'replace') &&
        /router/i.test(node.expression.expression.getText(ast));
      if (isRedirectCall || isRouterCall) {
        const variants = extractNavVariantsSymbolic(node.arguments[0], constBindings, importedNamesSet, ast);
        for (const v of variants) {
          navEvents.push({
            via: isRedirectCall ? node.expression.text : `router.${node.expression.name.text}`,
            ...v,
            line: callLine,
            owner: scopeName || '__module__',
          });
        }
      }

      if (filePath.startsWith('tests/') && node.arguments.length >= 1) {
        const calleeTxt = node.expression.getText(ast);
        if (calleeTxt === 'readFileSync' || calleeTxt.endsWith('.readFileSync') || calleeTxt === 'read') {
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
        if (target && importedNamesSet.has(target)) {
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
      } else if (attrName === 'action' && node.initializer && ts.isStringLiteral(node.initializer)) {
        negativeCandidates.push({
          rule: 'N5',
          reason: 'form-get-navigation',
          path: filePath,
          line: attrLine,
          sample: node.getText(ast).slice(0, 80),
        });
      }

      if (attrName === 'href' && (tagName === 'Link' || tagName === 'a')) {
        const expr = getJsxAttrExpr(node);
        const variants = extractNavVariantsSymbolic(expr, constBindings, importedNamesSet, ast);
        for (const v of variants) {
          navEvents.push({ via: `${tagName}.href`, ...v, line: attrLine, owner: scopeName || '__module__' });
        }
      }

      if (attrName === 'src' && (tagName === 'img' || tagName === 'Image')) {
        const expr = getJsxAttrExpr(node);
        const variants = extractBrowserSrcVariants(expr, constBindings, constHelperReturns, importedNamesSet, ast);
        for (const v of variants) {
          browserGets.push({
            tag: tagName,
            ...v,
            attrLine,
            owner: scopeName || '__module__',
          });
        }
      }
    }

    ts.forEachChild(node, child => visit(child, scopeName));
  }
  visit(ast, null);

  return {
    kind: 'ts',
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
    serverActions: sortedServerActions,
    wrappers,
    fetchCalls,
    wrapperCalls,
    dataOps,
    actionUses,
    navEvents,
    browserGets,
    readFileLiterals,
    activeLiterals,
    cssImports,
    negativeCandidates,
    proxyLists: Object.fromEntries(proxyLists),
    nextRedirects,
    functionScopes: Object.fromEntries(functionScopes),
    wmsGates: extractWmsCodeGatesAst(filePath, ast),
  };
}

function collectLocalBindings(fnNode, constBindings, constHelperReturns, ast) {
  function walk(node) {
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const name = decl.name.text;
        const line = lineAt(ast, decl);
        const variants = extractRouteVariants(decl.initializer, constBindings, new Map(), ast);
        if (variants.length > 0 && variants.some(v => v.staticPath && v.staticPath.startsWith('/'))) {
          const filtered = variants.filter(v => v.staticPath && v.staticPath.startsWith('/'));
          constBindings.set(name, { kind: 'route', route: filtered[0], variants: filtered, line });
        } else if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
          const fn = decl.initializer;
          const bodyExpr = ts.isBlock(fn.body)
            ? fn.body.statements.find(st => ts.isReturnStatement(st))?.expression
            : fn.body;
          const fnVariants = extractRouteVariants(bodyExpr, constBindings, new Map(), ast);
          if (fnVariants.length) {
            constHelperReturns.set(name, { variants: fnVariants, line });
          }
        }
      }
    }
    ts.forEachChild(node, walk);
  }
  if (fnNode.body) walk(fnNode.body);
}

function analyzeWrapperFunction(name, fnNode, fnLine, ast, wrappers) {
  if (!fnNode.body || !fnNode.parameters?.length) return;
  const p0 = fnNode.parameters[0].name;
  if (!ts.isIdentifier(p0)) return;
  const p0Name = p0.text;
  const directFetches = [];
  const delegates = [];
  function walk(node) {
    if (ts.isCallExpression(node)) {
      const a0 = node.arguments[0];
      if (a0 && ts.isIdentifier(a0) && a0.text === p0Name) {
        if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch') {
          const m = getMethodFromFetchInit(node.arguments[1]);
          directFetches.push({ line: lineAt(ast, node), method: m.method, methodLiteral: m.literal });
        } else if (ts.isIdentifier(node.expression) && node.expression.text !== name) {
          delegates.push({ callee: node.expression.text, line: lineAt(ast, node) });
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

function extractNavVariantsSymbolic(expr, constBindings, importedNamesSet, ast) {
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
  if (ts.isIdentifier(expr) && importedNamesSet.has(expr.text)) {
    return [{ staticPath: null, segments: [], symPrefix: expr.text, tailSegments: [], defLine: lineAt(ast, expr) }];
  }
  if (ts.isTemplateExpression(expr) && !expr.head.text && expr.templateSpans.length > 0) {
    const sp0 = expr.templateSpans[0];
    if (ts.isIdentifier(sp0.expression) && importedNamesSet.has(sp0.expression.text)) {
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

function extractBrowserSrcVariants(expr, constBindings, constHelperReturns, importedNamesSet, ast) {
  if (!expr) return [];
  if (ts.isIdentifier(expr)) {
    const b = constBindings.get(expr.text);
    if (b?.kind === 'route') {
      const variants = b.variants || [b.route];
      return variants.filter(v => v.staticPath && v.staticPath.startsWith('/')).map(v => ({
        staticPath: v.staticPath,
        segments: v.segments,
        symPrefix: null,
        tailSegments: [],
        defLine: b.line,
      }));
    }
  }
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    const helper = constHelperReturns.get(expr.expression.text);
    if (helper) {
      return helper.variants.map(v => ({
        staticPath: v.staticPath,
        segments: v.segments,
        symPrefix: null,
        tailSegments: [],
        defLine: helper.line,
      }));
    }
  }
  return extractNavVariantsSymbolic(expr, constBindings, importedNamesSet, ast);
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

  for (const st of statements) {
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

    if (inJobs && stepsIndent === null) {
      const jm = /^([A-Za-z0-9_-]+)\s*:\s*$/.exec(trimmed);
      if (jm && (jobsChildIndent === null || indent === jobsChildIndent)) {
        jobsChildIndent = indent;
        currentJob = jm[1];
        continue;
      }
    }

    if (stepsIndent !== null && indent <= stepsIndent) {
      stepsIndent = null;
      stepSeqIndent = null;
      stepKeyIndent = null;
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

export function analyzeFileFacts(filePath, blobSha, source, tsPathsSet) {
  if (/\.ya?ml$/.test(filePath)) {
    return { path: filePath, blob: blobSha, ...extractCiWorkflowFacts(filePath, source) };
  }
  if (filePath.endsWith('.sql')) {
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
  return { path: filePath, blob: blobSha, ...extractTsFileFacts(filePath, source, tsPathsSet) };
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

function matchHandlersByUrl(urlSegments, handlerEntries) {
  let bestPattern = null;
  let bestScore = -1;
  const groups = new Map();
  for (const h of handlerEntries) {
    if (!groups.has(h.pattern)) groups.set(h.pattern, []);
    groups.get(h.pattern).push(h);
  }
  for (const [pattern, list] of groups) {
    const patSegs = pattern === '/' ? [] : pattern.slice(1).split('/');
    let matched = true;
    let score = 0;
    let catchAll = false;
    for (let i = 0; i < patSegs.length; i++) {
      const pSeg = patSegs[i];
      if (/^\[\[?\.\.\.[^\]]+\]?\]$/.test(pSeg)) {
        catchAll = true;
        if (urlSegments.length < i) matched = false;
        break;
      }
      if (i >= urlSegments.length) {
        matched = false;
        break;
      }
      const uSeg = urlSegments[i];
      if (pSeg.startsWith('[') && pSeg.endsWith(']')) score += 1;
      else if (pSeg === uSeg) score += 10;
      else { matched = false; break; }
    }
    if (!matched) continue;
    if (!catchAll && urlSegments.length !== patSegs.length) continue;
    if (score > bestScore) {
      bestScore = score;
      bestPattern = [...list].sort((a, b) => a.id.localeCompare(b.id));
    }
  }
  return bestPattern || [];
}

function matchUrlToRouteEntries(urlSegments, routeEntries) {
  const handlerHits = matchHandlersByUrl(urlSegments, routeEntries.filter(e => e.kind === 'handler'));
  const nonHandlerPages = routeEntries.filter(e => e.kind !== 'handler');
  let best = null;
  let bestScore = -1;
  for (const r of [...nonHandlerPages, ...handlerHits]) {
    const patSegs = r.pattern === '/' ? [] : r.pattern.slice(1).split('/');
    let matched = true;
    let score = r.kind === 'handler' && r.method === 'GET' ? 0.5 : 0;
    let catchAll = false;
    for (let i = 0; i < patSegs.length; i++) {
      const pSeg = patSegs[i];
      if (/^\[\[?\.\.\.[^\]]+\]?\]$/.test(pSeg)) {
        catchAll = true;
        if (urlSegments.length < i) matched = false;
        break;
      }
      if (i >= urlSegments.length) { matched = false; break; }
      const uSeg = urlSegments[i];
      if (pSeg.startsWith('[') && pSeg.endsWith(']')) score += 1;
      else if (pSeg === uSeg) score += 10;
      else { matched = false; break; }
    }
    if (!matched) continue;
    if (!catchAll && urlSegments.length !== patSegs.length) continue;
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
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
  const skipped = [];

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

  return { eligible, tsPathsSet, analyses, skipped };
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
    if (!facts) continue;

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
    } else if (p === 'proxy.ts' || p === 'next.config.ts' || p === 'vercel.json') {
      entries.push(buildEntryRecord({
        id: `config:${p}`,
        kind: 'config',
        path: p,
        line: 1,
        blob: fileBlob,
        pattern: p,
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
    } else if (p.startsWith('scripts/')) {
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
  return collectEntriesFromAnalyses(eligible, analyses);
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

function resolveWrapperChain(analysesObj, tsPathsSet, startPath, startFnName, depth = 1, visited = new Set()) {
  if (depth > 4) return null;
  const key = `${startPath}#${startFnName}`;
  if (visited.has(key)) return null;
  visited.add(key);
  const facts = analysesObj[startPath];
  if (!facts?.wrappers) return null;
  const w = facts.wrappers.find(item => item.name === startFnName);
  if (!w) return null;
  if (w.directFetches.length > 0) {
    return {
      depth,
      directFetch: w.directFetches[0],
      wrapperPath: startPath,
      wrapperBlob: facts.blob,
    };
  }
  for (const del of w.delegates) {
    const sameFile = resolveWrapperChain(analysesObj, tsPathsSet, startPath, del.callee, depth + 1, visited);
    if (sameFile) return sameFile;
    const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, startPath, del.callee);
    if (imp) {
      const next = resolveWrapperChain(analysesObj, tsPathsSet, imp.targetPath, imp.importedName, depth + 1, visited);
      if (next) return next;
    }
  }
  return null;
}

export function relate(entries, analysesInput) {
  const analysesObj = analysesInput instanceof Map ? Object.fromEntries(analysesInput) : (analysesInput || {});
  const tsPathsSet = new Set(Object.keys(analysesObj).filter(p => /\.(ts|tsx|js|mjs)$/.test(p)));
  const idx = buildEntryIndexes(entries, analysesObj);
  const relations = [];
  const warnings = [];
  const negatives = [];
  const relSeen = new Set();

  const addRelation = rel => {
    if (!rel.from || !rel.to || (rel.from === rel.to && rel.rule !== 'R10 nav')) return;
    if (!idx.byId.has(rel.from) || !idx.byId.has(rel.to)) return;
    const evKey = rel.evidence.map(e => `${e.path}:${e.line}`).join(',');
    const key = `${rel.from}|${rel.to}|${rel.kind}|${rel.rule}|${evKey}`;
    if (relSeen.has(key)) return;
    relSeen.add(key);
    relations.push(rel);
  };

  for (const [p, facts] of Object.entries(analysesObj).sort((a, b) => a[0].localeCompare(b[0]))) {
    const sourceEntry = idx.byPathFirst.get(p);

    if (facts.kind === 'ts') {
      for (const neg of facts.negativeCandidates || []) {
        if (neg.rule === 'N5' && neg.identifier) {
          const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, neg.identifier);
          if (imp && imp.targetFacts?.isUseServer) continue;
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
      const resolveHandlerTargets = (urlSegments, method, methodLiteral) => {
        const matches = matchHandlersByUrl(urlSegments, idx.handlerEntries);
        if (!matches.length) return { handlers: [], status: 'unresolved' };
        if (methodLiteral) {
          const exact = matches.find(h => h.method === method);
          if (exact) return { handlers: [exact], status: 'mapped' };
          return { handlers: [matches[0]], status: 'partial', methodMismatch: true };
        }
        return { handlers: matches, status: 'partial' };
      };

      // R2 / R4 / R5 direct fetch calls
      for (const fc of facts.fetchCalls || []) {
        const fromIds = getSourceIdsForOwner(fc.owner);
        if (!fromIds.length) continue;
        const resolved = resolveHandlerTargets(fc.segments, fc.method, fc.methodLiteral);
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
              method: fc.method,
              ...(resolved.methodMismatch ? { methodMismatch: true } : {}),
              status: resolved.status,
              evidence: ev,
            });
          }
        }
      }

      // R3 wrapper calls
      for (const wc of facts.wrapperCalls || []) {
        const fromIds = getSourceIdsForOwner(wc.owner);
        if (!fromIds.length) continue;
        const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, wc.callee);
        if (!imp) continue;
        const chain = resolveWrapperChain(analysesObj, tsPathsSet, imp.targetPath, imp.importedName);
        if (!chain) continue;
        const resolved = resolveHandlerTargets(wc.segments, chain.directFetch.method, chain.directFetch.methodLiteral);
        if (!resolved.handlers.length) continue;
        const status = chain.depth === 1 && resolved.status === 'mapped' ? 'mapped' : 'partial';
        for (const fromId of fromIds) {
          for (const handler of resolved.handlers) {
            addRelation({
              from: fromId,
              to: handler.id,
              kind: 'call',
              rule: 'R3 wrapper',
              method: chain.directFetch.method,
              hops: chain.depth,
              ...(resolved.methodMismatch ? { methodMismatch: true } : {}),
              status,
              evidence: [
                { path: p, line: wc.line, blob: facts.blob },
                { path: chain.wrapperPath, line: chain.directFetch.line, blob: chain.wrapperBlob },
              ],
            });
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
        const status = defs.length === 1 ? 'mapped' : 'partial';
        const fromIds = getSourceIdsForOwner(op.owner);
        for (const fromId of fromIds) {
          addRelation({
            from: fromId,
            to: dataEntry.id,
            kind: 'data',
            rule: 'R7 data',
            status,
            evidence: [
              { path: p, line: op.line, blob: facts.blob },
              ...(defs[0] ? [{ path: defs[0].path, line: defs[0].line, blob: defs[0].blob }] : []),
            ],
          });
        }
      }

      // R10 nav (redirect, permanentRedirect, router.push/replace, Link/a href) — kind: 'nav', never 'call'
      for (const nv of facts.navEvents || []) {
        const fromIds = getSourceIdsForOwner(nv.owner);
        if (!fromIds.length) continue;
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
                evidence: [{ path: p, line: nv.line, blob: facts.blob }],
              });
            }
          }
          continue;
        }
        const target = matchUrlToRouteEntries(navSegs, idx.routeEntries);
        if (!target) continue;
        for (const fromId of fromIds) {
          addRelation({
            from: fromId,
            to: target.id,
            kind: 'nav',
            rule: 'R10 nav',
            via: nv.via,
            status: 'mapped',
            evidence: [{ path: p, line: nv.line, blob: facts.blob }],
          });
        }
      }

      // R11 browser-get (<img src> / <Image src>) -> partial
      for (const bg of facts.browserGets || []) {
        const fromIds = getSourceIdsForOwner(bg.owner);
        if (!fromIds.length) continue;
        let bgSegs = bg.segments;
        if (bg.symPrefix) {
          const imp = resolveImportedSymbolInfo(analysesObj, tsPathsSet, p, bg.symPrefix);
          const resolvedStr = imp?.targetFacts?.exportedConstStrings?.[imp.importedName];
          if (!resolvedStr) continue;
          bgSegs = [...parseStaticPathParts(resolvedStr).segments, ...bg.tailSegments];
        }
        if (!bgSegs.length) continue;
        const resolved = resolveHandlerTargets(bgSegs, 'GET', true);
        if (!resolved.handlers.length) continue;
        for (const fromId of fromIds) {
          for (const handler of resolved.handlers) {
            addRelation({
              from: fromId,
              to: handler.id,
              kind: 'browser-get',
              rule: 'R11 browser-get',
              status: 'partial',
              evidence: [{ path: p, line: bg.defLine || bg.attrLine, blob: facts.blob }],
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

  const unresolved = [];
  const classifiedEntries = entries.map(entry => {
    const inc = incomingByTo.get(entry.id) || [];
    const out = outgoingByFrom.get(entry.id) || [];
    let status = 'unresolved';
    let reason = 'no-relations';

    if (entry.kind === 'handler') {
      const callers = inc.filter(r => r.kind === 'call' || r.kind === 'nav' || r.kind === 'browser-get');
      if (callers.some(r => (r.kind === 'call' || r.kind === 'nav') && r.status === 'mapped')) {
        status = 'mapped';
        reason = null;
      } else if (callers.length > 0) {
        status = 'partial';
        reason = 'partial-caller-only';
      } else {
        status = 'unresolved';
        reason = 'no-internal-caller';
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
        reason = 'missing-sql-definition';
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
      const realOut = out.filter(r => r.rule === 'R9 ci');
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
        reason = entry.path === 'vercel.json' ? 'deploy-branch-config-only' : 'no-config-targets';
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
      unresolved.push({ id: entry.id, kind: entry.kind, module: entry.module, reason });
    }
    return { ...entry, status, ...(reason ? { reason } : {}) };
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
  const actionFiles = new Set();
  let tablesCount = 0;
  let rpcsCount = 0;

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
    } else if (e.kind === 'action') {
      actionFiles.add(e.path);
    } else if (e.kind === 'data') {
      if (e.dataType === 'rpc') rpcsCount++;
      else tablesCount++;
    }
  }
  out.handler.files = handlerAllFiles.size;
  out.handler.apiFiles = handlerApiFiles.size;
  out.handler.externalFiles = handlerExternalFiles.size;
  out.action.files = actionFiles.size;
  out.data.tables = tablesCount;
  out.data.rpcs = rpcsCount;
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

function extractWmsFactSummary({ sha, treeMap, lsTreeRaw, eligible, analyses, readBlob, wmsPhase }) {
  const phaseInfo = resolveWmsReleasePhaseStrict({ sha, treeMap, lsTreeRaw, readBlob, explicitPhase: wmsPhase });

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
    schemaPhase: phaseInfo.schemaPhase,
    phaseSource: phaseInfo.phaseSource,
    profile: phaseInfo.profile,
    e2DefaultOff: e2OffIssues.length === 0,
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

export function buildCatalogFromTree({ sha, treeSha = null, rawLsTree = null, treeMap: suppliedTreeMap = null, readBlob, analyzeBlob = null, wmsPhase = null }) {
  const treeMap = suppliedTreeMap ? normalizeTreeMap(suppliedTreeMap) : parseGitTree(rawLsTree);
  const { eligible, analyses, skipped } = computeFileAnalyses(treeMap, readBlob, { analyzeBlob });
  const rawEntries = collectEntriesFromAnalyses(eligible, analyses);
  const { entries, relations, unresolved, negatives, warnings } = relate(rawEntries, analyses);
  const summary = summarizeByKind(entries);
  const wms = extractWmsFactSummary({ sha, treeMap, lsTreeRaw: rawLsTree, eligible, analyses, readBlob, wmsPhase });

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
    warnings,
    skipped,
    summary,
  };
}
