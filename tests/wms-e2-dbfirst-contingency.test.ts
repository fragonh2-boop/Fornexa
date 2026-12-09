// tests/wms-e2-dbfirst-contingency.test.ts
// Unit and static validation test for WMS E2 DB-First Contingency Package

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  sha256,
  stripExteriorTx,
  assertDisposableTarget,
  runContingencyHarness,
  DESTRUCTIVE_CONFIRM_ENV,
  DESTRUCTIVE_CONFIRM_TOKEN,
} from "../scripts/wms/verify-e2-dbfirst-contingency.mjs";

const ROOT = resolve(import.meta.dirname, "..");

test("E2 Atomic Cut Single-Transaction Structure (No Outer BEGIN/COMMIT Split)", () => {
  const atomicSql = readFileSync(
    resolve(ROOT, "supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql"),
    "utf8"
  );
  const parsed = stripExteriorTx(atomicSql);
  assert.equal(parsed.totalStatements, parsed.innerStatementCount, "Atomic cut must not contain outer BEGIN/COMMIT delimiters");
  assert.ok(parsed.totalStatements >= 50, "Atomic cut must contain single-transaction guard, core DDL, protected RPCs and postcheck");
  assert.match(atomicSql, /_e2_atomic_tx_guard \(ok boolean\) on commit drop/i);
  assert.match(atomicSql, /WMS_E2_SINGLE_TRANSACTION_REQUIRED/);
});

test("E2 Rollback Script Safety and Non-Destructive Guardrails", () => {
  const rollbackSql = readFileSync(resolve(ROOT, "scripts/wms/rollback-wms-e2-core.sql"), "utf8");

  assert.ok(rollbackSql.length > 0, "Rollback script must exist and not be empty");
  assert.ok(rollbackSql.includes("drop table if exists public.wms_proposals"), "Must drop wms_proposals");
  assert.ok(rollbackSql.includes("drop table if exists public.replenishment_rules"), "Must drop replenishment_rules");
  assert.ok(
    rollbackSql.includes("inventory_quants_bin_id_product_id_owner_party_id_batch_num_key"),
    "Must restore canonical pre-E2 unique key"
  );

  // Critical non-destructive guard: must NOT drop flow_state which was introduced in E1
  assert.ok(
    !rollbackSql.includes("drop column if exists flow_state"),
    "Must NOT drop flow_state (belongs to E1 core domain)"
  );
  // Must NOT touch quants data
  assert.ok(!rollbackSql.toLowerCase().includes("delete from public.inventory_quants"), "Must NOT delete inventory quants");
  assert.ok(!rollbackSql.toLowerCase().includes("truncate public.inventory_quants"), "Must NOT truncate inventory quants");
  assert.ok(!rollbackSql.toLowerCase().includes("delete from public.inventory_movements"), "Must NOT delete inventory movements");
});

test("CI Workflow Wiring for WMS E2 DB-First Contingency", () => {
  const workflow = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");
  const e2Job = workflow.split("  verify-e2-pg17:\n")[1]?.split(/\n  [a-z][\w-]+:\n/)[0];
  assert.ok(e2Job, "verify-e2-pg17 job must exist in CI");

  assert.ok(
    e2Job.includes("node scripts/wms/verify-e2-dbfirst-contingency.mjs"),
    "verify-e2-pg17 must run verify-e2-dbfirst-contingency.mjs"
  );
  assert.ok(
    e2Job.includes("receipt-e2-dbfirst-contingency-pg17"),
    "verify-e2-pg17 must upload receipt-e2-dbfirst-contingency-pg17 artifact"
  );
});

