// ACE v8: CLI builder for deterministic per-SHA catalog and incremental blob cache.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseGitTree } from './context-profiles.mjs';
import {
  ANALYZER_TS_VERSION,
  buildCatalogFromTree,
  CATALOG_FORMAT_VERSION,
  catalogEntries,
  OPERATION_ALIASES,
  operationId,
  routePatternFromPath,
  TOOL_VERSION,
} from './context-relations.mjs';

const SHA_RE = /^[a-f0-9]{40}$/;
const ANALYZER_RULE_FILES = [
  './context-relations.mjs',
  './context-profiles.mjs',
  './context-graph.mjs',
  './context-inventory.mjs',
];

export function computeAnalyzerRulesDigest({ extraSalt = '' } = {}) {
  const hash = createHash('sha256');
  hash.update(
    `tool:${TOOL_VERSION}\0format:${CATALOG_FORMAT_VERSION}\0ts:${ANALYZER_TS_VERSION}\0aliases:${JSON.stringify(OPERATION_ALIASES)}\0extra:${String(extraSalt)}\n`,
  );
  for (const rel of ANALYZER_RULE_FILES) {
    const fileUrl = new URL(rel, import.meta.url);
    const bytes = readFileSync(fileUrl);
    hash.update(`file:${rel}:${bytes.length}\n`);
    hash.update(bytes);
    hash.update('\n');
  }
  return hash.digest('hex').slice(0, 16);
}

