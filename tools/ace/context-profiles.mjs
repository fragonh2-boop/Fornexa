// ACE v7: module/phase evidence profiles separated from SQL policyMigrations.
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';

export const CONTEXT_FORMAT_VERSION = 7;

export const WMS_POLICY_BASENAMES = Object.freeze({
  e1: '20261017110000_wms_e1_core.sql',
  c3: '20261019120000_wms_c3_server_load_controls.sql',
  e2: '20261208120000_wms_e2_replenishment_atomic.sql',
});

export const MODULE_PROFILES = Object.freeze({
  wms: Object.freeze({
    'pre-wms': Object.freeze({
      profile: 'wms:pre-wms',
      module: 'wms',
      phase: 'pre-wms',
      runtimeFlag: 'E2_OFF_PRE_WMS',
      ciVerifierPattern: /^scripts\/wms\/verify-[A-Za-z0-9._-]+\.mjs$/,
      evidence: Object.freeze([
        Object.freeze({
          path: 'scripts/wms/verify-c3-postgres.mjs',
          kind: 'verifier',
          role: 'ci-postgres-verifier',
        }),
        Object.freeze({
          path: 'tests/supabase-deployment-separation.test.ts',
          kind: 'test',
          role: 'deployment-separation-test',
          requiredCitations: Object.freeze([WMS_POLICY_BASENAMES.e1, WMS_POLICY_BASENAMES.c3]),
          forbiddenCitations: Object.freeze([WMS_POLICY_BASENAMES.e2]),
        }),
      ]),
    }),
    'wms-e2': Object.freeze({
      profile: 'wms:wms-e2',
      module: 'wms',
      phase: 'wms-e2',
      runtimeFlag: 'E2_RUNTIME_OFF_DEFAULT',
      ciVerifierPattern: /^scripts\/wms\/verify-[A-Za-z0-9._-]+\.mjs$/,
      evidence: Object.freeze([
        Object.freeze({
          path: 'scripts/wms/verify-c3-postgres.mjs',
          kind: 'verifier',
          role: 'ci-postgres-verifier',
        }),
        Object.freeze({
          path: 'scripts/wms/verify-e2-dbfirst-contingency.mjs',
          kind: 'verifier',
          role: 'ci-e2-contingency-verifier',
        }),
        Object.freeze({
          path: 'scripts/wms/verify-e2-postgres.mjs',
          kind: 'verifier',
          role: 'ci-e2-postgres-verifier',
        }),
        Object.freeze({
          path: 'tests/supabase-deployment-separation.test.ts',
          kind: 'test',
          role: 'deployment-separation-test',
          requiredCitations: Object.freeze([
            WMS_POLICY_BASENAMES.e1,
            WMS_POLICY_BASENAMES.c3,
            WMS_POLICY_BASENAMES.e2,
          ]),
          forbiddenCitations: Object.freeze([]),
        }),
      ]),
    }),
  }),
  tms: Object.freeze({
    'not-applicable': Object.freeze({
      profile: 'tms:default',
      module: 'tms',
      phase: 'not-applicable',
      runtimeFlag: null,
      ciVerifierPattern: null,
      evidence: Object.freeze([]),
    }),
  }),
  mobile: Object.freeze({
    'not-applicable': Object.freeze({
      profile: 'mobile:default',
      module: 'mobile',
      phase: 'not-applicable',
      runtimeFlag: null,
      ciVerifierPattern: null,
      evidence: Object.freeze([]),
    }),
  }),
});

const SHA_RE = /^[a-f0-9]{40}$/;
const REGULAR_MODES = new Set(['100644', '100755']);
const MAX_EVIDENCE_BYTES = 512 * 1024;
const WmsE2SqlRe = /^supabase\/migrations\/\d{8}(?:\d{6})?_wms_e2_[a-z0-9_]+\.sql$/;

export function resolveModuleProfile(module, wmsPhase) {
  if (!Object.hasOwn(MODULE_PROFILES, module)) {
    throw new Error(`Unsupported module for ACE profile: ${String(module)}`);
  }
  if (module === 'wms') {
    if (wmsPhase !== 'pre-wms' && wmsPhase !== 'wms-e2') {
      throw new Error('WMS requires explicit schema phase: pre-wms or wms-e2');
    }
    return MODULE_PROFILES.wms[wmsPhase];
  }
  if (wmsPhase !== undefined && wmsPhase !== 'not-applicable') {
    throw new Error('Schema phase applies only to wms');
  }
  return MODULE_PROFILES[module]['not-applicable'];
}

export function validateEvidencePath(path, module) {
  if (typeof path !== 'string' || !path.length || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
    throw new Error(`Invalid evidence path: ${String(path)}`);
  }
  const segs = path.split('/');
  if (segs.some(s => !s || s === '.' || s === '..')) {
    throw new Error(`Normalized segments required in evidence path: ${path}`);
  }
  if (path.endsWith('.sql')) {
    throw new Error(`Evidence path must not be SQL: ${path}`);
  }
  if (path.startsWith('tests/')) {
    if (!/\.(?:ts|mts|js|mjs)$/.test(path)) {
      throw new Error(`Unsupported test evidence extension: ${path}`);
    }
    return;
  }
  if (path.startsWith('scripts/')) {
    if (module !== 'wms') {
      throw new Error(`Script evidence is not permitted for module ${module}: ${path}`);
    }
    if (!/^scripts\/wms\/[A-Za-z0-9._/-]+\.mjs$/.test(path)) {
      throw new Error(`Evidence script foreign to module wms or invalid type: ${path}`);
    }
    return;
  }
  throw new Error(`Evidence path outside tests/ or scripts/${module}/: ${path}`);
}

