import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../app/dashboard/aduanas/page.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/dashboard/aduanas/CustomsListView.tsx", import.meta.url), "utf8");
const start = page.indexOf("const DIRECTION_LABELS");
const end = page.indexOf("export default async function CustomsPage()", start);
assert.ok(start >= 0 && end > start);
// Exercise the actual loader, with known type annotations removed, using synthetic dependencies.
const loader = page.slice(start, end)
  .replace(/: Record<string, string>/g, "")
  .replace(": string | null | undefined", "")
  .replace(": Promise<{ cases: CustomsListItem[]; availability: CustomsListAvailability }>", "")
  .replace("(item: any)", "(item)");
const create = new Function("getAuthenticatedOrReviewContext", "createSupabaseAdmin", "console", loader + "\nreturn getCases;");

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
  }, { error() { logged++; } });
  return { result: await get(), calls, logged, creations };
}
const auth = { tenantId: "FICT" };

test("Customs missing context fails closed without contacting the service-role client", async () => {
  const denied = await run(null, { data: [], error: null });
  assert.deepEqual(denied.result, { cases: [], availability: "context-unconfirmed" });
  assert.equal(denied.creations, 0);
  assert.deepEqual(denied.calls, []);
  const failure = await run("throw", { data: [], error: null });
  assert.deepEqual(failure.result, { cases: [], availability: "unavailable" });
  assert.equal(failure.creations, 0);
});

test("Customs failure cannot produce the same result as a confirmed empty query", async () => {
  const confirmed = await run(auth, { data: [], error: null });
  const failed = await run(auth, { data: null, error: { code: "TEMP" } });
  assert.notDeepEqual(failed.result, confirmed.result);
  assert.equal(failed.logged, 1);
});

test("Customs successful empty list is distinct from failed or malformed reads", async () => {
  assert.deepEqual((await run(auth, { data: [], error: null })).result, { cases: [], availability: "available" });
  const errors: Outcome[] = [
    { data: null, error: null }, { data: {}, error: null },
    { data: null, error: { code: "42501" } }, { data: null, error: { code: "PGRST000" } },
    { data: [{ id: "FICT-001" }], error: { code: "TEMP" } },
    "query-throw", "factory-throw", { data: [null], error: null },
  ];
  for (const outcome of errors) {
    const failure = await run(auth, outcome);
    assert.deepEqual(failure.result, { cases: [], availability: "unavailable" });
    assert.equal(failure.logged, 1);
  }
});

test("Customs retains the exact tenant scope and query fields", async () => {
  const { calls } = await run(auth, { data: [], error: null });
  assert.deepEqual(calls, [
    ["from", "customs_cases"],
    ["select", "id, reference, country_code, direction, system, status, mrn, declarant_eori, representative_eori, payload, created_at, updated_at"],
    ["eq", "tenant_id", "FICT"],
    ["order", "created_at", { ascending: false }],
  ]);
});

test("Customs successful response preserves the mapped row", async () => {
  const sample = { id: "UUID-FICT", reference: "FICT-001", direction: "IMPORT", country_code: "ES",
    system: "FICT-SYSTEM", status: "ACCEPTED", mrn: "FICT-MRN", declarant_eori: "FICT-EORI", representative_eori: "FICT-REP", payload: { demo: true }, updated_at: null };
  const { result } = await run(auth, { data: [sample], error: null });
  assert.deepEqual(Array.isArray(result) ? result : result.cases, [{
    id: "FICT-001", direction: "Importación", country: "ES", system: "FICT-SYSTEM", status: "Aceptado",
    mrn: "FICT-MRN", declarant: "FICT-EORI", representative: "FICT-REP", payload: { demo: true }, updatedAt: "—",
  }]);
});

test("Customs unavailable view suppresses all counters, details, and empty claims; demo stays available", () => {
  assert.ok(page.includes("<CustomsListView cases={cases} availability={availability} />"));
  assert.equal((view.match(/value: available \?/g) ?? []).length, 4);
  assert.equal((view.match(/detail: available \?/g) ?? []).length, 4);
  assert.ok(view.includes('!available ? <p role="alert"'));
  assert.ok(view.includes('</p> : <section className={styles.workspace}>'));
  assert.ok(view.includes('availability = "available"'));
  assert.ok(view.includes('cases.length === 0'));
});
