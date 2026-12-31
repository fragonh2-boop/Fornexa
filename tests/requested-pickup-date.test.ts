import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { projectRequestedPickupDate } from "../lib/requested-pickup-date.ts";

const page = readFileSync(new URL("../app/dashboard/partidas/[id]/page.tsx", import.meta.url), "utf8");
const demoPage = readFileSync(new URL("../app/demo/partidas/[id]/page.tsx", import.meta.url), "utf8");
const editor = readFileSync(new URL("../app/components/OrderEditorWorkspace.tsx", import.meta.url), "utf8");
const api = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");

function section(source: string, start: string, end: string) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}
function evaluate(code: string, context: object) {
  return vm.runInNewContext(stripTypeScriptTypes(code), context);
}
const mapping = section(page, "const STATUS_LABELS:", "export default async function") +
  section(page, "  const orderData: OrderDetailData = {", "  return <OrderEditorWorkspace");
const initializer = section(editor, "  const [requestedDate, setRequestedDate]", "  const [attachments, setAttachments]");
const handler = section(editor, "  async function handleSave(", "  const originText");
const helpers = section(api, "function text(value:", "export async function GET");
const patch = section(api, "  if (body.requestedDate !== undefined)", "  // The SQL function");
const post = api.split("\n").find(line => line.includes("requested_pickup_start: dateOrNull(body.requestedDate)"));
assert.ok(post);
function postDate(date: string) {
  return evaluate(helpers + "\n({" + post + "}).requested_pickup_start;", { body: { requestedDate: date } });
}
function patchPayload(body: Record<string, unknown>) {
  return evaluate(helpers + "\nconst updatePayload={};\n" + patch + "\nupdatePayload;", { body });
}
function detail(value: unknown, id = "demo-uuid") {
  return evaluate(mapping + "\norderData;", {
    projectRequestedPickupDate,
    order: { id, code: id, status: "READY", requested_pickup_start: value, customer_reference: "old", packages: 2, gross_weight: 1, goods_description: "Caja" },
  });
}
// Execute the actual detail DTO mapping, editor date state initializers and save handler in a
// VM with synthetic React state and fetch. No browser, API or database is used.
function fixture(initialOrder: Record<string, unknown>, options: { readOnly?: boolean; simulation?: boolean; statuses?: number[] } = {}) {
  const bodies: Record<string, unknown>[] = [];
  const statuses = [...(options.statuses ?? [])];
  const basePath = options.simulation ? "/demo" : "/dashboard";
  const initial = evaluate(initializer + "\n({requestedDate,savedRequestedDate,requestedDateAvailable});", {
    initialOrder, simulation: Boolean(options.simulation), basePath, useState: (value: string) => [value, () => {}],
  });
  const ctx: vm.Context = vm.createContext({
    ...initial,
    order: initialOrder, reference: "new reference", service: "Grupaje", selectedServices: ["Grupaje"],
    status: initialOrder.status, packages: "2", grossWeight: "1", volume: "", linearMeters: "", goodsDescription: "Caja",
    comboConfig: { selectionMode: "single" }, attachments: [], simulation: Boolean(options.simulation), basePath,
    readOnly: Boolean(options.readOnly), saving: false, banner: null, bannerType: null,
    fetch: async (_url: string, opts: { body: string }) => {
      bodies.push(JSON.parse(opts.body));
      const status = statuses.shift() ?? 200;
      if (status === 0) throw new Error("offline");
      return { ok: status >= 200 && status < 300, status, json: async () => ({ error: status === 409 ? "Conflicto" : "Fallo" }) };
    },
    setSaving: (value: boolean) => { ctx.saving = value; },
    setBanner: (value: string | null) => { ctx.banner = value; },
    setBannerType: (value: string) => { ctx.bannerType = value; },
    setOrder: (fn: (value: unknown) => unknown) => { ctx.order = fn(ctx.order); },
    setSavedRequestedDate: (value: string) => { ctx.savedRequestedDate = value; },
  });
  vm.runInContext(stripTypeScriptTypes(handler) + ";globalThis.execute=handleSave", ctx);
  return { ctx, bodies, async save() { await ctx.execute(); } };
}

