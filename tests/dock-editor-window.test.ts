import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dockEditorInitialClock, dockEditorWindow, type Appointment, type DockData } from "../lib/docks.ts";
import { calendarParts, closedOpeningHours, zonedInstant } from "../lib/operational-calendar.ts";

const warehouses: DockData["warehouses"] = [
  { id: "canary", address_id: "A", code: "CAN", name: "Canary" },
  { id: "madrid", address_id: "B", code: "MAD", name: "Madrid" },
];
const profiles = [
  { address_id: "A", opening_hours: { ...closedOpeningHours(), timezone: "Atlantic/Canary" }, holiday_exceptions: [] },
  { address_id: "B", opening_hours: closedOpeningHours(), holiday_exceptions: [] },
];
const data = { warehouses, profiles };
const current = {
  warehouse_id: "canary", rule_id: "rule1", status: "CONFIRMED",
  planned_start: "2026-12-26T08:00:00.000Z", planned_end: "2026-12-26T09:30:00.000Z",
} satisfies Pick<Appointment, "warehouse_id" | "rule_id" | "status" | "planned_start" | "planned_end">;
const input = { current, warehouseId: "canary", ruleId: "rule1", date: "2026-12-26", time: "08:00", timezone: "Atlantic/Canary", defaultDuration: 60 };

test("Editor Muelles: zona real de cita y slot, no la zona del tablero", () => {
  const prior = calendarParts(new Date(current.planned_start), "Europe/Madrid");
  assert.equal(zonedInstant(prior.date, prior.time, "Atlantic/Canary"), "2026-12-26T09:00:00.000Z");
  assert.deepEqual(dockEditorInitialClock(data, "madrid", "2026-12-26", current, null), {date:"2026-12-26",time:"08:00"});
  assert.deepEqual(dockEditorInitialClock(data, "canary", "2026-12-26", null, {start:current.planned_start}), {date:"2026-12-26",time:"08:00"});
  assert.deepEqual(dockEditorInitialClock(data, "madrid", "2026-12-26", null, {start:current.planned_start}), {date:"2026-12-26",time:"09:00"});
  assert.deepEqual(dockEditorInitialClock(data, "canary", "2026-12-26", null, null), {date:"2026-12-26",time:"08:00"});
  assert.deepEqual(dockEditorInitialClock({warehouses,profiles:[]}, "canary", "2026-12-26", current, null), {date:"",time:""});
});

test("Editor Muelles: modificar solo texto o estado conserva la ventana de 90 minutos", () => {
  assert.deepEqual(dockEditorWindow(input), {start:current.planned_start,end:current.planned_end});
  assert.deepEqual(dockEditorWindow({...input, current:{...current,status:"CHECKED_IN"}}), {start:current.planned_start,end:current.planned_end});
  assert.deepEqual(dockEditorWindow({...input,time:"10:00"}), {start:"2026-12-26T10:00:00.000Z",end:"2026-12-26T11:30:00.000Z"});
  assert.deepEqual(dockEditorWindow({...input,ruleId:"rule2"}), {start:"2026-12-26T08:00:00.000Z",end:"2026-12-26T09:00:00.000Z"});
  assert.deepEqual(dockEditorWindow({...input,current:null}), {start:"2026-12-26T08:00:00.000Z",end:"2026-12-26T09:00:00.000Z"});
  assert.deepEqual(dockEditorWindow({...input,warehouseId:"madrid",timezone:"Europe/Madrid"}), {start:"2026-12-26T07:00:00.000Z",end:"2026-12-26T08:00:00.000Z"});
});

test("Editor Muelles: una cita existente en hora repetida conserva su instante; nueva cita ambigua se rechaza", () => {
  const repeated = {...current,warehouse_id:"madrid",planned_start:"2026-10-25T01:30:00.000Z",planned_end:"2026-10-25T02:30:00.000Z"};
  const edit = {...input,current:repeated,warehouseId:"madrid",timezone:"Europe/Madrid",date:"2026-10-25",time:"02:30"};
  assert.deepEqual(dockEditorWindow(edit), {start:repeated.planned_start,end:repeated.planned_end});
  assert.throws(()=>dockEditorWindow({...edit,current:null}), /Hora inexistente o ambigua/);
  assert.throws(()=>dockEditorWindow({...edit,current:null,date:"2026-03-29"}), /Hora inexistente o ambigua/);
});

