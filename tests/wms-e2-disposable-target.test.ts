import assert from "node:assert/strict";
import test from "node:test";
import { runE2Harness, validateIsolation } from "../scripts/wms/verify-e2-postgres.mjs";
import { assertDisposableTarget, runContingencyHarness } from "../scripts/wms/verify-e2-dbfirst-contingency.mjs";

const target = { host: "127.0.0.1", port: 5432, database: "fornexa_e2_test" };
const confirmed = { FORNEXA_DISPOSABLE_DB_CONFIRM: "DROP_ALL_SCHEMAS_ON_DISPOSABLE_DB" };

test("G3: both E2 harnesses use the disposable database and port allowlists", () => {
  for (const guard of [validateIsolation, assertDisposableTarget]) {
    assert.doesNotThrow(() => guard(target, confirmed));
    for (const database of ["postgres", "production", "unexpected_workspace", "fornexa_e2_test "]) {
      assert.throws(() => guard({ ...target, database }, confirmed), /disposable allowlist/);
    }
    for (const port of [0, -1, 65536, 5433, NaN, Infinity, "", "5432.0", "5432x", " 5432", "1e3"]) {
      assert.throws(() => guard({ ...target, port }, confirmed), /port/i);
    }
    assert.throws(() => guard({ ...target, host: "db.example.supabase.co" }, confirmed), /loopback/);
    assert.doesNotThrow(() => guard({ ...target, port: 55432 }, { ...confirmed, FORNEXA_DISPOSABLE_PGPORT: "55432" }));
    assert.throws(() => guard({ ...target, port: 55433 }, { ...confirmed, FORNEXA_DISPOSABLE_PGPORT: "55432" }), /port/i);
  }
});

function fixture(version = "PostgreSQL 17.12 (synthetic guard fixture)", serverDatabase = target.database, serverPort = 5432) {
  const calls: string[] = [];
  let inheritedOverrides: string[] = [];
  class Client {
    constructor() {
      calls.push("construct");
      inheritedOverrides = ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"].filter(key => process.env[key] !== undefined);
    }
    async connect() { calls.push("connect"); }
    async end() { calls.push("end"); }
    async query(sql: string) {
      calls.push(sql);
      if (/drop schema/i.test(sql)) throw new Error("STOP_AT_DROP");
      if (/current_database\(\)/.test(sql)) return { rows: [{ db: serverDatabase, port: serverPort, version, version_num: version.includes("17.") ? "170012" : "160016" }] };
      if (/version\(\)/.test(sql)) return { rows: [{ ver: version, version }] };
      return { rows: [] };
    }
  }
  return { Client, calls, overrides: () => inheritedOverrides };
}

async function withEnv(run: () => Promise<void>) {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, confirmed, {
      PGHOST: target.host, PGPORT: "5432", PGDATABASE: target.database,
      USE_REAL_POSTGRES: "true", REQUIRE_PG17: "true",
    });
    delete process.env.FORNEXA_DISPOSABLE_PGPORT;
    await run();
  } finally { process.env = saved; }
}

for (const harness of ["runtime", "contingency"] as const) {
  async function run(fake: ReturnType<typeof fixture>) {
    if (harness === "runtime") {
      return runE2Harness({ pgDriver: { Client: fake.Client }, skipReceipt: true });
    }
    return runContingencyHarness({ useRealPostgres: true, pgDriver: { Client: fake.Client } });
  }

  test(`G3 ${harness}: forbidden ports fail before constructing a connection`, async () => withEnv(async () => {
    process.env.PGPORT = "5433";
    const fake = fixture();
    await assert.rejects(run(fake), /port/i);
    assert.deepEqual(fake.calls, []);
  }));

  test(`G3 ${harness}: inherited routing overrides are removed before the driver is constructed`, async () => withEnv(async () => {
    Object.assign(process.env, { PGHOSTADDR: "203.0.113.1", PGSERVICE: "production", PGSERVICEFILE: "/untrusted/pg_service.conf" });
    const fake = fixture();
    await assert.rejects(run(fake), /STOP_AT_DROP/);
    assert.deepEqual(fake.overrides(), []);
  }));

  test(`G3 ${harness}: REQUIRE_PG17 rejects PostgreSQL 16 before schema reset and closes the client`, async () => withEnv(async () => {
    const fake = fixture("PostgreSQL 16.16 (synthetic guard fixture)");
    await assert.rejects(run(fake), /PostgreSQL 17/);
    assert.ok(!fake.calls.some(sql => /drop schema/i.test(sql)));
    assert.equal(fake.calls.at(-1), "end");
  }));

  test(`G3 ${harness}: server identity mismatch rejects before schema reset`, async () => withEnv(async () => {
    const fake = fixture(undefined, "fornexa_apply_test");
    await assert.rejects(run(fake), /current_database|database.*match/i);
    assert.ok(!fake.calls.some(sql => /drop schema/i.test(sql)));
    assert.equal(fake.calls.at(-1), "end");
  }));

  test(`G3 ${harness}: a different server port rejects before schema reset`, async () => withEnv(async () => {
    const fake = fixture(undefined, undefined, 5433);
    await assert.rejects(run(fake), /server port/i);
    assert.ok(!fake.calls.some(sql => /drop schema/i.test(sql)));
    assert.equal(fake.calls.at(-1), "end");
  }));
}

test("G3: REQUIRE_PG17 cannot silently fall back to PGlite", async () => withEnv(async () => {
  process.env.USE_REAL_POSTGRES = "false";
  delete process.env.PGPORT;
  await assert.rejects(runE2Harness({ skipReceipt: true }), /real disposable server/);
  await assert.rejects(runContingencyHarness(), /real disposable server/);
}));
