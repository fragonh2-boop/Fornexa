# AI context diagnostics — 2026-12-04

Status: proposal only; no runtime, dependency, CI, database or production changes.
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
6. Pilot target (not measured): startup checkpoint <= 12 KiB, OPEN index <= 8 KiB, at least 30% reduction in median input tokens per accepted task without increased critical review findings or lost acceptance criteria. Report any regressions. Do not alter CI or deployment gates.
7. Only after pilot approval: integrate map/pack selection into fornexa-ai-reviewer, evaluate Knip/ast-grep in report-only mode and Renovate separately. No monorepo migration or language rewrite in this proposal.

## Handoff / pending

The next safe action is a local read-only benchmark and independent review of this proposal. No tests, builds, live CI checks, migrations, production verification or deployments were performed as part of this inventory. Existing operational pending items are unchanged. This document does not supersede AGENTS.md or the existing handoff/pending log.

## Metadata-only prototype (2026-12-04)

`node tools/ace/context-inventory.mjs --self-test` tests the parser and path exclusions with synthetic inputs. `node tools/ace/context-inventory.mjs 80fe5c9d6e5e9f125936f56baa23b3cfc45bb0b4` inventories a committed tree locally without reading file contents, calling APIs or modifying the checkout. The initial GitHub tree analysis identified 370 extension/path-eligible files (2,375,470 bytes), including WMS 20 (379,524 bytes), TMS 30 (198,057 bytes), mobile 14 (121,574 bytes). Groups can overlap; prototype has additional sensitive-path and symlink exclusions, so rerun locally before comparing. This is a seed list, not a complete dependency graph or a token benchmark. Never send these seed lists alone as sufficient implementation/review context. Next: resolve TypeScript imports and aliases, explicitly include auth/RLS, tests and relevant SQL, and measure provider usage on matched synthetic tasks. No provider traffic or runtime deployment authorized by this proposal.

## Static graph prototype

Run `node tools/ace/context-graph.mjs --self-test` after installing the existing locked dependencies. Run `node tools/ace/context-graph.mjs 80fe5c9d6e5e9f125936f56baa23b3cfc45bb0b4 wms` (or `tms`, `mobile`) from the repository root. Uses the existing TypeScript AST parser and committed Git blobs; follows static local imports, root aliases and direct reverse test imports. Reports unresolved imports and dynamic expressions. Does not resolve every TypeScript/Expo configuration, SQL/RLS, runtime dependencies or all exports. No code text is emitted, but metadata may be sensitive; keep output local. Tests are included but not executed in this session. No actual token savings measured. Next: execute self-tests, validate against real module graphs, reconcile compact handoff and OPEN register, then benchmark provider usage. No production changes.

## Compact checkpoint pilot

ACE-CHECKPOINT-PILOT.md preserves the latest handoff section and the complete verbatim OPEN section at eebf0b2. Original combined character count: 165682; generated checkpoint: 3680 (97.78% smaller by character count). This is a historical snapshot, not verified live state, token savings, or permission to skip mandatory reads. Before adoption independently reconcile historical unresolved dependencies and verify against live sources. Existing documents and AGENTS.md remain unchanged.
