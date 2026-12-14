# ACE v8 — Relationship Catalog and Diff-Bounded Change Manifest

ACE v8 adds a deterministic, per-commit-SHA architecture catalog (`tools/ace/context-relations.mjs`, `tools/ace/context-catalog.mjs`) and a UTF-8 byte-bounded change manifest planner (`tools/ace/context-change.mjs`) on top of the frozen v7 baseline.

No analyzed TypeScript, JavaScript, SQL, Python, or YAML workflow file is executed, no network fetch is performed, and v7 behavior remains unchanged.

## 1. Contract & Format Compatibility

- Catalog schema: `formatVersion: 8`, `toolVersion: "ace-v8"`.
- Top-level catalog fields: `formatVersion`, `sha`, `tree`, `toolVersion`, `entries`, `relations`, `unresolved`, `negatives` (`{ count, sample[<=20] }`), `aliases` (`{ count, items }`), `wms` (`{ verificationStatus, wmsMode, schemaPhase, phaseSource, profile, e2DefaultOff, e2DefaultOffVerified, unverifiedReason?, e2OffIssues, runtimeGates[] }`), `coverage` (`{ complete, status, mode, notAnalyzed, unresolved, verified, gaps }`), `warnings`, `skipped`, `summary`, and optional `cache`.
- Catalog CLI (`node tools/ace/context-catalog.mjs <sha40> [--base <sha40> --cache-dir <dir>] [--wms-phase <pre-wms|wms-e2>] [--wms-mode <strict|diagnostic> | --diagnostic]`):
  - **Strict mode (default, `--wms-mode strict`)**: fails closed when strict WMS release verification (`policyReport` + `resolveProfileEvidence`), duplicate/unverified migration versions (such as historical `20260812_local_storage_import.sql` alongside `20260812_fornexa_operational_core.sql`), or explicit `--wms-phase` fail.
  - **Explicit diagnostic mode (`--wms-mode diagnostic` / `--diagnostic`)**: never alters, deletes, or allowlists migrations. If strict auto-verification of WMS fails without an explicit `--wms-phase` conflict, it preserves general repository inventory and non-WMS relations while reporting WMS as explicitly **unverified** (`verificationStatus: "unverified"`, `schemaPhase: "unverified"`, `e2DefaultOff: null`, `runtimeGates: []`, explicit `unverifiedReason`, and a `wms-verification-unverified` warning). Explicit `--wms-phase` remains fail-closed in all modes.
- Change manifest CLI (`context-change.mjs`) requires `catalog.formatVersion === 8` and exact `catalog.sha === headSha`, rejects corrupted `verificationStatus === "unverified"` payloads unless `e2DefaultOff === null`, and propagates `wms`, `coverage` (`complete: false`, `notAnalyzedCount`, `unresolvedCount`, `partialCount`, `wmsVerified`, `wmsUnverifiedReason`), and an explicit unverified warning when applicable.
- **Unidirectional incompatibility**:
  - v7 `plan()` (`tools/ace/context-budget.mjs:14`) rejects `formatVersion !== 7` (`Unsupported ACE graph format`).
  - v8 `context-change.mjs` rejects v7 graphs (`Unsupported ACE catalog format`).
- **Rollback**: Remove `tools/ace/context-relations.mjs`, `tools/ace/context-catalog.mjs`, `tools/ace/context-change.mjs`, `docs/ai/ACE-V8.md`, and the ACE v8 link section in `docs/ai/CONTEXT-DIAGNOSTICS.md`.

## 2. Entry Classification (`classified` vs `mapped`)

All cataloged entries carry `id`, `kind`, `path`, `line`, `blob`, `pattern`, `methods`, `module`, `area`, `operationId`, and a terminal classification `status` (`mapped`, `partial`, or `unresolved` with a typed `reason`):

