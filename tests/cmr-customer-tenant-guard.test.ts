import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { missingCmrRequiredTextFields, isCmrAdrRegimeMissing } from "../lib/cmr-required-fields.ts";

const source = readFileSync(new URL("../app/api/cmr/route.ts", import.meta.url), "utf8");
const start = source.indexOf("  const missing = missingCmrRequiredTextFields(input)");
const end = source.indexOf("  const cmrKey = createCmrKey()", start);
assert.ok(start >= 0 && end > start);
// Run the actual pre-issuance block with injected dependencies; no Supabase or issuance calls.
const run = new Function(
  "input", "auth", "missingCmrRequiredTextFields", "isCmrAdrRegimeMissing",
  "NextResponse", "createSupabaseAdmin", "failure",
  "return (async()=>{" + source.slice(start, end) + "\nreturn {status:200};})()",
);

type Customer = { code: string; tenant_id: string; is_customer: boolean; status: string };
type Query = { table: string; columns: string | null; scope: Record<string, unknown>; codes: string[] };
const active = (code: string): Customer => ({ code, tenant_id: "tenant-a", is_customer: true, status: "ACTIVE" });
const complete = { expedidor: "Ficticio", destinatario: "Ficticio", carga: "Ficticio", entrega: "Ficticio", transportista: "Ficticio", mercancia: "Ficticio", peso: "1" };

async function check(
  customerIds: unknown,
  rows: Customer[],
  options: { error?: boolean; suppliedRows?: Array<{ code: string }>; input?: Record<string, unknown> } = {},
) {
  const queries: Query[] = [];
  let adminCreations = 0;
  const createAdmin = () => {
    adminCreations++;
    return {
      from(table: string) {
        const query: Query = { table, columns: null, scope: {}, codes: [] };
        queries.push(query);
        return {
          select(columns: string) { query.columns = columns; return this; },
          eq(key: string, value: unknown) { query.scope[key] = value; return this; },
          in(key: string, values: string[]) {
            assert.equal(key, "code");
            query.codes = [...values];
            const selected = rows.filter(row =>
              row.tenant_id === query.scope.tenant_id &&
              row.is_customer === query.scope.is_customer &&
              row.status === query.scope.status && values.includes(row.code),
            ).map(row => ({ code: row.code }));
            return Promise.resolve(options.error ? { data: null, error: "fake lookup error" } :
              { data: options.suppliedRows ?? selected, error: null });
          },
        };
      },
    };
  };
  const input = { ...complete, customerIds, ...options.input };
  const result = await run(input, { tenantId: "tenant-a" }, missingCmrRequiredTextFields,
    isCmrAdrRegimeMissing, { json: (body: unknown, opts: { status: number }) => ({ body, status: opts.status }) },
    createAdmin, () => ({ status: 500 }));
  for (const q of queries) {
    assert.equal(q.table, "parties");
    assert.equal(q.columns, "code");
    assert.deepEqual(q.scope, { tenant_id: "tenant-a", is_customer: true, status: "ACTIVE" });
    assert.ok(q.codes.length <= 100);
  }
  assert.deepEqual(input.customerIds, customerIds, "codes must not be remapped or reordered");
  return { result, queries, adminCreations };
}

test("actual CMR issuing guard permits exact, distinct active tenant customer codes in original order", async () => {
  const selected = ["B", "A"];
  const { result, queries } = await check(selected, [active("A"), active("B"), { ...active("A"), tenant_id: "tenant-b" }]);
  assert.equal(result.status, 200);
  assert.deepEqual(queries.map(q => q.codes), [selected]);
});

test("actual CMR issuing guard rejects unknown, foreign, inactive and noncustomer codes generically", async () => {
  const cases = [
    [],
    [{ ...active("A"), tenant_id: "tenant-b" }],
    [{ ...active("A"), status: "INACTIVE" }],
    [{ ...active("A"), status: "BLOCKED" }],
    [{ ...active("A"), is_customer: false }],
  ];
  const results = [];
  for (const records of cases) {
    const { result, queries } = await check(["A"], records);
    assert.equal(result.status, 422);
    assert.equal(queries.length, 1);
    results.push(result.body);
  }
  for (const body of results) assert.deepEqual(body, results[0]);
  assert.equal((await check(["A", "B"], [active("A")])).result.status, 422);
  assert.equal((await check(["a"], [active("A")])).result.status, 422);
});

test("invalid customer selection terminates before creating admin client or querying", async () => {
  for (const ids of [[], null, undefined, "A", [1], [null], [" "], ["A", "A"], { length: 1 }]) {
    const { result, queries, adminCreations } = await check(ids, [active("A")]);
    assert.equal(result.status, 422);
    assert.equal(queries.length, 0);
    assert.equal(adminCreations, 0);
  }
});

test("existing required field and ADR regime checks still precede any customer query", async () => {
  for (const input of [{ expedidor: " " }, { adr: "S", adrRegime: "" }]) {
    const { result, adminCreations } = await check(["A"], [active("A")], { input });
    assert.equal(result.status, 422);
    assert.equal(adminCreations, 0);
  }
});

test("query failure or incorrect response membership cannot continue issuance", async () => {
  assert.equal((await check(["A"], [active("A")], { error: true })).result.status, 500);
  for (const suppliedRows of [[{ code: "B" }], [{ code: "A" }, { code: "A" }], []]) {
    assert.equal((await check(["A"], [active("A")], { suppliedRows })).result.status, 422);
  }
});

test("customer lookup checks full selected membership across bounded batches", async () => {
  const rows = Array.from({ length: 101 }, (_, i) => active("C" + i));
  const selected = rows.map(row => row.code);
  const complete = await check(selected, rows);
  assert.equal(complete.result.status, 200);
  assert.deepEqual(complete.queries.map(q => q.codes.length), [100, 1]);
  const incomplete = await check(selected, rows.slice(0, 100));
  assert.equal(incomplete.result.status, 422);
  assert.deepEqual(incomplete.queries.map(q => q.codes.length), [100, 1]);
});
