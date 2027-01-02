import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hook = readFileSync(new URL("../lib/dock-client.ts", import.meta.url), "utf8");
const board = readFileSync(new URL("../app/dashboard/muelles/DocksWorkspace.tsx", import.meta.url), "utf8");

function completeData() {
  return {
    warehouses: [{ id: "W", code: "W1", name: "Ficticio", address_id: null }],
    zones: [], docks: [], rules: [], appointments: [], events: [], audits: [],
    policies: [], profiles: [], stops: [], trips: [], carriers: [], vehicles: [],
    drivers: [], orders: [], expeditions: [], actorNames: {},
    canEdit: false, canConfigure: false, truncated: false,
  };
}

// Execute the real hook logic with deterministic state slots and fetch results;
// the React scheduler, server and browser are not exercised.
function harness() {
  const states: unknown[] = [];
  let cursor = 0;
  type Reply = { ok: boolean; body: unknown };
  let reply: Reply | Promise<Reply> | Error = { ok: true, body: completeData() };
  const useState = (initial: unknown) => {
    const index = cursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index], (value: unknown) => { states[index] = value; }];
  };
  const useRef = (initial: unknown) => {
    const index = cursor++;
    if (!(index in states)) states[index] = { current: initial };
    return states[index];
  };
  const start = hook.indexOf("function hasDockDataShape");
  const implementation = hook.slice(start < 0 ? hook.indexOf("export function useDockData") : start, hook.indexOf("export async function dockMutation"))
    .replace("export function", "function")
    .replace("value: unknown): value is DockData", "value)")
    .replace("value as Record<string, unknown>", "value")
    .replace("from: string, until: string", "from, until")
    .replace("<DockData>", "")
    .replace("<{ from: string; until: string } | null>", "");
  const make = Function("useState", "useRef", "useCallback", "useEffect", "fetch", "EMPTY_DOCK_DATA", implementation + "\nreturn useDockData;");
  const run = make(useState, useRef, (callback: unknown) => callback, () => {}, async () => {
    const current = reply;
    if (current instanceof Error) throw current;
    const result = await current;
    return { ok: result.ok, json: async () => result.body };
  }, {...completeData(), warehouses: []});
  const render = (from = "a", until = "b", enabled = true) => { cursor = 0; return run(from, until, enabled); };
  return { render, setReply: (r: typeof reply) => { reply = r; } };
}

test("Muelles does not confirm the first empty placeholder until a successful query", async () => {
  const h = harness();
  assert.equal(!!h.render().queryReady, false);
  await h.render().load();
  assert.equal(h.render().queryReady, true);
});

test("Muelles keeps a successful empty response distinct from a failed refresh", async () => {
  const h = harness();
  await h.render().load();
  h.setReply({ ok: false, body: { error: "offline" } });
  const pending = h.render().load();
  assert.equal(h.render().queryReady, false);
  await pending;
  const after = h.render();
  assert.equal(after.queryReady, false);
  assert.equal(after.data.warehouses[0].id, "W");
  after.setError("");
  assert.equal(h.render().queryReady, false);
  h.setReply({ ok: true, body: completeData() });
  await h.render().load();
  assert.equal(h.render().queryReady, true);
});

test("Muelles does not treat the old interval as current during navigation or network error", async () => {
  const h = harness();
  await h.render().load();
  assert.equal(h.render("c", "d").queryReady, false);
  h.setReply(new Error("network"));
  await h.render("c", "d").load();
  assert.equal(h.render("c", "d").queryReady, false);
  h.setReply({ ok: true, body: completeData() });
  await h.render("c", "d").load();
  assert.equal(h.render("c", "d").queryReady, true);
  assert.equal(h.render("a", "b").queryReady, false);
});

function expression(pattern: RegExp) {
  const match = board.match(pattern);
  assert.ok(match?.[1], "the board expression must exist");
  return match[1];
}
function view(queryReady: boolean, truncated: boolean) {
  const complete = expression(/const queryComplete = ([^;]+);/);
  const kpi = expression(/label: "Citas", value: ([^}]+)}/);
  const empty = expression(/\{([^{}\n]+\.length) && \(\s*<p>Sin \{/);
  const free = expression(/d.status === "ACTIVE"\s*\? ([\s\S]*?)\s*:\s*d.status/);
  return Function("queryReady", "data", "appointments", "queue", "incidents", "view", "const queryComplete = " + complete + "; return [" + [kpi, empty, free].join(",") + "];")(queryReady, { truncated }, [], [], [], "Patio");
}
test("Muelles only reports confirmed zero, empty queue or free dock for a complete query", () => {
  assert.deepEqual(view(true, false), [0, true, "Libre"]);
  assert.deepEqual(view(false, false), ["—", false, "Disponibilidad sin confirmar"]);
  assert.deepEqual(view(true, true), ["—", false, "Disponibilidad sin confirmar"]);
});
test("Muelles labels an empty zone separately from missing configured docks", () => {
  const condition = expression(/\{([^\n]+!docks\.length) && \(/);
  const text = expression(/<p>\{(zone \? "No hay muelles en la zona seleccionada\."[^\n]+)\}<\/p>/);
  const render = Function("queryComplete", "docks", "zone", "wid", "return (" + condition + ") ? (" + text + ") : null;");
  assert.equal(render(false, [], "", "W"), null);
  assert.equal(render(true, [], "Z", "W"), "No hay muelles en la zona seleccionada.");
  assert.equal(render(true, [], "", "W"), "No hay muelles configurados para este almacén.");
  assert.equal(render(true, [], "", ""), "No hay almacenes disponibles.");
});

test("Muelles rejects malformed successful replies without replacing the complete snapshot", async () => {
  const h = harness();
  const valid = completeData();
  h.setReply({ ok: true, body: valid });
  await h.render().load();
  assert.equal(h.render().data, valid);
  for (const body of [null, [], {}, {...valid, docks: {}}, {...valid, appointments: [null]}, {...valid, actorNames: []}, {...valid, actorNames: {U: 123}}, {...valid, truncated: "false"}, {...valid, canEdit: 1}, {...valid, canConfigure: null}]) {
    h.setReply({ ok: true, body });
    await h.render().load();
    assert.equal(h.render().queryReady, false);
    assert.equal(h.render().data, valid);
    assert.equal(h.render().error, "Respuesta de Muelles no válida.");
  }
  const recovered = {...valid, truncated: true};
  h.setReply({ ok: true, body: recovered });
  await h.render().load();
  assert.equal(h.render().queryReady, true);
  assert.equal(h.render().data, recovered);
});

test("Muelles ignores an obsolete malformed response and does not confirm disabled queries", async () => {
  const h = harness();
  let resolve!: (value: {ok: boolean; body: unknown}) => void;
  h.setReply(new Promise((done) => { resolve = done; }));
  const obsolete = h.render("a", "b").load();
  const valid = completeData();
  h.setReply({ok: true, body: valid});
  await h.render("c", "d").load();
  resolve({ok: true, body: null});
  await obsolete;
  assert.equal(h.render("c", "d").queryReady, true);
  assert.equal(h.render("c", "d").data, valid);
  assert.equal(h.render("c", "d").error, "");
  assert.equal(h.render("c", "d", false).queryReady, false);
});
