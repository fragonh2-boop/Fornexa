// scripts/wms/verify-e2-dbfirst-contingency.mjs
// Verification harness for WMS E2 DB-First Atomic Cut & Contingency:
// Proves single-transaction atomic E2 installation (statement-by-statement guard + pre-commit
// rollback zero-residue), mandatory default-OFF posture (WMS_E2_DISABLED + C3/E1 parity + 0 grants),
// synthetic disposable opt-in & OFF reset (Path A), safe non-destructive rollback with MUST-G1..G4
// (Path B), and PRESERVE_HU forward recovery (Path C).
// Emits durable receipt: docs/verification/receipt-e2-dbfirst-contingency-pg17.json

import assert from "node:assert/strict";
import { splitSqlStatements } from "./sql-statements.mjs";
export { splitSqlStatements } from "./sql-statements.mjs";
import { buildE2RecoverySql } from "./build-e2-recovery.mjs";
import { disposableConnectionConfig, assertDisposableServer, disposableDropGuardSql } from "./disposable-pg-target.mjs";
export { assertDisposableTarget, DISPOSABLE_DATABASES, LOOPBACK_HOSTS, DESTRUCTIVE_CONFIRM_ENV, DESTRUCTIVE_CONFIRM_TOKEN } from "./disposable-pg-target.mjs";
import { c3ActionSnapshot, verifyHuC3Recovery } from "./verify-e2-hu-c3-recovery.mjs";
import crypto from "node:crypto";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, "../..");

