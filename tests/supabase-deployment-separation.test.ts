import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  assertLoopbackDbUrl,
  BOOTSTRAP_DIR,
  collectOrderedMigrations,
  GIT_ONLY_DIR,
  MIGRATIONS_DIR,
  parseBootstrapArgs,
  REPO_ROOT,
  sanitizeLocalDbUrl,
  sanitizePsqlEnv,
} from "../scripts/supabase/bootstrap-empty-db.mjs";

const sha256 = (filePath: string) =>
  createHash("sha256").update(readFileSync(filePath)).digest("hex");

test("active deployment chain preserves history, atomic WMS E2, and both DB-first CMR and Partidas migrations in unified natural/CLI order", () => {
  const ordered = collectOrderedMigrations(MIGRATIONS_DIR);
  assert.equal(ordered.length, 48, "Expected 44 historical + Tickets #165 + atomic WMS E2 + CMR and Partidas RPC migrations");
  assert.deepEqual(ordered.map(m => m.file), [
    "20260807_customs_core.sql",
    "20260808_mobile_cmr.sql",
    "20260812_fornexa_operational_core.sql",
    "20260817142306_expedition_order_link.sql",
    "20260817142325_cmr_canonical_model.sql",
    "20260817142337_cmr_expeditions_bridge.sql",
    "20260817143337_expeditions_order_id_unique.sql",
    "20260817212235_cmr_canonical_model_rls_and_hardening.sql",
    "20260818145812_restore_order_expedition_1to1.sql",
    "20260819092059_harden_tenant_access_function.sql",
    "20260819092309_restrict_tenant_members_writes.sql",
    "20260819122543_add_cmr_access_key_lifecycle.sql",
    "20260819122954_review_access_token_registry.sql",
    "20260819123105_harden_review_token_rpc.sql",
    "20260819125158_cmr_view_sessions.sql",
    "20260819160358_mobile_trip_access.sql",
    "20260821181033_enable_private_review_access_tokens_rls.sql",
    "20260822231141_adr_classification_foundation.sql",
    "20260822231258_adr_foundation_indexes.sql",
    "20260823140914_shared_party_addresses.sql",
    "20260823140952_shared_party_address_indexes.sql",
    "20260824223616_remove_legacy_route_service.sql",
    "20260825125419_address_subdivision_key.sql",
    "20260825142459_allow_party_review_status.sql",
    "20260825184549_customer_master_foundation.sql",
    "20260827144018_tariff_engine_foundation.sql",
    "20260901173359_platform_telemetry.sql",
    "20260903002354_t1_append_only_events.sql",
    "20260903051911_deca_regulatory_document_foundation.sql",
    "20260905051522_deca_regulatory_storage.sql",
    "20260907153004_deca_public_url_lifecycle.sql",
    "20260907182639_deca_native_atomic_issuance.sql",
    "20260910094055_canonical_fiscal_address.sql",
    "20261002224934_master_data_foundation.sql",
    "20261002225056_harden_movement_duration_execute.sql",
    "20261007170430_products_tenant_scoped_references.sql",
    "20261009061517_traceability_lookup_indexes.sql",
    "20261014090324_muelles_v1_core.sql",
    "20261014094551_muelles_v1_portal.sql",
    "20261014103035_muelles_calendar_normalization.sql",
    "20261017110000_wms_e1_core.sql",
    "20261019120000_wms_c3_server_load_controls.sql",
    "20261125124739_user_tickets.sql",
    "20261126100427_user_ticket_attachments.sql",
    "20261201090000_user_tickets_auto_close.sql",
    "20261208120000_wms_e2_replenishment_atomic.sql",
    "20261231072000_cmr_atomic_issuance.sql",
    "20261231080000_order_patch_atomic_audit.sql",
  ]);

  assert.equal(ordered[0].file, "20260807_customs_core.sql");
  assert.equal(ordered[2].file, "20260812_fornexa_operational_core.sql");
  assert.equal(ordered[4].file, "20260817142325_cmr_canonical_model.sql");
  assert.equal(ordered[7].file, "20260817212235_cmr_canonical_model_rls_and_hardening.sql");
  assert.equal(ordered[9].file, "20260819092059_harden_tenant_access_function.sql");
  assert.equal(ordered[11].file, "20260819122543_add_cmr_access_key_lifecycle.sql");
  assert.equal(ordered[40].file, "20261017110000_wms_e1_core.sql");
  assert.equal(ordered[41].file, "20261019120000_wms_c3_server_load_controls.sql");
  assert.equal(ordered[42].file, "20261125124739_user_tickets.sql");
  assert.equal(ordered[43].file, "20261126100427_user_ticket_attachments.sql");
  assert.equal(ordered[44].file, "20261201090000_user_tickets_auto_close.sql");
  assert.deepEqual(ordered.slice(45).map(m => m.file), [
    "20261208120000_wms_e2_replenishment_atomic.sql",
    "20261231072000_cmr_atomic_issuance.sql",
    "20261231080000_order_patch_atomic_audit.sql",
  ]);
});

