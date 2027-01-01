import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const source = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const loader = source("lib/control-tower-incidents.ts");
const calendar = source("lib/operational-calendar.ts");
const view = source("app/components/ControlTowerView.tsx");
const panel = source("app/components/ControlTowerIncidentsPanel.tsx");
const page = source("app/dashboard/page.tsx");
const strip = (text: string) => stripTypeScriptTypes(text.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""));

const TENANT = "tenant-a";
const STOP = "00000000-0000-4000-8000-000000000001";
const TRIP = "00000000-0000-4000-8000-000000000002";
const APPT = "00000000-0000-4000-8000-000000000003";
const stop = { id: STOP, tenant_id: TENANT, trip_id: TRIP, sequence: 1, status: "INCIDENT" };
const trip = { id: TRIP, tenant_id: TENANT, code: "VJ 1" };
const appointment = { id: APPT, tenant_id: TENANT, code: "APT-1", status: "NO_SHOW",
  planned_start: "2026-03-29T00:30:00Z", planned_end: "2026-03-29T02:00:00Z", priority: "HIGH" };
const clock = new Date("2026-03-29T12:00:00Z");
type Fixture = { data?: unknown[] | null; error?: unknown; throw?: boolean };
type Call = { table: string; args: unknown[][] };

function harness(data: Record<string, Fixture>, auth: unknown = { tenantId: TENANT, role: "VIEWER" }) {
  const calls: Call[] = [];
  let factories = 0;
  const createSupabaseAdmin = () => {
    factories++;
    return { from(table: string) {
      const call: Call = { table, args: [] };
      calls.push(call);
      const query: Record<string, (...args: unknown[]) => unknown> = {};
      for (const method of ["select", "eq", "in", "lt", "gt", "order"]) {
        query[method] = (...args) => { call.args.push([method, ...args]); return query; };
      }
      query.limit = async (...args) => {
        call.args.push(["limit", ...args]);
        const fixture = data[table];
        if (!fixture || fixture.throw) throw new Error("synthetic read failure");
        return fixture;
      };
      return query;
    } };
  };
  const fn = vm.runInNewContext(strip(calendar) + "\n" + strip(loader) + "\nloadControlTowerIncidents",
    { createSupabaseAdmin, getAuthenticatedContext: async () => auth }) as (date: Date) => Promise<unknown>;
  return { calls, factories: () => factories, run: async () => JSON.parse(JSON.stringify(await fn(clock))) };
}
const nominal = () => ({ trip_stops: { data: [stop] }, trips: { data: [trip] }, dock_appointments: { data: [appointment] } });

test("Normal session: exact tenant and explicit statuses, Madrid DST window, safe links", async () => {
  const h = harness(nominal());
  const r = await h.run();
  assert.equal(r.dockDate, "2026-03-29");
  assert.deepEqual(r.transport, { state: "ok", rows: [{ id: STOP, reference: "VJ 1", detail: "Parada 1", href: "/dashboard/viajes/VJ%201" }] });
  assert.deepEqual(r.docks, { state: "ok", rows: [{ id: APPT, reference: "APT-1", detail: "2026-03-29 01:30", href: "/dashboard/muelles", appointmentPriority: "Alta" }] });
  for (const c of h.calls) {
    assert.ok(c.args.some(a => JSON.stringify(a) === JSON.stringify(["eq", "tenant_id", TENANT])));
    assert.ok(c.args.some(a => JSON.stringify(a) === JSON.stringify(["limit", 51])));
  }
  assert.ok(h.calls.find(c => c.table === "trip_stops")?.args.some(a => a.join("|") === "eq|status|INCIDENT"));
  const d = h.calls.find(c => c.table === "dock_appointments");
  assert.ok(d?.args.some(a => a.join("|") === "eq|status|NO_SHOW"));
  assert.ok(d?.args.some(a => a.join("|") === "select|id,tenant_id,code,status,planned_start,planned_end,priority"));
  assert.ok(d?.args.some(a => a.join("|") === "lt|planned_start|2026-03-29T22:00:00.000Z"));
  assert.ok(d?.args.some(a => a.join("|") === "gt|planned_end|2026-03-28T23:00:00.000Z"));
});

test("Unauthenticated and review issue no source reads or admin factories", async () => {
  for (const auth of [null, { tenantId: TENANT, isReview: true }]) {
    const h = harness(nominal(), auth);
    assert.equal(await h.run(), null);
    assert.equal(h.calls.length, 0);
    assert.equal(h.factories(), 0);
  }
});

