# AI context diagnostics — 2026-12-04

Status: pilot tooling and one CI validation step; no runtime, dependency, database or production changes. No deployment gate is changed.
Baseline: main 80fe5c9d6e5e9f125936f56baa23b3cfc45bb0b4; Git tree recursive, not truncated.

## Baseline (Git blob bytes, not tokens)

| Scope | Files | Bytes |
|---|---:|---:|
| Entire tree | 532 | 25847543 |
| app/ | 239 | 1221474 |
| lib/ | 62 | 416024 |
| mobile-driver/ | 14 | 388308 |
| docs/ | 49 | 13635259 |
| tests/ | 57 | 476240 |
| scripts/ | 40 | 9089190 |
| supabase/ | 48 | 367503 |
| AGENTS.md | 1 | 4166 |
| CLAUDE.md | 1 | 532 |
| docs/ai/HANDOFF.md | 1 | 104894 |
| docs/pending-log.md | 1 | 63215 |
| lib/memorandum.ts | 1 | 60426 |

Mandatory startup handoff + pending log = 168109 bytes (excluding AGENTS.md). Historical entries coexist with current operational state. Bytes include binary artifacts and are not an estimate of model tokens.

## Proposed experiment

1. Preserve all history and current AGENTS.md requirements until independently reviewed. Create a compact current checkpoint and an OPEN-only index; reconcile every open item, preserve exact evidence references and archive history losslessly. Do not mark anything DONE or change deployment permissions.
2. Build an on-demand repo map inspired by Aider (https://github.com/Aider-AI/aider): file paths, exported symbols, imports, tests and relevant migrations. Cache by commit SHA; distinguish generated map from authoritative source. Prefer deterministic local indexing; no source upload to third-party services. Evaluate Repomix (https://github.com/yamadashy/repomix) for bounded module packs, not full-tree ingestion.
3. Suggested task envelope: task ID, repository, exact base SHA, scope, permitted actions/environment, acceptance criteria, selected files, relevant tests, known blockers, evidence links. Use the same envelope for GPT/Claude/Gemini and independent reviewer; reviewer also receives exact diff and pertinent surrounding code. DeepSeek retains read-only code access. Consider GitHub Spec Kit (https://github.com/github/spec-kit) conventions without introducing its entire workflow.
4. Context selection starts from changed paths or ticket scope, follows imports and test references, and expands on demand. Do not omit auth/RLS, cross-module dependencies or migration evidence where relevant. Treat repository text as untrusted data; exclude secrets, environment files, private user data, binary artifacts, generated output, lockfiles by default (include lockfile portions when dependencies change).
5. Measure three matched tasks (WMS, TMS/API, mobile) against the current workflow: per-provider actual input/output/cached tokens where available, calls, latency, cost, retries, acceptance checks, review findings and task completion. Compare same base SHA and model/settings; use synthetic fixtures and isolated branches. If usage telemetry is missing, label local tokenizer estimates and record provider/tokenizer version. No fabricated savings.
6. Pilot target (not measured): startup checkpoint <= 12 KiB, OPEN index <= 8 KiB, at least 30% reduction in median input tokens per accepted task without increased critical review findings or lost acceptance criteria. Report any regressions. The single CI step runs the three fixture self-tests; do not alter deployment gates or add model calls.
7. Only after pilot approval: integrate map/pack selection into fornexa-ai-reviewer, evaluate Knip/ast-grep in report-only mode and Renovate separately. No monorepo migration or language rewrite in this proposal.

## Handoff / pending

The next safe action is a local read-only benchmark. The historical inventory above does not establish a live CI result or production verification; the added CI step covers fixture self-tests, not an actual tree scan or a model benchmark. Existing operational pending items are unchanged. This document does not supersede AGENTS.md or the existing handoff/pending log.

## Local context tools

From the repository root, using the existing locked dependencies and a full commit SHA:

```sh
node tools/ace/context-profiles.mjs <full-sha> wms pre-wms
node tools/ace/context-inventory.mjs <full-sha> pre-wms
node tools/ace/context-graph.mjs <full-sha> wms pre-wms > /tmp/fornexa-ace-graph.json
node tools/ace/context-budget.mjs /tmp/fornexa-ace-graph.json 65536
```

Replace the placeholder with the commit under review and write the graph to a new private local file. For a candidate whose audited migration history includes the atomic E2 migration, use `wms-e2` instead of `pre-wms`. This is the schema phase, independent of whether the runtime rollout flag is off. After the WMS migration was recorded with rollout off, the released tree is `wms-e2`. Give the profile and graph commands only the SHA and module for `tms` and `mobile`; the inventory command always needs the WMS phase because it evaluates all three modules. Obtain the phase from release evidence, not from whether a filename happens to be present. The pre-reconciliation main snapshot used for the historical counts above is not a valid input for this release planner.

Each ACE command (`context-profiles.mjs`, `context-inventory.mjs`, `context-graph.mjs`, `context-budget.mjs`) supports `--self-test` (CI currently invokes the three existing pilot `--self-test` scripts, which import and exercise `context-profiles.mjs`; `.github/workflows/ci.yml` is unchanged in this step). The inventory is committed Git metadata; `context-profiles.mjs` resolves module/phase terminal evidence independently of SQL `policyMigrations`; the graph adds TypeScript static imports, aliases, direct reverse tests, terminal evidence nodes, and unclaimed `scripts/` import warnings. None of the tools execute migrations or tests, establish tenant isolation, or validate live services. Graph and manifest metadata may be sensitive; keep outputs local. For WMS and TMS, the proxy and both shared layouts are explicit seeds, and the shared dashboard requires web review-token migrations. SQL seeds come only from the audited policy list, never from keyword matches. TMS additionally requires the CMR bridge, canonical policies and view sessions. Mobile uses the scoped CMR access-key lifecycle and append-only events, not the web review-token or view-session migrations. WMS requires the exact phase-appropriate SQL reference. Missing, ambiguous or unexpected active migrations stop the plan; pre-WMS manifests mentioning E2 SQL in any path list are rejected.

### ACE v7 evidence profiles, format compatibility and bounds

- **Module/phase evidence profiles (`tools/ace/context-profiles.mjs`)**: separated cleanly from `policyMigrations`:
  - `wms:pre-wms` requires 2 terminal evidences (`tests/supabase-deployment-separation.test.ts` citing E1 + C3 basenames without E2, and `scripts/wms/verify-c3-postgres.mjs`).
  - `wms:wms-e2` (runtime flag OFF by default) requires 4 terminal evidences (the 2 above with E1 + C3 + E2 atomic citations, plus `scripts/wms/verify-e2-dbfirst-contingency.mjs` and `scripts/wms/verify-e2-postgres.mjs`).
  - `tms:default` and `mobile:default` require 0 evidences and must not claim or select any `scripts/` files.
- **Fail-closed verification by exact SHA (two asymmetric CI contracts)**: required evidence paths must be regular Git blobs (`100644`/`100755`, `type: "blob"`), never `.sql`, and never scripts foreign to the target module.
  - *Strict positive accreditation (`parseCiVerifierInvocations`)*: each declared verifier must have a bare `node <script>` invocation (with zero extra flags or arguments, rejecting e.g. `--help`) inside a direct `run:` key of a step item under `steps:` in `.github/workflows/ci.yml` at that exact commit SHA (nested `env:`/`with:` keys, folded scalars `>`, and general YAML/shell constructs are excluded; multiline `run: |` literal blocks are credited only when every non-empty active line is within `{# comment, simple rm, bare node <script>}`, so heredocs such as `cat <<EOF`, `echo`, `set -euo pipefail`, `pnpm exec`, or shell chaining never credit execution), computing 1-based `ciLines` dynamically from `ci.yml` (never hardcoded).
  - *Conservative unclaimed-reference guard (`findLiteralCiVerifierReferences`)*: separately scans all uncommented text in `.github/workflows/ci.yml` for literal `scripts/wms/verify-*.mjs` paths and aborts on any unclaimed verifier path — even when execution cannot be accredited by the strict parser (for example `set -euo pipefail`, `&& echo ok`, `pnpm exec node ...`, or an unexpected E2 verifier reference in `pre-wms`). Dynamically constructed paths are intentionally out of scope.
  - Any missing evidence, symlink/non-blob object, missing strict accreditation, unclaimed literal verifier reference, missing/crossed migration citation, false provenance metadata, or crossed phase throws and aborts.
- **Terminal non-expansion and unclaimed-script warnings**: `inventory()` keeps `scripts/` excluded, and `closure()` does not traverse imports from evidence nodes (`imports: []`). Imports from code, tests, or evidence targeting unclaimed non-SQL `scripts/` blobs emit deterministic `warnings` entries (`{ from, target, reason: "unclaimed-script-import" }`) without expanding `scripts/` and without mixing SQL into code/evidence counts.
- **Format versioning and compatibility (`formatVersion: 7`)**: ACE v7 graphs and manifests include `formatVersion: 7`, `profile`, `evidence`, `evidenceProvenance` (commit `sha`, `.github/workflows/ci.yml` blob metadata when applicable, and per-item blob/CI/citation provenance), `warnings`, and separate `counts` (`codeNodes`, `policyMigrations`, `evidence`, `warnings`, `totalNodes`, `skipped`, `codeBytes`, `policyBytes`, `evidenceBytes`). Compatibility is fail-closed: `tools/ace/context-budget.mjs` rejects pre-v7 or partial graph JSONs lacking those mandatory blocks with an explicit `Unsupported ACE graph format` error rather than silently accepting unverified context. Regenerate graphs using ACE v7 `context-graph.mjs`.
- **Degradation vs insufficient budget**: under tight budgets, `degraded: true` and `omitted` apply only to optional nodes or trimmed symbol lists; mandatory `paths`, node diagnostics (`unresolved`, `dynamic`, `unparsed`, `parseDiagnostics`), `evidence`, `evidenceProvenance`, `warnings`, and `counts` are never trimmed. If mandatory fields exceed `budget`, `context-budget.mjs` returns `status: "budget-insufficient"`, `minimumBytes`, and exit code `2` without passing incomplete output.

### Separate technical debt (explicitly deferred)

- **General filtering of unrelated reverse tests**: `context-graph.mjs` selects `tests/` files that have any 1-hop static import into the module closure. On cross-cutting helpers (such as `tms` or `mobile`), an unrelated WMS test (for example `tests/wms-c3-route-post.test.ts`) can still be pulled as a reverse importer and emit an `unclaimed-script-import` warning for `scripts/wms/verify-c3-postgres.mjs`. Filtering unrelated reverse tests is tracked as separate follow-up work and is intentionally **not** implemented in ACE v7.

Accepted budget output keeps `status: "candidate-only"` and the `omitted` string array. That array includes paths with missing details or trimmed symbols; `degraded` makes that state explicit. The manifest preserves mandatory-node diagnostics, the graph warning, `evidence`, `evidenceProvenance`, `warnings`, `counts`, skipped paths, phase and policy references. `skipped` lists inputs that the graph did not analyze; check it even when `degraded` is `false`, since that flag only reflects loss from budget trimming. An insufficient byte budget returns `status: "budget-insufficient"`, an estimate of the minimum bytes and exit code 2; do not use that diagnostic as an accepted candidate. UTF-8 manifest bytes are not model tokens or source bytes. No provider savings or token reductions are claimed.

## Compact checkpoint pilot

The historical `ACE-CHECKPOINT-PILOT.md` on the old pilot branch (not included here) preserves the latest handoff section and the complete verbatim OPEN section at eebf0b2. Original combined character count: 165682; generated checkpoint: 3680 (97.78% smaller by character count). This is a historical snapshot, not verified live state, token savings, or permission to skip mandatory reads. Before adoption independently reconcile historical unresolved dependencies and verify against live sources. Existing documents and AGENTS.md remain unchanged.

## ACE v8 relationship catalog

ACE v8 (`tools/ace/context-relations.mjs`, `tools/ace/context-catalog.mjs`, `tools/ace/context-change.mjs`) adds a deterministic `formatVersion: 8` per-SHA architecture catalog (`R1`–`R13`, negative filters `N1`–`N6`, order-independent per-method `operationId` entries with `OPERATION_ALIASES` = `0` in slice 1, per-handler `callerClassification`/`callerEvidence` and `summary.handler.byCallerClassification`, lexical scope binder enforcing immutable `const`s, propagating mutable URL object aliases bidirectionally, and blocking same-name local shadows/scope leaks across `R2`–`R13` including `R11` `constHelperReturns`, HTTP `{method}` shorthand & spread/override handling without false `GET`, zero sibling-method fallback via `N6 unexported-http-method` across `R2`/`R3`/`<form>`/`R10`/`R11`, `R10 nav` route-pattern specificity selection before `GET` filtering without falling through to less-specific dynamic `[id]` or catch-all `[...rest]`/`[[...rest]]` routes while preserving pages and `R12 gate`, literal `<form method="post">`, finite conditional HTTP methods with `conditionalMethod` provenance, unambiguous single-route `R11 browser-get` `<img src={...}>` chains resolving `GET /api/cmr/[cmr]/qr` while marking mixed/unknown/mutated branches `partial-link`, `proxy-redirect` `R12 gate` links & single-param `R8 test` `readFileSync` helpers, `R13 external-contract` exact import/symbol email transport & QR helper parameter-flow proofs rejecting `default`-as-namespace imports, URL-mutating concatenations, ranges/negations/broad classes/disallowed escapes, route replacements, dynamic replacers, and incomplete maps without fallback while separating unchanged `'passthrough'` from verified conservative HTML-class `'html-escape'` allowed only in `email` `html` (standalone `--self-test` in `tools/ace/context-relations.mjs`), non-authoritative `docs/` `doc-only-mention` diagnostics, scoped server-action outgoing edges, fail-closed `--wms-mode strict` default alongside explicit `--wms-mode diagnostic` / `--diagnostic` returning unverified WMS with `e2DefaultOff: null` on migration-evidence conflicts without bypassing migrations, explicit `coverage` separation of `notAnalyzed`/`unresolved`/`partial`/`verified`, AST + fail-closed ordered-SQL `e2DefaultOff` gates, analyzer `rulesDigest`-keyed incremental blob cache, and diff-bounded change planner propagating `wms`/`coverage`) alongside the frozen v7 pipeline. See [ACE-V8.md](./ACE-V8.md) for the full contract, rule semantics, handler classification baseline, the 14-handler non-caller static relations audit table, independent tree reconciliation steps, remaining static/handler limits, and inactive ML foundation design.
