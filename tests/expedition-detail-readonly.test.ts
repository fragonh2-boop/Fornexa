import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";
import { projectRequestedPickupDate } from "../lib/requested-pickup-date.ts";

const source = readFileSync(new URL("../app/dashboard/expediciones/[id]/page.tsx", import.meta.url), "utf8");
const start = source.indexOf("async function readExpedition("), end = source.indexOf("\nfunction timestamp(");
assert.ok(start >= 0 && end > start);
const reader = stripTypeScriptTypes(source.slice(start, end));
const parent = { code: "EX%20", status: "PLANNED", created_at: "2026-12-30T12:00:00Z", planned_departure: null, planned_arrival: null, order_id: "ORDER-A" };
const order = { code: "P-A", requested_pickup_start: "2026-12-31T00:00:00Z" };

async function run(expedition: unknown, child: unknown = order, parentError = false, childError = false) {
  const calls: unknown[] = [];
  const createSupabaseAdmin = () => ({ from(table: string) {
    const filters: Record<string, string> = {};
    let selected = "";
    const query = {
      select(columns: string) { selected = columns; return query; },
      eq(key: string, value: string) { filters[key] = value; return query; },
      async maybeSingle() {
        calls.push({ table, selected, filters });
        assert.equal(filters.tenant_id, "TENANT-A");
        assert.ok(!selected.includes("*"));
        if (table === "expeditions") {
          assert.equal(filters.code, "EX%20");
          return { data: expedition, error: parentError };
        }
        assert.equal(table, "orders");
        assert.equal(filters.id, "ORDER-A");
        return { data: child, error: childError };
      },
    };
    return query;
  }});
  const result = await vm.runInNewContext(`${reader}\nreadExpedition("TENANT-A", "EX%20")`, { createSupabaseAdmin, projectRequestedPickupDate });
  return { result, calls };
}

test("exact tenant/code and exact tenant/order produce a read-only projection", async () => {
  const { result, calls } = await run(parent);
  assert.equal(result.state, "found");
  assert.equal(result.code, "EX%20");
  assert.equal(result.orderCode, "P-A");
  assert.equal(result.pickup.requestedDate, "2026-12-31");
  assert.equal(result.plannedDeparture, null);
  assert.equal(calls.length, 2);
  assert.ok(!("order_id" in result));
});
test("no visible parent returns missing without child query", async () => {
  const { result, calls } = await run(null);
  assert.equal(result.state, "missing");
  assert.equal(calls.length, 1);
});
test("parent read failure does not masquerade as missing", async () => {
  const { result, calls } = await run(null, null, true);
  assert.equal(result.state, "error");
  assert.equal(calls.length, 1);
});
test("unassigned and unverified order are distinct", async () => {
  const a = await run({ ...parent, order_id: null });
  assert.equal(a.calls.length, 1);
  assert.equal(a.result.orderUnavailable, false);
  assert.equal(a.result.pickup.requestedDateUnavailable, false);
  const b = await run(parent, null);
  assert.equal(b.result.orderUnavailable, true);
  assert.equal(b.result.pickup.requestedDateUnavailable, true);
  const c = await run(parent, order, false, true);
  assert.equal(c.result.orderCode, null);
  assert.equal(c.result.orderUnavailable, true);
});
test("auth precedes query and only real list and tower gain the encoded link", () => {
  assert.ok(source.indexOf('if (!auth) redirect("/login")') < source.indexOf("await readExpedition(auth.tenantId, id)"));
  assert.ok(!source.includes("decodeURIComponent("));
  assert.ok(!source.includes('.from("cmr'));
  const list = readFileSync(new URL("../app/dashboard/expediciones/ExpedicionesListView.tsx", import.meta.url), "utf8");
  const tower = readFileSync(new URL("../app/components/ControlTowerView.tsx", import.meta.url), "utf8");
  assert.match(list, /rowHrefs=\{demo \? undefined : items\.map/);
  assert.match(list, /encodeURIComponent\(item\.id\)/);
  assert.match(tower, /basePath === "\/dashboard" \? href\(`\/expediciones\/\$\{encodeURIComponent\(id\)\}`\)/);
});