export function sha256(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

export function stripExteriorTx(sql) {
  const stmts = splitSqlStatements(sql);
  const innerStmts = stmts.filter((s, i) => {
    const trimmed = s.trim().toLowerCase();
    if (i === 0 && (trimmed === "begin" || trimmed.endsWith("\nbegin") || trimmed === "begin;")) return false;
    if (i === stmts.length - 1 && (trimmed === "commit" || trimmed === "commit;")) return false;
    return true;
  });
  const effectiveBody = innerStmts.map((s) => s.trim() + ";").join("\n\n") + "\n";
  return {
    totalStatements: stmts.length,
    innerStatements: innerStmts.map((s) => s.trim() + ";"),
    innerStatementCount: innerStmts.length,
    effectiveBodySql: effectiveBody,
    effectiveBodySha256: sha256(effectiveBody),
  };
}

export async function runContingencyHarness(options = {}) {
  const receiptPath = resolve(ROOT, "docs/verification/receipt-e2-dbfirst-contingency-pg17.json");
  const pgliteReceiptPath = resolve(ROOT, "docs/verification/receipt-e2-dbfirst-contingency-pglite.json");

  let db = null;
  let clientType = "pglite-wasm";
  let pgVersion = "";
  let config = null;
  const env = { ...process.env, ...options.env };

  const useRealPostgres = options.useRealPostgres || env.USE_REAL_POSTGRES === "true";
  if (!useRealPostgres && env.REQUIRE_PG17 === "true") {
    throw new Error("PostgreSQL 17 certification requires a real disposable server, not PGlite.");
  }

  if (useRealPostgres) {
    const pgDriver = options.pgDriver || (await import("pg")).default;
    config = disposableConnectionConfig(env);
    clientType = "pg-socket";
    db = new pgDriver.Client(config);
    try {
      await db.connect();
      pgVersion = await assertDisposableServer(db, config, env);
    } catch (error) {
      await db.end?.();
      throw error;
    }
    console.log(`[E2 Contingency] Connected to real PostgreSQL: ${pgVersion}`);
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
    const { btree_gist } = await import("@electric-sql/pglite/contrib/btree_gist");
    db = new PGlite({ extensions: { pgcrypto, btree_gist } });
    clientType = "pglite-wasm";
    const vRes = await db.query("select version();");
    pgVersion = vRes.rows[0].version;
    console.log(`[E2 Contingency] Initialized PGlite WASM sandbox: ${pgVersion}`);
  }

  async function runSql(sql) {
    if (clientType === "pglite-wasm") {
      const res = await db.exec(sql);
      return Array.isArray(res) ? (res.at(-1) || { rows: [] }) : res;
    }
    const res = await db.query(sql);
    return Array.isArray(res) ? (res.at(-1) || { rows: [] }) : res;
  }

  console.log("[E2 Contingency] 1. Initializing platform schemas and roles...");
  // Third layer (MUST-G5): on a real server, the very block that drops the schemas re-checks
  // current_database() itself, so the destructive statement can never run detached from its guard.
  // PGlite is an in-process sandbox with nothing to protect, so the check applies to sockets only.
  const serverSideDropGuard = clientType === "pg-socket"
    ? disposableDropGuardSql(config, env)
    : "";
  await runSql(`
    do $$
    declare s text;
    begin
      ${serverSideDropGuard}
      for s in (
        select schema_name
        from information_schema.schemata
        where schema_name not in ('pg_catalog', 'information_schema', 'pg_toast')
          and schema_name not like 'pg_%'
      ) loop
        execute format('drop schema if exists %I cascade;', s);
      end loop;
    end $$;

    create schema if not exists public;
    create table if not exists public.fornexa_synthetic_test_marker (
      created_at timestamptz default now(),
      harness text default 'verify-e2-dbfirst-contingency.mjs',
      test_suite text default 'wms_e2_dbfirst_contingency'
    );
    create schema if not exists extensions;
    create schema if not exists auth;
    create schema if not exists storage;
    create schema if not exists private;

    do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
    do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
    do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

    grant usage on schema public to authenticated, anon, service_role;
    grant usage on schema auth to authenticated, anon, service_role;
    grant usage on schema storage to authenticated, anon, service_role;
    grant usage on schema extensions to authenticated, anon, service_role;

    create table if not exists auth.users (
      id uuid primary key default gen_random_uuid(),
      email text,
      raw_user_meta_data jsonb default '{}'::jsonb
    );

    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    create or replace function auth.role() returns text language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated');
    $$;

    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    $$;

    create table if not exists storage.buckets (
      id text primary key,
      name text not null,
      public boolean default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );

    create table if not exists storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text references storage.buckets(id),
      name text,
      owner uuid,
      created_at timestamptz default now(),
      updated_at timestamptz default now()
    );
  `);

  if (clientType === "pg-socket") {
    await runSql(`
      create extension if not exists pgcrypto schema extensions;
      create extension if not exists btree_gist;
    `);
  } else {
    await runSql(`
      create extension if not exists pgcrypto schema extensions;
    `);
  }

  // ── 2. Replay the 45 aligned pre-E2 migrations, including Tickets ──
  console.log("[E2 Contingency] 2. Replaying aligned historical chain through Tickets (pre-E2)...");
  const migrationsDir = resolve(ROOT, "supabase/migrations");
  const allSqlFiles = (await readdir(migrationsDir))
    .filter((f) => f.endsWith(".sql") && !f.includes(".obsolete"))
    .sort();

  const preE2Files = allSqlFiles.filter((f) => f < "20261208120000_wms_e2_replenishment_atomic.sql");
  console.log(`[E2 Contingency] Found ${preE2Files.length} pre-E2 migrations.`);
  assert.equal(preE2Files.length, 45, `Expected 44 historical files plus Tickets, got ${preE2Files.length}`);
  assert.equal(allSqlFiles.some((f) => f.startsWith("2026120721")), false, "Superseded 2-file E2 migrations must not remain active");

  await runSql(await readFile(resolve(ROOT, "supabase/bootstrap/01_empty_db_customs_tenant_precore.sql"), "utf8"));
  for (const f of preE2Files) {
    await runSql(await readFile(resolve(migrationsDir, f), "utf8"));
  }
  await runSql(await readFile(resolve(ROOT, "supabase/bootstrap/02_empty_db_customs_postcore_fks.sql"), "utf8"));
  console.log("[E2 Contingency] All 45 pre-E2 migrations applied successfully.");

  // ── 3. Seed Synthetic Pre-State matching reported FU environment ──
  // Pre-state reported: 150 quants, 150 movements, 0 reservations, 0 tasks.
  console.log("[E2 Contingency] 3. Seeding synthetic pre-state (150 quants, 150 movements)...");
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const warehouseId = "11111111-0000-4000-8000-000000000001";
  const zoneId = "22222222-0000-4000-8000-000000000001";
  const binId = "33333333-0000-4000-8000-000000000001";
  const productId = "44444444-0000-4000-8000-000000000001";
  const partyId = "55555555-0000-4000-8000-000000000001";
  const operatorUserId = "66666666-0000-4000-8000-000000000001";

  await runSql(`
    insert into auth.users (id, email) values ('${operatorUserId}', 'operator@fornexa.test')
      on conflict (id) do nothing;

    insert into public.tenants (id, code, name) values ('${tenantId}', 'FORNEXA-TEST', 'Fornexa Test Tenant')
      on conflict (id) do nothing;

    insert into public.tenant_members (tenant_id, user_id, role, status)
    values ('${tenantId}', '${operatorUserId}', 'PLANNER', 'ACTIVE')
      on conflict do nothing;

    insert into public.parties (id, tenant_id, legal_name, tax_id, country_code)
    values ('${partyId}', '${tenantId}', 'Fornexa Supplier', 'B12345678', 'ES')
      on conflict (id) do nothing;

    insert into public.products (id, tenant_id, sku, name, uom_base)
    values ('${productId}', '${tenantId}', 'SKU-CONT-01', 'Contingency Test Product', 'UN')
      on conflict (id) do nothing;

    insert into public.warehouses (id, tenant_id, code, name)
    values ('${warehouseId}', '${tenantId}', 'WH-01', 'Warehouse 1')
      on conflict (id) do nothing;

    insert into public.warehouse_zones (id, tenant_id, warehouse_id, zone_code, zone_name)
    values ('${zoneId}', '${tenantId}', '${warehouseId}', 'ZONE-01', 'Main Storage Zone')
      on conflict (id) do nothing;

    insert into public.warehouse_bins (id, tenant_id, warehouse_id, zone_id, bin_code, max_weight_kg)
    values ('${binId}', '${tenantId}', '${warehouseId}', '${zoneId}', 'BIN-01', 5000)
      on conflict (id) do nothing;
  `);

  // Populate exactly 150 distinct inventory quants
  console.log("[E2 Contingency] Populating exactly 150 inventory quants...");
  for (let i = 1; i <= 150; i++) {
    const batch = `BATCH-${String(i).padStart(4, "0")}`;
    await runSql(`
      insert into public.inventory_quants (
        tenant_id, warehouse_id, bin_id, product_id, owner_party_id, batch_number,
        quantity_on_hand, quantity_reserved, uom, stock_status
      ) values (
        '${tenantId}', '${warehouseId}', '${binId}', '${productId}', '${partyId}', '${batch}',
        10.000, 0, 'UN', 'AVAILABLE'
      );
    `);
  }

  // Populate exactly 150 historical inventory movements
  console.log("[E2 Contingency] Populating exactly 150 inventory movements...");
  for (let i = 1; i <= 150; i++) {
    const batch = `BATCH-${String(i).padStart(4, "0")}`;
    await runSql(`
      insert into public.inventory_movements (
        tenant_id, warehouse_id, product_id, quantity, uom,
        movement_type, status, source_bin_id, destination_bin_id, batch_number
      ) values (
        '${tenantId}', '${warehouseId}', '${productId}', 10.000, 'UN',
        'RECEIPT', 'COMPLETED', null, '${binId}', '${batch}'
      );
    `);
  }

  // Measure Pre-State Baseline Fingerprint
  const preQuantCountRes = await runSql(`select count(*) as cnt, sum(quantity_on_hand) as sum_qty from public.inventory_quants where tenant_id = '${tenantId}'`);
  const preQuantCount = Number(preQuantCountRes.rows[0].cnt);
  const preQuantSum = Number(preQuantCountRes.rows[0].sum_qty);

  const preMovementCountRes = await runSql(`select count(*) as cnt from public.inventory_movements where tenant_id = '${tenantId}'`);
  const preMovementCount = Number(preMovementCountRes.rows[0].cnt);

  const preReservationCountRes = await runSql(`select count(*) as cnt from public.stock_reservations where tenant_id = '${tenantId}'`);
  const preReservationCount = Number(preReservationCountRes.rows[0].cnt);

  const preTaskCountRes = await runSql(`select count(*) as cnt from public.warehouse_tasks where tenant_id = '${tenantId}'`);
  const preTaskCount = Number(preTaskCountRes.rows[0].cnt);

  console.log(`[E2 Contingency] Pre-state Baseline: quants=${preQuantCount} (sum=${preQuantSum}), movements=${preMovementCount}, reservations=${preReservationCount}, tasks=${preTaskCount}`);
  assert.equal(preQuantCount, 150, "Pre-state must have exactly 150 quants");
  assert.equal(preMovementCount, 150, "Pre-state must have exactly 150 movements");
  assert.equal(preReservationCount, 0, "Pre-state must have 0 reservations");
  assert.equal(preTaskCount, 0, "Pre-state must have 0 tasks");

  // Verify C3 RPC is operational in pre-state
  console.log("[E2 Contingency] Verifying C3 fornexa_wms_action operational in pre-state...");
  const c3PreActionRes = await runSql(`
    select public.fornexa_wms_action(
      '${tenantId}',
      '${operatorUserId}',
      'UPSERT_RESOURCE',
      jsonb_build_object(
        'code', 'FORKLIFT-01',
        'name', 'Main Electric Forklift',
        'resource_type', 'FORKLIFT',
        'warehouse_id', '${warehouseId}',
        'is_active', true
      ),
      'test-c3-pre-idempotency'
    ) as result;
  `);
  const c3PreResult = c3PreActionRes.rows[0].result;
  assert.equal(c3PreResult.ok, true, "C3 UPSERT_RESOURCE must succeed in pre-state");
  assert.equal(c3PreResult.action, "UPSERT_RESOURCE");
  console.log(" -> C3 fornexa_wms_action verified operational.");

  // ── 4. Compute Hash Manifest & Statement Inventory for Single Atomic Cut ──
  console.log("[E2 Contingency] 4. Computing Hash Manifest for Single Atomic E2 Cut...");
  const atomicFilePath = resolve(migrationsDir, "20261208120000_wms_e2_replenishment_atomic.sql");
  const atomicRawSql = await readFile(atomicFilePath, "utf8");
  const atomicSourceSha = sha256(atomicRawSql);
  console.log(` -> Atomic Cut Source SHA-256: ${atomicSourceSha}`);
  assert.equal(
    atomicSourceSha,
    "580cd8fe555b8f35cdaa93f877c22721b01d2504031fbb8541d647fe54d2ee15",
    "Atomic E2 cut SHA-256 must match exact candidate cut 8cca1d75"
  );

  const atomicStripped = stripExteriorTx(atomicRawSql);
  console.log(` -> Atomic Cut statements: ${atomicStripped.innerStatementCount} (total: ${atomicStripped.totalStatements})`);
  assert.equal(atomicStripped.totalStatements, atomicStripped.innerStatementCount, "Atomic cut must not contain outer BEGIN/COMMIT delimiters");
  assert.ok(atomicStripped.totalStatements >= 50, `Expected >= 50 statements in atomic cut, got ${atomicStripped.totalStatements}`);
  console.log(` -> Atomic Cut Effective Body SHA-256: ${atomicStripped.effectiveBodySha256}`);

  // Pre-E2 column & schema snapshot of every table E2 alters. After failed cut or rollback the
  // schema must be EXACTLY this again: nothing pre-E2 lost (MUST-G1), nothing E2 left behind (MUST-G2).
  const E2_ALTERED_TABLES = ["inventory_quants", "stock_reservations", "warehouse_tasks"];
  async function columnSnapshot() {
    const res = await runSql(`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and table_name in (${E2_ALTERED_TABLES.map((t) => `'${t}'`).join(", ")})
      order by table_name, column_name;
    `);
    return res.rows.map((r) => `${r.table_name}.${r.column_name}`);
  }
  const preE2Columns = await columnSnapshot();
  const c3Before = await c3ActionSnapshot(runSql);
  assert.ok(preE2Columns.includes("warehouse_tasks.source_bin_id"), "pre-E2 warehouse_tasks.source_bin_id must exist before E2");
  assert.ok(preE2Columns.includes("inventory_quants.flow_state"), "pre-E2 inventory_quants.flow_state must exist before E2");

  // ── 5. Guard Test: Non-Transactional Statement Split Must Fail Closed (Statement 2) ──
  console.log("[E2 Contingency] 5. Verifying single-transaction guard rejects autocommit statement splitting...");
  await runSql(atomicStripped.innerStatements[0]);
  let splitFailedClosed = false;
  try {
    await runSql(atomicStripped.innerStatements[1]);
  } catch (err) {
    splitFailedClosed = String(err?.message || err).includes("WMS_E2_SINGLE_TRANSACTION_REQUIRED");
  }
  assert.ok(splitFailedClosed, "Executing statement 2 outside the atomic transaction must fail with WMS_E2_SINGLE_TRANSACTION_REQUIRED");

  // ── 6. Forced Pre-Commit Failure Rolls Back 100% of E2 DDL/Triggers/Flags/RPCs ──
  console.log("[E2 Contingency] 6. Simulating mid-transaction failure during atomic E2 cut...");
  let atomicRollbackConfirmed = false;
  try {
    await runSql(`
      BEGIN;
      ${atomicRawSql}
      do $$ begin raise exception 'SIMULATED_ATOMIC_E2_PRECOMMIT_FAILURE'; end $$;
      COMMIT;
    `);
  } catch (err) {
    atomicRollbackConfirmed = String(err?.message || err).includes("SIMULATED_ATOMIC_E2_PRECOMMIT_FAILURE");
    try { await runSql("ROLLBACK;"); } catch {}
  }
  assert.ok(atomicRollbackConfirmed, "Simulated mid-transaction failure must abort cleanly");

  const abortedResiduals = (await runSql(`
    select
      to_regclass('public.wms_proposals')::text as proposals_tbl,
      to_regclass('public.replenishment_rules')::text as rules_tbl,
      to_regclass('private.wms_rollout_flags')::text as flags_tbl,
      to_regprocedure('private.fornexa_wms_e2_table_rollout_guard()')::text as rollout_guard_fn,
      to_regprocedure('public.fornexa_wms_evaluate_replenishment(uuid,uuid,uuid,uuid,uuid,uuid,uuid,numeric)')::text as eval_fn;
  `)).rows[0];
  assert.deepEqual(abortedResiduals, {
    proposals_tbl: null,
    rules_tbl: null,
    flags_tbl: null,
    rollout_guard_fn: null,
    eval_fn: null,
  }, "Aborted atomic E2 transaction must leave zero partial tables, flags, triggers or RPCs");
  assert.deepEqual(await columnSnapshot(), preE2Columns, "Aborted cut must preserve exact pre-E2 columns");
  assert.deepEqual(await c3ActionSnapshot(runSql), c3Before, "Aborted cut must preserve exact C3 RPC & ACL");

  const splitQuantCountRes = await runSql(`select count(*) as cnt, sum(quantity_on_hand) as sum_qty from public.inventory_quants where tenant_id = '${tenantId}'`);
  const splitQuantCount = Number(splitQuantCountRes.rows[0].cnt);
  assert.equal(splitQuantCount, 150, "Pre-commit failure must preserve all 150 quants");
  assert.equal(Number(splitQuantCountRes.rows[0].sum_qty), preQuantSum, "Pre-commit failure must preserve stock sum");

  const splitMovementCountRes = await runSql(`select count(*) as cnt from public.inventory_movements where tenant_id = '${tenantId}'`);
  const splitMovementCount = Number(splitMovementCountRes.rows[0].cnt);
  assert.equal(splitMovementCount, 150, "Pre-commit failure must preserve all 150 historical movements");

  const c3SplitActionRes = await runSql(`
    select public.fornexa_wms_action(
      '${tenantId}',
      '${operatorUserId}',
      'UPSERT_RESOURCE',
      jsonb_build_object(
        'code', 'FORKLIFT-02',
        'name', 'Secondary Electric Forklift',
        'resource_type', 'FORKLIFT',
        'warehouse_id', '${warehouseId}',
        'is_active', true
      ),
      'test-c3-precommit-rollback-idempotency'
    ) as result;
  `);
  assert.equal(c3SplitActionRes.rows[0].result.ok, true, "C3 fornexa_wms_action must continue working after aborted E2 cut");

  let e2ActionFailedClosed = false;
  try {
    await runSql(`
      select public.fornexa_wms_action(
        '${tenantId}',
        '${operatorUserId}',
        'REPLENISH',
        jsonb_build_object('rule_id', '${tenantId}'),
        'test-e2-uninstalled'
      );
    `);
  } catch (err) {
    e2ActionFailedClosed = String(err?.message || err).includes("WMS_FORBIDDEN");
  }
  assert.ok(e2ActionFailedClosed, "Uninstalled E2 action must fail closed with WMS_FORBIDDEN on C3 RPC");

  // ── 7. Apply Single Atomic E2 Cut -> Mandatory Default-OFF Audit ──
  console.log("[E2 Contingency] 7. Applying single atomic E2 cut and verifying default-OFF installation posture...");
  await runSql(atomicRawSql);

  const offFlagRow = (await runSql("select flag_key, enabled from private.wms_rollout_flags where flag_key = 'wms_e2_enabled';")).rows[0];
  assert.equal(offFlagRow?.enabled, false, "Atomic E2 cut must install with wms_e2_enabled = false");

  const rlsRes = await runSql(`
    select relname, relrowsecurity from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('replenishment_rules', 'wms_proposals')
    order by relname;
  `);
  assert.equal(rlsRes.rows.length, 2);
  assert.ok(rlsRes.rows[0].relrowsecurity && rlsRes.rows[1].relrowsecurity, "E2 tables must have RLS enabled");

  const e2RpcProcRes = await runSql(`
    select proname from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fornexa_wms_evaluate_replenishment', 'fornexa_wms_approve_proposal')
    order by proname;
  `);
  assert.equal(e2RpcProcRes.rows.length, 2, "Atomic E2 cut must install both E2 RPCs in the same transaction");

  let offEvalBlocked = false;
  try {
    await runSql(`begin; set local role service_role; select public.fornexa_wms_evaluate_replenishment('${tenantId}', '${operatorUserId}', '${warehouseId}'); rollback;`);
  } catch (err) {
    offEvalBlocked = String(err?.message || err).includes("WMS_E2_DISABLED");
    try { await runSql("rollback;"); } catch {}
    try { await runSql("reset role;"); } catch {}
  }
  assert.ok(offEvalBlocked, "Installed atomic E2 RPCs must fail closed with WMS_E2_DISABLED when default OFF");

  let offDirectInsertBlocked = false;
  try {
    await runSql(`insert into public.replenishment_rules (tenant_id, warehouse_id, product_id, destination_bin_id, min_quantity, max_quantity) values ('${tenantId}', '${warehouseId}', '${productId}', '${binId}', 5, 20);`);
  } catch (err) {
    offDirectInsertBlocked = String(err?.message || err).includes("WMS_E2_DISABLED");
  }
  assert.ok(offDirectInsertBlocked, "Default-OFF trg_00 rollout guard must block direct writes with WMS_E2_DISABLED");

  const c3WhileOffRes = await runSql(`
    begin; set local role service_role;
    select public.fornexa_wms_action(
      '${tenantId}',
      '${operatorUserId}',
      'UPSERT_RESOURCE',
      jsonb_build_object(
        'code', 'FORKLIFT-02B',
        'name', 'Default-OFF C3 Operational Check',
        'resource_type', 'FORKLIFT',
        'warehouse_id', '${warehouseId}',
        'is_active', true
      ),
      'test-c3-while-e2-off-idempotency'
    ) as result;
  `);
  await runSql("rollback;");
  assert.equal(c3WhileOffRes.rows[0].result.ok, true, "C3 must remain operational immediately after atomic E2 installation with flag OFF");

  const postInstallQuantCountRes = await runSql(`select count(*) as cnt, sum(quantity_on_hand) as sum_qty from public.inventory_quants where tenant_id = '${tenantId}'`);
  assert.equal(Number(postInstallQuantCountRes.rows[0].cnt), 150);
  assert.equal(Number(postInstallQuantCountRes.rows[0].sum_qty), preQuantSum, "Atomic installation must not alter stock quantities");

  async function setSyntheticRolloutFlag(enabled) {
    await runSql(`
      do $$
      begin
        if '${clientType}' = 'pg-socket' and current_database() not in ('fornexa_e2_test', 'fornexa_apply_test', 'fornexa_test') then
          raise exception 'SECURITY_FATAL_SYNTHETIC_OPT_IN_REFUSED';
        end if;
        if to_regclass('public.fornexa_synthetic_test_marker') is null then
          raise exception 'SECURITY_FATAL_SYNTHETIC_OPT_IN_REFUSED: missing public.fornexa_synthetic_test_marker';
        end if;
      end $$;
      update private.wms_rollout_flags set enabled = ${enabled ? "true" : "false"}, updated_at = now() where flag_key = 'wms_e2_enabled';
    `);
  }

  // ── 8. Contingency Path A: Synthetic Opt-In Functional Verification & Clean OFF Reset ──
  console.log("[E2 Contingency] 8. Testing Path A (Synthetic Opt-In functional verify + mandatory OFF reset)...");
  await setSyntheticRolloutFlag(true);
  try {
    const e2EvalRes = await runSql(`
      select public.fornexa_wms_evaluate_replenishment(
        '${tenantId}',
        '${operatorUserId}',
        '${warehouseId}'
      ) as result;
    `);
    const e2EvalResult = e2EvalRes.rows[0].result;
    assert.equal(e2EvalResult.ok, true, "fornexa_wms_evaluate_replenishment must succeed when E2 is opted in on synthetic sandbox");
    assert.ok(Array.isArray(e2EvalResult.proposals), "fornexa_wms_evaluate_replenishment must return a proposals array");
    assert.equal(e2EvalResult.count, e2EvalResult.proposals.length, "proposal count must match the proposals array");

    const c3PostRollforwardRes = await runSql(`
      select public.fornexa_wms_action(
        '${tenantId}',
        '${operatorUserId}',
        'UPSERT_RESOURCE',
        jsonb_build_object(
          'code', 'FORKLIFT-03',
          'name', 'Tertiary Electric Forklift',
          'resource_type', 'FORKLIFT',
          'warehouse_id', '${warehouseId}',
          'is_active', true
        ),
        'test-c3-post-idempotency'
      ) as result;
    `);
    assert.equal(c3PostRollforwardRes.rows[0].result.ok, true, "C3 actions must remain functional on upgraded E2 fornexa_wms_action");

    const postRollforwardQuantCountRes = await runSql(`select count(*) as cnt from public.inventory_quants where tenant_id = '${tenantId}'`);
    assert.equal(Number(postRollforwardQuantCountRes.rows[0].cnt), 150, "150 quants must be 100% intact after Path A");
  } finally {
    await setSyntheticRolloutFlag(false);
  }
  const flagResetAfterPathA = (await runSql("select enabled from private.wms_rollout_flags where flag_key = 'wms_e2_enabled';")).rows[0];
  assert.equal(flagResetAfterPathA?.enabled, false, "Path A cleanup must reset wms_e2_enabled = false");
  let postPathAOffBlocked = false;
  try {
    await runSql(`select public.fornexa_wms_evaluate_replenishment('${tenantId}', '${operatorUserId}', '${warehouseId}');`);
  } catch (err) {
    postPathAOffBlocked = String(err?.message || err).includes("WMS_E2_DISABLED");
  }
  assert.ok(postPathAOffBlocked, "After Path A OFF reset, E2 RPCs must fail closed with WMS_E2_DISABLED");
  console.log(" -> Contingency Path A (Default-OFF + Synthetic Opt-In + Clean OFF Reset) CERTIFIED.");

  // ── 9. Contingency Path B: Safe Non-Destructive Rollback ──
  console.log("[E2 Contingency] 9. Testing Contingency Path B (Safe Non-Destructive Rollback)...");
  const rollbackSqlPath = resolve(ROOT, "scripts/wms/rollback-wms-e2-core.sql");
  const rollbackSource = await readFile(rollbackSqlPath, "utf8");
  const c3Source = await readFile(resolve(migrationsDir, "20261019120000_wms_c3_server_load_controls.sql"), "utf8");
  const recoverySource = await readFile(resolve(ROOT, "scripts/wms/recover-wms-e2-compatible.sql"), "utf8");
  const rollbackBundle = buildE2RecoverySql({ mode: "ROLLBACK", c3Source, rollbackSource });
  const rollbackSql = rollbackBundle.sql;
  const rollbackSha = sha256(rollbackSource);
  console.log(` -> Rollback script SHA-256: ${rollbackSha}`);

  // MUST-G3: two pallets of the same lot in one bin (allowed by the E2 key, which includes hu_id)
  // make the pre-E2 key impossible. The rollback must refuse up front and change nothing.
  const collisionHuId = "77777777-0000-4000-8000-0000000000c1";
  await runSql(`
    insert into public.handling_units (id, tenant_id, warehouse_id, code, hu_type, state, current_bin_id)
    values ('${collisionHuId}', '${tenantId}', '${warehouseId}', 'HU-COLLISION-01', 'PALLET', 'STORED', '${binId}');
    insert into public.inventory_quants (
      tenant_id, warehouse_id, bin_id, product_id, owner_party_id, batch_number,
      quantity_on_hand, quantity_reserved, uom, stock_status, hu_id
    ) values (
      '${tenantId}', '${warehouseId}', '${binId}', '${productId}', '${partyId}', 'BATCH-0001',
      5.000, 0, 'UN', 'AVAILABLE', '${collisionHuId}'
    );
  `);
  let blockedByCollision = false;
  try {
    await runSql(rollbackSql);
  } catch (err) {
    blockedByCollision = String(err.message).includes("E2_ROLLBACK_BLOCKED_KEY_COLLISION");
    if (!blockedByCollision) throw err;
    await runSql("ROLLBACK;");
  }
  assert.ok(blockedByCollision, "Rollback must refuse up front when the pre-E2 key would collide");
  const wideKeyRes = await runSql("select count(*) as cnt from pg_constraint where conrelid = 'public.inventory_quants'::regclass and conname = 'uq_inventory_quant_hu'");
  assert.equal(Number(wideKeyRes.rows[0].cnt), 1, "Blocked rollback must leave the E2 key in place (nothing changed)");
  await runSql(`
    delete from public.inventory_quants where tenant_id = '${tenantId}' and hu_id = '${collisionHuId}';
    delete from public.handling_units where tenant_id = '${tenantId}' and id = '${collisionHuId}';
  `);
  console.log(" -> MUST-G3: rollback refused up front on pre-E2 key collision; nothing changed.");

  // MUST-G4: an EXECUTED proposal must block the rollback unless explicitly confirmed.
  // Seeding the synthetic EXECUTED proposal requires temporary synthetic opt-in inside rollback-protected cleanup.
  const secondBinId = "77777777-0000-4000-8000-000000000002";
  const executedProposalId = "77777777-0000-4000-8000-0000000000e1";
  await setSyntheticRolloutFlag(true);
  try {
    await runSql(`
      insert into public.warehouse_bins (id, tenant_id, warehouse_id, zone_id, bin_code, max_weight_kg)
      values ('${secondBinId}', '${tenantId}', '${warehouseId}', '${zoneId}', 'BIN-02', 5000)
        on conflict (id) do nothing;
      insert into public.wms_proposals (
        id, tenant_id, warehouse_id, product_id, source_bin_id, source_quant_id, destination_bin_id,
        suggested_quantity, status, executed_by, idempotency_key
      )
      select '${executedProposalId}', '${tenantId}', '${warehouseId}', '${productId}', '${binId}', q.id, '${secondBinId}',
             1, 'EXECUTED', '${operatorUserId}', 'contingency-executed-proposal'
        from public.inventory_quants q
       where q.tenant_id = '${tenantId}'
       order by q.batch_number
       limit 1;
    `);
    let blockedByExecuted = false;
    try {
      await runSql(rollbackSql);
    } catch (err) {
      blockedByExecuted = String(err.message).includes("E2_ROLLBACK_BLOCKED_EXECUTED_PROPOSALS");
      if (!blockedByExecuted) throw err;
      await runSql("ROLLBACK;");
    }
    assert.ok(blockedByExecuted, "Rollback must abort while EXECUTED proposals exist and no confirmation is given");
    const stillThereRes = await runSql("select count(*) as cnt from public.wms_proposals where status = 'EXECUTED'");
    assert.equal(Number(stillThereRes.rows[0].cnt), 1, "Blocked rollback must not change anything");
    console.log(" -> MUST-G4: rollback blocked while an EXECUTED proposal exists.");

    await runSql("set fornexa.e2_rollback_confirm = 'ARCHIVE_EXECUTED_AND_PROCEED';");
    await runSql(rollbackSql);
    await runSql("reset fornexa.e2_rollback_confirm;");
    console.log(" -> rollback-wms-e2-core.sql applied successfully (confirmed).");
  } finally {
    try { await runSql("reset fornexa.e2_rollback_confirm;"); } catch {}
    await runSql(`
      do $$
      begin
        if to_regclass('private.wms_rollout_flags') is not null then
          update private.wms_rollout_flags set enabled = false, updated_at = now() where flag_key = 'wms_e2_enabled';
        end if;
      end $$;
    `);
  }

  const archiveRes = await runSql(`
    select count(*) as cnt from private.wms_e2_rollback_archive
    where source = 'wms_proposals' and row_data->>'id' = '${executedProposalId}' and row_data->>'status' = 'EXECUTED'
      and row_data->>'executed_by' = '${operatorUserId}';
  `);
  assert.equal(Number(archiveRes.rows[0].cnt), 1, "EXECUTED proposal must be archived with its executing operator before drop");
  const flagArchiveRes = await runSql(`
    select count(*) as cnt from private.wms_e2_rollback_archive
    where source = 'private.wms_rollout_flags' and row_data->>'flag_key' = 'wms_e2_enabled';
  `);
  assert.equal(Number(flagArchiveRes.rows[0].cnt), 1, "Rollout flag must be archived before rollback drops private.wms_rollout_flags");
  const postRollbackFlagObjects = (await runSql(`
    select
      to_regclass('private.wms_rollout_flags')::text as flags_tbl,
      to_regprocedure('private.fornexa_wms_e2_table_rollout_guard()')::text as rollout_guard_fn;
  `)).rows[0];
  assert.deepEqual(postRollbackFlagObjects, { flags_tbl: null, rollout_guard_fn: null }, "Strict rollback must drop private.wms_rollout_flags and its guard function");
  console.log(" -> MUST-G4: executed proposal + rollout flag archived and cleanly dropped.");

  const postRollbackColumns = await columnSnapshot();
  assert.deepEqual(await c3ActionSnapshot(runSql), c3Before, "Strict rollback must restore exact C3 definition, signature, owner, configuration and ACL");
  assert.deepEqual(postRollbackColumns, preE2Columns, "Rollback must restore the exact pre-E2 columns (no pre-E2 loss, no E2 residue)");
  console.log(" -> MUST-G1/G2: post-rollback schema of altered tables equals the pre-E2 snapshot.");

  const c3PostRollbackRes = await runSql(`
    select public.fornexa_wms_action(
      '${tenantId}',
      '${operatorUserId}',
      'UPSERT_RESOURCE',
      jsonb_build_object(
        'code', 'FORKLIFT-04',
        'name', 'Post-rollback Forklift',
        'resource_type', 'FORKLIFT',
        'warehouse_id', '${warehouseId}',
        'is_active', true
      ),
      'test-c3-post-rollback-idempotency'
    ) as result;
  `);
  assert.equal(c3PostRollbackRes.rows[0].result.ok, true, "Pre-E2 WMS actions must keep working after rollback");

  // Verify post-rollback state: E2 tables removed
  const postRollbackRulesTableRes = await runSql("select tablename from pg_tables where schemaname = 'public' and tablename = 'replenishment_rules'");
  assert.equal(postRollbackRulesTableRes.rows.length, 0, "replenishment_rules must be dropped after rollback");

  const postRollbackProposalsTableRes = await runSql("select tablename from pg_tables where schemaname = 'public' and tablename = 'wms_proposals'");
  assert.equal(postRollbackProposalsTableRes.rows.length, 0, "wms_proposals must be dropped after rollback");

  // Verify stock & movement conservation post-rollback
  const postRollbackQuantCountRes = await runSql(`select count(*) as cnt, sum(quantity_on_hand) as sum_qty from public.inventory_quants where tenant_id = '${tenantId}'`);
  assert.equal(Number(postRollbackQuantCountRes.rows[0].cnt), 150, "All 150 quants must remain intact after rollback");
  assert.equal(Number(postRollbackQuantCountRes.rows[0].sum_qty), preQuantSum, "Stock quantities must remain 100% intact after rollback");

  const postRollbackMovementCountRes = await runSql(`select count(*) as cnt from public.inventory_movements where tenant_id = '${tenantId}'`);
  assert.equal(Number(postRollbackMovementCountRes.rows[0].cnt), 150, "All 150 historical movements must remain intact after rollback");

  // Verify canonical pre-E2 unique key restored
  const postRollbackKeyRes = await runSql(`
    select conname from pg_constraint
    where conrelid = 'public.inventory_quants'::regclass
      and conname = 'inventory_quants_bin_id_product_id_owner_party_id_batch_num_key';
  `);
  assert.equal(postRollbackKeyRes.rows[0]?.conname, "inventory_quants_bin_id_product_id_owner_party_id_batch_num_key", "Canonical pre-E2 unique key must be restored");
  console.log(" -> Contingency Path B (Safe Non-Destructive Rollback) CERTIFIED.");

  const huC3Recovery = await verifyHuC3Recovery({ runSql, c3Before, c3Source, rollbackSource, recoverySource,
    atomicSql: atomicRawSql, tenantId, warehouseId, binId, productId, partyId, operatorUserId, clientType });
  console.log(" -> Contingency Path C: both colliding HUs conserved, exact C3 restored, repeated recovery and failure atomicity verified.");

  // ── 10. Emit Durable Receipt ──
  const receipt = {
    receipt_version: "1.0.0",
    engine: clientType,
    pg_version: pgVersion,
    platform: clientType === "pg-socket" ? "disposable-ci-postgresql-" + pgVersion.match(/^PostgreSQL (\d+)/)?.[1] : "pglite-wasm-sandbox",
    target_guard: { database: config?.database ?? null, port: config?.port ?? null, pg17_required: env.REQUIRE_PG17 === "true" },
    timestamp: new Date().toISOString(),
    status: "SUCCESS",
    execution_sha: process.env.GITHUB_SHA || null,
    github_run_id: process.env.GITHUB_RUN_ID || null,
    github_ref: process.env.GITHUB_REF || null,
    contingency_target: "WMS E2 Single-Transaction Atomic Cut (Default OFF), Failure Rollback & Recovery Reversibility",
    source_artifacts: {
      target_guard: {
        file: "scripts/wms/disposable-pg-target.mjs",
        source_sha256: sha256(await readFile(resolve(ROOT, "scripts/wms/disposable-pg-target.mjs"), "utf8")),
      },
      atomic_e2_cut: {
        file: "supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql",
        source_sha256: atomicSourceSha,
        total_statements: atomicStripped.totalStatements,
        interior_statements_count: atomicStripped.innerStatementCount,
        effective_body_sha256: atomicStripped.effectiveBodySha256,
      },
      rollback_script: {
        file: "scripts/wms/rollback-wms-e2-core.sql",
        sha256: rollbackSha,
        c3_source_sha256: rollbackBundle.c3SourceSha256,
        effective_bundle_sha256: rollbackBundle.effectiveSqlSha256,
      },
      recovery_script: { file: "scripts/wms/recover-wms-e2-compatible.sql", sha256: sha256(recoverySource) },
      sql_statement_scanner: { file: "scripts/wms/sql-statements.mjs", sha256: sha256(await readFile(resolve(ROOT, "scripts/wms/sql-statements.mjs"), "utf8")) },
      recovery_builder: { file: "scripts/wms/build-e2-recovery.mjs", sha256: sha256(await readFile(resolve(ROOT, "scripts/wms/build-e2-recovery.mjs"), "utf8")) },
      recovery_harness: { file: "scripts/wms/verify-e2-hu-c3-recovery.mjs", sha256: sha256(await readFile(resolve(ROOT, "scripts/wms/verify-e2-hu-c3-recovery.mjs"), "utf8")) },
      contingency_harness: { file: "scripts/wms/verify-e2-dbfirst-contingency.mjs", sha256: sha256(await readFile(__filename, "utf8")) },
    },
    pre_state_baseline: {
      tenant_id: tenantId,
      quant_count: preQuantCount,
      quant_quantity_sum: preQuantSum,
      movement_count: preMovementCount,
      reservation_count: preReservationCount,
      task_count: preTaskCount,
      c3_rpc_operational: true,
    },
    atomic_cut_guard_and_default_off_verification: {
      single_transaction_guard_rejected_statement_split: true,
      mid_transaction_failure_rolled_back_cleanly: true,
      partial_objects_left_on_abort: false,
      quants_preserved_count: splitQuantCount,
      movements_preserved_count: splitMovementCount,
      stock_loss_detected: false,
      default_off_flag_enabled: false,
      default_off_wms_e2_disabled_enforced: true,
      default_off_direct_table_dml_blocked: true,
      rls_enforced_on_new_tables: true,
      temporal_app_c948_compatibility: {
        c3_fornexa_wms_action_functional: true,
        uninstalled_e2_action_fails_closed_wms_forbidden: true,
        breaking_schema_drift_detected: false,
      },
    },
    contingency_paths_certified: {
      path_a_synthetic_opt_in_and_reset_off: {
        certified: true,
        e2_rpcs_available_when_opted_in: true,
        c3_actions_continue_working: true,
        quants_preserved: true,
        flag_reset_off_and_wms_e2_disabled_reverified: true,
      },
      path_b_safe_nondestructive_rollback: {
        certified: true,
        rollback_script_applied: true,
        e2_tables_dropped: true,
        e2_triggers_dropped: true,
        rollout_flag_and_guard_dropped: true,
        quants_preserved: true,
        movements_preserved: true,
        canonical_unique_key_restored: true,
        c3_actions_continue_working: true,
        c3_definition_and_acl_restored_exactly: true,
      },
      path_c_preserve_hu_forward_recovery: huC3Recovery,
    },
    operational_criteria: {
      primary_recommendation: "SINGLE_ATOMIC_CUT_DEFAULT_OFF",
      rationale: "Atomic E2 cut installs schema, rollout guard and RPCs strictly inside one transaction (default OFF, WMS_E2_DISABLED enforced, zero C3 regression); any partial failure rolls back zero-residue.",
      rollback_condition: "Build and review the ROLLBACK bundle with build-e2-recovery.mjs; apply only the full bundle on an authorized target. Keep the strict collision abort; use the separately confirmed PRESERVE_HU bundle when preserving the HU-aware schema is required.",
      cloud_role_status: "PENDING_ACCREDITATION (effective cloud SQL role and version must be accredited in cloud environment; this harness certifies relational PG17 semantics).",
    },
  };

  if (!options.skipReceipt) {
    const targetReceipt = clientType === "pg-socket" ? receiptPath : pgliteReceiptPath;
    await writeFile(targetReceipt, JSON.stringify(receipt, null, 2) + "\n", "utf8");
    console.log(`[E2 Contingency] Durable receipt emitted at: ${targetReceipt}`);
  }

  if (db && db.end) {
    try {
      await db.end();
    } catch {}
  } else if (db && db.close) {
    try {
      await db.close();
    } catch {}
  }

  return receipt;
}

// Direct execution CLI entrypoint
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  runContingencyHarness()
    .then(() => {
      console.log("=== E2 CONTINGENCY HARNESS COMPLETED SUCCESSFULLY ===");
      process.exit(0);
    })
    .catch((err) => {
      console.error("=== E2 CONTINGENCY HARNESS FAILED ===");
      console.error(err);
      process.exit(1);
    });
}
