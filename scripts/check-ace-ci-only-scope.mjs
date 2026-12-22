import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const prefix = "review/ace-ci-";
const workflow = ".github/workflows/ace-v8-informational.yml";

function isAceOnlyBranch(branch) {
  // A slash is not matched by Vercel's single-segment glob. Reject even
  // similarly named nested branches conservatively rather than relying on it.
  return branch.startsWith(prefix);
}

function forbiddenPaths(paths) {
  return paths.filter(path => !(path.startsWith("tools/ace/") && path.length > "tools/ace/".length) && path !== workflow);
}

function scopeIsValid(branch, paths) {
  return !isAceOnlyBranch(branch) || (paths.length > 0 && forbiddenPaths(paths).length === 0);
}

if (process.argv[2] === "--self-test") {
  const branch = prefix + "synthetic";
  const cases = [
    [branch, ["tools/ace/context-catalog.mjs"], true],
    [branch, [workflow, "tools/ace/a.mjs"], true],
    [branch, ["app/api/a/route.ts"], false],
    [branch, ["lib/memorandum.ts"], false],
    [branch, ["supabase/migrations/a.sql"], false],
    [branch, ["vercel.json"], false],
    [branch, [".github/workflows/ci.yml"], false],
    [branch, ["scripts/check-ace-ci-only-scope.mjs"], false],
    [branch, ["tools/ace-extra/a.mjs"], false],
    [branch, ["tools/ace"], false],
    [branch, ["tools/ace/a.mjs", "mobile-driver/App.tsx"], false],
    [branch, [], false],
    ["review/ace-ci-synthetic/nested", ["app/a.ts"], false],
    ["review/ace-preview-policy-20261222", ["vercel.json"], true],
    ["main", ["app/a.ts"], true],
    ["", ["app/a.ts"], true],
  ];
  for (const [b, paths, expected] of cases) assert.equal(scopeIsValid(b, paths), expected);
  console.log(`ACE-only scope: ${cases.length} assertions passed.`);
} else {
  const [base, head, branch = ""] = process.argv.slice(2);
  if (!isAceOnlyBranch(branch)) {
    console.log("ACE-only scope: normal CI/deployment convention.");
  } else {
    assert.match(base ?? "", /^[0-9a-f]{40}$/);
    assert.match(head ?? "", /^[0-9a-f]{40}$/);
    // Compare the actual tested PR tree with its base. Disable rename detection
    // so moving an application file into the allowed directory cannot hide it.
    const paths = execFileSync("git", ["diff", "--name-only", "-z", "--no-renames", base, head, "--"], { encoding: "utf8" }).split("\0").filter(Boolean);
    if (!scopeIsValid(branch, paths)) {
      console.error("ACE-only branch must contain exclusively ACE tools and the informational workflow; use a normal branch for other changes.");
      process.exitCode = 1;
    } else {
      console.log(`ACE-only scope: ${paths.length} eligible changed path(s).`);
    }
  }
}
