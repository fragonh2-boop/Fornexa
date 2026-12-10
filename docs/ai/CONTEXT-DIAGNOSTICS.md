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
node tools/ace/context-inventory.mjs <full-sha> pre-wms
node tools/ace/context-graph.mjs <full-sha> wms pre-wms > /tmp/fornexa-ace-graph.json
node tools/ace/context-budget.mjs /tmp/fornexa-ace-graph.json 65536
```

Replace the placeholder with the commit under review and write the graph to a new private local file. For a candidate whose audited migration history includes the atomic E2 migration, use `wms-e2` instead of `pre-wms`. This is the schema phase, independent of whether the runtime rollout flag is off. After the WMS migration was recorded with rollout off, the released tree is `wms-e2`. Give the graph command only the SHA and module for `tms` and `mobile`; the inventory command always needs the WMS phase because it evaluates all three modules. Obtain the phase from release evidence, not from whether a filename happens to be present. The pre-reconciliation main snapshot used for the historical counts above is not a valid input for this release planner.

Each command supports `--self-test`. The inventory is committed Git metadata; the graph adds TypeScript static imports, aliases and relevant tests. It does not execute migrations or tests, establish tenant isolation, or validate live services. Graph and manifest metadata may be sensitive; keep outputs local. For WMS and TMS, the proxy and both shared layouts are explicit seeds, and the shared dashboard requires web review-token migrations. SQL seeds come only from the audited policy list, never from keyword matches. TMS additionally requires the CMR bridge, canonical policies and view sessions. Mobile uses the scoped CMR access-key lifecycle and append-only events, not the web review-token or view-session migrations. WMS requires the exact phase-appropriate SQL reference. Missing, ambiguous or unexpected active migrations stop the plan; pre-WMS manifests mentioning E2 SQL in any path list are rejected.

Accepted budget output keeps `status: "candidate-only"` and the `omitted` string array. That array includes paths with missing details or trimmed symbols; `degraded` makes that state explicit. The manifest preserves mandatory-node diagnostics, the graph warning, skipped paths, phase and policy references. `skipped` lists inputs that the graph did not analyze; check it even when `degraded` is `false`, since that flag only reflects loss from budget trimming. An insufficient byte budget returns `status: "budget-insufficient"`, an estimate of the minimum bytes and exit code 2; do not use that diagnostic as an accepted candidate. UTF-8 manifest bytes are not model tokens or source bytes. No provider savings have been measured.

## Compact checkpoint pilot

The historical `ACE-CHECKPOINT-PILOT.md` on the old pilot branch (not included here) preserves the latest handoff section and the complete verbatim OPEN section at eebf0b2. Original combined character count: 165682; generated checkpoint: 3680 (97.78% smaller by character count). This is a historical snapshot, not verified live state, token savings, or permission to skip mandatory reads. Before adoption independently reconcile historical unresolved dependencies and verify against live sources. Existing documents and AGENTS.md remain unchanged.
