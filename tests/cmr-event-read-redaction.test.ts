import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync("app/api/cmr/[cmr]/route.ts", "utf8");
const start = route.indexOf("const genericUnauthorized =");
const end = route.indexOf("\ntype Canonical", start);
assert.ok(start >= 0 && end > start);
const signature = "export async function GET(request: Request, context: { params: Promise<{ cmr: string }> })";
const body = route.slice(start, end);
assert.equal(body.split(signature).length, 2);
// Execute the actual route body with synthetic auth, query and JSON adapters.
const makeGet = new Function("NextResponse", "cookies", "cmrViewSessionCookie", "documentForAccessKey", "documentForViewSession", "getAuthenticatedContext", "createSupabaseAdmin", "projectCanonicalDocument", "publicDocument", "console", body.replace(signature, "async function GET(request, context)") + "\nreturn GET");

type Row = Record<string, unknown>;
type Mode = "key" | "session" | "internal" | "none" | "foreign" | "missing" | "queryError";
const doc = { id: "FAKE-DOC", tenant_id: "FAKE-TENANT", cmr_number: "FAKE-CMR" };
const eventMarker = "FAKE-INTERNAL-IDENTIFIER-NOT-A-CREDENTIAL";
const rows = [
  { id: "E1", event_type: "work_finished", occurred_at: "2026-01-02", payload: { reason: "FAKE" }, idempotency_key: eventMarker },
  { id: "E2", event_type: "stop_arrived", occurred_at: "2026-01-01", latitude: 1, longitude: 2, idempotency_key: null },
  { id: "E3", event_type: "signature_added", idempotency_key: "FAKE-HISTORICAL-SIGNATURE" },
];
const signatureRow = { role: "carrier", signed_at: "2026-01-01" };
type Query = { table: string; filters: [string, unknown][]; order: [string, unknown][] };
async function read(mode: Mode, events: Row[] | null = rows) {
  const calls: Query[] = [];
  let authCalls = 0;
  let adminCalls = 0;
  const get = makeGet(
    { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
    async () => ({ get: () => mode === "session" ? { value: "FAKE-SESSION" } : undefined }),
    () => "fake-cookie",
    async () => mode === "foreign" ? { ...doc, cmr_number: "FOREIGN" } : mode === "key" || mode === "queryError" ? doc : null,
    async () => mode === "session" ? doc : null,
    async () => { authCalls++; return mode === "internal" || mode === "missing" ? { tenantId: doc.tenant_id } : null; },
    () => {
      adminCalls++;
      return { from(table: string) {
        const q: Query = { table, filters: [], order: [] };
        calls.push(q);
        const result = () => ({
          data: table === "cmr_documents" ? mode === "missing" ? null : doc : table === "transport_events" ? events : table === "cmr_signatures" ? [signatureRow] : [],
          error: mode === "queryError" && table === "transport_events" ? new Error("synthetic read failure") : null,
        });
        const builder = {
          select() { return builder; },
          eq(column: string, value: unknown) { q.filters.push([column, value]); return builder; },
          order(column: string, options?: unknown) { q.order.push([column, options]); return builder; },
          maybeSingle: async () => result(),
          then(resolve: (value: ReturnType<typeof result>) => unknown) { return Promise.resolve(result()).then(resolve); },
        };
        return builder;
      } };
    },
    (value: Row) => value, (value: Row) => value, { error() {} },
  );
  const request = new Request("https://example.invalid/api/cmr/FAKE-CMR", { headers: mode === "key" || mode === "foreign" || mode === "queryError" ? { "x-fornexa-key": "FAKE-HEADER" } : {} });
  const result: Response = await get(request, { params: Promise.resolve({ cmr: "FAKE-CMR" }) });
  return { status: result.status, cache: result.headers.get("cache-control"), data: await result.json(), calls, authCalls, adminCalls };
}
for (const mode of ["key", "session", "internal"] as const) {
  test("CMR read history omits internal identifiers for " + mode, async () => {
    const snapshot = structuredClone(rows);
    const r = await read(mode);
    assert.equal(r.status, 200);
    assert.equal(r.cache, "no-store");
    assert.equal(r.authCalls, mode === "internal" ? 1 : 0);
    assert.deepEqual(r.data.events, [
      { id: "E1", event_type: "work_finished", occurred_at: "2026-01-02", payload: { reason: "FAKE" } },
      { id: "E2", event_type: "stop_arrived", occurred_at: "2026-01-01", latitude: 1, longitude: 2 },
      { event_type: "signature_added", occurred_at: "2026-01-01", payload: { role: "carrier", canonical: true } },
    ]);
    assert.ok(!JSON.stringify(r.data).includes(eventMarker));
    assert.deepEqual(rows, snapshot);
    assert.deepEqual(r.calls.find(q => q.table === "transport_events"), { table: "transport_events", filters: [["cmr_id", doc.id], ["tenant_id", doc.tenant_id]], order: [["occurred_at", { ascending: false }]] });
    assert.deepEqual(r.data.document, doc);
    assert.deepEqual(r.data.canonical.signatures, [signatureRow]);
  });
}
test("empty or null history retains the canonical signature without adding internal fields", async () => {
  for (const events of [[], null]) {
    const r = await read("key", events);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.events, [{ event_type: "signature_added", occurred_at: "2026-01-01", payload: { role: "carrier", canonical: true } }]);
  }
});
test("unauthorised and foreign capability requests do not reach history", async () => {
  for (const [mode, status] of [["none", 401], ["foreign", 403], ["missing", 401]] as const) {
    const r = await read(mode);
    assert.equal(r.status, status);
    assert.ok(!r.calls.some(q => q.table === "transport_events"));
    assert.ok(!("events" in r.data));
    if (mode === "foreign") assert.equal(r.authCalls, 0);
  }
});
test("history query failure returns a generic error, never partial private events", async () => {
  const r = await read("queryError");
  assert.equal(r.status, 500);
  assert.deepEqual(r.data, { error: "No se pudo cargar el CMR." });
});
