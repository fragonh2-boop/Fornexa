import assert from "node:assert/strict";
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
} from "../scripts/supabase/bootstrap-empty-db.mjs";

const sha256 = (filePath: string) =>
  createHash("sha256").update(readFileSync(filePath)).digest("hex");

test("active deployment chain has exact 44 historical versions + Tickets #165 in unified natural/CLI order", () => {
  const ordered = collectOrderedMigrations(MIGRATIONS_DIR);
  assert.equal(ordered.length, 45, "Expected 44 historical + 1 Tickets #165 active migration");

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

  // Precore/postcore bootstrap must not write ledger entries into supabase_migrations.schema_migrations
  const preSql = readFileSync(resolve(BOOTSTRAP_DIR, "01_empty_db_customs_tenant_precore.sql"), "utf8");
  const postSql = readFileSync(resolve(BOOTSTRAP_DIR, "02_empty_db_customs_postcore_fks.sql"), "utf8");
  assert.doesNotMatch(preSql, /schema_migrations/i);
  assert.doesNotMatch(postSql, /schema_migrations/i);

  assert.throws(() => assertLoopbackDbUrl("postgresql://postgres:pw@example.supabase.co:5432/postgres"), /non-loopback/);
  assert.doesNotThrow(() => assertLoopbackDbUrl("postgresql://postgres:postgres@127.0.0.1:54322/postgres"));
});