// SHOULD (02-nov): derive from the migration which columns E2 core adds, and require the rollback
// to drop exactly those — in both directions — instead of matching substrings by name.
test("E2 rollback drops exactly the columns E2 core adds (no pre-E2 loss, no residue)", () => {
  const coreSql = readFileSync(resolve(ROOT, "supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql"), "utf8");
  const rollbackSql = readFileSync(resolve(ROOT, "scripts/wms/rollback-wms-e2-core.sql"), "utf8");

  const columnsBy = (sql: string, verb: "add" | "drop") => {
    const out = new Set<string>();
    const blocks = sql.matchAll(/alter table (?:if exists )?public\.(\w+)([\s\S]*?);/gi);
    for (const [, table, body] of blocks) {
      const re = new RegExp(`${verb} column if (?:not )?exists (\\w+)`, "gi");
      for (const [, column] of body.matchAll(re)) out.add(`${table}.${column}`);
    }
    return [...out].sort();
  };

  const added = columnsBy(coreSql, "add");
  const dropped = columnsBy(rollbackSql, "drop");
  assert.deepEqual(dropped, added, "rollback column drops must equal E2 core column additions");
  for (const preE2 of ["warehouse_tasks.source_bin_id", "warehouse_tasks.destination_bin_id", "warehouse_tasks.target_hu_id", "inventory_quants.flow_state", "inventory_quants.hu_id"]) {
    assert.ok(!dropped.includes(preE2), `rollback must not drop pre-E2 column ${preE2}`);
  }
});

