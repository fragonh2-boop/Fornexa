import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { ALLOWED_ORDER_TRANSITIONS, STATUS_FROM_LABEL, STATUS_LABELS } from "../lib/order-status.ts";

const source = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");
const helpers = source.slice(source.indexOf("const LEGACY_SERVICE_CODES"), source.indexOf("export async function GET"))
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*"@\/lib\/order-status";/, "");
const handler = stripTypeScriptTypes(helpers + source.slice(source.indexOf("export async function PATCH")))
  .replace("export async function PATCH", "async function PATCH");
type Options = { initial?: string | null; concurrent?: string; authenticated?: boolean; updateError?: boolean };
function fixture(opts: Options = {}) {
  const calls: Array<{ table: string; op: string; filters: Record<string, unknown>; patch?: Record<string, unknown> }> = [];
  let saved: Record<string, unknown> = {
    id: "uuid", code: "ORDER", tenant_id: "tenant", business_id: "business", status: opts.initial === undefined ? "READY" : opts.initial,
    reference: "base", customer_reference: "base", packages: 1, metadata: { retained: true }, created_at: "2026-12-01T10:00:00Z",
  };
  let updates = 0;
  let auditEvents = 0;
  function query(table: string) {
    let op = "select";
    let patch: Record<string, unknown> | undefined;
    const filters: Record<string, unknown> = {};
    let ran = false;
    let result: { data: unknown; error: unknown };
    const q = {
      select() { return q; },
      eq(key: string, value: unknown) { filters[key] = value; return q; },
      in(key: string, value: unknown) { filters[key] = value; return q; },
      limit() { return q; },
      update(value: Record<string, unknown>) { op = "update"; patch = value; return q; },
      insert(value: Record<string, unknown>) { op = "insert"; patch = value; return q; },
      maybeSingle() { return q; },
      then(resolve: (value: typeof result) => unknown, reject: (error: unknown) => unknown) {
        if (!ran) {
          ran = true;
          calls.push({ table, op, filters: { ...filters }, patch });
          if (table === "orders" && op === "select") {
            result = { data: { ...saved }, error: null };
          } else if (table === "orders" && op === "update") {
            // Model a separate transaction committing between the read and guarded update.
            if (opts.concurrent) saved = { ...saved, status: opts.concurrent };
            const matched = Object.entries(filters).every(([key, value]) => saved[key] === value);
            if (opts.updateError) result = { data: null, error: { message: "Synthetic failure" } };
            else if (!matched) result = { data: null, error: null };
            else { updates++; saved = { ...saved, ...patch }; result = { data: { ...saved }, error: null }; }
          } else if (table === "service_catalog" && op === "select") {
            result = { data: [{ id: "service-uuid", code: "GROUPAGE", name: "Grupaje" }], error: null };
          } else if (table === "audit_events" && op === "insert") {
            auditEvents++; result = { data: null, error: null };
          } else {
            throw new Error("Unexpected synthetic operation");
          }
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return q;
  }
  const getAuthenticatedContext = async () => opts.authenticated === false ? null : { tenantId: "tenant", userId: "actor" };
  const createSupabaseAdmin = () => ({ from: query });
  const NextResponse = { json: (body: unknown, options: { status?: number }) => ({ body, status: options.status ?? 200 }) };
  const make = new Function(
    "getAuthenticatedContext", "createSupabaseAdmin", "NextResponse", "STATUS_FROM_LABEL", "STATUS_LABELS", "ALLOWED_ORDER_TRANSITIONS",
    handler + "\nreturn PATCH;"
  );
  const patch = make(getAuthenticatedContext, createSupabaseAdmin, NextResponse, STATUS_FROM_LABEL, STATUS_LABELS, ALLOWED_ORDER_TRANSITIONS);
  return {
    calls, saved: () => saved, updates: () => updates, audits: () => auditEvents,
    run: (body: Record<string, unknown> = {}, useId = false) => patch({ json: async () => ({ ...(useId ? { id: "uuid" } : { code: "ORDER" }), ...body }), headers: { get: () => null } }),
  };
}

for (const [initial, requested, concurrent] of [["READY", "Preparada", "CANCELLED"], ["PLANNED", "Planificada", "IN_TRANSIT"]]) {
  test(`PATCH same explicit ${initial} status cannot overwrite concurrent ${concurrent}`, async () => {
    const f = fixture({ initial, concurrent });
    const result = await f.run({ status: requested, reference: "edit", serviceCode: "GROUPAGE" });
    assert.equal(result.status, 409);
    assert.equal(f.saved().status, concurrent);
    assert.equal(f.saved().customer_reference, "base");
    assert.equal(f.updates(), 0);
    assert.equal(f.audits(), 0);
    const update = f.calls.find(x => x.op === "update");
    assert.deepEqual(update?.filters, { id: "uuid", tenant_id: "tenant", status: initial });
    assert.deepEqual(f.calls.filter(call => call.op !== "select").map(call => call.op), ["update"]);
    assert.equal(f.saved().service_id, undefined);
  });
}

test("PATCH status omitted preserves a concurrent status and applies only the requested fields", async () => {
  const f = fixture({ concurrent: "CANCELLED" });
  const result = await f.run({ reference: "edit" }, true);
  assert.equal(result.status, 200);
  assert.equal(f.saved().status, "CANCELLED");
  assert.equal(f.saved().customer_reference, "edit");
  assert.equal(f.updates(), 1);
  assert.equal(f.audits(), 1);
  const update = f.calls.find(x => x.op === "update");
  assert.deepEqual(update?.filters, { id: "uuid", tenant_id: "tenant" });
  assert.equal(Object.hasOwn(update?.patch ?? {}, "status"), false);
  assert.equal(result.body.item.rawStatus, "CANCELLED");
  assert.deepEqual(f.calls[0].filters, { id: "uuid", tenant_id: "tenant" });
});

test("PATCH same explicit status with no collision retains existing response and UPDATE audit", async () => {
  const f = fixture();
  const result = await f.run({ status: "READY", reference: "edit" });
  assert.equal(result.status, 200);
  assert.equal(result.body.item.id, "ORDER");
  assert.equal(result.body.item.uuid, "uuid");
  assert.equal(result.body.item.reference, "edit");
  assert.equal(result.body.item.rawStatus, "READY");
  assert.equal(f.audits(), 1);
  assert.equal(f.calls.find(x => x.table === "audit_events")?.patch?.action, "UPDATE");
});

test("PATCH existing real transition CAS still applies; terminal, null and auth guards unchanged", async () => {
  const race = fixture({ concurrent: "CANCELLED" });
  assert.equal((await race.run({ status: "PLANNED" })).status, 409);
  assert.equal(race.updates(), 0);
  assert.equal(race.audits(), 0);
  const normal = fixture();
  assert.equal((await normal.run({ status: "PLANNED" })).status, 200);
  assert.equal(normal.saved().status, "PLANNED");
  assert.equal(normal.calls.find(x => x.table === "audit_events")?.patch?.action, "STATUS_CHANGE");
  for (const initial of ["CANCELLED", "COMPLETED", null]) {
    const invalid = fixture({ initial });
    assert.equal((await invalid.run({ status: "READY" })).status, 422);
    assert.equal(invalid.updates(), 0);
    assert.equal(invalid.audits(), 0);
    assert.equal(invalid.calls.length, 1);
  }
  const invalid = fixture();
  assert.equal((await invalid.run({ status: null })).status, 400);
  assert.equal(invalid.updates(), 0);
  const auth = fixture({ authenticated: false });
  assert.equal((await auth.run({ status: "READY" })).status, 401);
  assert.equal(auth.calls.length, 0);
});

test("PATCH provider update failure preserves existing 500 and does not audit", async () => {
  const f = fixture({ updateError: true });
  const result = await f.run({ status: "READY", reference: "edit" });
  assert.equal(result.status, 500);
  assert.equal(f.updates(), 0);
  assert.equal(f.audits(), 0);
});