- **Pages (`page`)**: non-demo `app/**/page.tsx` routes grouped by `area` (`dashboard` vs `public`/`auth`/`internal`).
- **Demo mirror (`demo`)**: `app/demo/**` routes isolated under `area: "demo"` and excluded from domain change manifests.
- **Handlers (`handler`)**: `app/api/**/route.ts` and external route handlers (`auth/callback`, `auth/confirm`, `regulatory/d/[token]`, `dashboard/tickets/[id]/adjunto`) expand to one independent catalog entry and stable `operationId` per exported HTTP method (`api:GET /api/docks` -> `op.v1:GET /api/docks`, `api:POST /api/docks` -> `op.v1:POST /api/docks`), independent of export declaration order or added sibling methods. `summary.handler` tracks per-method operation counts alongside `files`, `apiFiles`, `externalFiles` (`52` handler files = `48` API + `4` external), and `byCallerClassification`.
  - Every handler receives an explicit `callerClassification` plus `callerEvidence` (`[{ path, line, role, rule?, via?, from?, sample? }]`):
    - `confirmed-internal` (`mapped`): internal HTTP/form/navigation/browser-GET caller (`R2`, `R3`, `R4`, `R5`, `R10`, and unambiguous `R11`) resolved strictly via lexical `const` bindings without reassignments or spread overrides, including `<form action="/..." method="post">`, finite conditional HTTP methods (`cond ? "POST" : "PUT"` in direct `fetch` or 1-hop `R3` wrappers; preserving `conditionalMethod: true`), and `<img src={...}>` / `<Image src={...}>` chains whose non-empty branches all resolve to the exact same `GET` route without unknown or external branches (`CmrDocumentWorkspace.tsx:18-19,41` → `GET /api/cmr/[cmr]/qr`). Unexported literal HTTP methods never fall back to sibling methods (`N6 unexported-http-method` only across `R2`, `R3`, `<form>`, and `R11`).
    - `confirmed-external-contract` (`mapped`): verifiable server-side external delivery contract (`R13 external-contract`) traced by exact import specifier, exported symbol (rejecting `default` imports treated as module namespaces; allowing explicit `*` namespace imports), lexical unmutated binding (propagating `.pathname`/`.href`/`.host`/`.hostname`/`.protocol` mutations symmetrically across identifier aliases `const`/`let` = `url`), and exact payload/parameter slot:
      - `email-link`: `new URL("/...", ...)` (allowing query mutations only, excluding `.pathname`/`.href`/`.host`/`.hostname`/`.protocol`/alias mutations and rejecting destructive string transforms such as `.slice()`, `.toLowerCase()`, `.toUpperCase()`, `.concat()`, `encodeURIComponent()`, and non-HTML-escape `.replace()`, as well as boolean/subject-only usage) flowing into `html`/`text` body of a verified external email emitter export (Resend/Postmark/SendGrid/Mailgun `fetch` or imported SDK transport; preserving HTML-entity escaping like `escapeEmailHtml`);
      - `qr-url`: URL builder / `new URL("/...", ...)` flowing into argument `0` of direct `qrcode` calls (or `*`/named `qrcode` imports) or an exported helper whose symbol-level AST proof traces its invoked parameter/property to `qrcode` (unrelated exports, `default`-as-namespace local helpers, or unproven flows stay unverified/`unresolved`).
    - `partial-link` (`partial`): ambiguous browser `<img>`/`<Image>` (`R11` mixing distinct internal routes, external URLs, dynamic suffixes outside proven query-only strings, shadowed/mutated bindings, or unknown alternatives), opaque/hybrid HTTP methods (`cond ? "POST" : dynVar`), shorthand `{method}` / trailing `...spread` overrides / `{ method: undefined }`, dynamic `init`, or multi-hop wrappers (never defaulting to `GET`).
    - `doc-only-mention` (`unresolved`, `no-internal-caller`): referenced only in product docs (`docs/(?!ai/).*\.md`) or JSX visible text (`N1`), preserved as diagnostic evidence without promoting to a caller.
    - `unknown` (`unresolved`, `no-internal-caller`): no verifiable internal caller or external delivery contract (local shadowed functions/consts/params in `R11` `constHelperReturns`, non-GET handlers targeted by normal `R10` navigation, `default` imports treated as namespaces, mutable URL aliases, destructive string transforms, sibling-method calls, non-QR exports in a `qrcode` module, boolean/subject-only URLs, unexported literal methods, and `proxy.ts` `R12 gate` entries — including `proxy-redirect` relays to `/auth/callback` — never assign a caller).
