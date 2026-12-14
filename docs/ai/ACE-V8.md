# ACE v8 — Relationship Catalog and Diff-Bounded Change Manifest

ACE v8 adds a deterministic, per-commit-SHA architecture catalog (`tools/ace/context-relations.mjs`, `tools/ace/context-catalog.mjs`) and a UTF-8 byte-bounded change manifest planner (`tools/ace/context-change.mjs`) on top of the frozen v7 baseline.

No analyzed TypeScript, JavaScript, SQL, Python, or YAML workflow file is executed, no network fetch is performed, and v7 behavior remains unchanged.

## 1. Contract & Format Compatibility

- Catalog schema: `formatVersion: 8`, `toolVersion: "ace-v8"`.
- Top-level catalog fields: `formatVersion`, `sha`, `tree`, `toolVersion`, `entries`, `relations`, `unresolved`, `negatives` (`{ count, sample[<=20] }`), `aliases` (`{ count, items }`), `wms` (`{ schemaPhase, phaseSource, profile, e2DefaultOff, e2OffIssues, runtimeGates[] }`), `warnings`, `skipped`, `summary`, and optional `cache`.
- Catalog CLI (`node tools/ace/context-catalog.mjs <sha40> [--base <sha40> --cache-dir <dir>] [--wms-phase <pre-wms|wms-e2>]`) fails closed when explicit `--wms-phase` or strict release evidence disagrees or is ambiguous (`Ambiguous or unverified WMS release evidence`).
- Change manifest CLI requires `catalog.formatVersion === 8` and `catalog.sha` matching the exact 40-hex `headSha` (missing, malformed, or mismatched `catalog.sha` fails closed).
- **Unidirectional incompatibility**:
  - v7 `plan()` (`tools/ace/context-budget.mjs:14`) rejects `formatVersion !== 7` (`Unsupported ACE graph format`).
  - v8 `context-change.mjs` rejects v7 graphs (`Unsupported ACE catalog format`).
- **Rollback**: Remove `tools/ace/context-relations.mjs`, `tools/ace/context-catalog.mjs`, `tools/ace/context-change.mjs`, `docs/ai/ACE-V8.md`, and the ACE v8 link section in `docs/ai/CONTEXT-DIAGNOSTICS.md`.

## 2. Entry Classification (`classified` vs `mapped`)

All cataloged entries carry `id`, `kind`, `path`, `line`, `blob`, `pattern`, `methods`, `module`, `area`, `operationId`, and a terminal classification `status` (`mapped`, `partial`, or `unresolved` with a typed `reason`):

- **Pages (`page`)**: non-demo `app/**/page.tsx` routes grouped by `area` (`dashboard` vs `public`/`auth`/`internal`).
- **Demo mirror (`demo`)**: `app/demo/**` routes isolated under `area: "demo"` and excluded from domain change manifests.
- **Handlers (`handler`)**: `app/api/**/route.ts` and external route handlers (`auth/callback`, `auth/confirm`, `regulatory/d/[token]`, `dashboard/tickets/[id]/adjunto`) expand to one independent catalog entry and stable `operationId` per exported HTTP method (`api:GET /api/docks` -> `op.v1:GET /api/docks`, `api:POST /api/docks` -> `op.v1:POST /api/docks`), independent of export declaration order or added sibling methods. `summary.handler` tracks per-method operation counts alongside `files`, `apiFiles`, and `externalFiles` (`52` handler files = `48` API + `4` external).
  - A handler is **only** `mapped` if it has an internal HTTP/navigation caller (`R2`, `R3`, `R4`, `R5`, `R10`), `partial` if only `R11` browser `<img>`/`<Image>` or dynamic method/multi-hop wrapper reaches it, and `unresolved` (`no-internal-caller`) otherwise — even when guarded by `proxy.ts` (`R12 gate`), tested (`R8`), or accessing Supabase (`R7`).
- **Server Actions (`action`)**: each exported function from `"use server"` files (`action:app/dashboard/tickets/actions.ts#createTicket`, etc.) tracks its own AST-scoped intra-file closure, emitting scoped `R1 import`, `R7 data`, `R10 nav`, and `R2`–`R5` edges instead of file-wide attribution.
- **Mobile (`mobile`)**: `mobile-driver/{App,RootApp,TripApp}.tsx`.
- **Data (`data`)**: Supabase `table:<name>` and `rpc:<name>` nodes linked from `.from(...)`/`.rpc(...)` and SQL definitions (`create table` / `create or replace function` / `create policy ... on`).
- **Policies (`policy`)**, **Tests (`test`)**, **CI (`ci`)**, **Config (`config`: `proxy.ts`, `next.config.ts`, `vercel.json`)**, **Assets (`asset`: `.css`)**, **Scripts (`script`)**, and **Support code (`code`)**.

100% classification coverage (e.g. `31/31` dashboard pages + `48/48` API + `4` external handlers) means every entry has an explicit deterministic state, not that every endpoint has an internal caller.

Module assignment (`wms`, `tms`, `mobile`, `tickets`, `traceability`, `customs`, `docks`, `customers`, `telematics`, `web-auth`, `shared`) uses an explicit declarative path/prefix map, never generic keyword heuristics.