test("detalle consulta y proyecta la fecha; la medianoche UTC del alta mantiene su día civil", () => {
  assert.match(section(page, ".select(`", "`)"), /requested_pickup_start/);
  const stored = postDate("2026-01-05");
  assert.equal(stored, "2026-01-05T00:00:00.000Z");
  assert.equal(detail(stored).requestedDate, "2026-01-05");
  assert.equal(detail(stored).requestedDateUnavailable, false);
  assert.equal(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(stored)), "2026-01-04");
  assert.equal(detail(stored).requestedDate, "2026-01-05");
});
test("null conocido es editable; valores desconocidos, ambiguos o inválidos no aparentan una fecha válida", () => {
  assert.deepEqual(projectRequestedPickupDate(null), { requestedDate: "", requestedDateUnavailable: false });
  for (const value of [undefined, "", "2026-01-05", "2026-01-05T00:00:00", "2026-02-30T00:00:00Z", "imposible", 12]) {
    assert.deepEqual(projectRequestedPickupDate(value), { requestedDate: "", requestedDateUnavailable: true });
  }
});
test("timestamp con hora y offset se proyecta en UTC, nunca hora local", () => {
  assert.equal(projectRequestedPickupDate("2026-01-05T23:45:00.123456+00:00").requestedDate, "2026-01-05");
  assert.equal(projectRequestedPickupDate("2026-01-05T23:45:00-03:00").requestedDate, "2026-01-06");
});
test("editar referencia sin tocar fecha no envía campo ni actualiza timestamp", async () => {
  for (const value of [postDate("2026-01-05"), "2026-01-05T11:40:00Z", "2026-01-05T23:40:00-03:00", null]) {
    const f = fixture(detail(value));
    await f.save();
    assert.equal(f.bodies[0].reference, "new reference");
    assert.equal(Object.hasOwn(f.bodies[0], "requestedDate"), false);
    assert.equal(Object.hasOwn(patchPayload(f.bodies[0]), "requested_pickup_start"), false);
  }
});
test("cambiar fecha y volver al día original antes de guardar no reescribe timestamp con hora", async () => {
  const f = fixture(detail("2026-01-05T14:12:34Z"));
  f.ctx.requestedDate = "2026-01-06";
  f.ctx.requestedDate = "2026-01-05";
  await f.save();
  assert.equal(Object.hasOwn(f.bodies[0], "requestedDate"), false);
});
test("cambiar y borrar deliberadamente usa el PATCH existente; repetir guardado no reescribe", async () => {
  const f = fixture(detail(postDate("2026-01-05")));
  f.ctx.requestedDate = "2026-01-06";
  await f.save();
  assert.equal(f.bodies[0].requestedDate, "2026-01-06");
  assert.equal(patchPayload(f.bodies[0]).requested_pickup_start, "2026-01-06T00:00:00.000Z");
  assert.equal(f.ctx.savedRequestedDate, "2026-01-06");
  await f.save();
  assert.equal(Object.hasOwn(f.bodies[1], "requestedDate"), false);
  f.ctx.requestedDate = "";
  await f.save();
  assert.equal(f.bodies[2].requestedDate, "");
  assert.equal(patchPayload(f.bodies[2]).requested_pickup_start, null);
  await f.save();
  assert.equal(Object.hasOwn(f.bodies[3], "requestedDate"), false);
});
test("fecha previamente nula puede establecerse deliberadamente", async () => {
  const f = fixture(detail(null));
  f.ctx.requestedDate = "2026-01-06";
  await f.save();
  assert.equal(f.bodies[0].requestedDate, "2026-01-06");
});
test("conflicto, fallo HTTP y conexión no avanzan la referencia guardada; reintento deliberado sí", async () => {
  const f = fixture(detail(postDate("2026-01-05")), { statuses: [409, 500, 0, 200] });
  f.ctx.requestedDate = "2026-01-06";
  for (let i = 0; i < 3; i++) {
    await f.save();
    assert.equal(f.ctx.savedRequestedDate, "2026-01-05");
    assert.equal(f.ctx.requestedDate, "2026-01-06");
    assert.equal(f.ctx.bannerType, "error");
    assert.equal(f.bodies[i].requestedDate, "2026-01-06");
  }
  await f.save();
  assert.equal(f.ctx.savedRequestedDate, "2026-01-06");
});
test("fecha desconocida no se puede borrar por error; input bloqueado y aviso explícito", async () => {
  const f = fixture(detail(undefined));
  assert.equal(f.ctx.requestedDateAvailable, false);
  f.ctx.requestedDate = "2026-01-06";
  await f.save();
  assert.equal(Object.hasOwn(f.bodies[0], "requestedDate"), false);
  assert.match(editor, /disabled=\{!requestedDateAvailable \|\| readOnly \|\| saving\}/);
  assert.match(editor, /No se pudo interpretar la fecha almacenada/);
  assert.equal(f.bodies[0].reference, "new reference");
  assert.equal(f.ctx.bannerType, "success");
});
test("nuevo ID remonta editor en detalle real y demo, con baseline independiente", async () => {
  assert.match(page, /<OrderEditorWorkspace key=\{`\$\{orderData.id\}:\$\{Boolean\(auth.isReview\)\}`\}/);
  assert.match(demoPage, /<OrderEditorWorkspace key=\{orderData.id\}/);
  const first = fixture(detail(postDate("2026-01-05"), "A"));
  first.ctx.requestedDate = "2026-01-06";
  await first.save();
  const second = fixture(detail(postDate("2026-02-01"), "B"));
  assert.equal(second.ctx.savedRequestedDate, "2026-02-01");
  await second.save();
  assert.equal(Object.hasOwn(second.bodies[0], "requestedDate"), false);
});
test("readOnly y guardado pendiente bloquean el handler; demo sigue local", async () => {
  const ro = fixture(detail(null), { readOnly: true });
  await ro.save();
  assert.equal(ro.bodies.length, 0);
  const pending = fixture(detail(null));
  pending.ctx.saving = true;
  await pending.save();
  assert.equal(pending.bodies.length, 0);
  const demo = fixture({ id: "D", code: "D", status: "Preparada" }, { simulation: true });
  assert.equal(demo.ctx.requestedDateAvailable, true);
  demo.ctx.requestedDate = "2026-01-06";
  await demo.save();
  assert.equal(demo.bodies.length, 0);
  assert.equal(demo.ctx.savedRequestedDate, "2026-01-06");
});

test("guardado asíncrono confirma el valor enviado, incluso si se modifica después de enviar", async () => {
  const f = fixture(detail(postDate("2026-01-05")));
  f.ctx.requestedDate = "2026-01-06";
  let release: (() => void) | undefined;
  f.ctx.fetch = (_url: string, opts: { body: string }) => {
    f.bodies.push(JSON.parse(opts.body));
    return new Promise(resolve => { release = () => resolve({ ok: true, status: 200 }); });
  };
  const inflight = f.save();
  assert.equal(f.bodies[0].requestedDate, "2026-01-06");
  f.ctx.requestedDate = "2026-01-07";
  assert.ok(release);
  release();
  await inflight;
  assert.equal(f.ctx.savedRequestedDate, "2026-01-06");
  assert.equal(f.ctx.requestedDate, "2026-01-07");
});