- **Server Actions (`action`)**: each exported function from `"use server"` files (`action:app/dashboard/tickets/actions.ts#createTicket`, etc.) tracks its own AST-scoped intra-file closure, emitting scoped `R1 import`, `R7 data`, `R10 nav`, and `R2`–`R5` edges instead of file-wide attribution.
- **Mobile (`mobile`)**: `mobile-driver/{App,RootApp,TripApp}.tsx`.
- **Data (`data`)**: Supabase `table:<name>` and `rpc:<name>` nodes linked from `.from(...)`/`.rpc(...)` and SQL definitions (`create table` / `create or replace function` / `create policy ... on`).
- **Policies (`policy`)**, **Tests (`test`)**, **CI (`ci`)**, **Config (`config`: `proxy.ts`, `next.config.ts`, `vercel.json`)**, **Assets (`asset`: `.css`)**, **Scripts (`script`)**, and **Support code (`code`)**.

100% classification coverage (e.g. `31/31` dashboard pages + `48/48` API + `4` external handlers) means every entry has an explicit deterministic state, not that every endpoint has an internal caller.

Module assignment (`wms`, `tms`, `mobile`, `tickets`, `traceability`, `customs`, `docks`, `customers`, `telematics`, `web-auth`, `shared`) uses an explicit declarative path/prefix map, never generic keyword heuristics.

## 3. Relation Rules (`R1`–`R13`) and Negative Filters (`N1`–`N6`)

| Rule | Pattern | Resulting status / kind |
| --- | --- | --- |
| `R1 import` | Static local/`@/`/CSS imports (`v7 analyze` paths + real 1-based AST statement lines + CSS `@import`, also emitted from `"use server"` actions and per-method handlers) | `mapped` (`import` / `asset`) |
| `R2 fetch` | `fetch("/api/...")` literal path with lexical `const` method (or default `GET` only when `init` has no `method`/computed/spread key) | `mapped` only if exact literal method is exported; `partial` if `{method}`/spread/dynamic (`DYNAMIC`); `N6 unexported-http-method` without sibling fallback if unexported |
| `R3 wrapper` | Exported non-shadowed wrapper passing param 0 to global `fetch` (1-hop vs >1 hop) | `mapped` (1 hop, exact method exported), `partial` (>1 hop or `DYNAMIC`); `N6` without sibling fallback if unexported |
| `R4 const-endpoint` | Same-file route constant passed to `fetch` | `mapped` (`call`) |
| `R5 api-base` | `` `${BASE}/api/...` `` where `BASE` comes from `process.env` | `mapped` (`call`) |
| `R6 server-action` | `"use server"` import used in `action={...}` / direct call | `mapped` (`action`) |
| `R7 data` | `.from(table)` / `.rpc(fn)` matched to active SQL definitions | `mapped` on unique definition; `partial` when multiple or missing SQL defs (`data`/`policy`) |
| `R8 test` | `tests/*.test.ts` import (`mapped`) or `readFileSync` (literal path or single-param local `readFileSync` helper) / policy literal (`partial`) | `mapped` / `partial` (`test`) |
| `R9 ci` | Strict v7 `.mjs` parser (unmodified) + explicit v8 bounded rule requiring `python3 scripts/**/verify-*.py --postgres` inside exact closed steps/run blocks + literal unaccredited sweep | `mapped` (`ci`) or diagnostic warning (`ci-unaccredited-verifier`) |
| `R10 nav` | `href`, `redirect()`, `permanentRedirect()`, `router.push`/`replace` toward internal `page` routes or `GET`-exporting handlers (prefers pages on tie; emits `N6 unexported-http-method` with zero links when matching non-`GET`-only handlers; no inferred `R7` data dependencies) | `mapped` with `kind: "nav"`, never `call` |
| `R11 browser-get` | `<img src={...}>` / `<Image src={...}>` resolving identically across all non-empty lexical branches (`mapped`, verifying exact `binder.resolveRef` declaration identity on module helper calls), or mixed/unknown/shadowed expressions (`partial`; `N6` if target only exports non-`GET` methods) | `mapped` / `partial` (`browser-get`) |
| `R12 gate` | `proxy.ts` protected lists, `NextResponse.redirect(new URL("/...", ...))` (`proxy-redirect`), and `next.config.ts` `redirects()` | `mapped` with `kind: "gate"`, never `call` |
| `R13 external-contract` | Proven external delivery contracts via exact import + symbol: `new URL("/...", ...)` -> `html`/`text` body of verified email transport export (`via: "email-link"`) or URL builder/URL -> `qrcode` arg 0 / symbol-proven QR helper param slot (`via: "qr-url"`) | `mapped` with `kind: "external-contract"` (`confirmed-external-contract`) |

