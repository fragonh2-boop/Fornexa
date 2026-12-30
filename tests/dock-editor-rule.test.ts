import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/dashboard/muelles/AppointmentEditor.tsx", import.meta.url), "utf8");
const init = source.indexOf("  let start =");
const finish = source.indexOf("  const free =", init);
assert.ok(init >= 0 && finish > init);
const validationCode = source.slice(init, finish);
const saveStart = source.indexOf("  const save = async (e: FormEvent) => {");
const saveEnd = source.indexOf("  return (", saveStart);
assert.ok(saveStart >= 0 && saveEnd > saveStart);
const saveCode = source.slice(saveStart, saveEnd).replace("(e: FormEvent)", "(e)");

const validRule = { warehouse_id: "W", is_active: true, direction: "INBOUND", default_duration_minutes: 60, cargo_profile: "DRY" };
function validation(rule: typeof validRule | undefined, direction = "INBOUND", override = false, open = true, dock = "", available = true) {
  const scope = {
    rule, direction, wid: "W", current: null, rid: "R", day: "2026-12-29", time: "09:00", dock,
    profile: {}, override, data: { docks: [], appointments: [] },
    validateOpeningHours: () => ({ timezone: "Europe/Madrid" }), validateHolidayExceptions: () => [],
    dockEditorWindow: () => ({ start: "2026-12-29T08:00:00Z", end: "2026-12-29T09:00:00Z" }),
    isWithinOpeningHours: () => open, availableDocks: () => available ? [{ id: dock }] : [],
    CalendarValidationError: Error,
  };
  return Function(...Object.keys(scope), validationCode + "\nreturn validation;")(...Object.values(scope));
}
async function submits(message: string) {
  let calls = 0;
  let prevented = 0;
  const scope = {
    validation: message, mutex: { current: false }, start: "2026-12-29T08:00:00Z",
    end: "2026-12-29T09:00:00Z", data: { truncated: false }, setSaving: () => {}, setMessage: () => {},
    current: null, override: false, reason: "", wid: "W", kind: "FIRM", dock: "", stop: "", order: "",
    expedition: "", rid: "R", direction: "INBOUND", status: "CONFIRMED", priority: "NORMAL", notes: "",
    dockMutation: async () => { calls++; return { item: { id: "synthetic" } }; },
    setCurrent: () => {}, onSaved: async () => {}, keep: { current: false }, onClose: () => {},
  };
  const save = Function(...Object.keys(scope), saveCode + "\nreturn save;")(...Object.values(scope));
  await save({ preventDefault: () => { prevented++; } });
  assert.equal(prevented, 1);
  return calls;
}

test("Muelles: una regla ausente sigue bloqueando el envío", async () => {
  const message = validation(undefined);
  assert.match(message, /regla activa/);
  assert.equal(await submits(message), 0);
});
for (const [label, rule] of [
  ["desactivada", { ...validRule, is_active: false }],
  ["ajena al almacén", { ...validRule, warehouse_id: "OTHER" }],
] as const) {
  test(`Muelles: rechaza una regla ${label} antes de enviar`, async () => {
    const message = validation(rule);
    assert.equal(await submits(message), 0);
    assert.match(message, /regla activa de este almacén/);
  });
}
test("Muelles: dirección incompatible bloquea clic y F2/F4, incluso con excepción horaria", async () => {
  for (const override of [false, true]) {
    const message = validation({ ...validRule, direction: "OUTBOUND" }, "INBOUND", override);
    assert.equal(await submits(message), 0);
    assert.match(message, /no admite esta dirección/);
  }
  assert.match(source, /form\.current\?\.requestSubmit\(\)/);
  assert.match(source, /<form ref=\{form\} onSubmit=\{save\}>/);
  assert.equal((source.match(/disabled=\{saving \|\| !!validation \|\| data\.truncated\}/g) ?? []).length, 2);
});
test("Muelles: regla BOTH y dirección idéntica mantienen la vía normal; horarios y conflictos permanecen activos", async () => {
  for (const direction of ["INBOUND", "OUTBOUND", "INTERNAL", "RETURN", "TRANSFER"]) {
    assert.equal(validation({ ...validRule, direction }, direction), "");
    assert.equal(validation({ ...validRule, direction: "BOTH" }, direction), "");
  }
  assert.equal(await submits(validation(validRule)), 1);
  assert.match(validation(validRule, "INBOUND", false, false), /fuera del horario/);
  assert.match(validation(validRule, "INBOUND", false, true, "D", false), /conflicto/);
});