export function parseGitTree(rawLsTree) {
  if (typeof rawLsTree !== 'string') {
    throw new Error('Git ls-tree output must be a string');
  }
  const treeByPath = new Map();
  for (const line of rawLsTree.split('\0')) {
    if (!line) continue;
    const match = line.match(/^(\d{6}) (blob|tree|commit) ([a-f0-9]{40})\s+(\d+|-)\t(.+)$/);
    if (!match) {
      throw new Error(`Unrecognized git ls-tree entry: ${line}`);
    }
    const [, mode, type, blobSha, sizeText, path] = match;
    if (treeByPath.has(path)) {
      throw new Error(`Duplicate git tree path: ${path}`);
    }
    const bytes = sizeText === '-' ? null : Number(sizeText);
    treeByPath.set(path, { mode, type, blobSha, bytes, path });
  }
  return treeByPath;
}

function assertRegularBlobEntry(entry, label) {
  if (!entry) {
    throw new Error(`Missing required regular blob in commit tree: ${label}`);
  }
  if (entry.type !== 'blob' || !REGULAR_MODES.has(entry.mode) || !SHA_RE.test(entry.blobSha) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
    throw new Error(`Non-regular git object for ${label}: mode=${entry.mode} type=${entry.type}`);
  }
  return entry;
}

function stripUnquotedHashComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inSingle) {
      if (ch === "'") {
        if (line[i + 1] === "'") {
          i++;
          continue;
        }
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

const DIRECT_NODE_RE = /^node\s+(?:'([^'\r\n]+)'|"([^"\r\n$`\\]+)"|([^\s'"`\\;&|<>()$]+))$/;
const SAFE_RM_RE = /^rm(?:\s+-[A-Za-z]+)*(?:\s+[A-Za-z0-9._/-]+)+$/;
const LITERAL_WMS_VERIFIER_RE = /(?<![A-Za-z0-9_.-])(?:\.\/)?(scripts\/wms\/verify-[A-Za-z0-9._-]+\.mjs)(?![A-Za-z0-9._/-])/g;

function parseDirectNodeScript(cmd) {
  const m = cmd.match(DIRECT_NODE_RE);
  if (!m) return null;
  const rawScript = m[1] ?? m[2] ?? m[3];
  if (rawScript.startsWith('-')) return null;
  return rawScript.replace(/^\.\//, '');
}

/**
 * Conservative scan over uncommented CI text for literal verifier paths (e.g. `scripts/wms/verify-*.mjs`),
 * used to fail closed on any unclaimed literal verifier even when execution cannot be accredited.
 * Dynamically constructed paths are out of scope and intentionally not evaluated.
 */
export function findLiteralCiVerifierReferences(ciSource, pattern = /^scripts\/wms\/verify-[A-Za-z0-9._-]+\.mjs$/) {
  if (typeof ciSource !== 'string') {
    throw new Error('CI workflow source must be a string');
  }
  const byScript = new Map();
  const lines = ciSource.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const active = stripUnquotedHashComment(lines[i]);
    if (!active.trim()) continue;
    LITERAL_WMS_VERIFIER_RE.lastIndex = 0;
    let match;
    while ((match = LITERAL_WMS_VERIFIER_RE.exec(active)) !== null) {
      const scriptPath = match[1];
      if (!pattern.test(scriptPath)) continue;
      let list = byScript.get(scriptPath);
      if (!list) {
        list = [];
        byScript.set(scriptPath, list);
      }
      if (!list.includes(lineNum)) list.push(lineNum);
    }
  }
  return byScript;
}

/**
 * Parses an explicit, fail-closed `steps` / `run` subset in `.github/workflows/ci.yml`:
 * - `run` must be a direct key of a step item under `steps:` (ignoring nested `env:`/`with:`/`run:` keys).
 * - Inline `run: node <script>` must be a bare `node` script invocation with zero extra arguments (no `--help`, no shell chaining).
 * - Multiline `run: |` accepts only literal scalars (`|`, `|-`, `|+`) — never folded `>` — and
 *   requires the entire block body to stay inside `{comments, simple rm, bare node <script>}`;
 *   any heredoc (`cat <<EOF`), `cat`/`echo`, extra arguments, or shell control flow voids all credits for that block.
 */
export function parseCiVerifierInvocations(ciSource, pattern = /^scripts\/wms\/verify-[A-Za-z0-9._-]+\.mjs$/) {
  if (typeof ciSource !== 'string') {
    throw new Error('CI workflow source must be a string');
  }
  const byScript = new Map();
  const lines = ciSource.split(/\r?\n/);

  let stepsIndent = null;
  let stepSeqIndent = null;
  let stepKeyIndent = null;
  let runBlockIndent = null;
  let runBlockSafe = true;
  let runBlockPending = [];

  const addHit = (scriptPath, lineNum) => {
    if (!scriptPath || !pattern.test(scriptPath)) return;
    let list = byScript.get(scriptPath);
    if (!list) {
      list = [];
      byScript.set(scriptPath, list);
    }
    if (!list.includes(lineNum)) list.push(lineNum);
  };

  const flushRunBlock = () => {
    if (runBlockIndent !== null && runBlockSafe) {
      for (const [scriptPath, lineNum] of runBlockPending) {
        addHit(scriptPath, lineNum);
      }
    }
    runBlockIndent = null;
    runBlockSafe = true;
    runBlockPending = [];
  };

  const handleDirectStepKey = (keySlice, keyIndent, lineNum) => {
    const runMatch = keySlice.match(/^run\s*:\s*(.*)$/);
    if (!runMatch) return;
    const rhs = runMatch[1].trim();
    if (/^\|[+-]?\d*$/.test(rhs)) {
      runBlockIndent = keyIndent;
      runBlockSafe = true;
      runBlockPending = [];
      return;
    }
    // Reject folded scalars (`>`, `>-`, `>+`) and arbitrary inline shell.
    if (!rhs || /^>[+-]?\d*$/.test(rhs)) return;
    const scriptPath = parseDirectNodeScript(rhs);
    if (scriptPath) addHit(scriptPath, lineNum);
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const active = stripUnquotedHashComment(lines[i]);
    const trimmed = active.trim();
    if (!trimmed) continue;
    const indent = active.search(/\S/);

    if (runBlockIndent !== null) {
      if (indent > runBlockIndent) {
        if (runBlockSafe) {
          const scriptPath = parseDirectNodeScript(trimmed);
          if (scriptPath !== null) {
            runBlockPending.push([scriptPath, lineNum]);
          } else if (!SAFE_RM_RE.test(trimmed)) {
            runBlockSafe = false;
            runBlockPending = [];
          }
        }
        continue;
      }
      flushRunBlock();
    }

    if (stepsIndent !== null && indent <= stepsIndent) {
      stepsIndent = null;
      stepSeqIndent = null;
      stepKeyIndent = null;
    }

    if (stepsIndent === null) {
      if (/^\s*steps\s*:\s*$/.test(active)) {
        stepsIndent = indent;
        stepSeqIndent = null;
        stepKeyIndent = null;
      }
      continue;
    }

    const itemMatch = active.match(/^(\s*)-(.*)$/);
    if (itemMatch) {
      const dashIndent = itemMatch[1].length;
      const afterDash = itemMatch[2];
      const validSeqDash = dashIndent >= stepsIndent && (!afterDash.length || /^\s/.test(afterDash));
      if (validSeqDash && (stepSeqIndent === null || dashIndent === stepSeqIndent)) {
        stepSeqIndent = dashIndent;
        stepKeyIndent = null;
        if (afterDash.trim()) {
          const leadingAfter = afterDash.search(/\S/);
          const keyIndent = dashIndent + 1 + leadingAfter;
          stepKeyIndent = keyIndent;
          handleDirectStepKey(active.slice(keyIndent), keyIndent, lineNum);
        }
        continue;
      }
    }

    if (stepSeqIndent !== null && indent > stepSeqIndent) {
      if (stepKeyIndent === null) {
        stepKeyIndent = indent;
      }
      if (indent === stepKeyIndent) {
        handleDirectStepKey(trimmed, indent, lineNum);
      }
    }
  }
  flushRunBlock();
  return byScript;
}

/** Extracts active (non-comment) string and template literal values via TypeScript scanner. */
export function extractActiveStringLiterals(source, filePath = 'test.ts') {
  if (typeof source !== 'string') {
    throw new Error(`Invalid source for literal extraction: ${filePath}`);
  }
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
  const values = new Set();
  for (;;) {
    const tok = scanner.scan();
    if (tok === ts.SyntaxKind.EndOfFileToken) break;
    if (
      tok === ts.SyntaxKind.StringLiteral ||
      tok === ts.SyntaxKind.NoSubstitutionTemplateLiteral ||
      tok === ts.SyntaxKind.TemplateHead ||
      tok === ts.SyntaxKind.TemplateMiddle ||
      tok === ts.SyntaxKind.TemplateTail
    ) {
      values.add(scanner.getTokenValue());
    }
  }
  return values;
}

/**
 * Resolves a local/alias specifier to an existing non-SQL `scripts/...` blob in
 * `treeByPath` without adding `scripts/` into normal code graph expansion.
 */
export function resolveScriptImportTarget(fromPath, spec, treeByPath) {
  if (typeof spec !== 'string') return null;
  const local = spec.startsWith('./') || spec.startsWith('../');
  const alias = spec.startsWith('@/');
  if (!local && !alias) return null;
  if (alias && fromPath.startsWith('mobile-driver/')) return null;
  const base = posix.normalize(alias ? spec.slice(2) : posix.join(posix.dirname(fromPath), spec));
  if (base.startsWith('../') || base.startsWith('/') || !base.startsWith('scripts/')) return null;
  const stems = [base, base.replace(/\.(mjs|js|jsx|mts|ts)$/, '')];
  const exts = ['.ts', '.mts', '.tsx', '.js', '.mjs', '.py'];
  const candidates = [...new Set(stems.flatMap(p => [p, ...exts.map(e => p + e), ...exts.map(e => p + '/index' + e)]))];
  for (const cand of candidates) {
    if (cand.endsWith('.sql')) continue;
    const hit = treeByPath.get(cand);
    if (hit && hit.type === 'blob') return cand;
  }
  return null;
}

/**
 * Emits sorted deterministic warnings for imports targeting unclaimed `scripts/` blobs
 * without expanding `scripts/` into the graph.
 */
export function collectUnclaimedScriptWarnings(nodes, treeByPath, claimedEvidenceSet) {
  const seen = new Set();
  const warnings = [];
  for (const node of nodes) {
    if (!node || typeof node.path !== 'string' || node.path.endsWith('.sql')) continue;
    for (const spec of node.unresolved ?? []) {
      const target = resolveScriptImportTarget(node.path, spec, treeByPath);
      if (!target || claimedEvidenceSet.has(target)) continue;
      const key = `${node.path}=>${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      warnings.push({
        from: node.path,
        target,
        reason: 'unclaimed-script-import',
      });
    }
  }
  warnings.sort((a, b) => a.from.localeCompare(b.from) || a.target.localeCompare(b.target));
  return warnings;
}

/**
 * Resolves and fail-closed verifies terminal evidence and provenance for a commit SHA.
 */
export function resolveProfileEvidence({ sha, module, wmsPhase, lsTreeRaw, readBlob }) {
  if (!SHA_RE.test(sha ?? '')) {
    throw new Error(`Full 40-char commit SHA required, received: ${String(sha)}`);
  }
  const profile = resolveModuleProfile(module, wmsPhase);
  const treeByPath = lsTreeRaw instanceof Map ? lsTreeRaw : parseGitTree(lsTreeRaw);

  if (profile.phase === 'pre-wms') {
    for (const path of treeByPath.keys()) {
      if (WmsE2SqlRe.test(path)) {
        throw new Error(`Crossed phase pre-wms: tree already contains E2 migration ${path}`);
      }
    }
  }

  let ciWorkflowMeta = null;
  let ciInvocations = new Map();
  if (profile.ciVerifierPattern) {
    const ciEntry = assertRegularBlobEntry(treeByPath.get('.github/workflows/ci.yml'), '.github/workflows/ci.yml');
    ciWorkflowMeta = {
      path: '.github/workflows/ci.yml',
      blobSha: ciEntry.blobSha,
      mode: ciEntry.mode,
      bytes: ciEntry.bytes,
    };
    const ciSource = readBlob(ciEntry.blobSha, '.github/workflows/ci.yml');
    ciInvocations = parseCiVerifierInvocations(ciSource, profile.ciVerifierPattern);
    const ciLiteralRefs = findLiteralCiVerifierReferences(ciSource, profile.ciVerifierPattern);

    const expectedVerifiers = new Set(profile.evidence.filter(e => e.kind === 'verifier').map(e => e.path));
    for (const [ciScript, ciLines] of ciInvocations.entries()) {
      if (!expectedVerifiers.has(ciScript)) {
        throw new Error(`Unclaimed WMS verifier in CI for ${profile.profile}: ${ciScript} at line ${ciLines.join(',')}`);
      }
    }
    for (const [ciScript, ciLines] of ciLiteralRefs.entries()) {
      if (!expectedVerifiers.has(ciScript)) {
        throw new Error(`Unclaimed WMS verifier reference in CI for ${profile.profile}: ${ciScript} at line ${ciLines.join(',')}`);
      }
    }
  }

  const evidence = [];
  const provenanceItems = {};

  for (const spec of profile.evidence) {
    validateEvidencePath(spec.path, profile.module);
    const entry = assertRegularBlobEntry(treeByPath.get(spec.path), spec.path);
    if (entry.bytes > MAX_EVIDENCE_BYTES) {
      throw new Error(`Mandatory evidence exceeds byte limit (${entry.bytes}): ${spec.path}`);
    }

    const item = {
      path: spec.path,
      kind: spec.kind,
      role: spec.role,
      blobSha: entry.blobSha,
      mode: entry.mode,
      type: entry.type,
      bytes: entry.bytes,
    };

    if (spec.kind === 'verifier') {
      const lines = ciInvocations.get(spec.path);
      if (!lines || !lines.length) {
        throw new Error(`Declared verifier lacks active CI invocation in .github/workflows/ci.yml: ${spec.path}`);
      }
      item.ciLines = [...lines];
    }

    if (spec.kind === 'test' && (spec.requiredCitations?.length || spec.forbiddenCitations?.length)) {
      const testSource = readBlob(entry.blobSha, spec.path);
      const activeStrings = extractActiveStringLiterals(testSource, spec.path);
      for (const req of spec.requiredCitations) {
        const sqlPath = `supabase/migrations/${req}`;
        assertRegularBlobEntry(treeByPath.get(sqlPath), sqlPath);
        if (!activeStrings.has(req)) {
          throw new Error(`Separation test ${spec.path} missing required policy citation for ${profile.profile}: ${req}`);
        }
      }
      for (const forb of spec.forbiddenCitations ?? []) {
        if (activeStrings.has(forb)) {
          throw new Error(`Crossed schema phase: separation test ${spec.path} cites forbidden policy ${forb} for ${profile.profile}`);
        }
      }
      item.requiredCitations = [...spec.requiredCitations];
    }

    evidence.push(item);
    provenanceItems[spec.path] = {
      sha,
      profile: profile.profile,
      kind: item.kind,
      blobSha: item.blobSha,
      mode: item.mode,
      type: item.type,
      bytes: item.bytes,
      ...(item.ciLines ? { ciLines: [...item.ciLines] } : {}),
      ...(item.requiredCitations ? { requiredCitations: [...item.requiredCitations] } : {}),
    };
  }

  evidence.sort((a, b) => a.path.localeCompare(b.path));

  return {
    formatVersion: CONTEXT_FORMAT_VERSION,
    profile: {
      profile: profile.profile,
      module: profile.module,
      phase: profile.phase,
      runtimeFlag: profile.runtimeFlag,
    },
    evidence,
    evidenceProvenance: {
      formatVersion: CONTEXT_FORMAT_VERSION,
      sha,
      module: profile.module,
      phase: profile.phase,
      profile: profile.profile,
      runtimeFlag: profile.runtimeFlag,
      ciWorkflow: ciWorkflowMeta,
      items: provenanceItems,
    },
    treeByPath,
  };
}

/**
 * Pure validation of a graph's mandatory ACE v7 profile, evidence, provenance, warnings,
 * and counts blocks (used by context-budget.mjs without invoking git).
 */
export function validateProfileBlock(graph) {
  if (!graph || typeof graph !== 'object') {
    throw new Error('Invalid graph payload');
  }
  if (
    graph.formatVersion !== CONTEXT_FORMAT_VERSION ||
    !graph.profile || typeof graph.profile !== 'object' ||
    !Array.isArray(graph.evidence) ||
    !graph.evidenceProvenance || typeof graph.evidenceProvenance !== 'object' ||
    !Array.isArray(graph.warnings) ||
    !graph.counts || typeof graph.counts !== 'object'
  ) {
    throw new Error(
      `Unsupported ACE graph format: expected formatVersion ${CONTEXT_FORMAT_VERSION} with mandatory profile, evidence, evidenceProvenance, warnings, and counts blocks`,
    );
  }

  if (!SHA_RE.test(graph.sha ?? '')) {
    throw new Error('Invalid graph SHA');
  }

  const expectedProfile = resolveModuleProfile(
    graph.module,
    graph.module === 'wms' ? graph.policyPhase : graph.policyPhase === 'not-applicable' ? undefined : graph.policyPhase,
  );

  if (
    graph.profile.profile !== expectedProfile.profile ||
    graph.profile.module !== expectedProfile.module ||
    graph.profile.phase !== expectedProfile.phase ||
    graph.profile.runtimeFlag !== expectedProfile.runtimeFlag
  ) {
    throw new Error(`Profile metadata mismatch: expected ${expectedProfile.profile}`);
  }

  const prov = graph.evidenceProvenance;
  if (
    prov.formatVersion !== CONTEXT_FORMAT_VERSION ||
    prov.sha !== graph.sha ||
    prov.module !== expectedProfile.module ||
    prov.phase !== expectedProfile.phase ||
    prov.profile !== expectedProfile.profile ||
    prov.runtimeFlag !== expectedProfile.runtimeFlag ||
    !prov.items || typeof prov.items !== 'object' || Array.isArray(prov.items)
  ) {
    throw new Error('False or inconsistent evidence provenance header');
  }

  const expectsVerifiers = expectedProfile.evidence.some(e => e.kind === 'verifier');
  if (expectsVerifiers) {
    const ci = prov.ciWorkflow;
    if (
      !ci || ci.path !== '.github/workflows/ci.yml' ||
      !SHA_RE.test(ci.blobSha ?? '') ||
      !REGULAR_MODES.has(ci.mode) ||
      !Number.isSafeInteger(ci.bytes) || ci.bytes <= 0
    ) {
      throw new Error('False or missing CI workflow provenance');
    }
  } else if (prov.ciWorkflow !== null) {
    throw new Error(`Unexpected CI workflow provenance for profile ${expectedProfile.profile}`);
  }

  const expectedSpecs = new Map(expectedProfile.evidence.map(spec => [spec.path, spec]));
  if (graph.evidence.length !== expectedSpecs.size || Object.keys(prov.items).length !== expectedSpecs.size) {
    throw new Error(`Evidence count mismatch for ${expectedProfile.profile}: expected ${expectedSpecs.size}, got ${graph.evidence.length}`);
  }

  const seenPaths = new Set();
  for (const ev of graph.evidence) {
    if (!ev || typeof ev !== 'object') {
      throw new Error('Invalid evidence entry');
    }
    validateEvidencePath(ev.path, expectedProfile.module);
    if (seenPaths.has(ev.path)) {
      throw new Error(`Duplicate evidence entry: ${ev.path}`);
    }
    seenPaths.add(ev.path);

    const expectedSpec = expectedSpecs.get(ev.path);
    if (!expectedSpec) {
      throw new Error(`Undeclared or cross-profile evidence entry: ${ev.path}`);
    }
    if (
      ev.kind !== expectedSpec.kind ||
      ev.role !== expectedSpec.role ||
      !SHA_RE.test(ev.blobSha ?? '') ||
      !REGULAR_MODES.has(ev.mode) ||
      ev.type !== 'blob' ||
      !Number.isSafeInteger(ev.bytes) || ev.bytes < 0 || ev.bytes > MAX_EVIDENCE_BYTES
    ) {
      throw new Error(`Invalid evidence blob metadata for ${ev.path}`);
    }

    const pItem = prov.items[ev.path];
    if (
      !pItem || typeof pItem !== 'object' ||
      pItem.sha !== graph.sha ||
      pItem.profile !== expectedProfile.profile ||
      pItem.kind !== ev.kind ||
      pItem.blobSha !== ev.blobSha ||
      pItem.mode !== ev.mode ||
      pItem.type !== ev.type ||
      pItem.bytes !== ev.bytes
    ) {
      throw new Error(`False provenance entry for evidence ${ev.path}`);
    }

    if (expectedSpec.kind === 'verifier') {
      if (
        !Array.isArray(ev.ciLines) || !ev.ciLines.length ||
        ev.ciLines.some((n, idx, arr) => !Number.isSafeInteger(n) || n < 1 || (idx > 0 && n <= arr[idx - 1])) ||
        !Array.isArray(pItem.ciLines) ||
        JSON.stringify(pItem.ciLines) !== JSON.stringify(ev.ciLines)
      ) {
        throw new Error(`False or missing CI invocation line numbers for verifier ${ev.path}`);
      }
    } else if (ev.ciLines !== undefined || pItem.ciLines !== undefined) {
      throw new Error(`Unexpected CI line metadata on non-verifier evidence ${ev.path}`);
    }

    if (expectedSpec.requiredCitations) {
      if (
        !Array.isArray(ev.requiredCitations) ||
        JSON.stringify(ev.requiredCitations) !== JSON.stringify(expectedSpec.requiredCitations) ||
        JSON.stringify(pItem.requiredCitations) !== JSON.stringify(expectedSpec.requiredCitations)
      ) {
        throw new Error(`Missing or mismatched required policy citations on ${ev.path}`);
      }
      for (const forb of expectedSpec.forbiddenCitations ?? []) {
        if (ev.requiredCitations.includes(forb)) {
          throw new Error(`Forbidden cross-phase citation on ${ev.path}: ${forb}`);
        }
      }
    }
  }

  for (const w of graph.warnings) {
    if (
      !w || typeof w !== 'object' ||
      typeof w.from !== 'string' || !w.from.length ||
      typeof w.target !== 'string' || !w.target.length ||
      w.reason !== 'unclaimed-script-import'
    ) {
      throw new Error('Invalid warning entry');
    }
  }

  const c = graph.counts;
  for (const field of ['codeNodes', 'policyMigrations', 'evidence', 'warnings', 'totalNodes', 'skipped', 'codeBytes', 'policyBytes', 'evidenceBytes']) {
    if (!Number.isSafeInteger(c[field]) || c[field] < 0) {
      throw new Error(`Invalid counts field: ${field}`);
    }
  }
  if (c.evidence !== graph.evidence.length || c.warnings !== graph.warnings.length || c.policyMigrations !== graph.policyMigrations.length || c.skipped !== graph.skipped.length) {
    throw new Error('Graph counts mismatch actual sections');
  }

  if (expectedProfile.module === 'wms') {
    for (const reqSql of [WMS_POLICY_BASENAMES.e1, WMS_POLICY_BASENAMES.c3]) {
      const fullSql = `supabase/migrations/${reqSql}`;
      if (!graph.policyMigrations.includes(fullSql)) {
        throw new Error(`Missing required WMS policy migration ${fullSql}`);
      }
    }
  }

  return expectedProfile;
}

function makeGitReader(sha) {
  const lsTreeRaw = execFileSync('git', ['ls-tree', '-r', '-l', '-z', sha], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const readBlob = blobSha => execFileSync('git', ['cat-file', 'blob', blobSha], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
  });
  return { lsTreeRaw, readBlob };
}

function selfTest() {
  const sha = 'b'.repeat(40);
  const sha2 = 'c'.repeat(40);
  const blobOf = label => {
    const hex = Buffer.from(label, 'utf8').toString('hex');
    return (hex + '0'.repeat(40)).slice(0, 40);
  };

  const blobs = new Map();
  const buildTree = entries => entries.map(([mode, type, path, content]) => {
    const bSha = blobOf(`${type}:${path}:${content}`);
    blobs.set(bSha, content);
    const bytes = type === 'blob' ? Buffer.byteLength(content, 'utf8') : '-';
    return `${mode} ${type} ${bSha} ${String(bytes).padStart(7)}\t${path}\0`;
  }).join('');

  const ciPre = [
    'jobs:',
    '  validate:',
    '    steps:',
    '      - name: Run scripts/wms/verify-c3-postgres.mjs (name only must not count)',
    '        run: echo ok',
    '      - name: Verify C3',
    '        run: |',
    '          # node scripts/wms/verify-e2-postgres.mjs',
    '          node scripts/wms/verify-c3-postgres.mjs',
  ].join('\n');

  const sepPre = [
    '// separation test',
    `const e1 = "${WMS_POLICY_BASENAMES.e1}";`,
    `const c3 = "${WMS_POLICY_BASENAMES.c3}";`,
    `// comment mentioning "${WMS_POLICY_BASENAMES.e2}" does not activate it`,
  ].join('\n');

  const preEntries = [
    ['100644', 'blob', '.github/workflows/ci.yml', ciPre],
    ['100644', 'blob', `supabase/migrations/${WMS_POLICY_BASENAMES.e1}`, '-- e1'],
    ['100644', 'blob', `supabase/migrations/${WMS_POLICY_BASENAMES.c3}`, '-- c3'],
    ['100644', 'blob', 'tests/supabase-deployment-separation.test.ts', sepPre],
    ['100644', 'blob', 'scripts/wms/verify-c3-postgres.mjs', 'export function getExpectedCases() { return []; }'],
    ['100644', 'blob', 'scripts/wms/rollback-wms-e2-core.sql', '-- sql not evidence'],
    ['100644', 'blob', 'scripts/audit/verify-orphan-recovery-pg17.mjs', '// audit'],
  ];

  const preRes = resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries),
    readBlob: bSha => blobs.get(bSha),
  });
  assert.equal(preRes.evidence.length, 2);
  assert.deepEqual(preRes.evidence.map(e => e.path), [
    'scripts/wms/verify-c3-postgres.mjs',
    'tests/supabase-deployment-separation.test.ts',
  ]);
  assert.deepEqual(preRes.evidence[0].ciLines, [9]);

  // Positive wms-e2 with dynamically shifted CI lines
  const ciE2 = [
    'jobs:',
    '  e2:',
    '    steps:',
    '      - run: |',
    '          # node scripts/wms/verify-c3-postgres.mjs',
    '          node scripts/wms/verify-e2-postgres.mjs',
    '          node scripts/wms/verify-e2-dbfirst-contingency.mjs',
    '  validate:',
    '    steps:',
    '      - run: node scripts/wms/verify-c3-postgres.mjs',
  ].join('\n');
  const sepE2 = `${sepPre}\nconst e2 = "${WMS_POLICY_BASENAMES.e2}";\n`;
  const e2Entries = [
    ['100644', 'blob', '.github/workflows/ci.yml', ciE2],
    ['100644', 'blob', `supabase/migrations/${WMS_POLICY_BASENAMES.e1}`, '-- e1'],
    ['100644', 'blob', `supabase/migrations/${WMS_POLICY_BASENAMES.c3}`, '-- c3'],
    ['100644', 'blob', `supabase/migrations/${WMS_POLICY_BASENAMES.e2}`, '-- e2'],
    ['100644', 'blob', 'tests/supabase-deployment-separation.test.ts', sepE2],
    ['100644', 'blob', 'scripts/wms/verify-c3-postgres.mjs', 'export function getExpectedCases() { return []; }'],
    ['100644', 'blob', 'scripts/wms/verify-e2-dbfirst-contingency.mjs', 'export function runContingencyHarness() {}'],
    ['100644', 'blob', 'scripts/wms/verify-e2-postgres.mjs', 'export function runE2Harness() {}'],
  ];
  const e2Tree = buildTree(e2Entries);
  const e2Res = resolveProfileEvidence({
    sha: sha2,
    module: 'wms',
    wmsPhase: 'wms-e2',
    lsTreeRaw: e2Tree,
    readBlob: bSha => blobs.get(bSha),
  });
  assert.equal(e2Res.evidence.length, 4);
  assert.deepEqual(
    e2Res.evidence.filter(e => e.kind === 'verifier').map(e => [e.path, e.ciLines]),
    [
      ['scripts/wms/verify-c3-postgres.mjs', [10]],
      ['scripts/wms/verify-e2-dbfirst-contingency.mjs', [7]],
      ['scripts/wms/verify-e2-postgres.mjs', [6]],
    ],
  );

  // Positive tms & mobile gain zero evidences even with WMS verifiers in CI
  for (const mod of ['tms', 'mobile']) {
    const r = resolveProfileEvidence({ sha: sha2, module: mod, lsTreeRaw: e2Tree, readBlob: bSha => blobs.get(bSha) });
    assert.equal(r.evidence.length, 0);
    assert.equal(r.evidenceProvenance.ciWorkflow, null);
  }

  // Negative 1: missing evidence
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.filter(e => e[2] !== 'scripts/wms/verify-c3-postgres.mjs')),
    readBlob: bSha => blobs.get(bSha),
  }), /Missing required regular blob/);

  // Negative 2: non-regular blob (symlink 120000)
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === 'scripts/wms/verify-c3-postgres.mjs' ? ['120000', 'blob', e[2], e[3]] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /Non-regular git object/);

  // Direct unit tests for parseCiVerifierInvocations: explicit steps/run & safe body subset
  for (const negCi of [
    // Exact three false positives reported on 1a9a02a (bare & inside steps:)
    'run: >\n  echo\n  node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: >\n      echo\n      node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: >-\n      node scripts/wms/verify-c3-postgres.mjs',
    'run: |\n  cat <<EOF\n  node scripts/wms/verify-c3-postgres.mjs\n  EOF',
    'steps:\n  - run: |\n      cat <<EOF\n      node scripts/wms/verify-c3-postgres.mjs\n      EOF',
    'steps:\n  - run: |\n      node scripts/wms/verify-c3-postgres.mjs\n      cat <<EOF\n      EOF',
    'steps:\n  - env:\n      run: node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - uses: actions/checkout@v4\n    with:\n      run: node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - env:\n      steps:\n        - run: node scripts/wms/verify-c3-postgres.mjs',
    'run: node scripts/wms/verify-c3-postgres.mjs',
    '- run: node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: cat scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: echo scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: echo "node scripts/wms/verify-c3-postgres.mjs"',
    'steps:\n  - run: node scripts/wms/helper.mjs scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: node scripts/wms/verify-c3-postgres.mjs --help',
    'steps:\n  - run: |\n      node scripts/wms/verify-c3-postgres.mjs --help',
    'steps:\n  - run: node scripts/wms/verify-c3-postgres.mjs --extra',
    'steps:\n  - run: node -e "console.log(1)" scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: node --check scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: true && node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: node scripts/wms/verify-c3-postgres.mjs && echo ok',
    'steps:\n  - run: pnpm exec node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: |\n      set -euo pipefail\n      node scripts/wms/verify-c3-postgres.mjs',
    'steps:\n  - run: node scripts/wms/verify-c3-postgres.mjs; echo ok',
    'steps:\n  - name: node scripts/wms/verify-c3-postgres.mjs\n    run: echo skip',
    [
      'steps:',
      '  - run: |',
      '      cat scripts/wms/verify-c3-postgres.mjs',
      '      node scripts/wms/verify-c3-postgres.mjs',
      '    env:',
      '      CMD: node scripts/wms/verify-c3-postgres.mjs',
    ].join('\n'),
  ]) {
    assert.equal(parseCiVerifierInvocations(negCi).size, 0, `Expected 0 hits for CI input: ${negCi}`);
  }
  assert.deepEqual(
    Object.fromEntries(parseCiVerifierInvocations('steps:\n  - run: node ./scripts/wms/verify-c3-postgres.mjs # active inline')),
    { 'scripts/wms/verify-c3-postgres.mjs': [2] },
  );
  assert.deepEqual(
    Object.fromEntries(parseCiVerifierInvocations([
      'jobs:',
      '  test:',
      '    steps:',
      '      - env:',
      '          run: node scripts/wms/verify-c3-postgres.mjs',
      '        run: |',
      '          # comment before rm & node',
      '          rm -f docs/verification/receipt-m7-c3-postgres.json',
      '          node scripts/other.mjs',
      '          node scripts/wms/verify-c3-postgres.mjs',
      '          node ./scripts/wms/verify-e2-postgres.mjs # inline comment',
    ].join('\n'))),
    {
      'scripts/wms/verify-c3-postgres.mjs': [10],
      'scripts/wms/verify-e2-postgres.mjs': [11],
    },
  );

  // Conservative literal verifier scan detects uncommented literals anywhere while ignoring comments
  assert.deepEqual(
    Object.fromEntries(findLiteralCiVerifierReferences([
      '# node scripts/wms/verify-e2-ignored.mjs',
      'steps:',
      '  - run: |',
      '      set -euo pipefail',
      '      node scripts/wms/verify-e2-a.mjs',
      '  - run: node scripts/wms/verify-e2-b.mjs && echo ok # scripts/wms/verify-e2-ignored2.mjs',
      '  - run: pnpm exec node ./scripts/wms/verify-e2-c.mjs',
    ].join('\n'))),
    {
      'scripts/wms/verify-e2-a.mjs': [5],
      'scripts/wms/verify-e2-b.mjs': [6],
      'scripts/wms/verify-e2-c.mjs': [7],
    },
  );

  // Negative 3: commented, non-step, extra-arg (--help), folded, or unsafe block CI invocations
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === '.github/workflows/ci.yml' ? ['100644', 'blob', e[2], 'steps:\n  - run: |\n      # node scripts/wms/verify-c3-postgres.mjs'] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /lacks active CI invocation/);
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === '.github/workflows/ci.yml' ? ['100644', 'blob', e[2], 'steps:\n  - run: node scripts/wms/verify-c3-postgres.mjs --help'] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /lacks active CI invocation/);
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === '.github/workflows/ci.yml' ? ['100644', 'blob', e[2], 'steps:\n  - run: |\n      cat <<EOF\n      node scripts/wms/verify-c3-postgres.mjs\n      EOF'] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /lacks active CI invocation/);
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === '.github/workflows/ci.yml' ? ['100644', 'blob', e[2], 'steps:\n  - env:\n      run: node scripts/wms/verify-c3-postgres.mjs'] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /lacks active CI invocation/);

  // Negative 4: unclaimed verify-*.mjs added to CI (direct & non-accredited literal forms, plus pre-wms E2)
  for (const unclaimedSnippet of [
    '      - run: node scripts/wms/verify-e2-unclaimed.mjs',
    '      - run: |\n          set -euo pipefail\n          node scripts/wms/verify-e2-unclaimed.mjs',
    '      - run: node scripts/wms/verify-e2-unclaimed.mjs && echo ok',
    '      - run: pnpm exec node scripts/wms/verify-e2-unclaimed.mjs',
  ]) {
    assert.throws(() => resolveProfileEvidence({
      sha: sha2,
      module: 'wms',
      wmsPhase: 'wms-e2',
      lsTreeRaw: buildTree(e2Entries.map(e => e[2] === '.github/workflows/ci.yml' ? ['100644', 'blob', e[2], `${ciE2}\n${unclaimedSnippet}\n`] : e)),
      readBlob: bSha => blobs.get(bSha),
    }), /Unclaimed WMS verifier reference in CI|Unclaimed WMS verifier in CI/);
  }
  for (const preWmsLeak of [
    '      - run: |\n          set -euo pipefail\n          node scripts/wms/verify-e2-postgres.mjs',
    '      - run: node scripts/wms/verify-e2-postgres.mjs && echo ok',
    '      - run: pnpm exec node scripts/wms/verify-e2-postgres.mjs',
  ]) {
    assert.throws(() => resolveProfileEvidence({
      sha,
      module: 'wms',
      wmsPhase: 'pre-wms',
      lsTreeRaw: buildTree(preEntries.map(e => e[2] === '.github/workflows/ci.yml' ? ['100644', 'blob', e[2], `${ciPre}\n${preWmsLeak}\n`] : e)),
      readBlob: bSha => blobs.get(bSha),
    }), /Unclaimed WMS verifier reference in CI for wms:pre-wms/);
  }

  // Negative 5: separation test does not cite required policy (commented out C3)
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === 'tests/supabase-deployment-separation.test.ts' ? ['100644', 'blob', e[2], `const e1 = "${WMS_POLICY_BASENAMES.e1}";\n// "${WMS_POLICY_BASENAMES.c3}"`] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /missing required policy citation/);

  // Negative 6: crossed phase (pre-wms citing E2 atomic or wms-e2 tree checked as pre-wms)
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: buildTree(preEntries.map(e => e[2] === 'tests/supabase-deployment-separation.test.ts' ? ['100644', 'blob', e[2], sepE2] : e)),
    readBlob: bSha => blobs.get(bSha),
  }), /Crossed schema phase/);
  assert.throws(() => resolveProfileEvidence({
    sha: sha2,
    module: 'wms',
    wmsPhase: 'pre-wms',
    lsTreeRaw: e2Tree,
    readBlob: bSha => blobs.get(bSha),
  }), /Crossed phase pre-wms/);
  assert.throws(() => resolveProfileEvidence({
    sha,
    module: 'wms',
    wmsPhase: 'wms-e2',
    lsTreeRaw: buildTree(preEntries),
    readBlob: bSha => blobs.get(bSha),
  }), /Unclaimed|Missing required regular blob/);

  // Negative 7: SQL or foreign-module script in evidence path validation
  assert.throws(() => validateEvidencePath('scripts/wms/rollback-wms-e2-core.sql', 'wms'), /must not be SQL/);
  assert.throws(() => validateEvidencePath('scripts/audit/verify-orphan-recovery-pg17.mjs', 'wms'), /foreign to module wms/);
  assert.throws(() => validateEvidencePath('scripts/wms/verify-c3-postgres.mjs', 'tms'), /not permitted for module tms/);
  assert.throws(() => validateEvidencePath('scripts/wms/verify-c3-postgres.mjs', 'mobile'), /not permitted for module mobile/);

  // Negative 8: false provenance in validateProfileBlock
  const validGraph = {
    formatVersion: CONTEXT_FORMAT_VERSION,
    sha,
    module: 'wms',
    policyPhase: 'pre-wms',
    policyMigrations: [
      `supabase/migrations/${WMS_POLICY_BASENAMES.e1}`,
      `supabase/migrations/${WMS_POLICY_BASENAMES.c3}`,
    ],
    skipped: [],
    warnings: [],
    profile: preRes.profile,
    evidence: preRes.evidence,
    evidenceProvenance: preRes.evidenceProvenance,
    counts: {
      codeNodes: 0,
      policyMigrations: 2,
      evidence: 2,
      warnings: 0,
      totalNodes: 4,
      skipped: 0,
      codeBytes: 0,
      policyBytes: 10,
      evidenceBytes: 100,
    },
  };
  assert.equal(validateProfileBlock(validGraph).profile, 'wms:pre-wms');
  assert.throws(() => validateProfileBlock({ ...validGraph, formatVersion: undefined }), /Unsupported ACE graph format/);
  const tamperedProv = structuredClone(validGraph);
  tamperedProv.evidenceProvenance.items['scripts/wms/verify-c3-postgres.mjs'].blobSha = 'd'.repeat(40);
  assert.throws(() => validateProfileBlock(tamperedProv), /False provenance/);
  const tamperedCi = structuredClone(validGraph);
  tamperedCi.evidence[0].ciLines = [999];
  assert.throws(() => validateProfileBlock(tamperedCi), /False or missing CI invocation line/);

  console.log('ACE profiles self-test passed');
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') return selfTest();
  if (![2, 3].includes(args.length) || !SHA_RE.test(args[0])) {
    throw new Error('Usage: node tools/ace/context-profiles.mjs <full SHA> <wms|tms|mobile> [pre-wms|wms-e2 for wms] | --self-test');
  }
  const [sha, module, wmsPhase] = args;
  const { lsTreeRaw, readBlob } = makeGitReader(sha);
  const res = resolveProfileEvidence({ sha, module, wmsPhase, lsTreeRaw, readBlob });
  const out = {
    formatVersion: res.formatVersion,
    profile: res.profile,
    evidence: res.evidence,
    evidenceProvenance: res.evidenceProvenance,
  };
  console.log(JSON.stringify(out, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
