import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";
import { storageProbeFailure } from "../lib/storage-health.ts";

type Probe = Parameters<typeof storageProbeFailure>[0];
const ok = { error: null, count: 0, status: 200 };
const failure = (status: number, code: string) => ({ error: { code, message: "provider-private", hint: "provider-private" }, count: null, status });

test("storage readiness requires a successful probe with a nonnegative exact count", () => {
  for (const count of [0, 1, 200]) assert.equal(storageProbeFailure({ ...ok, count }), null);
  for (const count of [null, NaN, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(storageProbeFailure({ ...ok, count }), "COUNT_UNVERIFIED");
  }
  // PostgREST SELECT/HEAD may return 206 with a valid total count.
  assert.equal(storageProbeFailure({ error: null, count: 1001, status: 206 }), null);
  for (const status of [201, 202, 203, 204, 205, 207]) {
    assert.equal(storageProbeFailure({ error: null, count: 0, status }), "UNEXPECTED_SUCCESS_STATUS");
  }
  assert.equal(storageProbeFailure({ error: null, count: null, status: 204 }), "COUNT_UNVERIFIED");
  assert.equal(storageProbeFailure({ error: null, count: null, status: 200 }), "COUNT_UNVERIFIED");
  assert.equal(storageProbeFailure({ error: null, count: 0, status: 500 }), "PROBE_FAILED");
});

test("storage failure reason distinguishes provider codes without claiming physical table absence", () => {
  const cases: [Probe, string][] = [
    [failure(404, "42P01"), "RELATION_UNAVAILABLE"],
    [failure(404, "PGRST205"), "TABLE_NOT_IN_SCHEMA_CACHE"],
    [failure(406, "PGRST106"), "SCHEMA_NOT_EXPOSED"],
    [failure(403, "42501"), "ACCESS_DENIED"],
    [failure(500, "57014"), "QUERY_CANCELLED"],
    [failure(0, ""), "TRANSPORT_OR_CLIENT_FAILURE"],
    [failure(404, ""), "NOT_FOUND_OR_UNAVAILABLE"],
    [failure(500, "unexpected"), "PROBE_FAILED"],
  ];
  for (const [result, reason] of cases) assert.equal(storageProbeFailure(result), reason);
});

let auth: unknown = null;
let queries: { table: string; columns: string; options: unknown }[] = [];
let probe: (table: string) => Probe = () => ok;
mock.module(new URL("../lib/auth-context.ts", import.meta.url).href, {
  namedExports: { getAuthenticatedOrReviewContext: async () => auth },
});
mock.module(new URL("../lib/supabase-admin.ts", import.meta.url).href, {
  namedExports: { createSupabaseAdmin: () => ({ from: (table: string) => ({
    select: async (columns: string, options: unknown) => { queries.push({ table, columns, options }); return probe(table); },
  }) }) },
});
const { GET } = await import("../app/api/storage/health/route.ts");
beforeEach(() => {
  auth = null; queries = []; probe = () => ok;
});

test("storage health prevents access without session, then accepts empty accessible tables", async () => {
  assert.equal((await GET()).status, 401); assert.equal(queries.length, 0);
  auth = { userId: "synthetic", tenantId: "synthetic", role: "VIEWER" };
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.status, "READY"); assert.equal(body.schemaReady, true);
  assert.equal(body.tables.length, 8); assert.deepEqual(body.missing, []);
  assert.equal(queries.length, 8);
  assert.ok(queries.every(q => q.columns === "*" && JSON.stringify(q.options) === JSON.stringify({ count: "exact", head: true })));
});

test("storage health cannot report READY for normalized bodyless 404 or returned provider errors", async () => {
  auth = { userId: "synthetic", tenantId: "synthetic", role: "VIEWER" };
  probe = table => table === "orders" ? { error: null, count: null, status: 204 } :
    table === "trips" ? failure(403, "42501") : ok;
  const response = await GET();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.status, "CHECK_FAILED"); assert.equal(body.schemaReady, false);
  assert.equal(body.tables.length, 6);
  assert.deepEqual(body.failedChecks, [{ table: "orders", reason: "COUNT_UNVERIFIED" }, { table: "trips", reason: "ACCESS_DENIED" }]);
  assert.equal("missing" in body, false);
  assert.doesNotMatch(JSON.stringify(body), /provider-private|42501/);
});

test("storage health rejects an unexpected successful status even with a parsed count", async () => {
  auth = { userId: "synthetic", tenantId: "synthetic", role: "VIEWER" };
  for (const status of [201, 202, 204, 205]) {
    probe = table => table === "orders" ? { error: null, count: 0, status } : { ...ok, count: 1001, status: 206 };
    const response = await GET();
    assert.equal(response.status, 503);
    assert.deepEqual((await response.json()).failedChecks, [{ table: "orders", reason: "UNEXPECTED_SUCCESS_STATUS" }]);
  }
});

test("storage health reports an unclassified thrown probe error without leaking its contents", async () => {
  auth = { userId: "synthetic", tenantId: "synthetic", role: "VIEWER" };
  probe = () => { throw new Error("provider-private"); };
  const res = await GET();
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.equal(body.schemaReady, false); assert.equal(body.status, "CHECK_FAILED");
  assert.equal(body.failure, "PROBE_EXCEPTION");
  assert.doesNotMatch(JSON.stringify(body), /provider-private/);
});
