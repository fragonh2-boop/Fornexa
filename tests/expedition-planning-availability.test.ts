import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stripTypeScriptTypes } from "node:module";
import { projectRequestedPickupDate } from "../lib/requested-pickup-date.ts";

const page = readFileSync(new URL("../app/dashboard/nuevo/expedicion/page.tsx", import.meta.url), "utf8");
const form = readFileSync(new URL("../app/dashboard/nuevo/expedicion/ExpeditionForm.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/dashboard/nuevo/expedicion/NewExpeditionView.tsx", import.meta.url), "utf8");
const source = page.slice(page.indexOf("export const dynamic")).replace(/export (?:default )?/g,"")
  .replace(/return <NewExpeditionView orders=\{orders\} readOnly=\{Boolean\(auth\.isReview\)\}(?: ordersAvailability=\{ordersAvailability\})? \/>;/,
    'return { orders, readOnly: Boolean(auth.isReview), ordersAvailability: typeof ordersAvailability === "undefined" ? "available" : ordersAvailability };');
const loadPage = new Function("getAuthenticatedOrReviewContext","redirect","createSupabaseAdmin","projectRequestedPickupDate","console",stripTypeScriptTypes(source)+"\nreturn NewExpeditionPage;");
type Outcome = { data: unknown; error: unknown } | "query-throw" | "factory-throw";
async function run(outcome: Outcome,auth: {tenantId:string;isReview?:boolean}|null={tenantId:"FICT"}) {
  const calls:unknown[][]=[];
  let creations=0,logged=0;
  const query={
    from(name:string){calls.push(["from",name]);return this;},
    select(columns:string){calls.push(["select",columns]);return this;},
    eq(key:string,value:unknown){calls.push(["eq",key,value]);return this;},
    not(key:string,op:string,value:unknown){calls.push(["not",key,op,value]);return this;},
    order(key:string,options:unknown){calls.push(["order",key,options]);if(outcome==="query-throw")throw Error("synthetic transport");return Promise.resolve(outcome);},
  };
  const load=loadPage(async()=>auth,(path:string)=>{throw Error("redirect:"+path);},()=>{creations++;if(outcome==="factory-throw")throw Error("synthetic factory");return query;},projectRequestedPickupDate,{error(){logged++;}});
  try{return {result:await load(),calls,creations,logged};}
  catch(error){return {error,calls,creations,logged};}
}
const sample={code:"FICT-A",status:"READY",packages:2,customer:{code:"FICT-C",trade_name:"Cliente ficticio"},pickup:{city:"A"},delivery:{city:"B"},service:{name:"Ficticio"},adr:{declared:false},expeditions:[],requested_pickup_start:null};
test("planning redirects without authenticated context and makes no service client",async()=>{
  const r=await run({data:[],error:null},null);
  assert.match(String(r.error),/redirect:\/login/);assert.equal(r.creations,0);assert.deepEqual(r.calls,[]);
});
test("planning true empty query and existing assigned order produce confirmed empty list",async()=>{
  for(const data of [[],[{...sample,expeditions:[{id:"FICT-E",code:"E"}]}]]){
    const r=await run({data,error:null});
    assert.deepEqual(r.result,{orders:[],readOnly:false,ordersAvailability:"available"});
  }
});
test("planning errors, malformed or thrown read never masquerade as available orders",async()=>{
  for(const outcome of [{data:null,error:{code:"500"}},{data:[sample],error:{code:"PGRST000"}},{data:null,error:null},{data:{},error:null},{data:[null],error:null},{data:[{code:""}],error:null},{data:[sample,sample],error:null},"query-throw","factory-throw"] as Outcome[]){
    const r=await run(outcome);
    assert.deepEqual(r.result,{orders:[],readOnly:false,ordersAvailability:"unavailable"});
    assert.equal(r.logged,1);
  }
});
test("planning successful row mapping, role flag and exact query/filter scope preserved",async()=>{
  const r=await run({data:[sample],error:null},{tenantId:"FICT",isReview:true});
  assert.deepEqual(r.result,{orders:[{code:"FICT-A",customerCode:"FICT-C",customer:"Cliente ficticio",route:"A → B",service:"Ficticio",goods:"2 bultos",adr:"No ADR",requestedPickup:{requestedDate:"",requestedDateUnavailable:false}}],readOnly:true,ordersAvailability:"available"});
  assert.deepEqual(r.calls[0],["from","orders"]);assert.deepEqual(r.calls[1],["select",page.match(/\.select\(\x60([\s\S]*?)\x60\)/)?.[1]]);
  assert.deepEqual(r.calls.slice(2),[["eq","tenant_id","FICT"],["not","status","in","(COMPLETED,CANCELLED)"],["order","created_at",{ascending:false}]]);
});
const handler=form.slice(form.indexOf("  async function submit("),form.indexOf("  return <form"));
const buildSubmit=new Function("readOnly","isSimulation","selected","current","ordersAvailability","plannedDeparture","fetch","setMessage","setSaving","router",stripTypeScriptTypes(handler)+"\nreturn submit;");
async function submit({readOnly=false,isSimulation=false,selected="FICT-A",current={code:"FICT-A"} as {code:string}|null,ordersAvailability="available"}={}) {
  const calls:unknown[][]=[],messages:string[]=[];
  const execute=buildSubmit(readOnly,isSimulation,selected,current,ordersAvailability,"",async(url:string,init:{body:string})=>{calls.push([url,JSON.parse(init.body)]);return {ok:true,json:async()=>({item:{id:"FICT-E"}})};},(s:string)=>messages.push(s),()=>{}, {push(){},refresh(){}});
  await execute({preventDefault(){}});
  return {calls,messages};
}
test("planning stale selected order is not sent even if submit invoked directly",async()=>{
  const r=await submit({current:null});assert.deepEqual(r.calls,[]);assert.match(r.messages[0]!,/ya no está disponible/);
});
test("planning unavailable read does not send even if previous selection remains",async()=>{
  const r=await submit({ordersAvailability:"unavailable"});assert.deepEqual(r.calls,[]);assert.match(r.messages[0]!,/No se ha podido confirmar/);
});
test("planning confirmed live option retains request; review and demo remain no-write",async()=>{
  assert.deepEqual((await submit()).calls,[["/api/expeditions",{orderCode:"FICT-A",plannedDeparture:""}]]);
  assert.deepEqual((await submit({readOnly:true})).calls,[]);
  assert.deepEqual((await submit({isSimulation:true})).calls,[]);
});
test("planning UI displays unavailable distinctly and disables stale submit, demo defaults available",()=>{
  assert.match(page,/ordersAvailability=\{ordersAvailability\}/); assert.match(view,/ordersAvailability=\{ordersAvailability\}/);
  assert.match(form,/ordersAvailability !== "available" \? <div className=\{styles.empty\} role="alert">/);
  assert.match(form,/orders\.length === 0 \? <div className=\{styles.empty\}>No hay partidas disponibles sin expediente/);
  assert.match(form,/disabled=\{saving \|\| !current \|\| ordersAvailability !== "available" \|\| readOnly\}/);
  assert.match(form,/ordersAvailability = "available"/); assert.match(view,/ordersAvailability = "available"/);
});

test("planning both legitimate relationship shapes exclude linked orders and preserve confirmed absence",async()=>{
  for(const linked of [[{id:"FICT-E",code:"E"}],{id:"FICT-E",code:"E"},[{id:"FICT-E",code:"E"},{id:"FICT-E2",code:"E2"}]]){
    const r=await run({data:[{...sample,expeditions:linked}],error:null});
    assert.deepEqual(r.result,{orders:[],readOnly:false,ordersAvailability:"available"});
  }
  for(const absent of [[],null]){
    const r=await run({data:[{...sample,expeditions:absent}],error:null});
    assert.equal(r.result.ordersAvailability,"available");assert.equal(r.result.orders[0]?.code,"FICT-A");
  }
});
test("planning malformed relationship may not masquerade as orphaned order",async()=>{
  for(const expeditions of [undefined,{},false,"",42,[null],[{id:"FICT-E"}],{id:"FICT-E",code:null},[{id:"",code:"E"}]]){
    const r=await run({data:[{...sample,expeditions}],error:null});
    assert.deepEqual(r.result,{orders:[],readOnly:false,ordersAvailability:"unavailable"});
  }
});
