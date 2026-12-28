import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ACTIVE_DOCK_STATUSES, availableDocks, type Appointment, type Dock } from "../lib/docks.ts";

const source = readFileSync(new URL("../app/dashboard/muelles/DocksWorkspace.tsx", import.meta.url), "utf8");
const start = "2026-12-29T08:00:00Z", end = "2026-12-29T09:00:00Z";
const dock = (id: string, zone_id: string, warehouse_id = "W"): Dock => ({
  id, zone_id, warehouse_id, code: id, is_active: true, status: "ACTIVE",
  cargo_profiles: ["DRY_PALLETIZED"], buffer_minutes: 10,
} as Dock);
const row = (id: string, dock_id: string | null, fields: Partial<Appointment> = {}): Appointment => ({
  id, dock_id, warehouse_id: "W", direction: "OUTBOUND", booking_kind: "FIRM",
  status: "AT_DOCK", planned_start: start, planned_end: end, buffer_minutes: 10, ...fields,
} as Appointment);
const data = {
  docks: [dock("A", "Z1"), dock("B", "Z1"), dock("C", "Z2"), dock("D", "Z1", "W2")],
  appointments: [
    row("occupied", "A"), row("other-zone", "C"), row("other-warehouse", "D", { warehouse_id: "W2" }),
    row("detail", "B", { direction: "INBOUND" }),
    row("provisional", null, { booking_kind: "PROVISIONAL", status: "CONFIRMED" }),
  ],
  rules: [{ id: "rule", cargo_profile: "DRY_PALLETIZED" }],
};

// Run the board's actual projection and capacity expressions without a browser,
// React, network or database. The test deliberately sets the view to INBOUND.
const project = source.slice(source.indexOf("  const appointments ="), source.indexOf("  const kpis ="));
function board(expression: string, direction = "INBOUND", zone = "Z1") {
  assert.ok(project.startsWith("  const appointments ="));
  const detail = { ...data.appointments[3], rule_id: "rule" };
  return Function("data", "wid", "zone", "direction", "s", "e", "a", "d", "detail", "availableDocks", "ACTIVE_DOCK_STATUSES", `${project}\nreturn (${expression});`)(
    data, "W", zone, direction, start, end, Date.parse(start), data.docks[0], detail, availableDocks, ACTIVE_DOCK_STATUSES,
  );
}
function capture(pattern: RegExp) {
  const result = source.match(pattern);
  assert.ok(result?.[1], "La expresión de capacidad debe estar conectada al tablero");
  return result[1];
}

test("Muelles: el filtro de dirección no debe liberar un hueco ya ocupado", () => {
  const expr = capture(/free = (availableDocks\(docks, [^,]+, s, e\))/);
  assert.deepEqual(board(expr).map((d: Dock) => d.id), []);
  assert.deepEqual(board(expr, "", "Z1").map((d: Dock) => d.id), []);
});

test("Muelles: la ficha no propone alternativas ocupadas de otra dirección", () => {
  const expr = capture(/\{(availableDocks\(\s*docks,\s*[^,]+,\s*detail\.planned_start,[\s\S]*?\)\s*)\.map\(\(d\) => d\.code\)/);
  assert.deepEqual(board(expr).map((d: Dock) => d.id), ["B"]);
  assert.deepEqual(board(expr, "", "Z1").map((d: Dock) => d.id), ["B"]);
});

test("Muelles: el histograma cuenta ocupación de los muelles visibles, no de otras zonas ni direcciones filtradas", () => {
  const expr = capture(/used = ([\s\S]*?\.length);\s*const pct/);
  assert.equal(board(expr), 2);
  assert.equal(board(expr, "OUTBOUND"), 2);
  assert.equal(board(expr, "", "Z2"), 1);
});

test("Muelles: Patio mantiene el estado físico aunque otras citas queden ocultas", () => {
  const expr = capture(/const row = ([\s\S]*?),\s*begun =/);
  assert.equal(board(expr)?.id, "occupied");
  assert.deepEqual(board("visible.map(a => a.id)"), ["detail"]);
  assert.deepEqual(board("visible.map(a => a.id)", "OUTBOUND"), ["occupied"]);
});