test("Editor Muelles: la pantalla emplea inicialización y ventana probadas, indica zona horaria", () => {
  const src = readFileSync(new URL("../app/dashboard/muelles/AppointmentEditor.tsx",import.meta.url),"utf8");
  assert.match(src,/dockEditorInitialClock\(data, warehouseId, date, appointment, slot\)/);
  assert.match(src,/dockEditorWindow\(\{/);
  assert.match(src,/Inicio \(\{warehouseTimezone/);
  assert.doesNotMatch(src, /calendarParts\(new Date\(appointment\.planned_start\), "Europe\/Madrid"\)/);
  assert.match(src,/planned_start: start,\s+planned_end: end/);
});


test("Editor Muelles: todos los envíos respetan el bloqueo de carga incompleta", async () => {
  const src = readFileSync(new URL("../app/dashboard/muelles/AppointmentEditor.tsx",import.meta.url),"utf8");
  // Exercise the real submission callback in isolation with a spy in place of
  // dockMutation. No browser, database, network call or React runtime is used.
  const beginning = src.indexOf("  const save = async (e: FormEvent) => {");
  const ending = src.indexOf("  return (", beginning);
  assert.ok(beginning >= 0 && ending > beginning);
  const callback = src.slice(beginning, ending).replace("(e: FormEvent)", "(e)");
  assert.match(src, /form\.current\?\.requestSubmit\(\)/);
  assert.match(src, /<form ref=\{form\} onSubmit=\{save\}>/);
  assert.equal((src.match(/disabled=\{saving \|\| !!validation \|\| data\.truncated\}/g) ?? []).length, 2);
  for (const [truncated, validation, busy, start, allowed] of [
    [true, "", false, "2026-12-29T08:00:00Z", false],
    [false, "", false, "2026-12-29T08:00:00Z", true],
    [false, "Ventana no válida", false, "2026-12-29T08:00:00Z", false],
    [false, "", true, "2026-12-29T08:00:00Z", false],
    [false, "", false, "", false],
  ] as const) {
    for (const keepOpen of [false, true]) {
      let calls = 0, closed = 0, prevented = 0, saved = 0;
      const scope = {
        data: { truncated }, mutex: { current: busy }, validation, start,
        end: "2026-12-29T09:00:00Z", setSaving: () => {}, setMessage: () => {},
        current: null, override: false, reason: "", wid: "W", kind: "FIRM",
        dock: "D", stop: "", order: "", expedition: "", rid: "R",
        direction: "INBOUND", status: "CONFIRMED", priority: "NORMAL", notes: "synthetic",
        dockMutation: async (url: string, _body: unknown) => {
          assert.equal(url, "/api/docks"); calls++; return { item: { id: "synthetic" } };
        },
        setCurrent: () => {}, onSaved: async () => { saved++; },
        keep: { current: keepOpen }, onClose: () => { closed++; },
      };
      const save = Function(...Object.keys(scope), callback + "\nreturn save;")(...Object.values(scope));
      await save({ preventDefault: () => { prevented++; } });
      assert.equal(prevented, 1);
      assert.equal(calls, Number(allowed), JSON.stringify({truncated, validation, busy, start, keepOpen}));
      assert.equal(saved, Number(allowed));
      assert.equal(closed, Number(allowed && !keepOpen));
    }
  }
});
test("Editor Muelles: comunica el motivo del bloqueo dentro del formulario", () => {
  const src = readFileSync(new URL("../app/dashboard/muelles/AppointmentEditor.tsx",import.meta.url),"utf8");
  assert.match(src,/\{data\.truncated && \(\s*<p role="alert"[^>]*>\s*La carga de Muelles es incompleta\. No se puede guardar una\s*cita hasta disponer de una carga completa\./);
});