## 3. Relation Rules (`R1`–`R12`) and Negative Filters (`N1`–`N6`)

| Rule | Pattern | Resulting status / kind |
| --- | --- | --- |
| `R1 import` | Static local/`@/`/CSS imports (`v7 analyze` paths + real 1-based AST statement lines + CSS `@import`, also emitted from `"use server"` actions and per-method handlers) | `mapped` (`import` / `asset`) |
| `R2 fetch` | `fetch("/api/...")` literal path + literal or default `GET` method | `mapped` with declared method; `partial` if method is non-literal/undeclared (`call`) |
| `R3 wrapper` | Exported wrapper passing param 0 to `fetch` (1-hop proof vs >1 hop) | `mapped` (1 hop), `partial` (>1 hop) (`call`) |
| `R4 const-endpoint` | Same-file route constant passed to `fetch` | `mapped` (`call`) |
| `R5 api-base` | `` `${BASE}/api/...` `` where `BASE` comes from `process.env` | `mapped` (`call`) |
| `R6 server-action` | `"use server"` import used in `action={...}` / direct call | `mapped` (`action`) |
| `R7 data` | `.from(table)` / `.rpc(fn)` matched to active SQL definitions | `mapped` on unique definition; `partial` when multiple or missing SQL defs (`data`/`policy`) |
| `R8 test` | `tests/*.test.ts` import (`mapped`) or `readFileSync` / policy literal (`partial`) | `mapped` / `partial` (`test`) |
| `R9 ci` | Strict v7 `.mjs` parser (unmodified) + explicit v8 bounded rule requiring `python3 scripts/**/verify-*.py --postgres` inside exact closed steps/run blocks + literal unaccredited sweep | `mapped` (`ci`) or diagnostic warning (`ci-unaccredited-verifier`) |
| `R10 nav` | `href`, `redirect()`, `permanentRedirect()`, `router.push`/`replace` toward internal routes/handlers (no inferred `R7` data dependencies) | `mapped` with `kind: "nav"`, never `call` |
| `R11 browser-get` | `<img src="/api/...">` / `<Image src=...>` | `partial` (`browser-get`) |
| `R12 gate` | `proxy.ts` protected lists and `next.config.ts` `redirects()` | `mapped` with `kind: "gate"`, never `call` |

**Negative filters (`N1`–`N6`)** ensure false patterns never emit calls or actions:
- `N1`: Visible endpoint documentation strings (e.g. `<code>GET /api/telematics/health</code>`).
- `N2`: External provider URLs / endpoints (e.g. `lib/telematics/providers.ts`, `https://...`).
- `N3`: Response-emitted URLs in API JSON payloads (`detailUrl`, `qrUrl`, `qrPayload`).
- `N4`: `proxy.ts` path arrays are `gate` guards, never API callers.
- `N5`: `<form action={ticketsPath}>` GET navigation, never a Server Action call.
- `N6`: Comments, CI step names, and unresolved `fetch(variable)`.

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

## 5. Known Static Coverage Limits (Slice 1 — Informative Only)

- **Bounded static analysis**: ACE v8 catalogs AST structure and bounded SQL statements; it never executes SQL, Next.js runtime code, RLS checks, or migrations against Postgres and does not replace live DB/CI verification.
- **Unresolved dynamic patterns**: computed URL `fetch(variable)`, multi-hop fetch wrappers (>1 hop without 1-hop proof), dynamic `execute` strings inside non-WMS tables, and non-exported local helpers remain `partial` or `unresolved` with typed reasons rather than guessed.
- **Conservative path-set cache invalidation**: adding or removing `.ts`/`.tsx`/`.js`/`.mjs` files updates `tsPathsDigest` across the tree, triggering conservative recomputation between commits with differing script/module path sets (while commits keeping the path set reuse unchanged cached blobs).

## 6. ML Foundation (Design Only — Inactive in v8)

ACE v8 defines only the versioned per-method `operationId` interface (`op.v1:GET /api/docks`, `op.v1:POST /api/docks`, `op.v1:action:tickets#createTicket`, `op.v1:page:/dashboard/tickets/[id]`). Any renamed operation allocates a new identifier with an explicit `OPERATION_ALIASES` / `aliases` record and never reuses a retired ID; in slice 1 (`b2b8910` and `f4d8157`), `OPERATION_ALIASES` has `0` entries (`aliases: { count: 0, items: [] }`).

No runtime instrumentation, metric persistence, or model scoring is active in slice 1. Future adoption follows four non-negotiable constraints:
- **Minimized offline data**: aggregated counts, p95 latency, error rate, and task completion time per tenant/profile only — zero payloads or user IDs, guarded by minimum aggregation thresholds.
- **Offline benchmark evaluation**: periodic offline Python evaluation against a rules/SQL baseline on held-out data; tree-based ranking may only ship if it outperforms the rules baseline.
- **Shadow rollout**: shadow mode first, human review, and an explicit runtime kill-switch.
- **Strict safety boundaries**: ML may rank suggestions only; it must never make authorization decisions or mutate critical flows (WMS stock writes, CMR issuance, or authentication). Existing platform request telemetry (`app/api/telemetry/event`, `lib/platform-telemetry.ts`) is cataloged read-only and never modified or read by ACE.