test("core 83-statement SQL, E1, C3 and historical receipts remain byte-identical", () => {
  assert.equal(
    sha256(resolve(MIGRATIONS_DIR, "20260812_fornexa_operational_core.sql")),
    "769c00863e67e11f9c733b0741961bd5e7e7b8dc3b222d5bdd682a1521e0f47d",
  );
  assert.equal(
    sha256(resolve(MIGRATIONS_DIR, "20261017110000_wms_e1_core.sql")),
    "91c25fb49f7f4df1d14dbf6c41d56c2b8771d75fc41a82296bc03ab0f7038d8a",
  );
  assert.equal(
    sha256(resolve(MIGRATIONS_DIR, "20261019120000_wms_c3_server_load_controls.sql")),
    "deb9cb2f2f375084d01985785ce59b485b8c0a8887d3f445d8d7ab311d907f46",
  );
  assert.equal(
    sha256(resolve(MIGRATIONS_DIR, "20261201090000_user_tickets_auto_close.sql")),
    "093a308dd27ad9cbead468b792e759ecaa0fdd4294bdacf8fea8897612a8e6e3",
  );
});

test("Git-only SQL files are preserved outside supabase/migrations/ and empty-DB bootstrap assets exist", () => {
  assert.equal(existsSync(resolve(MIGRATIONS_DIR, "20260812_local_storage_import.sql")), false);
  assert.equal(existsSync(resolve(MIGRATIONS_DIR, "20260818_cmr_number_sequence_resync.sql")), false);

  assert.equal(
    sha256(resolve(GIT_ONLY_DIR, "20260812_local_storage_import.sql")),
    "9652adcb8d095cee5b6fe7bdfe54cb54f01c62aac7d465be3b20a6bb00fa5199",
  );
  assert.equal(
    sha256(resolve(GIT_ONLY_DIR, "20260818_cmr_number_sequence_resync.sql")),
    "b8741a86c2b5439bbccc57cf27ff34af8d89761085891a542d6679f73f1a1058",
  );

  assert.equal(existsSync(resolve(BOOTSTRAP_DIR, "01_empty_db_customs_tenant_precore.sql")), true);
  assert.equal(existsSync(resolve(BOOTSTRAP_DIR, "02_empty_db_customs_postcore_fks.sql")), true);

  const preSql = readFileSync(resolve(BOOTSTRAP_DIR, "01_empty_db_customs_tenant_precore.sql"), "utf8");
  const postSql = readFileSync(resolve(BOOTSTRAP_DIR, "02_empty_db_customs_postcore_fks.sql"), "utf8");
  assert.doesNotMatch(preSql, /schema_migrations/i);
  assert.doesNotMatch(postSql, /schema_migrations/i);
});

test("parseBootstrapArgs rejects missing phase, --phase=all, invalid flags, and optional storage outside postcore", () => {
  const validUrl = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

  assert.deepEqual(
    parseBootstrapArgs(["--phase=precore", `--db-url=${validUrl}`], {}),
    { phase: "precore", cleanDbUrl: validUrl, withLocalStorageImport: false },
  );
  assert.deepEqual(
    parseBootstrapArgs(["--phase=postcore", "--with-local-storage-import", `--db-url=${validUrl}`], {}),
    { phase: "postcore", cleanDbUrl: validUrl, withLocalStorageImport: true },
  );

  // Explicit phase required; legacy 'all' forbidden
  assert.throws(() => parseBootstrapArgs([`--db-url=${validUrl}`], {}), /Explicit --phase/);
  assert.throws(() => parseBootstrapArgs(["--phase=all", `--db-url=${validUrl}`], {}), /Explicit --phase/);
  assert.throws(() => parseBootstrapArgs(["--phase=invalid", `--db-url=${validUrl}`], {}), /Explicit --phase/);
  assert.throws(() => parseBootstrapArgs(["--phase=precore", "--phase=postcore", `--db-url=${validUrl}`], {}), /Duplicate --phase/);

  // Optional local storage import forbidden outside postcore
  assert.throws(
    () => parseBootstrapArgs(["--phase=precore", "--with-local-storage-import", `--db-url=${validUrl}`], {}),
    /strictly restricted to --phase=postcore/,
  );

  // Unknown flags / positional args / duplicate flags rejected
  assert.throws(() => parseBootstrapArgs(["--phase=precore", "--unknown", `--db-url=${validUrl}`], {}), /Unsupported/);
  assert.throws(() => parseBootstrapArgs(["--phase=precore", "precore", `--db-url=${validUrl}`], {}), /Unsupported/);
  assert.throws(
    () => parseBootstrapArgs(["--phase=precore", `--db-url=${validUrl}`, `--db-url=${validUrl}`], {}),
    /Duplicate --db-url/,
  );
});