export function createBlobCacheAnalyzer({
  cacheDir,
  rulesDigest = computeAnalyzerRulesDigest(),
  baseTreeMap = null,
  diffChangedSet = null,
  baseSha = null,
}) {
  if (!/^[a-f0-9]{16,64}$/i.test(String(rulesDigest || ''))) {
    throw new Error(`Invalid analyzer rules digest: ${String(rulesDigest)}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  let hits = 0;
  let misses = 0;
  let reusedUnchangedFromBase = 0;

  const analyzeBlob = (filePath, blobSha, tsPathsDigest, compute) => {
    const pathHash = createHash('sha256').update(`${filePath}\0${tsPathsDigest}`).digest('hex').slice(0, 16);
    const entryFile = join(cacheDir, `${TOOL_VERSION}_${rulesDigest}_${blobSha}_${pathHash}.json`);
    const baseEntry = baseTreeMap?.get(filePath);
    const unchangedInBase = Boolean(baseEntry && (baseEntry.blobSha ?? baseEntry.sha) === blobSha && !diffChangedSet?.has(filePath));
    try {
      const cached = JSON.parse(readFileSync(entryFile, 'utf8'));
      if (
        cached &&
        cached.version === TOOL_VERSION &&
        cached.rulesDigest === rulesDigest &&
        cached.blob === blobSha &&
        cached.path === filePath &&
        cached.tsPathsDigest === tsPathsDigest
      ) {
        hits++;
        if (unchangedInBase) reusedUnchangedFromBase++;
        return cached.facts;
      }
    } catch {
      // Cache miss.
    }
    misses++;
    const facts = compute();
    writeFileSync(
      entryFile,
      JSON.stringify({
        version: TOOL_VERSION,
        rulesDigest,
        path: filePath,
        blob: blobSha,
        tsPathsDigest,
        facts,
      }),
      'utf8',
    );
    return facts;
  };

  return {
    rulesDigest,
    analyzeBlob,
    getStats: () => ({
      baseSha,
      cacheDir,
      rulesDigest,
      cacheHits: hits,
      cacheMisses: misses,
      changedDiffFiles: diffChangedSet ? diffChangedSet.size : null,
      reusedUnchangedFromBase,
    }),
  };
}

function gitExec(args, repoDir = process.cwd()) {
  return execFileSync('git', args, {
    cwd: repoDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
}

function verifyCommitSha(sha, label, repoDir) {
  if (!SHA_RE.test(sha)) {
    throw new Error(`Invalid ${label} SHA (expected 40-hex): ${String(sha)}`);
  }
  const type = gitExec(['cat-file', '-t', sha], repoDir).trim();
  if (type !== 'commit') {
    throw new Error(`Expected commit object for ${label} ${sha}, found ${type}`);
  }
}

export function buildGitCatalog({ sha, baseSha = null, cacheDir = null, wmsPhase = null, repoDir = process.cwd(), rulesDigest = null }) {
  verifyCommitSha(sha, 'head', repoDir);
  if (baseSha) verifyCommitSha(baseSha, 'base', repoDir);

  const treeSha = gitExec(['rev-parse', `${sha}^{tree}`], repoDir).trim();
  const rawLsTree = gitExec(['ls-tree', '-r', '-z', '-l', sha], repoDir);
  const blobMemo = new Map();
  const readBlob = blobSha => {
    if (blobMemo.has(blobSha)) return blobMemo.get(blobSha);
    const text = gitExec(['cat-file', 'blob', blobSha], repoDir);
    blobMemo.set(blobSha, text);
    return text;
  };

  let baseTreeMap = null;
  let diffChangedSet = null;
  if (baseSha) {
    const baseLs = gitExec(['ls-tree', '-r', '-z', '-l', baseSha], repoDir);
    baseTreeMap = parseGitTree(baseLs);
    const diffRaw = gitExec(['-c', 'core.quotepath=false', 'diff', '--name-status', '--no-renames', baseSha, sha], repoDir);
    diffChangedSet = new Set(
      diffRaw
        .split(/\r?\n/)
        .filter(Boolean)
        .map(line => line.split('\t').slice(1).join('\t')),
    );
  }

  if (cacheDir) {
    const cacheCtrl = createBlobCacheAnalyzer({
      cacheDir,
      rulesDigest: rulesDigest || computeAnalyzerRulesDigest(),
      baseTreeMap,
      diffChangedSet,
      baseSha,
    });
    const catalog = buildCatalogFromTree({
      sha,
      treeSha,
      rawLsTree,
      readBlob,
      analyzeBlob: cacheCtrl.analyzeBlob,
      wmsPhase,
    });
    return {
      ...catalog,
      cache: cacheCtrl.getStats(),
    };
  }

  return buildCatalogFromTree({ sha, treeSha, rawLsTree, readBlob, wmsPhase });
}

function makeBlobTree(filesObj) {
  const blobs = new Map();
  const rawLines = [];
  for (const [path, content] of Object.entries(filesObj).sort((a, b) => a[0].localeCompare(b[0]))) {
    const h = createHash('sha256').update(`${path}\0${content}`).digest('hex').slice(0, 40);
    blobs.set(h, content);
    const bytes = Buffer.byteLength(content, 'utf8');
    rawLines.push(`100644 blob ${h} ${bytes}\t${path}`);
  }
  const rawLsTree = rawLines.join('\0') + '\0';
  const treeMap = parseGitTree(rawLsTree);
  return {
    treeMap,
    rawLsTree,
    readBlob: sha => {
      if (!blobs.has(sha)) throw new Error(`Missing synthetic blob ${sha}`);
      return blobs.get(sha);
    },
  };
}

function makeWmsReleaseFixture(phase, overrides = {}) {
  const baseMigrations = {
    'supabase/migrations/20260807_customs_core.sql': '-- base',
    'supabase/migrations/20260812_fornexa_operational_core.sql': '-- core',
    'supabase/migrations/20260819092059_harden_tenant_access_function.sql': '-- tenant access',
    'supabase/migrations/20260819122954_review_access_token_registry.sql': '-- review registry',
    'supabase/migrations/20260819123105_harden_review_token_rpc.sql': '-- review rpc',
    'supabase/migrations/20260821181033_enable_private_review_access_tokens_rls.sql': '-- review rls',
    'supabase/migrations/20261015100000_restrict_tenant_members_writes.sql': '-- members',
    'supabase/migrations/20261017110000_wms_e1_core.sql': 'create or replace function public.fornexa_wms_action() returns void language sql as $$ $$;',
    'supabase/migrations/20261019120000_wms_c3_server_load_controls.sql': 'create or replace function public.fornexa_wms_action() returns void language sql as $$ $$;',
    'supabase/migrations/20261125124739_user_tickets.sql': [
      'create table public.user_tickets (id uuid primary key);',
      'create table public.user_ticket_activity (id uuid primary key);',
    ].join('\n'),
  };

  if (phase === 'wms-e2') {
    baseMigrations['supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql'] = [
      'create schema if not exists private;',
      'create table if not exists private.wms_rollout_flags (',
      '  flag_key text primary key,',
      '  enabled boolean not null default false',
      ');',
      '-- SQL comment decoy: update private.wms_rollout_flags set enabled = true;',
      'insert into private.wms_rollout_flags (flag_key, enabled)',
      "values ('wms_e2_enabled', false)",
      'on conflict (flag_key) do nothing;',
      'create or replace function public.fornexa_wms_action() returns void language sql as $$ $$;',
    ].join('\n');
  }

  const sepLines = [
    'import assert from "node:assert/strict";',
    'void "20261017110000_wms_e1_core.sql";',
    'void "20261019120000_wms_c3_server_load_controls.sql";',
  ];
  if (phase === 'wms-e2') sepLines.push('void "20261208120000_wms_e2_replenishment_atomic.sql";');

  const ciSteps = [
    'on:',
    '  push:',
    'jobs:',
    '  test:',
    '    steps:',
    '      - run: |',
    '          if ! command -v psql >/dev/null; then',
    '            sudo apt-get update && sudo apt-get install -y postgresql-client',
    '          fi',
    '          python3 scripts/wms/verify-c3-apply-workflow.py --postgres',
    '      - run: node scripts/wms/verify-c3-postgres.mjs',
  ];
  if (phase === 'wms-e2') {
    ciSteps.push('      - run: node scripts/wms/verify-e2-postgres.mjs');
    ciSteps.push('      - run: node scripts/wms/verify-e2-dbfirst-contingency.mjs');
  }

  const files = {
    ...baseMigrations,
    'scripts/wms/verify-c3-postgres.mjs': 'console.log("c3");',
    'scripts/wms/verify-c3-apply-workflow.py': 'print("c3-py")',
    ...(phase === 'wms-e2' ? {
      'scripts/wms/verify-e2-postgres.mjs': 'console.log("e2");',
      'scripts/wms/verify-e2-dbfirst-contingency.mjs': 'console.log("e2-dbfirst");',
    } : {}),
    'tests/supabase-deployment-separation.test.ts': sepLines.join('\n'),
    '.github/workflows/ci.yml': ciSteps.join('\n') + '\n',
    'lib/wms-e2-rollout.ts': [
      'export function isWmsE2Enabled(): boolean {',
      '  return process.env.FORNEXA_WMS_E2_ENABLED === "true";',
      '}',
      'export function isWmsE2Action(a: string): boolean { return a === "EVAL"; }',
    ].join('\n'),
    'app/api/wms/route.ts': [
      'import { isWmsE2Enabled, isWmsE2Action } from "@/lib/wms-e2-rollout";',
      'export async function GET() { return Response.json({}); }',
      'export async function POST(db: any, action: string) {',
      '  if (!isWmsE2Enabled() && isWmsE2Action(action)) {',
      '    // intermediate comment',
      '    return Response.json({ error: "off", code: "WMS_E2_DISABLED" }, { status: 409 });',
      '  }',
      '  return db.rpc("fornexa_wms_action", {});',
      '}',
    ].join('\n'),
    'app/dashboard/almacenes/reposiciones/page.tsx': [
      'import { notFound } from "next/navigation";',
      'import { isWmsE2Enabled } from "@/lib/wms-e2-rollout";',
      'export default function Reposiciones() {',
      '  if (!isWmsE2Enabled()) {',
      '    notFound();',
      '  }',
      '  return null;',
      '}',
    ].join('\n'),
    ...overrides,
  };

  for (const [k, v] of Object.entries(files)) {
    if (v === null) delete files[k];
  }
  return files;
}

function selfTest() {
  const shaA = '1'.repeat(40);
  const treeSha = '2'.repeat(40);

  // 1. App Router pattern derivation: [id], [...slug], (group), demo separation.
  assert.equal(routePatternFromPath('app/dashboard/tickets/[id]/page.tsx', 'page'), '/dashboard/tickets/[id]');
  assert.equal(routePatternFromPath('app/(marketing)/docs/[...slug]/page.tsx', 'page'), '/docs/[...slug]');
  assert.equal(routePatternFromPath('app/(auth)/login/page.tsx', 'page'), '/login');
  assert.equal(routePatternFromPath('app/page.tsx', 'page'), '/');
  assert.equal(routePatternFromPath('app/api/docks/route.ts', 'handler'), '/api/docks');
  assert.equal(routePatternFromPath('app/demo/almacenes/page.tsx', 'demo'), '/demo/almacenes');

  // 2. Blocker (1): Order-independent per-method HTTP IDs + actual alias count === 0.
  assert.deepEqual(OPERATION_ALIASES, {});
  assert.equal(operationId({ kind: 'handler', pattern: '/api/docks', methods: ['GET'] }), 'op.v1:GET /api/docks');
  assert.equal(
    operationId({ kind: 'handler', pattern: '/api/docks', methods: ['POST', 'GET'] }),
    operationId({ kind: 'handler', pattern: '/api/docks', methods: ['GET', 'POST'] }),
  );
  assert.equal(operationId({ kind: 'handler', pattern: '/api/docks', methods: ['POST', 'GET'] }, 'POST'), 'op.v1:POST /api/docks');

  const routeGetThenPost = makeWmsReleaseFixture('pre-wms', {
    'app/api/docks/route.ts': 'export async function GET() { return Response.json({}); }\nexport async function POST() { return Response.json({}); }',
  });
  const routePostThenGet = makeWmsReleaseFixture('pre-wms', {
    'app/api/docks/route.ts': 'export async function POST() { return Response.json({}); }\nexport async function GET() { return Response.json({}); }',
  });
  const t1 = makeBlobTree(routeGetThenPost);
  const t2 = makeBlobTree(routePostThenGet);
  const cat1 = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: t1.rawLsTree, readBlob: t1.readBlob });
  const cat2 = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: t2.rawLsTree, readBlob: t2.readBlob });
  assert.equal(cat1.aliases.count, 0);
  const docksOps1 = cat1.entries.filter(e => e.path === 'app/api/docks/route.ts').map(e => ({ id: e.id, op: e.operationId, method: e.method }));
  const docksOps2 = cat2.entries.filter(e => e.path === 'app/api/docks/route.ts').map(e => ({ id: e.id, op: e.operationId, method: e.method }));
  assert.deepEqual(docksOps1, [
    { id: 'api:GET /api/docks', op: 'op.v1:GET /api/docks', method: 'GET' },
    { id: 'api:POST /api/docks', op: 'op.v1:POST /api/docks', method: 'POST' },
  ]);
  assert.deepEqual(docksOps1, docksOps2);

  // Synthetic contract test for future renames allocating new ID without reuse.
  const retired = 'op.v1:GET /api/docks';
  const renamed = { kind: 'handler', pattern: '/api/v2/docks', method: 'GET', aliases: [retired] };
  assert.notEqual(operationId(renamed), retired);

  // 3. Full R1-R12, N1-N6, Blocker (2) action outgoing relations + real lines (3) + Servicios redirect.
  const mainFiles = makeWmsReleaseFixture('pre-wms', {
    'app/layout.tsx': '// hdr\n// hdr2\nimport "./globals.css";\nexport default function L({ children }: any) { return children; }',
    'app/globals.css': 'body { margin: 0; }',
    'app/demo/almacenes/page.tsx': 'import { useWmsData } from "@/lib/wms-client"; export default function D() { void useWmsData; return null; }',
    'app/dashboard/clientes/page.tsx': 'export default function C() { return null; }',
    'app/dashboard/servicios/page.tsx': 'import { permanentRedirect } from "next/navigation";\nexport default function S() {\n  permanentRedirect("/dashboard/clientes");\n}',
    'app/dashboard/tickets/[id]/page.tsx': 'export default function TD() { return null; }',
    'app/dashboard/tickets/page.tsx': [
      'import { ticketsPath } from "@/lib/user-tickets";',
      'import { TicketForms } from "./TicketForms";',
      'export default function TPage() { return <form action={ticketsPath}><TicketForms /></form>; }',
    ].join('\n'),
    'app/dashboard/tickets/TicketForms.tsx': [
      '// leading comment',
      'import { createTicket } from "./actions";',
      'export function TicketForms() { return <form action={createTicket.bind(null)} />; }',
    ].join('\n'),
    'app/dashboard/tickets/actions.ts': [
      '"use server";',
      '// padding line',
      'import { sendTicketEmail } from "@/lib/ticket-email";',
      'import { redirect } from "next/navigation";',
      'import { ticketsPath } from "@/lib/user-tickets";',
      'export async function createTicket(db: any) {',
      '  await db.from("user_tickets").insert({});',
      '  await sendTicketEmail();',
      '  redirect(`${ticketsPath}/123`);',
      '}',
      'export async function commentOnTicket(db: any) {',
      '  await db.from("user_ticket_activity").insert({});',
      '}',
    ].join('\n'),
    'lib/ticket-email.ts': 'export async function sendTicketEmail() {}',
    'lib/user-tickets.ts': 'export const ticketsPath = "/dashboard/tickets";',
    'app/dashboard/muelles/DocksWorkspace.tsx': [
      'import { dockMutation, multiHopWrapper } from "@/lib/dock-client";',
      'export function D() { void dockMutation("/api/docks", {}); void multiHopWrapper("/api/docks/dyn"); return null; }',
    ].join('\n'),
    'app/muelles/p/[token]/DockPortalClient.tsx': [
      'export function P({ token, methodVar }: any) {',
      '  const endpoint = `/api/dock-portal/${encodeURIComponent(token)}`;',
      '  void fetch(endpoint, { method: "POST" });',
      '  void fetch(`/api/docks/dyn`, { method: methodVar });',
      '  return null;',
      '}',
    ].join('\n'),
    'app/cmr/[cmr]/page.tsx': [
      'import { redirect } from "next/navigation";',
      'export default function C({ cmr }: any) { redirect(`/api/cmr/session/${cmr}`); }',
    ].join('\n'),
    'app/dashboard/epod-cmr/[cmr]/Workspace.tsx': [
      'export function W({ cmr }: any) {',
      '  const qrSrc = `/api/cmr/${cmr}/qr`;',
      '  return <img src={qrSrc} alt="qr" />;',
      '}',
    ].join('\n'),
    'app/dashboard/integraciones/telematica/View.tsx': 'export function TV() { return <code>GET /api/telematics/health</code>; }',
    'lib/telematics/providers.ts': [
      'export const P = [{ loginPath: "/api/session/Login" }];',
      'export async function ext() { return fetch("https://external.example/api/ping"); }',
      'export async function dyn(getUrl: () => string) { const u = getUrl(); return fetch(u); }',
    ].join('\n'),
    'lib/dock-client.ts': [
      'export async function dockMutation(url: string, body: unknown) { return fetch(url, { method: "POST", body: JSON.stringify(body) }); }',
      'export async function innerHelper(url: string) { return fetch(url, { method: "POST" }); }',
      'export async function multiHopWrapper(url: string) { return innerHelper(url); }',
    ].join('\n'),
    'lib/wms-client.ts': 'export async function load() { return fetch("/api/wms"); }',
    'app/api/docks/route.ts': 'export async function POST() { return Response.json({}); }',
    'app/api/docks/dyn/route.ts': 'export async function PATCH() { return Response.json({}); }',
    'app/api/dock-portal/[token]/route.ts': 'export async function POST() { return Response.json({}); }',
    'app/api/cmr/session/[cmr]/route.ts': 'export async function GET() { return Response.json({}); }',
    'app/api/cmr/[cmr]/qr/route.ts': 'export async function GET() { return Response.json({}); }',
    'app/api/cmr/route.ts': 'export async function POST() { return Response.json({ detailUrl: "/dashboard/epod-cmr/1", qrUrl: "/api/cmr/1/qr" }); }',
    'app/api/telematics/health/route.ts': 'export async function GET() { return Response.json({ ok: true }); }',
    'app/api/mobile/trips/current/route.ts': 'export async function POST() { return Response.json({}); }',
    'mobile-driver/TripApp.tsx': [
      'const API_URL = process.env.EXPO_PUBLIC_FORNEXA_API_URL ?? "https://example.test";',
      'export async function send() { return fetch(`${API_URL}/api/mobile/trips/current`, { method: "POST" }); }',
    ].join('\n'),
    'mobile-driver/App.tsx': 'export const A = 1;',
    'mobile-driver/RootApp.tsx': 'import "./App"; import "./TripApp"; export const R = 1;',
    'proxy.ts': [
      'const protectedApiPaths = ["/api/telematics/health"];',
      'const protectedApiPrefixes: string[] = [];',
      'export function proxy() { return protectedApiPaths.length + protectedApiPrefixes.length; }',
    ].join('\n'),
    'next.config.ts': 'const nextConfig = { async redirects() { return [{ source: "/", destination: "/login" }]; } }; export default nextConfig;',
    'app/login/page.tsx': 'export default function Login() { return null; }',
    'vercel.json': '{"git":{"deploymentEnabled":{}}}',
    'tests/wms-rollout.test.ts': [
      '// leading comment 1',
      '// leading comment 2',
      'import { readFileSync } from "node:fs";',
      'import { isWmsE2Enabled } from "../lib/wms-e2-rollout";',
      'void readFileSync("app/api/wms/route.ts", "utf8");',
      'void isWmsE2Enabled;',
    ].join('\n'),
  });

  const { treeMap, rawLsTree, readBlob } = makeBlobTree(mainFiles);
  const directEntries = catalogEntries(treeMap, readBlob);
  assert.ok(directEntries.some(e => e.kind === 'demo' && e.area === 'demo'));
  assert.ok(!directEntries.some(e => e.kind === 'page' && e.pattern.startsWith('/demo')));

  const catalog = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree, readBlob });
  assert.equal(catalog.formatVersion, CATALOG_FORMAT_VERSION);
  assert.equal(catalog.wms.schemaPhase, 'pre-wms');
  assert.equal(catalog.wms.phaseSource, 'release-evidence');
  assert.equal(catalog.wms.e2DefaultOff, true);
  assert.equal(catalog.summary.demo.total, 1);
  assert.equal(catalog.summary.mobile.total, 3);
  assert.equal(catalog.summary.action.files, 1);

  const byRelRule = rule => catalog.relations.filter(r => r.rule === rule);
  assert.ok(byRelRule('R2 fetch').some(r => r.status === 'mapped' && r.to === 'api:GET /api/wms'), 'R2 mapped GET /api/wms');
  assert.ok(byRelRule('R2 fetch').some(r => r.status === 'partial' && r.to === 'api:PATCH /api/docks/dyn'), 'R2 partial');
  assert.ok(byRelRule('R3 wrapper').some(r => r.status === 'mapped' && r.to === 'api:POST /api/docks'), 'R3 1-hop mapped');
  assert.ok(byRelRule('R3 wrapper').some(r => r.status === 'partial' && r.to === 'api:PATCH /api/docks/dyn'), 'R3 >1-hop partial');
  assert.ok(byRelRule('R4 const-endpoint').some(r => r.status === 'mapped' && r.to === 'api:POST /api/dock-portal/[token]'), 'R4 const');
  assert.ok(byRelRule('R5 api-base').some(r => r.status === 'mapped' && r.to === 'api:POST /api/mobile/trips/current'), 'R5 api-base');
  assert.ok(byRelRule('R6 server-action').some(r => r.status === 'mapped' && r.to === 'action:app/dashboard/tickets/actions.ts#createTicket'), 'R6 action');
  assert.ok(byRelRule('R10 nav').some(r => r.kind === 'nav' && r.to === 'api:GET /api/cmr/session/[cmr]'), 'R10 nav');
  assert.ok(byRelRule('R11 browser-get').some(r => r.kind === 'browser-get' && r.status === 'partial' && r.to === 'api:GET /api/cmr/[cmr]/qr'), 'R11 browser-get');
  assert.ok(byRelRule('R12 gate').some(r => r.kind === 'gate' && r.to === 'api:GET /api/telematics/health'), 'R12 proxy gate');
  assert.ok(byRelRule('R12 gate').some(r => r.kind === 'gate' && r.to === 'page:/login'), 'R12 next redirect gate');

  // Blocker (2): outgoing relations of server actions strictly scoped + include R1/R7/R10!
  const createId = 'action:app/dashboard/tickets/actions.ts#createTicket';
  const commentId = 'action:app/dashboard/tickets/actions.ts#commentOnTicket';
  const createOut = catalog.relations.filter(r => r.from === createId);
  const commentOut = catalog.relations.filter(r => r.from === commentId);
  assert.ok(createOut.some(r => r.rule === 'R1 import' && r.to === 'code:lib/ticket-email.ts' && r.evidence[0].line === 3));
  assert.ok(createOut.some(r => r.rule === 'R1 import' && r.to === 'code:lib/user-tickets.ts' && r.evidence[0].line === 5));
  assert.ok(createOut.some(r => r.rule === 'R7 data' && r.to === 'table:user_tickets'));
  assert.ok(createOut.some(r => r.rule === 'R10 nav' && r.to === 'page:/dashboard/tickets/[id]' && r.evidence[0].line === 9));
  assert.ok(!createOut.some(r => r.to === 'table:user_ticket_activity'), 'createTicket must not inherit commentOnTicket DB write');
  assert.ok(!commentOut.some(r => r.to === 'code:lib/ticket-email.ts'), 'commentOnTicket must not inherit unused email helper');
  assert.ok(commentOut.some(r => r.rule === 'R7 data' && r.to === 'table:user_ticket_activity'));

  // Blocker (3): real AST import lines (not hardcoded line 1!).
  const cssRel = catalog.relations.find(r => r.from === 'code:app/layout.tsx' && r.to === 'asset:app/globals.css');
  assert.equal(cssRel.evidence[0].line, 3);
  const formImportRel = catalog.relations.find(r => r.from === 'code:app/dashboard/tickets/TicketForms.tsx' && r.to === createId && r.rule === 'R1 import');
  assert.equal(formImportRel.evidence[0].line, 2);
  const testImportRel = catalog.relations.find(r => r.from === 'test:tests/wms-rollout.test.ts' && r.to === 'code:lib/wms-e2-rollout.ts' && r.rule === 'R8 test');
  assert.equal(testImportRel.evidence[0].line, 4);

  // Servicios -> Clientes permanentRedirect without inferred R7 data!
  const srvRels = catalog.relations.filter(r => r.from === 'page:/dashboard/servicios');
  assert.equal(srvRels.length, 1);
  assert.equal(srvRels[0].rule, 'R10 nav');
  assert.equal(srvRels[0].via, 'permanentRedirect');
  assert.equal(srvRels[0].to, 'page:/dashboard/clientes');
  assert.ok(!srvRels.some(r => r.rule === 'R7 data'));

  // Route AST guard exact ReturnStatement line (line 6, not ifLine + 1 = line 5!).
  const routeGate = catalog.wms.runtimeGates.find(g => g.kind === 'route');
  assert.deepEqual(routeGate.lines, [4, 6]);
  assert.equal(routeGate.verifiedOff, true);

  for (const negRule of ['N1', 'N2', 'N3', 'N4', 'N5', 'N6']) {
    assert.ok(catalog.negatives.sample.some(n => n.rule === negRule), `Expected negative ${negRule}`);
  }

  // 4. Blocker (4): Fail-closed WMS release phase checks (zero file-presence guessing, zero silencing!).
  const e2Files = makeWmsReleaseFixture('wms-e2');
  const tE2 = makeBlobTree(e2Files);
  const e2CatAuto = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: tE2.rawLsTree, readBlob: tE2.readBlob });
  assert.equal(e2CatAuto.wms.schemaPhase, 'wms-e2');
  assert.equal(e2CatAuto.wms.phaseSource, 'release-evidence');
  assert.equal(e2CatAuto.wms.e2DefaultOff, true);
  const dbGate = e2CatAuto.wms.runtimeGates.find(g => g.kind === 'database');
  assert.deepEqual(dbGate.lines, [7, 9]); // exact SQL insert..on conflict lines, not line - 1!
  assert.equal(dbGate.effectiveEnabled, false);

  const e2Explicit = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: tE2.rawLsTree, readBlob: tE2.readBlob, wmsPhase: 'wms-e2' });
  assert.equal(e2Explicit.wms.phaseSource, 'explicit-flag');

  // Crossed-phase explicit rejects cleanly.
  assert.throws(() => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: tE2.rawLsTree, readBlob: tE2.readBlob, wmsPhase: 'pre-wms' }), /Unexpected E2 migration in pre-wms|Crossed phase pre-wms/);
  assert.throws(() => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree, readBlob, wmsPhase: 'wms-e2' }), /wms_e2_replenishment_atomic/);

  // Ambiguous: E2 SQL present WITHOUT CI verifier -> fails closed instead of deducing wms-e2!
  const ambNoCi = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
    '.github/workflows/ci.yml': 'on:\n  push:\njobs:\n  t:\n    steps:\n      - run: node scripts/wms/verify-c3-postgres.mjs\n',
  }));
  assert.throws(() => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: ambNoCi.rawLsTree, readBlob: ambNoCi.readBlob }), /Ambiguous or unverified WMS release evidence/);

  // Ambiguous: E2 SQL present WITHOUT separation test citation -> fails closed!
  const ambNoSep = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
    'tests/supabase-deployment-separation.test.ts': 'void "20261017110000_wms_e1_core.sql"; void "20261019120000_wms_c3_server_load_controls.sql";',
  }));
  assert.throws(() => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: ambNoSep.rawLsTree, readBlob: ambNoSep.readBlob }), /Ambiguous or unverified WMS release evidence/);

  // 5. Blocker (5): E2 OFF negative regressions (AST env flip, missing route guard, SQL default/update flip).
  const badEnvTree = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
    'lib/wms-e2-rollout.ts': '// FORNEXA_WMS_E2_ENABLED === "true"\nexport function isWmsE2Enabled(): boolean { return process.env.FORNEXA_WMS_E2_ENABLED !== "false"; }\nexport function isWmsE2Action() { return true; }',
  }));
  const badEnvCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: badEnvTree.rawLsTree, readBlob: badEnvTree.readBlob });
  assert.equal(badEnvCat.wms.e2DefaultOff, false);
  assert.equal(badEnvCat.wms.runtimeGates.find(g => g.kind === 'env').verifiedOff, false);

  const badRouteTree = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
    'app/api/wms/route.ts': 'export async function POST() { return Response.json({ ok: true }); }',
  }));
  const badRouteCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: badRouteTree.rawLsTree, readBlob: badRouteTree.readBlob });
  assert.equal(badRouteCat.wms.e2DefaultOff, false);

  const badSqlLaterTree = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
    'supabase/migrations/20261209000000_flip_wms_e2.sql': "update private.wms_rollout_flags set enabled = true where flag_key = 'wms_e2_enabled';",
  }));
  const badSqlLaterCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: badSqlLaterTree.rawLsTree, readBlob: badSqlLaterTree.readBlob });
  assert.equal(badSqlLaterCat.wms.e2DefaultOff, false);
  assert.equal(badSqlLaterCat.wms.runtimeGates.find(g => g.kind === 'database').effectiveEnabled, true);
  assert.equal(badSqlLaterCat.wms.runtimeGates.find(g => g.kind === 'database').verifiedOff, false);

  // 5b. Fail-closed static E2 SQL rollout mutation checks (positives + negatives for prefix/ON CONFLICT/DO/ALTER).
  const checkWmsSql = (sqlText, extraFiles = {}) => {
    const tSql = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
      'supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql': sqlText,
      ...extraFiles,
    }));
    return buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: tSql.rawLsTree, readBlob: tSql.readBlob });
  };

  // Positive canonical ON CONFLICT DO UPDATE SET enabled = false + other_flag mutation ignored safely.
  const posUpsertOff = checkWmsSql([
    'create schema if not exists private;',
    'create table if not exists private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    'alter table private.wms_rollout_flags enable row level security;',
    "do $$ begin execute 'revoke all on table private.wms_rollout_flags from service_role'; end $$;",
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict (flag_key) do update set enabled = false;",
    "update private.wms_rollout_flags set enabled = true where flag_key = 'other_flag';",
    'create function public.fn_check() returns boolean language sql as $$ select f.enabled from private.wms_rollout_flags f where f.flag_key = \'wms_e2_enabled\'; $$;',
  ].join('\n'));
  assert.equal(posUpsertOff.wms.e2DefaultOff, true);
  assert.equal(posUpsertOff.wms.runtimeGates.find(g => g.kind === 'database').verifiedOff, true);

  // Negative 1: prefix INSERT matches ('wms_e2_enabled', false) BEFORE unrecognized ON CONFLICT ON CONSTRAINT -> MUST NOT assert OFF!
  const negOnConflictConstraint = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict on constraint wms_rollout_flags_pkey do update set enabled = true;",
  ].join('\n'));
  assert.equal(negOnConflictConstraint.wms.e2DefaultOff, false);
  assert.equal(negOnConflictConstraint.wms.runtimeGates.find(g => g.kind === 'database').verifiedOff, false);
  assert.equal(negOnConflictConstraint.wms.runtimeGates.find(g => g.kind === 'database').effectiveEnabled, null);
  assert.ok(negOnConflictConstraint.wms.e2OffIssues.some(msg => msg.includes('unrecognized INSERT/ON CONFLICT')));

  // Negative 2: ON CONFLICT DO UPDATE with non-literal expression (not even literal "true") -> MUST fail closed!
  const negOnConflictExpr = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict (flag_key) do update set enabled = excluded.enabled;",
  ].join('\n'));
  assert.equal(negOnConflictExpr.wms.e2DefaultOff, false);
  assert.equal(negOnConflictExpr.wms.runtimeGates.find(g => g.kind === 'database').effectiveEnabled, null);

  // Negative 3: later unrecognized ON CONFLICT after clean initial INSERT must ALSO invalidate OFF!
  const negLaterBadInsert = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict (flag_key) do nothing;",
  ].join('\n'), {
    'supabase/migrations/20261209010000_late_upsert.sql':
      "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict (flag_key) do update set updated_at = now(), enabled = coalesce(excluded.enabled, true);",
  });
  assert.equal(negLaterBadInsert.wms.e2DefaultOff, false);
  assert.equal(negLaterBadInsert.wms.runtimeGates.find(g => g.kind === 'database').verifiedOff, false);
  assert.equal(negLaterBadInsert.wms.runtimeGates.find(g => g.kind === 'database').effectiveEnabled, null);

  // Negative 4: multi-row VALUES, DO execute DML, ALTER DROP DEFAULT, and INSERT starting with true.
  const negMultiRow = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false), ('wms_e2_enabled', true);",
  ].join('\n'));
  assert.equal(negMultiRow.wms.e2DefaultOff, false);

  const negDoDml = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict (flag_key) do nothing;",
    "do $$ begin execute 'update private.wms_rollout_flags set enabled = true'; end $$;",
  ].join('\n'));
  assert.equal(negDoDml.wms.e2DefaultOff, false);

  const negDropDefault = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', false) on conflict (flag_key) do nothing;",
    'alter table private.wms_rollout_flags alter column enabled drop default;',
  ].join('\n'));
  assert.equal(negDropDefault.wms.e2DefaultOff, false);
  assert.equal(negDropDefault.wms.runtimeGates.find(g => g.kind === 'database').columnDefaultFalse, false);

  const negInsertTrueFirst = checkWmsSql([
    'create table private.wms_rollout_flags (flag_key text primary key, enabled boolean not null default false);',
    "insert into private.wms_rollout_flags (flag_key, enabled) values ('wms_e2_enabled', true) on conflict (flag_key) do update set enabled = false;",
  ].join('\n'));
  assert.equal(negInsertTrueFirst.wms.e2DefaultOff, false);

  // 6. Strict R9 Python verifier checks preserved (--postgres + closed psql preamble only).
  const pyNegCases = [
    ['help flag', 'on:\n  push:\njobs:\n  t:\n    steps:\n      - run: python3 scripts/wms/verify-c3-apply-workflow.py --help\n'],
    ['missing --postgres', 'on:\n  push:\njobs:\n  t:\n    steps:\n      - run: python3 scripts/wms/verify-c3-apply-workflow.py\n'],
    ['non-direct chain', 'on:\n  push:\njobs:\n  t:\n    steps:\n      - run: echo ok && python3 scripts/wms/verify-c3-apply-workflow.py --postgres\n'],
    ['ambiguous precondition', 'on:\n  push:\njobs:\n  t:\n    steps:\n      - run: |\n          if ! command -v pg_isready; then\n            echo custom\n          fi\n          python3 scripts/wms/verify-c3-apply-workflow.py --postgres\n'],
  ];
  const checkPyNegativeCi = (yaml) => {
    const wrapped = makeBlobTree(makeWmsReleaseFixture('pre-wms', {
      '.github/workflows/ci.yml': `${yaml}      - run: node scripts/wms/verify-c3-postgres.mjs\n`,
    }));
    const res = buildCatalogFromTree({
      sha: shaA,
      treeSha,
      rawLsTree: wrapped.rawLsTree,
      readBlob: wrapped.readBlob,
      wmsPhase: 'pre-wms',
    });
    return res.relations.filter(r => r.rule === 'R9 ci' && r.to === 'script:scripts/wms/verify-c3-apply-workflow.py');
  };
  for (const [label, yaml] of pyNegCases) {
    assert.equal(checkPyNegativeCi(yaml).length, 0, `Python R9 negative must NOT accredit (${label})`);
  }
  const pyPos = catalog.relations.filter(r => r.rule === 'R9 ci' && r.to === 'script:scripts/wms/verify-c3-apply-workflow.py');
  assert.equal(pyPos.length, 1);
  assert.equal(pyPos[0].evidence[0].line, 10);

  // 7. Cache filename includes stable analyzer rulesDigest, invalidates legacy/old-rule entries, and preserves full/incremental parity across different inputs.
  const digestA = computeAnalyzerRulesDigest();
  const digestB = computeAnalyzerRulesDigest();
  const digestAlt = computeAnalyzerRulesDigest({ extraSalt: 'rules-v9-test' });
  assert.equal(digestA, digestB);
  assert.match(digestA, /^[a-f0-9]{16}$/);
  assert.notEqual(digestA, digestAlt);

  const tmpCache = mkdtempSync(join(tmpdir(), 'ace-v8-cache-test-'));
  try {
    // 7a. Seed legacy filename (ace-v8_<blob>_<pathHash>.json) AND different rulesDigest filename (digestAlt) with poisoned facts -> MUST be ignored!
    const routeEntry = catalog.entries.find(e => e.path === 'lib/wms-e2-rollout.ts');
    assert.ok(routeEntry);
    const eligibleTs = [...tE2.treeMap.values()]
      .filter(f => /\.(ts|tsx|js|mjs)$/.test(f.path))
      .map(f => f.path)
      .sort();
    const tsDigest = createHash('sha256').update(eligibleTs.join('\n')).digest('hex').slice(0, 16);
    const pathHash = createHash('sha256').update(`lib/wms-e2-rollout.ts\0${tsDigest}`).digest('hex').slice(0, 16);

    const legacyCacheFile = join(tmpCache, `${TOOL_VERSION}_${routeEntry.blob}_${pathHash}.json`);
    const poisonedFacts = { kind: 'ts', path: 'lib/wms-e2-rollout.ts', exports: [], handlersExported: [], wmsGates: [] };
    writeFileSync(legacyCacheFile, JSON.stringify({ version: TOOL_VERSION, path: 'lib/wms-e2-rollout.ts', blob: routeEntry.blob, tsPathsDigest: tsDigest, facts: poisonedFacts }), 'utf8');

    const staleCtrl = createBlobCacheAnalyzer({ cacheDir: tmpCache, rulesDigest: digestAlt });
    staleCtrl.analyzeBlob('lib/wms-e2-rollout.ts', routeEntry.blob, tsDigest, () => poisonedFacts);

    const curCtrl = createBlobCacheAnalyzer({ cacheDir: tmpCache, rulesDigest: digestA });
    const e2WithCurCache = buildCatalogFromTree({
      sha: shaA,
      treeSha,
      rawLsTree: tE2.rawLsTree,
      readBlob: tE2.readBlob,
      analyzeBlob: curCtrl.analyzeBlob,
    });
    assert.deepEqual(e2WithCurCache, e2CatAuto);
    assert.equal(e2WithCurCache.wms.e2DefaultOff, true);
    assert.equal(curCtrl.getStats().cacheHits, 0);
    assert.ok(curCtrl.getStats().cacheMisses > 0);
    const writtenFiles = readdirSync(tmpCache);
    assert.ok(writtenFiles.includes(`${TOOL_VERSION}_${digestA}_${routeEntry.blob}_${pathHash}.json`));
    assert.ok(writtenFiles.includes(`${TOOL_VERSION}_${digestAlt}_${routeEntry.blob}_${pathHash}.json`));

    // Warm run with same digestA hits cache; switching to another rulesDigest misses completely.
    const warmCtrl = createBlobCacheAnalyzer({ cacheDir: tmpCache, rulesDigest: digestA });
    const e2Warm = buildCatalogFromTree({
      sha: shaA,
      treeSha,
      rawLsTree: tE2.rawLsTree,
      readBlob: tE2.readBlob,
      analyzeBlob: warmCtrl.analyzeBlob,
    });
    assert.deepEqual(e2Warm, e2CatAuto);
    assert.equal(warmCtrl.getStats().cacheHits, curCtrl.getStats().cacheMisses);
    assert.equal(warmCtrl.getStats().cacheMisses, 0);

    const digestNext = computeAnalyzerRulesDigest({ extraSalt: 'rules-v8-next' });
    const newRulesCtrl = createBlobCacheAnalyzer({ cacheDir: tmpCache, rulesDigest: digestNext });
    buildCatalogFromTree({
      sha: shaA,
      treeSha,
      rawLsTree: tE2.rawLsTree,
      readBlob: tE2.readBlob,
      analyzeBlob: newRulesCtrl.analyzeBlob,
    });
    assert.equal(newRulesCtrl.getStats().cacheHits, 0);
    assert.equal(newRulesCtrl.getStats().cacheMisses, curCtrl.getStats().cacheMisses);

    // 7b. End-to-end buildGitCatalog full vs incremental parity across two different commit transitions in temp git repo.
    const tmpRepo = join(tmpCache, 'git-repo');
    const tmpGitCache = join(tmpCache, 'git-cache');
    mkdirSync(tmpRepo, { recursive: true });
    const g = args => execFileSync('git', ['-C', tmpRepo, '-c', 'user.name=Test', '-c', 'user.email=test@local', ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    }).trim();
    g(['init', '-q']);
    const baseFixtures = makeWmsReleaseFixture('wms-e2', {
      'app/dashboard/servicios/page.tsx': 'export default function S() { return null; }\n',
      'app/dashboard/clientes/page.tsx': 'export default function C() { return null; }\n',
    });
    for (const [relPath, body] of Object.entries(baseFixtures)) {
      const fullPath = join(tmpRepo, relPath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, body, 'utf8');
    }
    g(['add', '.']);
    g(['commit', '--no-verify', '-m', 'base wms-e2']);
    const c1 = g(['rev-parse', 'HEAD']);

    // Commit 2: modify one existing file blob (same tsPathsSet -> unchanged blobs must hit cache).
    writeFileSync(
      join(tmpRepo, 'app/dashboard/servicios/page.tsx'),
      'import { permanentRedirect } from "next/navigation";\nexport default function S() { permanentRedirect("/dashboard/clientes"); return null; }\n',
      'utf8',
    );
    g(['add', 'app/dashboard/servicios/page.tsx']);
    g(['commit', '--no-verify', '-m', 'modify existing blob']);
    const c2 = g(['rev-parse', 'HEAD']);

    // Commit 3: add a new TS test + page (different path set -> tsPathsDigest changes cleanly, parity still holds).
    mkdirSync(join(tmpRepo, 'app/dashboard/almacenes/extra'), { recursive: true });
    writeFileSync(join(tmpRepo, 'app/dashboard/almacenes/extra/page.tsx'), 'export default function ExtraWms() { return null; }\n', 'utf8');
    writeFileSync(join(tmpRepo, 'tests/wms-extra.test.ts'), 'import "../../lib/wms-e2-rollout";\n', 'utf8');
    g(['add', '.']);
    g(['commit', '--no-verify', '-m', 'add new files']);
    const c3 = g(['rev-parse', 'HEAD']);

    const stripCache = cat => {
      const copy = { ...cat };
      delete copy.cache;
      return copy;
    };

    buildGitCatalog({ sha: c1, cacheDir: tmpGitCache, repoDir: tmpRepo });
    const fullC2 = buildGitCatalog({ sha: c2, repoDir: tmpRepo });
    const incC2 = buildGitCatalog({ sha: c2, baseSha: c1, cacheDir: tmpGitCache, repoDir: tmpRepo });
    assert.deepEqual(stripCache(fullC2), stripCache(incC2));
    assert.equal(incC2.cache.changedDiffFiles, 1);
    assert.ok(incC2.cache.cacheHits > 0);
    assert.ok(incC2.cache.reusedUnchangedFromBase > 0);
    assert.equal(incC2.cache.cacheMisses, 1);

    const fullC3 = buildGitCatalog({ sha: c3, repoDir: tmpRepo });
    const incC3 = buildGitCatalog({ sha: c3, baseSha: c2, cacheDir: tmpGitCache, repoDir: tmpRepo });
    assert.deepEqual(stripCache(fullC3), stripCache(incC3));
    assert.equal(incC3.cache.changedDiffFiles, 2);
  } finally {
    rmSync(tmpCache, { recursive: true, force: true });
  }

  console.log('context-catalog self-test: PASS');
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    selfTest();
    return;
  }
  let baseSha = null;
  let cacheDir = null;
  let wmsPhase = null;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') { baseSha = args[++i] ?? null; continue; }
    if (args[i] === '--cache-dir') { cacheDir = args[++i] ?? null; continue; }
    if (args[i] === '--wms-phase') { wmsPhase = args[++i] ?? null; continue; }
    if (!args[i].startsWith('-')) positional.push(args[i]);
  }
  const sha = positional[0];
  if (!sha) {
    throw new Error('Usage: node tools/ace/context-catalog.mjs <sha40> [--base <sha40> --cache-dir <dir>] [--wms-phase pre-wms|wms-e2]');
  }
  const result = buildGitCatalog({ sha, baseSha, cacheDir, wmsPhase });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