**Negative filters (`N1`–`N6`)** ensure false patterns never emit calls or actions:
- `N1`: Visible endpoint documentation strings (e.g. `<code>GET /api/telematics/health</code>`).
- `N2`: External provider URLs / endpoints (e.g. `lib/telematics/providers.ts`, `https://...`).
- `N3`: Response-emitted URLs in API JSON payloads (`detailUrl`, `qrUrl`, `qrPayload`).
- `N4`: `proxy.ts` path arrays are `gate` guards, never API callers.
- `N5`: `<form action={ticketsPath}>` GET navigation, never a Server Action call.
- `N6`: Comments, CI step names, unresolved `fetch(variable)`, local shadowed symbols, boolean/subject-only URLs, unexported HTTP literal methods (`unexported-http-method`), and unproven helper calls.

Additionally, `R9 ci` strictly rejects `python3 verify-*.py --help`, flagless `python3 verify-*.py`, chained shell calls, folded `>` scalars, heredocs, nested `env: run:` decoys, and ambiguous or unclosed shell preconditions.

## 4. Incremental Blob Cache & `context-change`

- `node tools/ace/context-catalog.mjs <sha40> [--base <sha40> --cache-dir <dir>] > catalog.json`
  Per-blob cache entries are keyed by `(TOOL_VERSION, rulesDigest, blobSha, pathHash)` (`${TOOL_VERSION}_${rulesDigest}_${blobSha}_${pathHash}.json`), where `rulesDigest` hashes the ACE analyzer modules, `TOOL_VERSION`, `CATALOG_FORMAT_VERSION`, `OPERATION_ALIASES`, and TypeScript parser version, and `pathHash` hashes `(path, tsPathsDigest)`. Legacy filenames without `rulesDigest` or entries from older analyzer versions miss and recompute cleanly, while `--base` + `--cache-dir` preserves deep equality (`deepEqual`, ignoring `cache`) with a cold scan of `<sha40>`.
- `node tools/ace/context-change.mjs <baseSha> <headSha> <catalog.json> <bytes> [--module m]`
  Computes `git diff --name-status --no-renames <baseSha> <headSha>` and packs items in strict priority order:
  1. `changed`: in-scope changed nodes (mandatory; cannot be omitted — returns exit `2` with `status: "budget-insufficient"` and `minimumBytes` if even Tier 1 exceeds `bytes`);
  2. `hop1`: direct neighbors in both directions;
  3. `coverage`: tests (`R8`), CI (`R9`), data (`R7`), and SQL policies covering changed or 1-hop nodes;
  4. `hop2`: 2-hop neighbors plus covering tests/CI/policies.
- WMS schema phase and E2 default-OFF state are verified as separate fail-closed facts:
  - `wms.schemaPhase` (`pre-wms` vs `wms-e2`, with `phaseSource: "explicit-flag"` or `"release-evidence"`) comes solely from `--wms-phase` or unique strict validation across v7 `policyReport` + `resolveProfileEvidence`, never deduced by SQL filename presence and never silently downgraded on errors or missing CI evidence.
  - `wms.runtimeGates` + `wms.e2DefaultOff` / `wms.e2OffIssues` verify runtime gates using AST statement/return/status spans (`lib/wms-e2-rollout.ts:3`, `app/dashboard/almacenes/reposiciones/page.tsx:8`, `app/api/wms/route.ts:114-115`, and `lib/wms.ts:955-956` when present) plus deployment-ordered SQL evaluation across sorted `supabase/migrations/*.sql`. SQL mutation checks use full-statement canonical anchoring (`^...$`) for `wms_rollout_flags` and fail closed (`e2DefaultOff: false`) on any unrecognized `INSERT`/`ON CONFLICT` clause, non-literal/multi-row write, `ALTER ... DROP DEFAULT`, `MERGE`/`TRUNCATE`/`DROP`, or mutating `DO`/routine SQL.