test("E2 rollback aborts (raise exception) on executed proposals and key collisions, and archives first", () => {
  const rollbackSql = readFileSync(resolve(ROOT, "scripts/wms/rollback-wms-e2-core.sql"), "utf8");
  assert.match(rollbackSql, /raise exception 'E2_ROLLBACK_BLOCKED_EXECUTED_PROPOSALS/);
  assert.match(rollbackSql, /raise exception 'E2_ROLLBACK_BLOCKED_KEY_COLLISION/);
  assert.ok(!/raise notice/i.test(rollbackSql), "a safety guard must never be a notice");
  const archiveAt = rollbackSql.indexOf("insert into private.wms_e2_rollback_archive");
  const dropAt = rollbackSql.indexOf("drop table if exists public.wms_proposals");
  assert.ok(archiveAt > 0 && archiveAt < dropAt, "proposals must be archived before wms_proposals is dropped");
});

// MUST-G5: the harness drops every non-system schema. It must refuse any target that is not a
// disposable loopback database confirmed by an explicit token, before the first query.
const CONFIRMED = { [DESTRUCTIVE_CONFIRM_ENV]: DESTRUCTIVE_CONFIRM_TOKEN };

test("MUST-G5: assertDisposableTarget accepts only loopback + disposable database + explicit token", () => {
  assert.doesNotThrow(() => assertDisposableTarget({ host: "127.0.0.1", database: "fornexa_e2_test" }, CONFIRMED));
  assert.throws(() => assertDisposableTarget({ host: "db.example.supabase.co", database: "fornexa_e2_test" }, CONFIRMED), /not loopback/);
  assert.throws(() => assertDisposableTarget({ host: "127.0.0.1", database: "postgres" }, CONFIRMED), /disposable allowlist/);
  assert.throws(() => assertDisposableTarget({ host: "127.0.0.1", database: "fornexa_e2_test" }, {}), /must equal/);
  assert.throws(() => assertDisposableTarget({ host: "127.0.0.1", database: "fornexa_e2_test" }, { [DESTRUCTIVE_CONFIRM_ENV]: "yes" }), /must equal/);
});

function fakeDriver(serverDatabase: string) {
  const calls: string[] = [];
  class Client {
    async connect() { calls.push("connect"); }
    async end() { calls.push("end"); }
    async query(sql: string) {
      calls.push(sql);
      if (/current_database\(\)/.test(sql)) return { rows: [{ db: serverDatabase, port: 5432, version: "PostgreSQL 17.12 (fake)", version_num: "170012" }] };
      return { rows: [{ version: "PostgreSQL 17 (fake)" }] };
    }
  }
  return { driver: { Client }, calls };
}

test("MUST-G5: harness refuses a non-disposable target before connecting", async () => {
  const saved = { ...process.env };
  try {
    process.env.PGHOST = "127.0.0.1";
    process.env.PGDATABASE = "postgres";
    const { driver, calls } = fakeDriver("postgres");
    await assert.rejects(
      runContingencyHarness({ useRealPostgres: true, pgDriver: driver, env: CONFIRMED }),
      /SECURITY_FATAL MUST-G5/,
    );
    assert.deepEqual(calls, [], "no connection and no query may happen");
  } finally {
    process.env = saved;
  }
});

test("MUST-G5: harness refuses when the server is not a disposable database, before any drop", async () => {
  const saved = { ...process.env };
  try {
    process.env.PGHOST = "127.0.0.1";
    process.env.PGDATABASE = "fornexa_e2_test";
    const { driver, calls } = fakeDriver("postgres");
    await assert.rejects(
      runContingencyHarness({ useRealPostgres: true, pgDriver: driver, env: CONFIRMED }),
      /current_database\(\)='postgres'/,
    );
    assert.ok(!calls.some((q) => /drop schema/i.test(q)), "no schema may be dropped");
  } finally {
    process.env = saved;
  }
});

test("MUST-G5: the statement that drops schemas carries its own server-side guard", async () => {
  const saved = { ...process.env };
  try {
    process.env.PGHOST = "127.0.0.1";
    process.env.PGDATABASE = "fornexa_e2_test";
    delete process.env.REQUIRE_PG17;
    let dropSql = "";
    class Client {
      async connect() {}
      async end() {}
      async query(sql: string) {
        if (/drop schema/i.test(sql)) {
          dropSql = sql;
          throw new Error("STOP_AT_DROP");
        }
        if (/current_database\(\)/.test(sql)) return { rows: [{ db: "fornexa_e2_test", port: 5432, version: "PostgreSQL 17.12 (fake)", version_num: "170012" }] };
        return { rows: [{ version: "PostgreSQL 17.0 (fake)" }] };
      }
    }
    await assert.rejects(
      runContingencyHarness({ useRealPostgres: true, pgDriver: { Client }, env: CONFIRMED }),
      /STOP_AT_DROP/,
    );
    const guardAt = dropSql.search(/if current_database\(\) not in \('fornexa_e2_test', 'fornexa_apply_test', 'fornexa_test'\) then\s+raise exception/);
    const loopAt = dropSql.search(/execute format\('drop schema/);
    assert.ok(guardAt >= 0, "the drop block must re-check current_database() and raise");
    assert.ok(guardAt < loopAt, "the guard must run before the drop loop, inside the same statement");
  } finally {
    process.env = saved;
  }
});

test("E2 rollback and compatible recovery cover DB rollout flag and guard function cleanly", () => {
  const rollbackSql = readFileSync(resolve(ROOT, "scripts/wms/rollback-wms-e2-core.sql"), "utf8");
  const recoverySql = readFileSync(resolve(ROOT, "scripts/wms/recover-wms-e2-compatible.sql"), "utf8");

  assert.match(rollbackSql, /drop table if exists private\.wms_rollout_flags/i);
  assert.match(rollbackSql, /drop function if exists private\.fornexa_wms_e2_table_rollout_guard\(\)/i);
  assert.match(rollbackSql, /'private\.wms_rollout_flags'/);

  assert.match(recoverySql, /private\.wms_rollout_flags/);
  assert.match(recoverySql, /set enabled = false/);
  assert.match(recoverySql, /drop trigger if exists trg_00_wms_e2_rollout_guard_proposals on public\.wms_proposals/i);
  assert.match(recoverySql, /drop function if exists private\.fornexa_wms_e2_table_rollout_guard\(\)/i);
});

test("Aligned WMS harnesses target single atomic cut, verify default OFF and restore OFF on cleanup", () => {
  for (const relPath of [
    "scripts/wms/verify-e2-postgres.mjs",
    "scripts/wms/verify-e2-dbfirst-contingency.mjs",
    "tests/wms-e2-runtime.test.ts",
  ]) {
    const src = readFileSync(resolve(ROOT, relPath), "utf8");
    assert.ok(
      src.includes("20261208120000_wms_e2_replenishment_atomic.sql"),
      `${relPath} must use the single atomic cut migration`,
    );
    assert.ok(
      !src.includes("20261207210000_wms_e2_replenishment_core.sql")
      && !src.includes("20261207210100_wms_e2_replenishment_rpc.sql"),
      `${relPath} must not reference superseded 2-file E2 migrations`,
    );
    assert.match(src, /WMS_E2_DISABLED/, `${relPath} must assert WMS_E2_DISABLED when default OFF`);
    assert.match(src, /set enabled = false/, `${relPath} must explicitly reset wms_e2_enabled = false`);
  }
});
