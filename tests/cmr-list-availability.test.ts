import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../app/dashboard/epod-cmr/page.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/dashboard/epod-cmr/CmrListView.tsx", import.meta.url), "utf8");
const start = page.indexOf("async function getDocuments()");
const end = page.indexOf("export default async function CmrPage()", start);
assert.ok(start >= 0 && end > start);
// Exercise the actual loader, with only known type annotations removed, using synthetic dependencies.
const loader = page.slice(start, end)
  .replace(": Promise<{ rows: GridRow[]; availability: CmrListAvailability }>", "")
  .replace(/\b(document|a|b|item): any\b/g, "$1")
  .replace(/\bas string\b/g, "")
  .replace(/\s+satisfies GridRow/g, "");
const create = new Function("getAuthenticatedOrReviewContext", "createSupabaseAdmin", "formatDate", "console", loader + "\nreturn getDocuments;");

type Context = { tenantId: string } | null | "throw";
type Outcome = { data: unknown; error: unknown } | "query-throw" | "factory-throw";
async function run(context: Context, outcome: Outcome) {
  const calls: unknown[][] = [];
  let logged = 0;
  let creations = 0;
  const query = {
    from(name: string) { calls.push(["from", name]); return this; },
    select(columns: string) { calls.push(["select", columns]); return this; },
    eq(key: string, value: unknown) { calls.push(["eq", key, value]); return this; },
    order(key: string, options: unknown) {
      calls.push(["order", key, options]);
      if (outcome === "query-throw") throw new Error("synthetic query error");
      return Promise.resolve(outcome);
    },
  };
  const get = create(async () => {
    if (context === "throw") throw new Error("synthetic context error");
    return context;
  }, () => {
    creations++;
    if (outcome === "factory-throw") throw new Error("synthetic factory error");
    return query;
  }, (value: string | null) => value ?? "—", { error() { logged++; } });
  return { result: await get(), calls, logged, creations };
}
const auth = { tenantId: "FICT" };

test("CMR missing context fails closed without contacting the service-role client", async () => {
  const denied = await run(null, { data: [], error: null });
  assert.deepEqual(denied.result, { rows: [], availability: "context-unconfirmed" });
  assert.equal(denied.creations, 0);
  assert.deepEqual(denied.calls, []);
  const failure = await run("throw", { data: [], error: null });
  assert.deepEqual(failure.result, { rows: [], availability: "unavailable" });
  assert.equal(failure.creations, 0);
});

test("CMR successful empty list is distinct from failed or malformed reads", async () => {
  assert.deepEqual((await run(auth, { data: [], error: null })).result, { rows: [], availability: "available" });
  const errors: Outcome[] = [
    { data: null, error: null },
    { data: {}, error: null },
    { data: null, error: { code: "42501" } },
    { data: null, error: { code: "PGRST000" } },
    { data: [{ cmr_number: "FICT-001" }], error: { code: "TEMP" } },
    "query-throw", "factory-throw", { data: [null], error: null },
  ];
  for (const outcome of errors) {
    const failure = await run(auth, outcome);
    assert.deepEqual(failure.result, { rows: [], availability: "unavailable" });
    assert.equal(failure.logged, 1);
  }
});

test("CMR successful query retains tenant scopes, ordering, and mapped row", async () => {
  const sample = { cmr_number: "FICT-001", issued_at: "2026-12-31T17:00:00Z", status: "Emitido",
    pickup_location: "A", delivery_location: "B", cmr_expeditions: [{ sequence: 2, expedition: { code: "E2" } }, { sequence: 1, expedition: { code: "E1" } }],
    cmr_signatures: [{ role: "CARRIER" }] };
  const { result, calls } = await run(auth, { data: [sample], error: null });
  assert.deepEqual(result, { availability: "available", rows: [{ cmr: "FICT-001", expedicion: "E1, E2", viaje: "—", ruta: "A → B",
    fecha: sample.issued_at, firmas: "1/3", reservas: "Sin reservas", estado: "Emitido" }] });
  assert.deepEqual(calls[0], ["from", "cmr_documents"]);
  assert.deepEqual(calls.slice(2), [["eq", "tenant_id", "FICT"], ["eq", "cmr_expeditions.expedition.tenant_id", "FICT"], ["order", "issued_at", { ascending: false }]]);
});

test("CMR unavailable view does not show zero counts or an empty grid", () => {
  assert.ok(page.includes("<CmrListView rows={rows} availability={availability} />"));
  assert.equal((view.match(/value: available \? metrics\.\w+ : "—"/g) ?? []).length, 3);
  assert.ok(view.includes('!available ? <p role="alert">'));
  assert.ok(view.includes("</p> : <DataGrid"));
  assert.ok(view.includes("verifica la emisión con el responsable antes de volver a emitir"));
  assert.ok(view.includes('availability = "available"'));
  assert.ok(view.includes("persistPreferences={!demo}"));
});