## 5. Known Static Coverage Limits & Independent Reconciliation

- **Coverage honesty (`complete: false`)**: Every catalog and manifest explicitly emits `coverage.complete: false`, separating:
  - **`notAnalyzed`**: files excluded from AST/relation extraction (e.g., `skipped` entries exceeding `512 KiB`, non-UTF8/binary blobs, or `IGNORED_PATH_RE`/`CREDENTIAL_PATH_RE` exclusions).
  - **`unresolved` vs `partial`**: on `b2b8910` and `f4d8157`, `75` handler methods (`52` files = `48` API + `4` external) classify as `61` mapped (`59` `confirmed-internal`, `2` `confirmed-external-contract`), `0` partial (`partial-link` — `GET /api/cmr/[cmr]/qr` is promoted to `confirmed-internal` via unambiguous `R11 browser-get` chain in `CmrDocumentWorkspace.tsx:18-19,41`), and `14` unresolved (`4` `doc-only-mention` and `10` `unknown`), alongside partial/unresolved data nodes, tests, and scripts. Product Markdown mentions (`docs/(?!ai/).*\.md`) emit `N1` (`doc-mention-not-caller`) negatives only (internal `docs/ai/` ACE docs are excluded).

- **Audit of the `14` remaining unresolved handler methods (`main` `80fe5c9d` & `f4d8157`, per HTTP method — non-caller relations only)**:
  - None of the `14` has a verified UI/mobile/script/CI caller in Git (`consumidor no demostrado`): sibling `POST`/`PATCH` callers on `/api/orders`, `/api/expeditions`, and `/api/trips` are never linked to `GET`, and `R12 gate` (`proxy.ts`) / `proxy-redirect` edges remain `kind: "gate"` rather than promoting handlers out of `unresolved`.