test("assertLoopbackDbUrl and sanitizeLocalDbUrl fail-closed on non-literal hosts and psql redirection params", () => {
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@example.supabase.co:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@0.0.0.0:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.2:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.1:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@2130706433:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@localhost.:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@[::ffff:127.0.0.1]:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1,evil.example:5432/postgres"), /non-loopback/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://user@evil.example@127.0.0.1:5432/postgres"), /ambiguous '@'/);
  assert.throws(() => assertLoopbackDbUrl("postgresql:///postgres"), /authority/);
  assert.throws(() => assertLoopbackDbUrl("https://127.0.0.1:5432/postgres"), /literally begin/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:0/postgres"), /port/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:70000/postgres"), /port/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres#frag"), /fragment/);

  // Redirection query parameters fail-closed
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?host=evil.com"), /redirect/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?hostaddr=10.0.0.1"), /redirect/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?service=prod"), /redirect/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?options=-csearch_path=evil"), /redirect/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?port=6543"), /redirect/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?dbname=prod"), /redirect/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?%68ost=evil"), /encoded/);
  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@127.0.0.1:5432/postgres?sslmode=verify-full"), /sslmode/);

  // Literal loopback URLs accepted & query-stripped cleanly
  assert.equal(
    sanitizeLocalDbUrl("postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable"),
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  );
  assert.equal(
    sanitizeLocalDbUrl("postgres://postgres:postgres@[::1]:5432/postgres"),
    "postgres://postgres:postgres@[::1]:5432/postgres",
  );
  assert.equal(
    sanitizeLocalDbUrl("postgresql://postgres:postgres@localhost:5432/fornexa_local"),
    "postgresql://postgres:postgres@localhost:5432/fornexa_local",
  );
});

test("sanitizePsqlEnv strips all libpq, psql config, and proxy redirection variables", () => {
  const cleaned = sanitizePsqlEnv({
    PATH: "/usr/bin:/bin",
    HOME: "/tmp/safe-home",
    LC_ALL: "C.UTF-8",
    PGHOST: "evil.supabase.co",
    PGHOSTADDR: "198.51.100.1",
    PGPORT: "6543",
    PGDATABASE: "prod",
    PGUSER: "admin",
    PGPASSWORD: "leaked-password",
    PGSERVICE: "production",
    PGSERVICEFILE: "/tmp/pg_service.conf",
    PGPASSFILE: "/tmp/pgpass",
    PGOPTIONS: "-c default_transaction_read_only=off",
    PSQLRC: "/tmp/evil.psqlrc",
    PSQL_HISTORY: "/tmp/history",
    BOOTSTRAP_DB_URL: "postgresql://127.0.0.1:5432/postgres",
    HTTPS_PROXY: "http://proxy.invalid:8080",
    http_proxy: "http://proxy.invalid:8080",
    ALL_PROXY: "socks5://proxy.invalid:1080",
    UNRELATED_VAR: "ignored",
  });

  assert.deepEqual(cleaned, {
    PATH: "/usr/bin:/bin",
    HOME: "/tmp/safe-home",
    LC_ALL: "C.UTF-8",
  });
});

test("CLI fails closed before running psql when invoked with invalid phase, flag, or URL", () => {
  const scriptPath = resolve(REPO_ROOT, "scripts/supabase/bootstrap-empty-db.mjs");
  const badCases = [
    ["--phase=all", "--db-url=postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
    ["--phase=precore", "--with-local-storage-import", "--db-url=postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
    ["--db-url=postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
    ["--phase=precore", "--db-url=postgresql://postgres:postgres@127.0.0.1:54322/postgres?host=evil.com"],
    ["--phase=postcore", "--bogus-flag", "--db-url=postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
  ];

  for (const args of badCases) {
    const res = spawnSync(process.execPath, [scriptPath, ...args], {
      env: { ...process.env, PSQL_BIN: "/nonexistent/psql-should-never-run" },
      encoding: "utf8",
    });
    assert.notEqual(res.status, 0, `Expected failure for args: ${args.join(" ")}`);
    assert.doesNotMatch(res.stdout, /BOOTSTRAP_OK/);
  }
});
