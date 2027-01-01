import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const editor = readFileSync(new URL("../app/components/OrderEditorWorkspace.tsx", import.meta.url), "utf8");
const api = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/dashboard/partidas/[id]/page.tsx", import.meta.url), "utf8");
const first = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", code: "PT-FICTICIO", tenant_id: "A", status: "Preparada" };
const second = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", code: first.code, tenant_id: "B", status: "Preparada" };
function section(source: string, start: string, end: string) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}
const handler = stripTypeScriptTypes(section(editor, "  async function handleRelaunch()", "  const originText"));
const lookupSource = stripTypeScriptTypes("(async()=>{" + section(api, '  let code = "";', "  if (findError)").replace("  const supabase = createSupabaseAdmin();", "") + "\nreturn existingOrder;})()");
function fixture(opts: { readOnly?: boolean; simulation?: boolean; demo?: boolean } = {}) {
  const bodies: Record<string, unknown>[] = [];
  const ctx = vm.createContext({
    order: { ...first }, reference: "ref", service: "Grupaje", selectedServices: ["Grupaje"],
    status: "Preparada", packages: "2", grossWeight: "1", volume: "", linearMeters: "", goodsDescription: "Caja",
    requestedDate: "", savedRequestedDate: "", requestedDateAvailable: true,
    comboConfig: { selectionMode: "single" }, saving: false, readOnly: Boolean(opts.readOnly),
    simulation: Boolean(opts.simulation), basePath: opts.demo ? "/demo" : "/dashboard",
    setSaving: () => {}, setBanner: () => {}, setBannerType: () => {}, setStatus: () => {},
    setOrder: () => {}, setSavedRequestedDate: () => {},
    fetch: async (_url: string, options: { body: string }) => {
      bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  vm.runInContext(handler + ";globalThis.save=handleSave;globalThis.relaunch=handleRelaunch", ctx);
  return { bodies, save: () => ctx.save(), relaunch: () => ctx.relaunch() };
}
async function resolve(body: Record<string, unknown>, tenantId: string) {
  const filters: [string, unknown][] = [];
  const q = {
    select: () => q,
    eq: (key: string, value: unknown) => { filters.push([key, value]); return q; },
    maybeSingle: async () => ({
      data: [first, second].find(row => filters.every(([key, value]) => (row as Record<string, unknown>)[key] === value)) ?? null,
      error: null,
    }),
  };
  return await vm.runInNewContext(lookupSource, {
    body, tenantId, supabase: { from: () => q }, NextResponse: { json: () => { throw new Error("invalid identity"); } },
  });
}
test("detail passes canonical UUID and visible code separately", () => {
  assert.match(page, /id: order\.id,\s*code: order\.code,/);
});
for (const action of ["save", "relaunch"] as const) {
  test(action + " binds the mutation to UUID, not the visible business code", async () => {
    const f = fixture();
    await f[action]();
    assert.equal(f.bodies.length, 1);
    const body = f.bodies[0];
    assert.equal(body.id, first.id);
    assert.equal(Object.hasOwn(body, "code"), false);
    assert.equal((await resolve(body, "A"))?.id, first.id);
    assert.equal(await resolve(body, "B"), null);
  });
}
test("legacy code callers retain the current tenant-scoped lookup", async () => {
  assert.equal((await resolve({ code: first.code }, "A"))?.id, first.id);
  assert.equal((await resolve({ code: first.code }, "B"))?.id, second.id);
});
test("read-only and demo editors never issue either real PATCH", async () => {
  for (const opts of [{ readOnly: true }, { demo: true }, { simulation: true }]) {
    const f = fixture(opts);
    await f.save();
    await f.relaunch();
    assert.equal(f.bodies.length, 0);
  }
});
