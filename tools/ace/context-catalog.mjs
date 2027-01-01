// ACE v8: CLI builder for deterministic per-SHA catalog and incremental blob cache.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseGitTree } from './context-profiles.mjs';
import { requireRootAliasProvenance, aliasCacheDigest, ALIAS_FIXTURE_CONFIG, selfTestAliasProvenance } from './context-alias-provenance.mjs';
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
  './context-alias-provenance.mjs',
  './context-qr-probe.mjs',
  './context-pwa-probe.mjs',
  './context-storage-helper-probe.mjs',
  './context-sql-lineage-probe.mjs',
  './context-rpc-sql-witness.mjs',
  './context-rpc-transition.mjs',
  './context-sql-check-history.mjs',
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

export function buildGitCatalog({ sha, baseSha = null, cacheDir = null, wmsPhase = null, wmsMode = 'strict', repoDir = process.cwd(), rulesDigest = null }) {
  if (wmsMode !== 'strict' && wmsMode !== 'diagnostic') {
    throw new Error(`Invalid WMS mode (expected strict or diagnostic): ${String(wmsMode)}`);
  }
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

  // Verify immutable root config before any graph, storage, SQL or cached facts.
  const aliasProvenance = requireRootAliasProvenance(parseGitTree(rawLsTree), readBlob);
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
      rulesDigest: aliasCacheDigest(rulesDigest || computeAnalyzerRulesDigest(), aliasProvenance),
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
      wmsMode,
    });
    return {
      ...catalog,
      aliasProvenance,
      cache: cacheCtrl.getStats(),
    };
  }

  return { ...buildCatalogFromTree({ sha, treeSha, rawLsTree, readBlob, wmsPhase, wmsMode }), aliasProvenance };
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
  selfTestAliasProvenance();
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
      'export async function innerHelper(url: string) { return fetch(url, { method: "PATCH" }); }',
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
  assert.ok(byRelRule('R11 browser-get').some(r => r.kind === 'browser-get' && r.status === 'mapped' && r.to === 'api:GET /api/cmr/[cmr]/qr'), 'R11 browser-get');
  const observed=catalog.httpCallsiteLedger.observations;
  assert.ok(observed.some(r=>r.kind==='wrapper-fetch-variant'&&r.status==='mapped'&&r.targetIds.includes('api:POST /api/docks')&&r.wrapperEvidence?.blob?.length===40));
  assert.ok(observed.some(r=>r.kind==='wrapper-fetch-variant'&&r.status==='partial'&&r.targetIds.includes('api:PATCH /api/docks/dyn')&&r.hops>1));
  assert.ok(observed.some(r=>r.kind==='browser-get-variant'&&r.status==='mapped'&&r.targetIds.includes('api:GET /api/cmr/[cmr]/qr')));
  assert.equal(catalog.httpCallsiteLedger.coverageComplete,false);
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
      'tsconfig.json': ALIAS_FIXTURE_CONFIG,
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
    assert.equal(fullC3.aliasProvenance.status, 'confirmed-static-root-alias');
    // Same TS paths, root alias config-only change invalidates every cache entry.
    writeFileSync(join(tmpRepo, 'tsconfig.json'), ALIAS_FIXTURE_CONFIG + '\n');
    g(['add', 'tsconfig.json']); g(['commit', '--no-verify', '-m', 'config-only whitespace']);
    const cAlias = g(['rev-parse', 'HEAD']);
    const aliasChanged=buildGitCatalog({sha:cAlias,baseSha:c3,cacheDir:tmpGitCache,repoDir:tmpRepo});
    assert.equal(aliasChanged.cache.cacheHits,0);
    assert.notEqual(aliasChanged.aliasProvenance.blob,fullC3.aliasProvenance.blob);
    assert.deepEqual(aliasChanged.relations,fullC3.relations);
    writeFileSync(join(tmpRepo, 'tsconfig.json'), ALIAS_FIXTURE_CONFIG.replace('./*','./src/*'));
    g(['add', 'tsconfig.json']); g(['commit', '--no-verify', '-m', 'unsupported remap']);
    assert.throws(()=>buildGitCatalog({sha:g(['rev-parse','HEAD']),cacheDir:tmpGitCache,repoDir:tmpRepo}),/ACE root alias provenance unavailable: unsupported-alias/);
    g(['reset','--hard',c3]);

    // 8. Positive coverage assertions across non-WMS domains: screens (pages), HTTP API methods, and mobile clients.
    assert.ok(catalog.entries.some(e => e.id === 'page:/dashboard/tickets' && e.module === 'tickets' && e.status === 'mapped'));
    assert.ok(catalog.entries.some(e => e.id === 'page:/dashboard/clientes' && e.module === 'customers' && e.operationId === 'op.v1:page:/dashboard/clientes'));
    assert.ok(catalog.entries.some(e => e.id === 'page:/cmr/[cmr]' && e.module === 'tms' && e.status === 'mapped'));
    assert.ok(catalog.entries.some(e => e.id === 'api:POST /api/docks' && e.status === 'mapped' && e.operationId === 'op.v1:POST /api/docks'));
    assert.ok(catalog.entries.some(e => e.id === 'api:GET /api/cmr/session/[cmr]' && e.status === 'mapped'));
    assert.ok(catalog.entries.some(e => e.id === 'api:PATCH /api/docks/dyn' && e.status === 'partial'));
    assert.ok(catalog.entries.some(e => e.id === 'mobile:mobile-driver/App.tsx' && e.module === 'mobile' && e.status === 'mapped'));
    assert.ok(catalog.entries.some(e => e.id === 'mobile:mobile-driver/TripApp.tsx' && e.module === 'mobile' && e.status === 'mapped'));
    assert.ok(catalog.relations.some(r => r.from === 'mobile:mobile-driver/TripApp.tsx' && r.to === 'api:POST /api/mobile/trips/current' && r.rule === 'R5 api-base'));
    assert.ok(catalog.relations.some(r => r.from === 'mobile:mobile-driver/RootApp.tsx' && r.to === 'mobile:mobile-driver/App.tsx' && r.rule === 'R1 import'));

    // 9. Synthetic duplicate migration version regression (e.g. 20260812_fornexa_operational_core.sql + 20260812_local_storage_import.sql).
    // Strict mode MUST fail closed; explicit wrong --wms-phase MUST still fail closed; diagnostic mode returns general inventory with unverified WMS & never infers E2 OFF!
    const dupFixtures = makeWmsReleaseFixture('wms-e2', {
      'supabase/migrations/20260812_local_storage_import.sql': 'create table if not exists public.local_import_batches (id uuid primary key);',
      'app/dashboard/servicios/page.tsx': 'import { permanentRedirect } from "next/navigation";\nexport default function S() { permanentRedirect("/dashboard/clientes"); return null; }\n',
      'app/dashboard/clientes/page.tsx': 'export function Clients() { void fetch("/api/customers"); void fetch("/api/customers", { method: "PATCH" }); return null; }\n',
      'app/dashboard/viajes/[id]/page.tsx': 'import Link from "next/link";\nexport default function V() { return <Link href="/cmr/123">cmr</Link>; }\n',
      'app/cmr/[cmr]/page.tsx': 'export default function Cmr() { return null; }\n',
      'app/api/customers/route.ts': 'export async function GET() { return Response.json([]); }\nexport async function PATCH() { return Response.json({}); }\n',
      'app/api/customs/health/route.ts': 'export async function GET() { return Response.json({ ok: true }); }\n',
      'mobile-driver/TripApp.tsx': 'const API_URL = process.env.EXPO_PUBLIC_API_URL || "";\nexport async function sendTrip() { return fetch(`${API_URL}/api/mobile/trips/current`, { method: "POST" }); }\n',
      'app/api/mobile/trips/current/route.ts': 'export async function POST() { return Response.json({}); }\n',
      'lib/oversized-fixture.ts': '// ' + 'x'.repeat(600 * 1024) + '\n',
    });
    const dupTree = makeBlobTree(dupFixtures);

    assert.throws(
      () => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: dupTree.rawLsTree, readBlob: dupTree.readBlob }),
      /Unverified active migration filename: supabase\/migrations\/20260812_local_storage_import\.sql/,
    );
    assert.throws(
      () => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: dupTree.rawLsTree, readBlob: dupTree.readBlob, wmsPhase: 'wms-e2', wmsMode: 'diagnostic' }),
      /Unverified active migration filename: supabase\/migrations\/20260812_local_storage_import\.sql/,
    );
    assert.throws(
      () => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: tE2.rawLsTree, readBlob: tE2.readBlob, wmsPhase: 'pre-wms', wmsMode: 'diagnostic' }),
      /Unexpected E2 migration in pre-wms/,
    );

    const dup14Tree = makeBlobTree(makeWmsReleaseFixture('wms-e2', {
      'supabase/migrations/20261017110000_wms_collision.sql': 'select 1;',
    }));
    assert.throws(
      () => buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: dup14Tree.rawLsTree, readBlob: dup14Tree.readBlob }),
      /Duplicate active migration version: 20261017110000/,
    );
    const dup14Diag = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: dup14Tree.rawLsTree, readBlob: dup14Tree.readBlob, wmsMode: 'diagnostic' });
    assert.equal(dup14Diag.wms.verificationStatus, 'unverified');
    assert.equal(dup14Diag.wms.e2DefaultOff, null);
    assert.match(dup14Diag.wms.unverifiedReason, /Duplicate active migration version: 20261017110000/);

    const dupDiag = buildCatalogFromTree({
      sha: shaA,
      treeSha,
      rawLsTree: dupTree.rawLsTree,
      readBlob: dupTree.readBlob,
      wmsMode: 'diagnostic',
    });
    assert.equal(dupDiag.wms.verificationStatus, 'unverified');
    assert.equal(dupDiag.wms.wmsMode, 'diagnostic');
    assert.equal(dupDiag.wms.schemaPhase, 'unverified');
    assert.equal(dupDiag.wms.phaseSource, 'unverified');
    assert.equal(dupDiag.wms.profile, 'wms:unverified');
    assert.equal(dupDiag.wms.e2DefaultOff, null);
    assert.equal(dupDiag.wms.e2DefaultOffVerified, false);
    assert.deepEqual(dupDiag.wms.runtimeGates, []);
    assert.match(dupDiag.wms.unverifiedReason, /Duplicate active migration version: 20260812/);
    assert.ok(dupDiag.warnings.some(w => w.reason === 'wms-verification-unverified' && w.detail.includes('20260812')));

    // Coverage distinguishes not-analyzed, unresolved, and verified, and never claims complete coverage.
    assert.equal(dupDiag.coverage.complete, false);
    assert.equal(dupDiag.coverage.status, 'incomplete-diagnostic');
    assert.equal(dupDiag.coverage.notAnalyzed.count, 1);
    assert.deepEqual(dupDiag.coverage.notAnalyzed.paths, ['lib/oversized-fixture.ts']);
    assert.ok(dupDiag.coverage.unresolved.count >= 1);
    assert.equal(dupDiag.coverage.verified.wms, false);
    assert.equal(dupDiag.coverage.verified.e2DefaultOff, null);

    // General inventory & useful non-WMS relations stay intact!
    assert.ok(dupDiag.entries.some(e => e.id === 'page:/dashboard/clientes'));
    assert.ok(dupDiag.entries.some(e => e.id === 'api:GET /api/customers' && e.operationId === 'op.v1:GET /api/customers'));
    assert.ok(dupDiag.entries.some(e => e.id === 'api:PATCH /api/customers' && e.operationId === 'op.v1:PATCH /api/customers'));
    assert.ok(dupDiag.entries.some(e => e.id === 'api:GET /api/customs/health' && e.status === 'unresolved'));
    assert.ok(dupDiag.relations.some(r => r.from === 'page:/dashboard/servicios' && r.to === 'page:/dashboard/clientes' && r.via === 'permanentRedirect'));
    assert.ok(dupDiag.relations.some(r => r.from === 'mobile:mobile-driver/TripApp.tsx' && r.to === 'api:POST /api/mobile/trips/current' && r.rule === 'R5 api-base'));

    // Also test full vs incremental git catalog parity in diagnostic mode on duplicate-version commit.
    for (const [relPath, body] of Object.entries(dupFixtures)) {
      if (relPath === 'lib/oversized-fixture.ts') continue;
      const fullPath = join(tmpRepo, relPath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, body, 'utf8');
    }
    writeFileSync(join(tmpRepo, 'supabase/migrations/20260812_local_storage_import.sql'), dupFixtures['supabase/migrations/20260812_local_storage_import.sql'], 'utf8');
    g(['add', '.']);
    g(['commit', '--no-verify', '-m', 'add duplicate 20260812 migration']);
    const cDup = g(['rev-parse', 'HEAD']);
    assert.throws(
      () => buildGitCatalog({ sha: cDup, repoDir: tmpRepo }),
      /Unverified active migration filename: supabase\/migrations\/20260812_local_storage_import\.sql/,
    );
    const fullDupGit = buildGitCatalog({ sha: cDup, wmsMode: 'diagnostic', repoDir: tmpRepo });
    const incDupGit = buildGitCatalog({ sha: cDup, baseSha: c3, wmsMode: 'diagnostic', cacheDir: tmpGitCache, repoDir: tmpRepo });
    assert.deepEqual(stripCache(fullDupGit), stripCache(incDupGit));
    assert.equal(fullDupGit.wms.verificationStatus, 'unverified');
    assert.equal(fullDupGit.wms.e2DefaultOff, null);
  } finally {
    rmSync(tmpCache, { recursive: true, force: true });
  }

  // 10. ACE-V8-RELACIONES-1200: form POST, recovery email link (R13), regulatory QR URL (R13),
  // conditional HTTP methods & R3 wrappers, 5-way callerClassification + doc-only N1 negatives,
  // and strict isolation against sibling-method or unused-string false positives.
  const relFixtures = makeWmsReleaseFixture('wms-e2', {
    'app/auth/confirm/route.ts': [
      'export async function GET() { return Response.json({}); }',
      'export async function POST() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/auth/dyn/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/auth/verify/page.tsx': [
      'export default function VerifyPage({ dynMethod }: { dynMethod: string }) {',
      '  return (',
      '    <div>',
      '      <form action="/auth/confirm" method="post"><button type="submit">OK</button></form>',
      '      <form action="/auth/confirm"><button type="submit">GetNav</button></form>',
      '      <form action="https://evil.example/steal" method="post"><button type="submit">Ext</button></form>',
      '      <form action="/auth/dyn" method={dynMethod}><button type="submit">Dyn</button></form>',
      '    </div>',
      '  );',
      '}',
    ].join('\n') + '\n',
    'lib/email-service.ts': [
      'export function escapeEmailHtml(value: string) {',
      '  return value.replace(/&/g, "&amp;");',
      '}',
      'export async function sendEmail(input: { html: string; subject?: string; tags?: unknown[] }) {',
      '  return fetch("https://api.resend.com/emails", {',
      '    method: "POST",',
      '    body: JSON.stringify({',
      '      subject: input.subject,',
      '      html: input.html,',
      '      ...(input.tags?.length ? { tags: input.tags } : {}),',
      '    }),',
      '  });',
      '}',
    ].join('\n') + '\n',
    'app/api/auth/recovery/route.ts': [
      'import { escapeEmailHtml, sendEmail } from "@/lib/email-service";',
      'export async function POST() {',
      '  const confirmationUrl = new URL("/auth/confirm", "https://app.example");',
      '  confirmationUrl.searchParams.set("type", "recovery");',
      '  const safeHref = escapeEmailHtml(confirmationUrl.toString());',
      '  await sendEmail({ html: `<a href="${safeHref}">Confirmar</a>` });',
      '  return Response.json({ ok: true });',
      '}',
    ].join('\n') + '\n',
    'app/api/never-sent/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/auth/unused-url/route.ts': [
      'export async function POST() {',
      '  const unused = new URL("/api/never-sent", "https://app.example");',
      '  return Response.json({ ok: Boolean(unused) });',
      '}',
    ].join('\n') + '\n',
    'app/regulatory/d/[token]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'lib/regulatory-documents.ts': [
      'export function buildRegulatoryDownloadUrl(origin: string, token: string) {',
      '  return `${origin}/regulatory/d/${token}`;',
      '}',
    ].join('\n') + '\n',
    'lib/deca-pdf.ts': [
      'import * as QRCode from "qrcode";',
      'export function validateDeCANativePdfInput(input: { publicUrl: string }) {',
      '  return input.publicUrl ? [] : ["missing"];',
      '}',
      'function addQr(commands: string[], publicUrl: string) {',
      '  void commands;',
      '  return QRCode.create(publicUrl, { errorCorrectionLevel: "M" });',
      '}',
      'export function generateDeCANativePdf(input: { publicUrl: string; note?: string }) {',
      '  const cmds: string[] = [];',
      '  addQr(cmds, input.publicUrl);',
      '  return cmds;',
      '}',
    ].join('\n') + '\n',
    'app/api/regulatory/artifacts/[artifact]/access/route.ts': [
      'import QRCode from "qrcode";',
      'import { buildRegulatoryDownloadUrl } from "@/lib/regulatory-documents";',
      'export async function POST() {',
      '  const qrUrl = buildRegulatoryDownloadUrl("https://app.example", "tok-1");',
      '  const svg = await QRCode.toString(qrUrl);',
      '  return Response.json({ svg });',
      '}',
    ].join('\n') + '\n',
    'app/api/regulatory/cmr/[cmr]/native/route.ts': [
      'import { buildRegulatoryDownloadUrl } from "@/lib/regulatory-documents";',
      'import { generateDeCANativePdf } from "@/lib/deca-pdf";',
      'export async function GET() {',
      '  const publicUrl = buildRegulatoryDownloadUrl("https://app.example", "tok-2");',
      '  generateDeCANativePdf({ publicUrl });',
      '  return Response.json({ ok: true });',
      '}',
    ].join('\n') + '\n',
    'app/api/regulatory/plain-only/route.ts': [
      'import QRCode from "qrcode";',
      'export async function POST(dynPayload: string) {',
      '  const plainLabel = "/regulatory/d/[token]";',
      '  await QRCode.toString(dynPayload);',
      '  return Response.json({ plainLabel });',
      '}',
    ].join('\n') + '\n',
    'lib/entity-client.ts': [
      'export async function entityMutation(url: string, opts: { isNew?: boolean }) {',
      '  return fetch(url, { method: opts.isNew ? "POST" : "PUT" });',
      '}',
    ].join('\n') + '\n',
    'app/api/products/route.ts': [
      'export async function POST() { return Response.json({}); }',
      'export async function PUT() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/api/customers/route.ts': [
      'export async function POST() { return Response.json({}); }',
      'export async function PATCH() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/api/entity-wrap/route.ts': [
      'export async function POST() { return Response.json({}); }',
      'export async function PUT() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/api/hybrid/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/orders/route.ts': [
      'export async function GET() { return Response.json([]); }',
      'export async function POST() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/dashboard/entities/page.tsx': [
      '"use client";',
      'import { entityMutation } from "@/lib/entity-client";',
      'export default function EntitiesPage({ isNew, cond, dynMethod }: { isNew: boolean; cond: boolean; dynMethod: string }) {',
      '  void fetch("/api/products", { method: isNew ? "POST" : "PUT" });',
      '  const saveMethod = cond ? "PATCH" : "POST";',
      '  void fetch("/api/customers", { method: saveMethod });',
      '  void entityMutation("/api/entity-wrap", { isNew });',
      '  void fetch("/api/hybrid", { method: cond ? "POST" : dynMethod });',
      '  void fetch("/api/orders", { method: "POST" });',
      '  return null;',
      '}',
    ].join('\n') + '\n',
    'app/api/customs/health/route.ts': 'export async function GET() { return Response.json({ ok: true }); }\n',
    'app/api/telematics/health/route.ts': 'export async function GET() { return Response.json({ ok: true }); }\n',
    'app/dashboard/telematics/page.tsx': [
      'export default function TelematicsPage() {',
      '  return <code>GET /api/telematics/health</code>;',
      '}',
    ].join('\n') + '\n',
    'docs/customs-integration.md': 'Salud del servicio: GET /api/customs/health\n',
    'docs/ai/ACE-V8.md': 'Ejemplo en docs internas: GET /api/orders\n',
    'docs/ai/CONTEXT-DIAGNOSTICS.md': 'Referencia en docs internas: GET /api/never-sent\n',
  });
  const relTree = makeBlobTree(relFixtures);
  const relCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: relTree.rawLsTree, readBlob: relTree.readBlob });

  // Form POST mapped vs GET/external form negatives vs dynamic form method partial
  const authPostEntry = relCat.entries.find(e => e.id === 'api:POST /auth/confirm');
  assert.equal(authPostEntry?.status, 'mapped');
  assert.equal(authPostEntry?.callerClassification, 'confirmed-internal');
  assert.ok(authPostEntry?.callerEvidence?.some(ev => ev.path === 'app/auth/verify/page.tsx' && ev.line === 4 && ev.via === 'form-post'));
  assert.ok(relCat.negatives.sample.some(n => n.rule === 'N5' && n.reason === 'form-get-navigation' && n.path === 'app/auth/verify/page.tsx' && n.line === 5));
  assert.ok(relCat.negatives.sample.some(n => n.rule === 'N2' && n.reason === 'external-form-action' && n.path === 'app/auth/verify/page.tsx' && n.line === 6));
  const authDynEntry = relCat.entries.find(e => e.id === 'api:POST /auth/dyn');
  assert.equal(authDynEntry?.status, 'partial');
  assert.equal(authDynEntry?.callerClassification, 'partial-link');

  // R13 email-link to GET /auth/confirm vs unused new URL negative
  const authGetEntry = relCat.entries.find(e => e.id === 'api:GET /auth/confirm');
  assert.equal(authGetEntry?.status, 'mapped');
  assert.equal(authGetEntry?.callerClassification, 'confirmed-external-contract');
  assert.ok(relCat.relations.some(r =>
    r.from === 'api:POST /api/auth/recovery' &&
    r.to === 'api:GET /auth/confirm' &&
    r.rule === 'R13 external-contract' &&
    r.via === 'email-link',
  ));
  assert.ok(authGetEntry?.callerEvidence?.some(ev => ev.path === 'app/api/auth/recovery/route.ts' && ev.line === 3 && ev.role === 'confirmed-external-contract'));
  assert.ok(authGetEntry?.callerEvidence?.some(ev => ev.path === 'lib/email-service.ts' && ev.line === 5 && ev.role === 'confirmed-external-contract'));
  const neverSentEntry = relCat.entries.find(e => e.id === 'api:GET /api/never-sent');
  assert.equal(neverSentEntry?.status, 'unresolved');
  assert.equal(neverSentEntry?.callerClassification, 'unknown');
  assert.equal(relCat.relations.filter(r => r.to === 'api:GET /api/never-sent' && r.rule === 'R13 external-contract').length, 0);

  // R13 qr-url to GET /regulatory/d/[token] (direct QRCode + builder AND imported QR PDF emitter + builder) vs plain string/dynamic payload negative
  const regEntry = relCat.entries.find(e => e.id === 'api:GET /regulatory/d/[token]');
  assert.equal(regEntry?.status, 'mapped');
  assert.equal(regEntry?.callerClassification, 'confirmed-external-contract');
  assert.ok(relCat.relations.some(r =>
    r.from === 'api:POST /api/regulatory/artifacts/[artifact]/access' &&
    r.to === 'api:GET /regulatory/d/[token]' &&
    r.rule === 'R13 external-contract' &&
    r.via === 'qr-url',
  ));
  assert.ok(relCat.relations.some(r =>
    r.from === 'api:GET /api/regulatory/cmr/[cmr]/native' &&
    r.to === 'api:GET /regulatory/d/[token]' &&
    r.rule === 'R13 external-contract' &&
    r.via === 'qr-url',
  ));
  assert.equal(
    relCat.relations.filter(r => r.from === 'api:POST /api/regulatory/plain-only' && r.rule === 'R13 external-contract').length,
    0,
  );

  // Conditional HTTP methods (direct ternary, const binding ternary, 1-hop R3 conditional wrapper) vs hybrid partial & sibling isolation
  for (const mappedId of [
    'api:POST /api/products',
    'api:PUT /api/products',
    'api:POST /api/customers',
    'api:PATCH /api/customers',
    'api:POST /api/entity-wrap',
    'api:PUT /api/entity-wrap',
    'api:POST /api/orders',
  ]) {
    const e = relCat.entries.find(x => x.id === mappedId);
    assert.equal(e?.status, 'mapped', `expected ${mappedId} mapped`);
    assert.equal(e?.callerClassification, 'confirmed-internal', `expected ${mappedId} confirmed-internal`);
  }
  const hybridEntry = relCat.entries.find(e => e.id === 'api:POST /api/hybrid');
  assert.equal(hybridEntry?.status, 'partial');
  assert.equal(hybridEntry?.callerClassification, 'partial-link');
  const siblingGetOrders = relCat.entries.find(e => e.id === 'api:GET /api/orders');
  assert.equal(siblingGetOrders?.status, 'unresolved');
  assert.equal(siblingGetOrders?.callerClassification, 'unknown');
  assert.equal(siblingGetOrders?.callerEvidence?.length, 0);

  // docs/*.md & N1 UI text remain unresolved with doc-only-mention (never docs/ai/* meta docs!)
  const customsHealth = relCat.entries.find(e => e.id === 'api:GET /api/customs/health');
  assert.equal(customsHealth?.status, 'unresolved');
  assert.equal(customsHealth?.callerClassification, 'doc-only-mention');
  assert.deepEqual(customsHealth?.callerEvidence, [
    {
      path: 'docs/customs-integration.md',
      line: 1,
      role: 'doc-only-mention',
      sample: 'Salud del servicio: GET /api/customs/health',
    },
  ]);
  const teleHealth = relCat.entries.find(e => e.id === 'api:GET /api/telematics/health');
  assert.equal(teleHealth?.status, 'unresolved');
  assert.equal(teleHealth?.callerClassification, 'doc-only-mention');
  assert.ok(teleHealth?.callerEvidence?.some(ev => ev.path === 'app/dashboard/telematics/page.tsx' && ev.line === 2));
  assert.ok(!relCat.negatives.sample.some(n => n.path?.startsWith('docs/ai/')));
  assert.equal(
    relCat.unresolved.find(u => u.id === 'api:GET /api/customs/health')?.callerClassification,
    'doc-only-mention',
  );
  assert.equal(relCat.summary.handler.byCallerClassification['doc-only-mention'], 2);
  assert.ok(relCat.summary.handler.byCallerClassification['confirmed-external-contract'] >= 2);
  assert.equal(relCat.summary.handler.byCallerClassification['partial-link'], 2);
  assert.ok(relCat.relations.some(r =>
    r.to === 'api:POST /api/customers' &&
    r.conditionalMethod === true,
  ));
  assert.ok(relCat.relations.some(r =>
    r.to === 'api:POST /api/entity-wrap' &&
    r.rule === 'R3 wrapper' &&
    r.conditionalMethod === true,
  ));

  // 11. ACE-V8-EVIDENCIA-1230: adversarial negatives and lexical/R13/HTTP soundness checks.
  // - Local symbols with the same name (sendEmail, QRCode, wrapper), stub email emitter without transport.
  // - Module importing qrcode with multiple exports: unrelated export & non-param QR export must not match.
  // - Lexical scope collisions, inner shadowing, let reassignments, and URL pathname mutations.
  // - URL passed only as Boolean / email subject / QR options.
  // - HTTP shorthand {method}, trailing spread overrides, dynamic/undefined method never fall back to GET.
  // - Unexported literal HTTP method emits diagnostic only (N6) with zero sibling link in R2, R3, and <form>.
  const advFixtures = makeWmsReleaseFixture('wms-e2', {
    'lib/email-service.ts': [
      'export async function sendEmail(input: { html: string; subject?: string }) {',
      '  return fetch("https://api.resend.com/emails", {',
      '    method: "POST",',
      '    body: JSON.stringify({ html: input.html, subject: input.subject }),',
      '  });',
      '}',
    ].join('\n') + '\n',
    'lib/email-stub.ts': [
      'export async function sendEmail(_input: { html: string }) { return { ok: true }; }',
    ].join('\n') + '\n',
    'lib/qr-mixed.ts': [
      'import * as QRCode from "qrcode";',
      'export function renderUnrelated(label: string) { return label.trim(); }',
      'export function renderFixedQr(_ignored: string) { return QRCode.toString("https://static.example"); }',
      'export function renderQrValid(targetUrl: string) { return QRCode.toString(targetUrl); }',
      'export function renderQrFromProp(input: { qrUrl: string; title: string }) {',
      '  return renderQrValid(input.qrUrl);',
      '}',
    ].join('\n') + '\n',
    'lib/reg-url.ts': [
      'export function buildTokenUrl(origin: string, token: string) { return `${origin}/api/neg-other-qr/${token}`; }',
      'export function buildScopedUrl(origin: string, token: string) { return `${origin}/api/neg-valid-qr-prop/${token}`; }',
    ].join('\n') + '\n',
    'lib/http-wrappers.ts': [
      'export function dynShorthandWrapper(url: string, method?: string) {',
      '  return fetch(url, { method });',
      '}',
      'export function deleteOnlyWrapper(url: string) {',
      '  return fetch(url, { method: "DELETE" });',
      '}',
      'export function postShadowedWrapper(url: string) {',
      '  return fetch(url, { method: "POST" });',
      '}',
    ].join('\n') + '\n',
    'app/api/neg-local-email/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-stub-email/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-local-qr/[id]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-other-qr/[id]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-valid-qr-prop/[id]/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-scope-url/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-mut-url/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-bool-subj/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/http-cases/route.ts': [
      'export async function GET() { return Response.json({}); }',
      'export async function POST() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/api/http-valid-override/route.ts': 'export async function PUT() { return Response.json({}); }\n',
    'app/api/http-valid-shorthand/route.ts': [
      'export async function GET() { return Response.json({}); }',
      'export async function PATCH() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/api/only-post/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/only-get/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-runners/local-names/route.ts': [
      'import { sendEmail as realSendEmail } from "@/lib/email-service";',
      'import { sendEmail as stubSendEmail } from "@/lib/email-stub";',
      'export async function POST() {',
      '  function sendEmail(_opts: { html: string }) { return { localOnly: true }; }',
      '  const QRCode = { toString: (x: string) => x };',
      '  const localUrl = new URL("/api/neg-local-email", "https://app.example");',
      '  sendEmail({ html: localUrl.toString() });',
      '  const stubUrl = new URL("/api/neg-stub-email", "https://app.example");',
      '  await stubSendEmail({ html: stubUrl.toString() });',
      '  const fakeQrUrl = new URL("/api/neg-local-qr/1", "https://app.example");',
      '  QRCode.toString(fakeQrUrl.toString());',
      '  void realSendEmail;',
      '  return Response.json({});',
      '}',
    ].join('\n') + '\n',
    'app/api/neg-runners/qr-exports/route.ts': [
      'import { renderUnrelated, renderFixedQr, renderQrFromProp } from "@/lib/qr-mixed";',
      'import { buildTokenUrl, buildScopedUrl } from "@/lib/reg-url";',
      'export async function POST() {',
      '  const negativeUrl = buildTokenUrl("https://app.example", "tok-neg");',
      '  renderUnrelated(negativeUrl);',
      '  renderFixedQr(negativeUrl);',
      '  renderQrFromProp({ title: negativeUrl, qrUrl: "https://static.example" });',
      '  const positiveUrl = buildScopedUrl("https://app.example", "tok-pos");',
      '  renderQrFromProp({ title: "DeCA", qrUrl: positiveUrl });',
      '  return Response.json({});',
      '}',
    ].join('\n') + '\n',
    'app/api/neg-runners/scope-and-bool/route.ts': [
      'import QRCode from "qrcode";',
      'import { sendEmail } from "@/lib/email-service";',
      'export async function scopeProducer() {',
      '  const confirmationUrl = new URL("/api/neg-scope-url", "https://app.example");',
      '  return confirmationUrl.href;',
      '}',
      'export async function POST(confirmationUrl: string) {',
      '  await sendEmail({ html: confirmationUrl });',
      '  const mutated = new URL("/api/neg-mut-url", "https://app.example");',
      '  mutated.pathname = "/tampered";',
      '  await sendEmail({ html: mutated.href });',
      '  const boolOnly = new URL("/api/neg-bool-subj", "https://app.example");',
      '  const ok = Boolean(boolOnly);',
      '  await sendEmail({ subject: boolOnly.toString(), html: ok ? "yes" : "no" });',
      '  await QRCode.toString("static", { color: { dark: boolOnly.toString() } });',
      '  return Response.json({});',
      '}',
    ].join('\n') + '\n',
    'app/dashboard/http-edge/page.tsx': [
      '"use client";',
      'import { dynShorthandWrapper, deleteOnlyWrapper, postShadowedWrapper } from "@/lib/http-wrappers";',
      'export function httpScopeA() {',
      '  const method = "POST";',
      '  const mutMethod = "POST";',
      '  void method;',
      '  void mutMethod;',
      '}',
      'export function localWrapperUser() {',
      '  function postShadowedWrapper(url: string) { return url; }',
      '  return postShadowedWrapper("/api/only-post");',
      '}',
      'void postShadowedWrapper;',
      'export default function HttpEdgePage({ method, extraOpts, dyn }: { method: string; extraOpts: RequestInit; dyn: string }) {',
      '  let mutMethod = "POST";',
      '  mutMethod = dyn;',
      '  void fetch("/api/http-cases", { method });',
      '  void fetch("/api/http-cases", { method: "POST", ...extraOpts });',
      '  void fetch("/api/http-cases", { ...extraOpts });',
      '  void fetch("/api/http-cases", { method: undefined });',
      '  void fetch("/api/http-cases", { method: mutMethod });',
      '  void dynShorthandWrapper("/api/http-cases");',
      '  {',
      '    const innerM = "POST";',
      '    void innerM;',
      '  }',
      '  void fetch("/api/http-valid-override", { ...extraOpts, method: "PUT" });',
      '  const patchM = "PATCH";',
      '  {',
      '    const patchM = dyn;',
      '    void fetch("/api/http-cases", { method: patchM });',
      '  }',
      '  void fetch("/api/http-valid-shorthand", { method: patchM });',
      '  void fetch("/api/only-post", { method: "DELETE" });',
      '  void deleteOnlyWrapper("/api/only-post");',
      '  return (',
      '    <div>',
      '      <form action="/api/only-post" method="put"><button type="submit">Put</button></form>',
      '      <form action="/api/only-get" method="post"><button type="submit">Post</button></form>',
      '    </div>',
      '  );',
      '}',
    ].join('\n') + '\n',
  });
  const advTree = makeBlobTree(advFixtures);
  const advCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: advTree.rawLsTree, readBlob: advTree.readBlob });

  // Local shadowed names & stub email emitter without transport must stay unresolved/unknown
  for (const id of [
    'api:GET /api/neg-local-email',
    'api:GET /api/neg-stub-email',
    'api:GET /api/neg-local-qr/[id]',
    'api:GET /api/neg-other-qr/[id]',
    'api:GET /api/neg-scope-url',
    'api:GET /api/neg-mut-url',
    'api:GET /api/neg-bool-subj',
  ]) {
    const entry = advCat.entries.find(e => e.id === id);
    assert.equal(entry?.status, 'unresolved', `expected ${id} unresolved`);
    assert.equal(entry?.callerClassification, 'unknown', `expected ${id} unknown`);
    assert.equal(advCat.relations.filter(r => r.to === id && r.rule === 'R13 external-contract').length, 0);
  }

  // Proven helper prop flow (renderQrFromProp -> renderQrValid -> QRCode.toString) must map when passed in matching qrUrl prop
  const validPropEntry = advCat.entries.find(e => e.id === 'api:GET /api/neg-valid-qr-prop/[id]');
  assert.equal(validPropEntry?.status, 'mapped');
  assert.equal(validPropEntry?.callerClassification, 'confirmed-external-contract');
  assert.ok(validPropEntry?.callerEvidence?.some(ev => ev.path === 'lib/qr-mixed.ts' && ev.line === 4));
  assert.ok(validPropEntry?.callerEvidence?.some(ev => ev.path === 'lib/qr-mixed.ts' && ev.line === 6));

  // Shorthand {method}, trailing spread override, spread only, undefined method, param shadow, inner block shadow, and let mutation NEVER produce false GET or false POST
  const httpCasesGet = advCat.entries.find(e => e.id === 'api:GET /api/http-cases');
  const httpCasesPost = advCat.entries.find(e => e.id === 'api:POST /api/http-cases');
  assert.equal(httpCasesGet?.status, 'partial');
  assert.equal(httpCasesGet?.callerClassification, 'partial-link');
  assert.equal(httpCasesPost?.status, 'partial');
  assert.equal(httpCasesPost?.callerClassification, 'partial-link');
  const httpCasesRels = advCat.relations.filter(r => r.to === 'api:GET /api/http-cases' || r.to === 'api:POST /api/http-cases');
  assert.ok(httpCasesRels.length > 0 && httpCasesRels.every(r => r.method === 'DYNAMIC' && r.status === 'partial'));

  // Valid spread-overridden literal and valid outer const shorthand PATCH still map strictly
  assert.equal(advCat.entries.find(e => e.id === 'api:PUT /api/http-valid-override')?.status, 'mapped');
  assert.equal(advCat.entries.find(e => e.id === 'api:PATCH /api/http-valid-shorthand')?.status, 'mapped');
  assert.equal(advCat.entries.find(e => e.id === 'api:GET /api/http-valid-shorthand')?.status, 'unresolved');
  assert.equal(advCat.entries.find(e => e.id === 'api:GET /api/http-valid-shorthand')?.callerClassification, 'unknown');

  // Unexported literal HTTP method across R2, R3 wrapper, and <form> emits diagnostic only with zero sibling link
  for (const id of ['api:POST /api/only-post', 'api:GET /api/only-get']) {
    const e = advCat.entries.find(x => x.id === id);
    assert.equal(e?.status, 'unresolved', `expected no sibling fallback for ${id}`);
    assert.equal(e?.callerClassification, 'unknown', `expected unknown for ${id}`);
    assert.deepEqual(e?.callerEvidence, []);
  }
  assert.ok(advCat.negatives.sample.some(n => n.rule === 'N6' && n.reason === 'unexported-http-method' && n.via === 'fetch' && n.method === 'DELETE' && n.targetPath === '/api/only-post'));
  assert.ok(advCat.negatives.sample.some(n => n.rule === 'N6' && n.reason === 'unexported-http-method' && n.via === 'wrapper' && n.method === 'DELETE' && n.targetPath === '/api/only-post'));
  assert.ok(advCat.negatives.sample.some(n => n.rule === 'N6' && n.reason === 'unexported-http-method' && n.via === 'form' && n.method === 'PUT' && n.targetPath === '/api/only-post'));
  assert.ok(advCat.negatives.sample.some(n => n.rule === 'N6' && n.reason === 'unexported-http-method' && n.via === 'form-post' && n.method === 'POST' && n.targetPath === '/api/only-get'));
  const observedAdv=advCat.httpCallsiteLedger.observations;
  assert.ok(observedAdv.some(r=>r.kind==='wrapper-fetch-variant'&&r.reason==='unexported-http-method'&&r.targetPath==='/api/only-post'&&r.targetIds.length===0));
  assert.ok(observedAdv.some(r=>r.kind==='form-method-diagnostic'&&r.reason==='unexported-http-method'&&r.method==='PUT'&&r.targetIds.length===0));

  // 12. ACE-V8-QR-CIERRE-1300: strict R11 <img src> chain proofs, ambiguous mixed/unknown/external rejection,
  // broken lexical chain isolation, proxy-redirect R12 gate, and local readFileSync wrapper R8 tests.
  const qrImgFixtures = makeWmsReleaseFixture('wms-e2', {
    'app/api/cmr/[cmr]/qr/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-chain/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-query/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-mix-a/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-mix-b/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-mix-unk/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-mix-ext/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-mix-unmatched/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-dyn-suffix/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-shadow-target/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-mut/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/img-only-post/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/auth/callback/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/orders/route.ts': [
      'export async function GET() { return Response.json([]); }',
      'export async function POST() { return Response.json({}); }',
    ].join('\n') + '\n',
    'proxy.ts': [
      'import { NextResponse } from "next/server";',
      'const protectedApiPaths = ["/api/orders"];',
      'const protectedApiPrefixes: string[] = [];',
      'export function proxy(origin: string) {',
      '  const callback = new URL("/auth/callback", origin);',
      '  return [NextResponse.redirect(callback), protectedApiPaths.length, protectedApiPrefixes.length];',
      '}',
    ].join('\n') + '\n',
    'tests/orders-source.test.ts': [
      'import { readFileSync } from "node:fs";',
      'const source = (relPath: string) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");',
      'void source("app/api/orders/route.ts");',
    ].join('\n') + '\n',
    'app/dashboard/qr-checks/page.tsx': [
      'import Image from "next/image";',
      'const imgShadow = "/api/img-shadow-target";',
      'export default function QrChecks({ cmr, isLive, accessKey, qrAttempt, cond, dynSrc, dynSuffix, imgShadow: paramShadow }: any) {',
      '  const retryQuery = qrAttempt ? `${accessKey ? "&" : "?"}attempt=${qrAttempt}` : "";',
      '  const qrSrc = isLive ? (accessKey ? `/api/cmr/${encodeURIComponent(cmr)}/qr?key=${encodeURIComponent(accessKey)}${retryQuery}` : `/api/cmr/${encodeURIComponent(cmr)}/qr${retryQuery}`) : "";',
      '  const stepA = cond ? "/api/img-chain" : null;',
      '  const stepB = isLive && stepA;',
      '  const qDiff = cond ? "/api/img-query?a=1" : "/api/img-query?b=2";',
      '  const mixRoutes = cond ? "/api/img-mix-a" : "/api/img-mix-b";',
      '  const mixUnknown = cond ? "/api/img-mix-unk" : dynSrc;',
      '  const mixExternal = cond ? "/api/img-mix-ext" : "https://cdn.example/qr.png";',
      '  const mixUnmatched = cond ? "/api/img-mix-unmatched" : "/api/non-existent-target";',
      '  const mixDynSuffix = cond ? "/api/img-dyn-suffix" : `/api/img-dyn-suffix/${dynSuffix}`;',
      '  let mutImg = "/api/img-mut";',
      '  mutImg = dynSrc;',
      '  void imgShadow;',
      '  void fetch("/api/orders", { method: "POST" });',
      '  return (',
      '    <div>',
      '      <img src={qrSrc} alt="qr" />',
      '      <Image src={stepB || ""} alt="chain" />',
      '      <img src={qDiff} alt="qdiff" />',
      '      <img src={mixRoutes} alt="mix-routes" />',
      '      <img src={mixUnknown} alt="mix-unk" />',
      '      <img src={mixExternal} alt="mix-ext" />',
      '      <img src={mixUnmatched} alt="mix-unmatched" />',
      '      <img src={mixDynSuffix} alt="mix-dynsuf" />',
      '      <img src={paramShadow} alt="shadowed" />',
      '      <img src={mutImg} alt="mutated" />',
      '      <img src={cond ? "" : null} alt="empty-only" />',
      '      <img src="/api/img-only-post" alt="post-only" />',
      '    </div>',
      '  );',
      '}',
    ].join('\n') + '\n',
  });
  const qrImgTree = makeBlobTree(qrImgFixtures);
  const qrImgCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: qrImgTree.rawLsTree, readBlob: qrImgTree.readBlob });

  // Positives: CmrDocumentWorkspace pattern (conditional query-only + empty branch), const alias chain, and same-path query alternatives
  const qrImgEntry = qrImgCat.entries.find(e => e.id === 'api:GET /api/cmr/[cmr]/qr');
  assert.equal(qrImgEntry?.status, 'mapped');
  assert.equal(qrImgEntry?.callerClassification, 'confirmed-internal');
  assert.ok(qrImgEntry?.callerEvidence?.some(ev => ev.path === 'app/dashboard/qr-checks/page.tsx' && ev.line === 5 && ev.rule === 'R11 browser-get'));
  assert.ok(qrImgEntry?.callerEvidence?.some(ev => ev.path === 'app/dashboard/qr-checks/page.tsx' && ev.line === 20 && ev.via === 'img-src'));

  const chainEntry = qrImgCat.entries.find(e => e.id === 'api:GET /api/img-chain');
  assert.equal(chainEntry?.status, 'mapped');
  assert.equal(chainEntry?.callerClassification, 'confirmed-internal');
  assert.ok(chainEntry?.callerEvidence?.some(ev => ev.line === 6));
  assert.ok(chainEntry?.callerEvidence?.some(ev => ev.line === 7));
  assert.ok(chainEntry?.callerEvidence?.some(ev => ev.line === 21));

  const queryDiffEntry = qrImgCat.entries.find(e => e.id === 'api:GET /api/img-query');
  assert.equal(queryDiffEntry?.status, 'mapped');
  assert.equal(queryDiffEntry?.callerClassification, 'confirmed-internal');

  // Ambiguous mixes (different routes, known+unknown, known+external, known+unmatched, non-query suffix) stay partial
  for (const ambId of [
    'api:GET /api/img-mix-a',
    'api:GET /api/img-mix-b',
    'api:GET /api/img-mix-unk',
    'api:GET /api/img-mix-ext',
    'api:GET /api/img-mix-unmatched',
    'api:GET /api/img-dyn-suffix',
  ]) {
    const e = qrImgCat.entries.find(x => x.id === ambId);
    assert.equal(e?.status, 'partial', `expected ambiguous ${ambId} to stay partial`);
    assert.equal(e?.callerClassification, 'partial-link', `expected partial-link for ${ambId}`);
  }

  // Broken chains (parameter shadow, let mutation) and non-GET image target must stay unresolved/unknown
  for (const unresId of [
    'api:GET /api/img-shadow-target',
    'api:GET /api/img-mut',
    'api:POST /api/img-only-post',
  ]) {
    const e = qrImgCat.entries.find(x => x.id === unresId);
    assert.equal(e?.status, 'unresolved', `expected ${unresId} unresolved`);
    assert.equal(e?.callerClassification, 'unknown', `expected ${unresId} unknown`);
  }
  assert.ok(qrImgCat.negatives.sample.some(n =>
    n.rule === 'N6' &&
    n.reason === 'unexported-http-method' &&
    n.via === 'browser-get' &&
    n.targetPath === '/api/img-only-post',
  ));

  // proxy-redirect R12 gate -> GET /auth/callback & test source() R8 -> GET /api/orders keep handlers unresolved/unknown without fake GET-from-POST links
  const cbEntry = qrImgCat.entries.find(e => e.id === 'api:GET /auth/callback');
  assert.equal(cbEntry?.status, 'unresolved');
  assert.equal(cbEntry?.callerClassification, 'unknown');
  assert.ok(qrImgCat.relations.some(r =>
    r.from === 'config:proxy.ts' &&
    r.to === 'api:GET /auth/callback' &&
    r.rule === 'R12 gate' &&
    r.via === 'proxy-redirect',
  ));

  const ordersGet = qrImgCat.entries.find(e => e.id === 'api:GET /api/orders');
  const ordersPost = qrImgCat.entries.find(e => e.id === 'api:POST /api/orders');
  assert.equal(ordersGet?.status, 'unresolved');
  assert.equal(ordersGet?.callerClassification, 'unknown');
  assert.equal(ordersPost?.status, 'mapped');
  assert.ok(qrImgCat.relations.some(r =>
    r.from === 'test:tests/orders-source.test.ts' &&
    r.to === 'api:GET /api/orders' &&
    r.rule === 'R8 test',
  ));

  // 13. ACE-V8-RESERVAS-1410: R10 non-GET handler exclusion + N6 + page preservation, R11 local helper declaration shadowing,
  // bidirectional mutable URL aliases, destructive text transforms vs safe HTML escaping, and default-import-as-namespace isolation.
  const revFixtures = makeWmsReleaseFixture('wms-e2', {
    'lib/mailer.ts': [
      'export function escapeHtml(v: string) { return v.replace(/[&<>"\x27]/g, c => c); }',
      'export async function sendMail(input: { html: string }) {',
      '  return fetch("https://api.resend.com/emails", { method: "POST", body: JSON.stringify({ html: input.html }) });',
      '}',
      'export async function sendChopped(input: { html: string }) {',
      '  return fetch("https://api.resend.com/emails", { method: "POST", body: JSON.stringify({ html: input.html.slice(0, 6) }) });',
      '}',
      'export default { noop: true };',
    ].join('\n') + '\n',
    'lib/qr-ns.ts': [
      'import QRCode from "qrcode";',
      'export function emitQr(url: string) { return QRCode.toString(url); }',
      'export default { unrelated: () => "ok" };',
    ].join('\n') + '\n',
    'app/api/post-only-nav/route.ts': 'export async function POST() { return Response.json({}); }\n',
    'app/api/dual-nav/route.ts': [
      'export async function GET() { return Response.json({}); }',
      'export async function POST() { return Response.json({}); }',
    ].join('\n') + '\n',
    'app/dashboard/page-ok/page.tsx': 'export default function Ok() { return null; }\n',
    'app/api/helper-qr-pos/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/helper-qr-shadow/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-url-alias-const/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-url-alias-let/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/pos-url-alias/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-transform/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/pos-text-safe/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/neg-default-ns/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/api/pos-star-ns/route.ts': 'export async function GET() { return Response.json({}); }\n',
    'app/dashboard/nav-guards/page.tsx': [
      'import Link from "next/link";',
      'import { permanentRedirect, redirect } from "next/navigation";',
      'export default function NavGuards({ cond, router }: any) {',
      '  if (cond === 1) redirect("/api/post-only-nav");',
      '  if (cond === 2) permanentRedirect("/dashboard/page-ok");',
      '  if (cond === 3) router.push("/api/post-only-nav");',
      '  return <div><Link href="/api/post-only-nav">post</Link><Link href="/api/dual-nav">dual</Link></div>;',
      '}',
    ].join('\n') + '\n',
    'app/dashboard/r11-pos/page.tsx': [
      'const getQrPos = () => "/api/helper-qr-pos";',
      'export default function R11Pos() { return <img src={getQrPos()} alt="ok" />; }',
    ].join('\n') + '\n',
    'app/dashboard/r11-shadow/page.tsx': [
      'const getQr = () => "/api/helper-qr-shadow";',
      'void getQr;',
      'export function LocalFnShadow() {',
      '  function getQr() { return "/api/unrelated"; }',
      '  return <img src={getQr()} alt="fn-shadow" />;',
      '}',
      'export function LocalConstShadow() {',
      '  const getQr = () => "/api/unrelated";',
      '  return <img src={getQr()} alt="const-shadow" />;',
      '}',
      'export function LocalParamShadow({ getQr }: { getQr: () => string }) {',
      '  return <img src={getQr()} alt="param-shadow" />;',
      '}',
    ].join('\n') + '\n',
    'app/api/edge-emitter/route.ts': [
      'import mailerDefault, * as mailerNs from "@/lib/mailer";',
      'import { escapeHtml, sendMail, sendChopped } from "@/lib/mailer";',
      'import qrDefault, * as qrNs from "@/lib/qr-ns";',
      'import QRCode from "qrcode";',
      'export async function POST(req: Request) {',
      '  const origin = new URL(req.url).origin;',
      '  const uAliasConst = new URL("/api/neg-url-alias-const", origin);',
      '  const cAlias = uAliasConst;',
      '  cAlias.pathname = "/tampered";',
      '  await sendMail({ html: uAliasConst.href });',
      '  const uAliasLet = new URL("/api/neg-url-alias-let", origin);',
      '  let lAlias = uAliasLet;',
      '  lAlias.host = "evil.example";',
      '  await sendMail({ html: uAliasLet.href });',
      '  const uAliasPos = new URL("/api/pos-url-alias", origin);',
      '  const pAlias = uAliasPos;',
      '  const independentClone = new URL("/api/neg-url-alias-let", origin);',
      '  independentClone.pathname = "/tampered";',
      '  await sendMail({ html: pAlias.href });',
      '  const uTx = new URL("/api/neg-transform", origin);',
      '  await sendMail({ html: uTx.toString().replace("/api/neg-transform", "/evil") });',
      '  await QRCode.toString(uTx.href.slice(0, 8));',
      '  await QRCode.toString(uTx.href.toUpperCase());',
      '  await QRCode.toString(uTx.href.toLowerCase());',
      '  await sendMail({ html: uTx.href.concat("/extra") });',
      '  await QRCode.toString(encodeURIComponent(uTx.href));',
      '  await sendChopped({ html: uTx.href });',
      '  const uSafe = new URL("/api/pos-text-safe", origin);',
      '  await sendMail({ html: escapeHtml(String(uSafe.toString()).trim()) });',
      '  const uDef = new URL("/api/neg-default-ns", origin);',
      '  await mailerDefault.sendMail({ html: uDef.href });',
      '  await qrDefault.emitQr(uDef.href);',
      '  const uStar = new URL("/api/pos-star-ns", origin);',
      '  await mailerNs.sendMail({ html: uStar.href });',
      '  await qrNs.emitQr(uStar.href);',
      '  return Response.json({ ok: true });',
      '}',
    ].join('\n') + '\n',
  });
  const revTree = makeBlobTree(revFixtures);
  const revCat = buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: revTree.rawLsTree, readBlob: revTree.readBlob });

  // R10 non-GET exclusion + N6 emission + page redirect preservation + dual route GET-only nav
  const postOnlyNav = revCat.entries.find(e => e.id === 'api:POST /api/post-only-nav');
  assert.equal(postOnlyNav?.status, 'unresolved');
  assert.equal(postOnlyNav?.callerClassification, 'unknown');
  assert.equal(revCat.relations.filter(r => r.to === 'api:POST /api/post-only-nav').length, 0);
  for (const navVia of ['redirect', 'router.push', 'Link.href']) {
    assert.ok(
      revCat.negatives.sample.some(n =>
        n.rule === 'N6' &&
        n.reason === 'unexported-http-method' &&
        n.via === navVia &&
        n.method === 'GET' &&
        n.targetPath === '/api/post-only-nav',
      ),
      `expected N6 for nav ${navVia}`,
    );
  }
  assert.ok(revCat.relations.some(r =>
    r.from === 'page:/dashboard/nav-guards' &&
    r.to === 'page:/dashboard/page-ok' &&
    r.rule === 'R10 nav' &&
    r.via === 'permanentRedirect',
  ));
  assert.equal(revCat.entries.find(e => e.id === 'api:GET /api/dual-nav')?.status, 'mapped');
  assert.equal(revCat.entries.find(e => e.id === 'api:POST /api/dual-nav')?.status, 'unresolved');

  // R11 unshadowed helper positive vs shadowed function / const / destructured param negatives
  assert.equal(revCat.entries.find(e => e.id === 'api:GET /api/helper-qr-pos')?.status, 'mapped');
  const shadowHelperTarget = revCat.entries.find(e => e.id === 'api:GET /api/helper-qr-shadow');
  assert.equal(shadowHelperTarget?.status, 'unresolved');
  assert.equal(shadowHelperTarget?.callerClassification, 'unknown');
  assert.equal(revCat.relations.filter(r => r.to === 'api:GET /api/helper-qr-shadow').length, 0);

  // Negatives for mutable URL aliases, destructive text transforms, and default-as-namespace
  for (const negId of [
    'api:GET /api/neg-url-alias-const',
    'api:GET /api/neg-url-alias-let',
    'api:GET /api/neg-transform',
    'api:GET /api/neg-default-ns',
  ]) {
    const entry = revCat.entries.find(e => e.id === negId);
    assert.equal(entry?.status, 'unresolved', `expected ${negId} unresolved`);
    assert.equal(entry?.callerClassification, 'unknown', `expected ${negId} unknown`);
    assert.equal(revCat.relations.filter(r => r.to === negId && r.rule === 'R13 external-contract').length, 0);
  }

  // Positives: isolated alias (independent clone mutated), safe HTML escaping, and real * namespace imports
  for (const posId of [
    'api:GET /api/pos-url-alias',
    'api:GET /api/pos-text-safe',
    'api:GET /api/pos-star-ns',
  ]) {
    const entry = revCat.entries.find(e => e.id === posId);
    assert.equal(entry?.status, 'mapped', `expected ${posId} mapped`);
    assert.equal(entry?.callerClassification, 'confirmed-external-contract', `expected external-contract for ${posId}`);
  }

  const configFiles = {
    'app/page.tsx': 'export default function Page() { return null; }',
    'app/api/config-example/route.ts': 'export function GET() { return Response.json({}); }',
    'mobile-driver/app.json': '{"expo":{"scheme":"sample-app"}}',
    'mobile-driver/eas.json': '{"build":{"preview":{"env":{"EXPO_PUBLIC_FORNEXA_API_URL":"https://example.invalid"}},"bad":{"env":{"EXPO_PUBLIC_FORNEXA_API_URL":"https://example.invalid/path"}}}}',
    'public/manifest.webmanifest': '{"start_url":"/"}',
    'mobile-driver/other.json': '{"secret":"never read this fixture"}',
  };
  const makeConfigCatalog = (files) => {
    const t = makeBlobTree(files);
    return buildCatalogFromTree({ sha: shaA, treeSha, rawLsTree: t.rawLsTree, readBlob: t.readBlob, wmsMode: 'diagnostic' });
  };
  const configCatalog = makeConfigCatalog(configFiles);
  assert.deepEqual(configCatalog.coverage.unconfirmedHttpConsumers,
    { count: 1, ids: ['api:GET /api/config-example'] });
  assert.deepEqual(configCatalog.coverage.entryConfiguration, { files: 3, references: 3, parseFailures: 0 });
  assert.equal(configCatalog.entries.find(e => e.path === 'mobile-driver/other.json'), undefined);
  const apiOrigin = configCatalog.entries.find(e => e.path === 'mobile-driver/eas.json');
  assert.deepEqual(apiOrigin.configReferences, [{ kind: 'api-origin', line: 1, profile: 'preview' }]);
  assert.equal(apiOrigin.reason, 'config-references-only');
  assert.equal(configCatalog.relations.some(r => r.from.startsWith('config:')), false);
  const brokenConfigCatalog = makeConfigCatalog({
    ...configFiles, 'public/manifest.webmanifest': '{', 'mobile-driver/app.json': '{"expo":{"scheme":"https://foreign.invalid"}}',
  });
  assert.deepEqual(brokenConfigCatalog.coverage.entryConfiguration, { files: 3, references: 1, parseFailures: 1 });
  assert.equal(brokenConfigCatalog.entries.find(e => e.path === 'public/manifest.webmanifest')?.reason, 'invalid-entry-config');
  assert.deepEqual(brokenConfigCatalog.coverage.unconfirmedHttpConsumers, configCatalog.coverage.unconfirmedHttpConsumers);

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
  let wmsMode = 'strict';
  let sawExplicitMode = false;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') { baseSha = args[++i] ?? null; continue; }
    if (args[i] === '--cache-dir') { cacheDir = args[++i] ?? null; continue; }
    if (args[i] === '--wms-phase') { wmsPhase = args[++i] ?? null; continue; }
    if (args[i] === '--wms-mode') {
      wmsMode = args[++i] ?? '';
      sawExplicitMode = true;
      continue;
    }
    if (args[i] === '--diagnostic') {
      if (sawExplicitMode && wmsMode !== 'diagnostic') {
        throw new Error(`Conflicting WMS mode flags: --wms-mode ${wmsMode} and --diagnostic`);
      }
      wmsMode = 'diagnostic';
      sawExplicitMode = true;
      continue;
    }
    if (!args[i].startsWith('-')) positional.push(args[i]);
  }
  const sha = positional[0];
  if (!sha) {
    throw new Error('Usage: node tools/ace/context-catalog.mjs <sha40> [--base <sha40> --cache-dir <dir>] [--wms-phase pre-wms|wms-e2] [--wms-mode strict|diagnostic | --diagnostic]');
  }
  const result = buildGitCatalog({ sha, baseSha, cacheDir, wmsPhase, wmsMode });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
