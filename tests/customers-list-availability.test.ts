import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../app/dashboard/clientes/page.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/dashboard/clientes/CustomersListView.tsx", import.meta.url), "utf8");
const demo = readFileSync(new URL("../app/demo/clientes/page.tsx", import.meta.url), "utf8");
const start = page.indexOf("const STATUS_LABELS:");
const end = page.indexOf("export default async function CustomersPage");
assert.ok(start >= 0 && end > start);
// Exercise the actual loader and existing mappings using synthetic dependencies only.
const source = page.slice(start,end)
  .replace(": Record<string, string>", "")
  .replace(/: Promise<\{ customers: CustomerListItem\[\]; availability: ListAvailability \}>/, "")
  .replace(/\b(customer|offer): any\b/g, "$1")
  .replace(/\bas string\b/g, "");
const create = new Function("getAuthenticatedOrReviewContext","createSupabaseAdmin","console",source+"\nreturn getCustomers;");

async function run(context: unknown, outcome: unknown) {
  const calls: unknown[][] = [];
  let creations=0, logged=0;
  const query = {
    from(name: string) { calls.push(["from",name]); return this; },
    select(columns: string) { calls.push(["select",columns]); return this; },
    eq(key: string,value: unknown) { calls.push(["eq",key,value]); return this; },
    order(key: string,options: unknown) {
      calls.push(["order",key,options]);
      if(outcome==="query-throw") throw Error("synthetic query failure");
      return Promise.resolve(outcome);
    },
  };
  const get = create(async () => { if(context==="throw") throw Error("synthetic context error"); return context; }, () => { creations++; if(outcome==="factory-throw") throw Error("synthetic factory failure"); return query; }, { error() { logged++; } });
  return {result:await get(),calls,creations,logged};
}
const auth={tenantId:"FICT"};
const sample={ code:"FICT-C01",legal_name:"Cliente ficticio",trade_name:"Comercial ficticio",tax_id:"FICT",country_code:"ES",adr_control:true,status:"ACTIVE",metadata:{legacy:{segment:"FICT",accountManager:"Responsable ficticio"}},party_addresses:[{city:"A",region:"B",country_code:"ES"},{city:"C"}],orders:[{id:"FICT-001"}],offers:[{id:"F1",status:"DRAFT"},{id:"F2",status:"SENT"},{id:"F3",status:"ACCEPTED"}] };

test("clientes missing auth is unconfirmed and does not create service client",async()=>{
  const r=await run(null,{data:[],error:null});
  assert.deepEqual(r.result,{customers:[],availability:"context-unconfirmed"}); assert.equal(r.creations,0); assert.deepEqual(r.calls,[]);
});
test("clientes thrown auth remains unavailable without service client",async()=>{
  const r=await run("throw",{data:[],error:null});
  assert.deepEqual(r.result,{customers:[],availability:"unavailable"}); assert.equal(r.creations,0); assert.equal(r.logged,1);
});
test("clientes successful empty query is confirmed available",async()=>{
  assert.deepEqual((await run(auth,{data:[],error:null})).result,{customers:[],availability:"available"});
});
test("clientes malformed data cannot be read as a successful empty query",async()=>{
  for(const data of [null,{},[null]]) {
    const r=await run(auth,{data,error:null});
    assert.deepEqual(r.result,{customers:[],availability:"unavailable"}); assert.equal(r.logged,1);
  }
});
test("clientes auth client/transport errors and partial query are unavailable",async()=>{
  for(const outcome of [{data:null,error:{code:"PGRST000"}},{data:[sample],error:{code:"42501"}},"query-throw","factory-throw"]) {
    const r=await run(auth,outcome);
    assert.deepEqual(r.result,{customers:[],availability:"unavailable"}); assert.equal(r.logged,1);
  }
});
test("clientes mapped sample and all five tenant/customer guards preserve ordering",async()=>{
  const r=await run(auth,{data:[sample],error:null});
  assert.deepEqual(Array.isArray(r.result)?r.result:r.result.customers,[{code:"FICT-C01",tradeName:"Comercial ficticio",taxId:"FICT",location:"B · A",segment:"FICT",adrControl:"S",addresses:2,shipments:1,openOffers:2,accountManager:"Responsable ficticio",status:"Activo"}]);
  assert.deepEqual(r.calls[0],["from","parties"]);
  assert.deepEqual(r.calls[1],["select",page.match(/\.select\(\x60([\s\S]*?)\x60\)/)?.[1]]);
  assert.deepEqual(r.calls.slice(2),[["eq","is_customer",true],["eq","tenant_id","FICT"],["eq","party_addresses.tenant_id","FICT"],["eq","orders.tenant_id","FICT"],["eq","offers.tenant_id","FICT"],["order","code",{ascending:true}]]);
});
test("clientes failed query shows nonnumeric metrics, no grid links, and role alert",()=>{
  assert.ok(page.includes("<CustomersListView customers={customers} estado={estado} availability={availability} />"));
  assert.ok(view.includes('availability = "available"'));
  assert.ok(view.includes('value: available ? value : "—"'));
  assert.ok(view.includes('...(available ? { note: "Ver grid ↗", href:'));
  assert.ok(view.includes('} : {})'));
  assert.ok(view.includes('!available ? <p role="alert">'));
  assert.ok(view.includes("</p> : <DataGrid")); assert.ok(view.includes('/>}</section>'));
});
test("clientes filtering, demo isolation, import and create links remain intact",()=>{
  assert.ok(view.includes('const filtered = estado ? customers.filter(customer => customer.status === estado) : customers;'));
  assert.ok(view.includes('persistPreferences={!demo}')); assert.ok(view.includes('Vista filtrada:'));
  assert.ok(view.includes('Importar Excel')); assert.ok(view.includes('+ Nuevo cliente'));
  assert.ok(demo.includes('import CustomersListView from "../../dashboard/clientes/CustomersListView";'));
  assert.ok(demo.includes('basePath="/demo"')); assert.doesNotMatch(demo,/getAuthenticatedOrReviewContext|createSupabaseAdmin/);
});