| Handler method (entry) | File:line | `callerClassification` | Classification | Non-caller static relations (`R1`/`R7`/`R8`/`R12`/`R13` — NOT verified consumers) |
| --- | --- | --- | --- | --- |
| `api:GET /auth/callback` | `app/auth/callback/route.ts:19` | `unknown` | `Contrato comprobable en código/config` | SSR PKCE `exchangeCodeForSession` (`:53`); `R12 gate` (`proxy-redirect`) from `config:proxy.ts` at `proxy.ts:131,136`; no `@/` imports or `R7` tables |
| `api:GET /api/storage/health` | `app/api/storage/health/route.ts:19` | `unknown` | `Contrato comprobable en código/config` | `R12 gate` probe at `proxy.ts:22`; `R1 import` (`lib/auth-context.ts`, `lib/supabase-admin.ts`); dynamic `.from(table)` over `requiredTables` (`:8-28`) |
| `api:POST /api/regulatory/cmr/[cmr]/native` | `app/api/regulatory/cmr/[cmr]/native/route.ts:70` | `unknown` | `Contrato comprobable en código/config` | `R8 test`: `deca-native-pdf.test.ts:119`, `fiscal-address-master.test.ts:73`; `R13 external-contract` `-> api:GET /regulatory/d/[token]` (`lib/deca-pdf.ts:224,328`); `R1 import` (`auth-context`, `deca-pdf`, `regulatory-documents`, `regulatory-lifecycle`, `supabase-admin`); `R7 data`: `rpc:fornexa_issue_deca_native_artifact`, `cmr_documents`, `cmr_goods_lines`, `parties`, `party_addresses`, `regulatory_document_artifacts`, `trips`, `vehicles` |
| `api:POST /api/regulatory/cmr/[cmr]/artifact` | `app/api/regulatory/cmr/[cmr]/artifact/route.ts:26` | `unknown` | `Contrato comprobable en código/config` | `R8 test`: `deca-regulatory-public-access.test.ts:8`; `R1 import` (`auth-context`, `regulatory-documents`, `supabase-admin`); `R7 data`: `cmr_documents`, `regulatory_document_artifacts` |
| `api:POST /api/regulatory/artifacts/[artifact]/access` | `app/api/regulatory/artifacts/[artifact]/access/route.ts:27` | `unknown` | `Contrato comprobable en código/config` | `R8 test`: `deca-regulatory-public-access.test.ts:9`; `R13 external-contract` `-> api:GET /regulatory/d/[token]`; `R1 import` (`auth-context`, `regulatory-documents`, `regulatory-lifecycle`, `supabase-admin`); `R7 data`: `regulatory_document_access_tokens`, `regulatory_document_artifacts` |
| `api:GET /api/customs/health` | `app/api/customs/health/route.ts:7` | `doc-only-mention` | `Solo documentación` | `docs/customs-spain-integration.md:35` (`N1`); `R1 import` (`lib/customs/aeat/registry.ts`, `lib/customs/config.ts`); no `proxy.ts` gate or tests |
| `api:POST /api/customs/messages` | `app/api/customs/messages/route.ts:8` | `doc-only-mention` | `Solo documentación` *(con gate en `proxy.ts:26`)* | `docs/customs-spain-integration.md:36` (`N1`); `R12 gate` at `proxy.ts:26`; `R1 import` (`lib/auth-context.ts`, `lib/customs/service.ts`, `lib/customs/types.ts`) |
| `api:GET /api/telematics/health` | `app/api/telematics/health/route.ts:8` | `doc-only-mention` | `Solo documentación` | `TelematicsHubView.tsx:49`, `docs/telematics-public-integrations.md:70,71` (`N1`); `R1 import` (`lib/telematics/providers.ts`, `lib/telematics/runtime.ts`); no `proxy.ts` gate or tests |
| `api:GET /api/telematics/live` | `app/api/telematics/live/route.ts:8` | `doc-only-mention` | `Solo documentación` *(con gate en `proxy.ts:27`)* | `TelematicsHubView.tsx:49`, `docs/telematics-public-integrations.md:72` (`N1`); `R12 gate` at `proxy.ts:27`; `SAMSARA_API_TOKEN`; `R1 import` (`lib/auth-context.ts`, `lib/telematics/runtime.ts`) |
| `api:GET /api/orders` | `app/api/orders/route.ts:46` | `unknown` | `Falta evidencia` *(sin caller `GET`; sin enlace a `POST`)* | `R12 gate`: `proxy.ts:19`; `R8 test`: `ad-hoc-address.test.ts`, `customer-master-foundation.test.ts`, `ordenes-combos-adjuntos.test.ts:123,153`, `product-master-p0.test.ts`; `R1 import` (`auth-context`, `order-status`, `supabase-admin`); `R7 data`: `table:orders` |
| `api:GET /api/expeditions` | `app/api/expeditions/route.ts:30` | `unknown` | `Falta evidencia` *(sin caller `GET`; sin enlace a `POST`)* | `R12 gate`: `proxy.ts:20`; `R1 import` (`auth-context`, `supabase-admin`); `R7 data`: `table:expeditions` |
| `api:GET /api/trips` | `app/api/trips/route.ts:39` | `unknown` | `Falta evidencia` *(sin caller `GET`; sin enlace a `POST`)* | `R12 gate`: `proxy.ts:21`; `R1 import` (`auth-context`, `supabase-admin`); `R7 data`: `table:trips` |
| `api:POST /api/customers/blocks` | `app/api/customers/blocks/route.ts:9` | `unknown` | `Falta evidencia` | `R1 import` (`auth-context`, `supabase-admin`); `R7 data`: `table:customer_blocks`, `table:parties` |
| `api:DELETE /api/customers/blocks` | `app/api/customers/blocks/route.ts:27` | `unknown` | `Falta evidencia` | `R1 import` (`auth-context`, `supabase-admin`); `R7 data`: `table:customer_blocks` |
  - **`verified` vs `unverified`**: `coverage.verified.wms` and `wms.verificationStatus` distinguish strictly verified WMS phase/gates from diagnostic unverified WMS (`e2DefaultOff: null`), while `coverage.verified.runtimeExecution` and `coverage.verified.sqlDatabase` remain `false` (no SQL/DB/Next.js execution in ACE).
