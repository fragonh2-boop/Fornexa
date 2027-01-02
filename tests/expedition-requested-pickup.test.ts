import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { projectRequestedPickupDate } from "../lib/requested-pickup-date.ts";

const page = readFileSync(new URL("../app/dashboard/nuevo/expedicion/page.tsx", import.meta.url), "utf8");
const form = readFileSync(new URL("../app/dashboard/nuevo/expedicion/ExpeditionForm.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/dashboard/nuevo/expedicion/NewExpeditionView.tsx", import.meta.url), "utf8");
const demo = readFileSync(new URL("../app/demo/nuevo/expedicion/page.tsx", import.meta.url), "utf8");

function section(source: string, start: string, end: string) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}
function evaluate(code: string, context: object) {
  return vm.runInNewContext(stripTypeScriptTypes(code), context);
}
const mapping = section(page, "function adrLabel(", "export default async function") +
  section(page, "  const orders: AvailableOrder[]", "  return <NewExpeditionView");
const selection = section(form, "  const current = useMemo", "  async function submit");
const handler = section(form, "  async function submit(", "  return <form");

function project(data: object[]) {
  return evaluate(mapping + "\norders;", { data, projectRequestedPickupDate });
}
function label(orders: object[], selected: string) {
  return evaluate(selection + "\nrequestedPickupLabel;", { orders, selected, useMemo: (fn: () => unknown) => fn() });
}

test("la consulta de partidas incorpora la fecha sin cambiar filtro de tenant ni relación 1:1", () => {
  assert.match(section(page, ".select(`", "`)"), /requested_pickup_start/);
  assert.match(page, /\.eq\("tenant_id", auth\.tenantId\)/);
  assert.match(page, /!\(order\.expeditions\?\.length\)/);
  assert.equal(project([{ code: "USED", expeditions: [{ id: "fake", code: "FICT-E" }] }]).length, 0);
});

test("seleccionar otra partida actualiza el día UTC, sin fecha local ni dato de otra partida", () => {
  const orders = project([
    { code: "A", expeditions: [], requested_pickup_start: "2026-01-05T00:00:00Z" },
    { code: "B", expeditions: [], requested_pickup_start: "2026-01-05T23:45:00-03:00" },
  ]);
  assert.equal(label(orders, "A"), "2026-01-05");
  assert.equal(label(orders, "B"), "2026-01-06");
  assert.equal(label(orders, "A"), "2026-01-05");
});

test("ausencia conocida, dato inválido, demo sin campo y ninguna selección se distinguen", () => {
  const orders = project([
    { code: "NULL", expeditions: [], requested_pickup_start: null },
    { code: "MISSING", expeditions: [] },
    { code: "BAD", expeditions: [], requested_pickup_start: "2026-02-30T00:00:00Z" },
  ]);
  assert.equal(label(orders, "NULL"), "Sin fecha solicitada");
  assert.equal(label(orders, "MISSING"), "No disponible");
  assert.equal(label(orders, "BAD"), "No disponible");
  assert.equal(label([{ code: "DEMO" }], "DEMO"), "No disponible");
  assert.equal(label(orders, "OTHER"), "—");
  assert.equal(label([], ""), "—");
});

test("la referencia es solo lectura; salida continúa vacía e independiente; demo reusa el formulario", () => {
  assert.match(form, /Recogida solicitada \(Partida\)<input value=\{requestedPickupLabel\} readOnly \/>/);
  assert.match(form, /const \[plannedDeparture, setPlannedDeparture\] = useState\(""\)/);
  assert.match(form, /type="date" value=\{plannedDeparture\} onChange=\{event => setPlannedDeparture\(event\.target\.value\)\}/);
  assert.equal((form.match(/setPlannedDeparture\(/g) ?? []).length, 1);
  assert.match(form, /fecha de salida se planifica de forma independiente/);
  assert.match(view, /<ExpeditionForm orders=\{orders\} readOnly=\{readOnly\}/);
  assert.match(demo, /<NewExpeditionView orders=\{DEMO_AVAILABLE_ORDERS\} simulation/);
});

test("el handler real conserva payload de salida manual y no envía recogida solicitada; demo/revisión no escriben", async () => {
  for (const [readOnly, isSimulation, plannedDeparture] of [
    [false, false, ""], [false, false, "2026-02-02"], [true, false, ""], [false, true, ""],
  ] as const) {
    const calls: unknown[] = [];
    const submit = evaluate(handler + "\nsubmit;", {
      readOnly, isSimulation, plannedDeparture, selected: "FICT-A", current: { code: "FICT-A" }, ordersAvailability: "available",
      setMessage() {}, setSaving() {}, router: { push() {}, refresh() {} },
      fetch: async (url: string, init: { body: string }) => {
        assert.equal(url, "/api/expeditions");
        calls.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ item: { id: "FICT-E" } }) };
      },
    });
    await submit({ preventDefault() {} });
    assert.deepEqual(calls, readOnly || isSimulation ? [] : [{ orderCode: "FICT-A", plannedDeparture }]);
  }
});
