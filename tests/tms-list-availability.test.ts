import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const configs = [
  { module: "partidas", view: "PartidasListView", loader: "getOrders", page: "PartidasPage", table: "orders",
    sample: { code: "FICT-001", pickup: { city: "A" }, delivery: { city: "B" }, customer: { code: "C1", trade_name: "Cliente ficticio" }, status: "READY", adr: { declared: true, regime: "ADR", unNumber: "1234" }, packages: 2, expeditions: [{ code: "E1" }], created_at: "2027-01-01" },
    expected: { id: "FICT-001", customer: "Cliente ficticio", customerCode: "C1", reference: "—", route: "A → B", goods: "2 bultos", service: "—", adr: "ADR · ADR · 1234", expedition: "E1", status: "Preparada", createdAt: "2027-01-01" } },
  { module: "expediciones", view: "ExpedicionesListView", loader: "getExpeditions", page: "ExpedicionesPage", table: "expeditions",
    sample: { code: "FICT-001", order: { code: "P1" }, status: "PLANNED", origin: { city: "A" }, destination: { city: "B" }, trip_expeditions: [{ sequence: 2, trip: { code: "T2", status: "READY" } }, { sequence: 1, trip: { code: "T1", status: "IN_PROGRESS" } }], expedition_delivery_notes: [{ delivery_note_id: "A1" }], created_at: "2027-01-01" },
    expected: { id: "FICT-001", pedido: "P1", albaranesCount: 1, origen: "A", destino: "B", servicio: null, estado: "Planificado", viajesCount: 2, viajeActual: "T1", createdAt: "2027-01-01" } },
  { module: "viajes", view: "ViajesListView", loader: "getTrips", page: "TripsPage", table: "trips",
    sample: { code: "FICT-001", status: "IN_PROGRESS", vehicle: { registration: "FICT" }, driver: { name: "Conductor ficticio" }, trip_expeditions: [{ sequence: 2, expedition: { code: "E2" } }, { sequence: 1, expedition: { code: "E1" } }], trip_stops: [{id:"S1"}], planned_start: "2027-01-01" },
    expected: { id: "FICT-001", expeditions: ["E1","E2"], vehicle: "FICT", driver: "Conductor ficticio", carrier: "—", stops: 1, plannedStart: "2027-01-01", status: "En curso" } },
] as const;

for (const config of configs) {
 const page = readFileSync(new URL(`../app/dashboard/${config.module}/page.tsx`, import.meta.url), "utf8");
 const view = readFileSync(new URL(`../app/dashboard/${config.module}/${config.view}.tsx`, import.meta.url), "utf8");
 // Run the actual query loader and its existing mapping on synthetic dependencies.
 const start = page.indexOf("const STATUS_LABELS:");
 const end = page.indexOf(`export default async function ${config.page}()`);
 assert.ok(start >= 0 && end > start);
 const source = page.slice(start, end)
   .replace(": Record<string, string>", "")
   .replace(/: Promise<\{ items: \w+\[\]; availability: ListAvailability \}>/, "")
   .replace(/\b(value): unknown\b/g, "$1")
   .replace(/\bas Record<string, unknown>/g, "")
   .replace(/\b(order|expedition|trip|a|b|leg|item): any\b/g, "$1")
   .replace(/\bas string(?: \| null)?\b/g, "");
 const create = new Function("getAuthenticatedOrReviewContext","createSupabaseAdmin","console",source + "\nreturn " + config.loader + ";");
 async function run(context: unknown, outcome: unknown) {
   const calls: unknown[][] = [];
   let logged = 0, creations = 0;
   const query = {
     from(name: string) { calls.push(["from",name]); return this; },
     select(columns: string) { calls.push(["select",columns]); return this; },
     eq(key: string,value: unknown) { calls.push(["eq",key,value]); return this; },
     order(key: string,options: unknown) { calls.push(["order",key,options]); if(outcome==="query-throw") throw Error("synthetic query failure"); return Promise.resolve(outcome); },
   };
   const get = create(async () => { if(context==="throw") throw Error("synthetic context error"); return context; }, () => { creations++; if(outcome==="factory-throw") throw Error("synthetic factory failure"); return query; }, { error() { logged++; } });
   return { result: await get(), calls, logged, creations };
 }
 const auth = { tenantId: "FICT" };
 test(`${config.module}: missing context fails closed without creating client`, async () => {
   const {result,creations,calls}=await run(null,{data:[],error:null});
   assert.deepEqual(result,{items:[],availability:"context-unconfirmed"}); assert.equal(creations,0); assert.deepEqual(calls,[]);
   const failure=await run("throw",{data:[],error:null});
   assert.deepEqual(failure.result,{items:[],availability:"unavailable"}); assert.equal(failure.creations,0);
 });
 test(`${config.module}: real empty differs from failed, malformed, or thrown read`, async () => {
   assert.deepEqual((await run(auth,{data:[],error:null})).result,{items:[],availability:"available"});
   for (const outcome of [{data:null,error:null},{data:{},error:null},{data:[null],error:null},{data:null,error:{code:"PGRST000"}},{data:[config.sample],error:{code:"42501"}},"query-throw","factory-throw"]) {
     const f=await run(auth,outcome); assert.deepEqual(f.result,{items:[],availability:"unavailable"}); assert.equal(f.logged,1);
   }
 });
 test(`${config.module}: successful query retains tenant scope, ordering and existing mapped row`, async () => {
   const {result,calls}=await run(auth,{data:[config.sample],error:null});
   assert.deepEqual(Array.isArray(result) ? result : result.items, [config.expected]);
   assert.deepEqual(calls[0],["from",config.table]);
   assert.deepEqual(calls[1],["select",page.match(/\.select\(\`([\s\S]*?)\`\)/)?.[1]]);
   assert.deepEqual(calls.slice(2),[["eq","tenant_id","FICT"],["order","created_at",{ascending:false}]]);
 });
 test(`${config.module}: unavailable view shows alert and nonnumeric KPIs, retains demo defaults`, () => {
   assert.ok(page.includes(`<${config.view} items={items} availability={availability} />`));
   assert.equal((view.match(/value: available \?/g)??[]).length,4);
   assert.ok(view.includes('!available ? <p role="alert">')); assert.ok(view.includes("</p> : <DataGrid")); assert.ok(view.includes("      />}"));
   assert.ok(view.includes('availability = "available"')); assert.ok(view.includes("persistPreferences={!demo}")); assert.ok(view.includes("screenButton.primary"));
   if(config.module !== "viajes") assert.ok(view.includes("Importar Excel"));
 });
}