- **Reconciling against an independent tree inventory**:
  1. Enumerate blobs independently from `git ls-tree -r -z -l <sha>` grouped by path class (`app/**/page.*` non-demo vs `app/demo/**`, `app/api/**/route.*` plus the 4 external routes, `"use server"` modules, `mobile-driver/{App,RootApp,TripApp}.tsx`, `supabase/migrations/*.sql`, `tests/*.test.ts`, `.github/workflows/*.yml`, `**/*.css`).
  2. Match file counts against `catalog.summary`: `page.dashboard + page.other` (`31 + 13`), `demo.total` (`28`), `handler.files = apiFiles + externalFiles` (`48 + 4`, noting `handler.total` counts per-method HTTP operations), `action.files` (`2`), `mobile.total` (`3`), `policy.total`, `test.total`, `ci.total`, and `asset.total`.
  3. Add `catalog.coverage.notAnalyzed.paths` (`skipped`) and explicitly ignored/credential path filters (`IGNORED_PATH_RE` / `CREDENTIAL_PATH_RE`); every non-ignored source file must appear in either `catalog.entries` or `catalog.coverage.notAnalyzed.paths`.
- **Remaining pending items (slice 1)**:
  - Independent tree reconciliation and `main` (`80fe5c9d`) diagnostic rehearsal against live branch migrations (including `20260812_local_storage_import.sql` colliding on version `20260812` with `20260812_fornexa_operational_core.sql`) remain tracked separately without modifying migrations or v7 rules.
  - Intentionally open `doc-only-mention` (`4`) and `unknown` (`10`) handler methods (summary `partial-link` is `0` on `f4d8157`, with `GET /api/orders`, `GET /api/expeditions`, `GET /api/trips`, `POST`/`DELETE /api/customers/blocks`, `POST /api/regulatory/...`, `/api/customs/*`, `/api/telematics/*`, `/auth/callback`, and `/api/storage/health` lacking verifiable internal/external callers), external/webhook callers outside the repo, `tsPathsDigest` assumptions, and live PostgreSQL/RLS/UI parity remain outside static ACE v8 scope (`coverage.complete` is always `false`).
- **Unresolved dynamic patterns, lexical boundaries & cache invalidation**: Computed URL `fetch(variable)`, multi-hop fetch wrappers (>1 hop without 1-hop proof), dynamic `execute` strings inside non-WMS tables, interprocedural URL mutations inside called helper functions or nested object properties (`obj.url.pathname = ...`), non-exported local helpers, and `proxy.ts` PKCE fallback without an explicit inbound contract remain outside confirmed caller attribution (`partial`/`unresolved`); adding or removing `.ts`/`.tsx`/`.js`/`.mjs` files updates `tsPathsDigest` across the tree, triggering conservative recomputation between commits with differing script/module path sets.

## 6. ML Foundation (Design Only — Inactive in v8)

ACE v8 defines only the versioned per-method `operationId` interface (`op.v1:GET /api/docks`, `op.v1:POST /api/docks`, `op.v1:action:tickets#createTicket`, `op.v1:page:/dashboard/tickets/[id]`). Any renamed operation allocates a new identifier with an explicit `OPERATION_ALIASES` / `aliases` record and never reuses a retired ID; in slice 1 (`b2b8910` and `f4d8157`), `OPERATION_ALIASES` has `0` entries (`aliases: { count: 0, items: [] }`).

No runtime instrumentation, metric persistence, or model scoring is active in slice 1. Future adoption follows four non-negotiable constraints:
- **Minimized offline data**: aggregated counts, p95 latency, error rate, and task completion time per tenant/profile only — zero payloads or user IDs, guarded by minimum aggregation thresholds.
- **Offline benchmark evaluation**: periodic offline Python evaluation against a rules/SQL baseline on held-out data; tree-based ranking may only ship if it outperforms the rules baseline.
- **Shadow rollout**: shadow mode first, human review, and an explicit runtime kill-switch.
- **Strict safety boundaries**: ML may rank suggestions only; it must never make authorization decisions or mutate critical flows (WMS stock writes, CMR issuance, or authentication). Existing platform request telemetry (`app/api/telemetry/event`, `lib/platform-telemetry.ts`) is cataloged read-only and never modified or read by ACE.