test("Successful zero is not an unavailable source", async () => {
  const h = harness({ trip_stops: { data: [] }, dock_appointments: { data: [] } });
  const r = await h.run();
  assert.deepEqual(r.transport, { state: "ok", rows: [] });
  assert.deepEqual(r.docks, { state: "ok", rows: [] });
  assert.ok(!h.calls.some(c => c.table === "trips"));
});

test("Resolved and rejected reads fail independently, null data is unavailable", async () => {
  for (const failed of [{ data: null }, { data: [], error: "failure" }, { throw: true }]) {
    const h = harness({ ...nominal(), dock_appointments: failed });
    const r = await h.run();
    assert.equal(r.transport.state, "ok");
    assert.deepEqual(r.docks, { state: "unavailable", rows: [] });
    const t = await harness({ ...nominal(), trips: failed }).run();
    assert.deepEqual(t.transport, { state: "unavailable", rows: [] });
    assert.equal(t.docks.state, "ok");
  }
});

test("Foreign stop, missing or foreign or duplicate parent, unsafe reference are not displayed", async () => {
  for (const parents of [[], [{ ...trip, tenant_id: "FOREIGN" }], [trip, trip], [{ ...trip, code: ".." }], [{ ...trip, code: "a/b" }]]) {
    const r = await harness({ ...nominal(), trips: { data: parents } }).run();
    assert.deepEqual(r.transport, { state: "partial", rows: [] });
  }
  const h = harness({ ...nominal(), trip_stops: { data: [{ ...stop, tenant_id: "FOREIGN" }] } });
  assert.deepEqual((await h.run()).transport, { state: "partial", rows: [] });
  assert.ok(!h.calls.some(c => c.table === "trips"));
});

test("Only explicit current status and overlapping window; no history/classification", async () => {
  const r = await harness({ ...nominal(), trip_stops: { data: [{ ...stop, status: "COMPLETED" }] },
    dock_appointments: { data: [{ ...appointment, status: "CONFIRMED" },
      { ...appointment, tenant_id: "FOREIGN" }, { ...appointment, planned_end: "2026-03-28T23:00:00Z" }] } }).run();
  assert.deepEqual(r.transport, { state: "partial", rows: [] });
  assert.deepEqual(r.docks, { state: "partial", rows: [] });
});

test("Cap is partial with distinct first 50 rows, duplicates never inflate display", async () => {
  const stops = Array.from({length: 51}, (_, i) => ({...stop, id: "00000000-0000-4000-8000-" + (i + 1).toString().padStart(12, "0")}));
  const r = await harness({ ...nominal(), trip_stops: { data: stops } }).run();
  assert.equal(r.transport.state, "partial");
  assert.equal(r.transport.rows.length, 50);
  const d = await harness({ ...nominal(), dock_appointments: { data: [appointment, appointment] } }).run();
  assert.equal(d.docks.state, "partial");
  assert.equal(d.docks.rows.length, 1);
});

test("Dashboard production-only panel and separate states, no aggregate/SLA/mutation", () => {
  assert.match(page, /demo \? \[DEMO, null\] as const : await Promise\.all\(\[getRealOverview\(\), loadControlTowerIncidents\(\)\]\)/);
  assert.match(view, /!illustrative && basePath === "\/dashboard" && <ControlTowerIncidentsPanel/);
  assert.match(panel, /source.state === "ok" && source.rows.length === 0/);
  assert.match(panel, /source.state === "partial"/);
  assert.match(panel, /source.state === "unavailable"/);
  assert.doesNotMatch(loader, /\.(?:insert|update|delete|rpc|upsert)\(/);
});

test("recorded dock priority is distinct from severity, unknown stays unavailable per row", async () => {
  for (const [value,label] of [["LOW","Baja"],["NORMAL","Normal"],["HIGH","Alta"],["URGENT","Urgente"],[null,"No disponible"],[undefined,"No disponible"],["CRITICAL","No disponible"],["__proto__","No disponible"]] as const) {
    const r=await harness({...nominal(),dock_appointments:{data:[{...appointment,priority:value}]}}).run();
    assert.equal(r.docks.state,"ok");
    assert.equal(r.docks.rows[0].appointmentPriority,label);
    assert.equal(r.transport.rows[0].appointmentPriority,undefined);
    assert.equal(r.docks.rows[0].href,"/dashboard/muelles");
  }
  assert.match(panel,/Prioridad de cita: \{row.appointmentPriority\}/);
  assert.match(panel,/no es la severidad de la incidencia/);
  assert.match(panel,/source.state !== "unavailable" && <p[^>]*>Registros mostrados: \{source.rows.length\}/);
  assert.match(panel,/no calcula SLA ni asigna responsables/);
});
