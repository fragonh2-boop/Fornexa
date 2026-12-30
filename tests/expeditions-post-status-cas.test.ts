import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = readFileSync(new URL("../app/api/expeditions/route.ts", import.meta.url), "utf8");

type Row = Record<string, unknown>;
type Call = { table: string; op: string; filters?: Array<[string,unknown]>; payload?: Row; columns?: string };
async function run(source: string, runCase: (name: string, fn: () => Promise<void>) => Promise<void>) {
 const start=source.indexOf("export async function POST(request: Request) {");
 if(start<0) throw Error("POST missing");
 const textStart=source.indexOf("const STATUS_LABELS:");
 const textEnd=source.indexOf("export async function GET()");
 const code=stripTypeScriptTypes(source.slice(textStart,textEnd)+source.slice(start)).replace("export async function POST","async function POST");
 const cases=[["nominal",201,"PLANNED",true,1,0],["stale-cancelled",409,"CANCELLED",false,1,1],["stale-completed",409,"COMPLETED",false,1,1],["stale-in-transit",409,"IN_TRANSIT",false,1,1],["zero-row",409,"READY",false,1,1],["zero-row-compensation-failed",500,"READY",true,1,1],["zero-row-compensation-zero-row",500,"READY",true,1,1],["bad-update-result",500,"PLANNED",true,1,0],["update-error-compensation-ok",500,"READY",false,1,1],["update-error-compensation-failed",500,"READY",true,1,1],["update-error-compensation-zero-row",500,"READY",true,1,1],["foreign",404,"READY",false,0,0],["terminal-cancelled",409,"CANCELLED",false,0,0],["terminal-completed",409,"COMPLETED",false,0,0],["unauth",401,"READY",false,0,0]] as const;
 const results: unknown[]=[];
 for(const [name,status,finalOrder,expExpected,updatesExpected,deletesExpected] of cases){ await runCase(name,async()=>{
  const order: Row={id:"ord-a",code:"ORDER-1",status:name==="terminal-cancelled"?"CANCELLED":name==="terminal-completed"?"COMPLETED":"READY",tenant_id:name==="foreign"?"TEN-B":"TEN-A",service_id:"serv",pickup_address_id:"orig",delivery_address_id:"dest"};
  let expedition: Row | null=null;
  let updates=0, deletes=0;
  const logs: unknown[]=[], calls: Call[]=[];
  const supabase={from(table: string){
   let op="select"; let payload: Row | undefined;
   const filters: Array<[string,unknown]>=[];
   function finish(){
    calls.push({table,op,filters:filters.map(x=>[...x] as [string,unknown]),payload});
    const matches=(row: Row | null)=>!!row&&filters.every(([k,v])=>row[k]===v);
    if(table==="orders"&&op==="select")return {data:matches(order)?{...order}:null,error:null};
    if(table==="expeditions"&&op==="select")return {data:matches(expedition)?{...expedition}:null,error:null};
    if(table==="expeditions"&&op==="insert"){
      if(name==="stale-cancelled")order.status="CANCELLED";
      if(name==="stale-completed")order.status="COMPLETED";
      if(name==="stale-in-transit")order.status="IN_TRANSIT";
      expedition={...payload,id:"exp-a",code:"EXP-1",created_at:"2026-01-01"};
      return {data:{...expedition},error:null};
    }
    if(table==="orders"&&op==="update"){updates++;
      if(name.startsWith("update-error"))return {data:null,error:{message:"injected update error"}};
      if(name.startsWith("zero-row")||!matches(order))return {data:null,error:null};
      Object.assign(order,payload);
      return {data:name==="bad-update-result"?{id:"unexpected",status:"PLANNED"}:{...order},error:null};
    }
    if(table==="expeditions"&&op==="delete"){deletes++;
      if(name.endsWith("compensation-failed"))return {data:null,error:{message:"injected delete error"}};
      if(name.endsWith("compensation-zero-row")||!matches(expedition))return {data:null,error:null};
      const removed={...expedition};expedition=null;
      return {data:removed,error:null};
    }
    throw Error("Unexpected "+table+" "+op);
   }
   const q={select(columns: string){calls.push({table,op:"projection",columns});return q},eq(k: string,v: unknown){filters.push([k,v]);return q},insert(v: Row){op="insert";payload=v;return q},update(v: Row){op="update";payload=v;return q},delete(){op="delete";return q},maybeSingle(){return Promise.resolve(finish())},single(){return Promise.resolve(finish())},then(resolve: (value: ReturnType<typeof finish>) => unknown,reject: (error: unknown) => unknown){return Promise.resolve().then(finish).then(resolve,reject)}}; return q;
  }};
  const POST=Function("NextResponse","getAuthenticatedContext","createSupabaseAdmin","console",code+"\nreturn POST;")({json:(body: unknown,options: {status?: number}={})=>({body,status:options.status??200})},async()=>name==="unauth"?null:{tenantId:"TEN-A",userId:"user-a"},()=>supabase,{error:(...a: unknown[])=>logs.push(a[0])});
  const response=await POST({json:async()=>({orderCode:"order-1"})});
  const actual=[response.status,order.status,!!expedition,updates,deletes];
  const expected=[status,finalOrder,expExpected,updatesExpected,deletesExpected];
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(name+" "+JSON.stringify({actual,expected}));
  const filters=calls.find(c=>c.table==="orders"&&c.op==="update")?.filters;
  if(updates&&JSON.stringify(filters)!==JSON.stringify([["id","ord-a"],["tenant_id","TEN-A"],["status","READY"]]))throw Error("unexpected update predicates");
  if(name==="foreign"&&calls.some(c=>!["select","projection"].includes(c.op)))throw Error("foreign query mutated");
  if(name==="unauth"&&calls.length)throw Error("unauth accessed DB");
  if(deletes){
   const deletion=calls.find(c=>c.op==="delete");
   assert.deepEqual(deletion?.filters,[["id","exp-a"],["tenant_id","TEN-A"]]);
   assert.ok(calls.some(c=>c.table==="expeditions"&&c.op==="projection"&&c.columns==="id"));
  }
  if(updates)assert.ok(calls.some(c=>c.table==="orders"&&c.op==="projection"&&c.columns==="id,status"));
  if(name.endsWith("compensation-failed")||name.endsWith("compensation-zero-row")){
   assert.match(response.body.error,/antes de reintentar/);
   assert.ok(logs.includes("Expeditions POST compensation failed"));
  }
  if(status===409&&updates)assert.match(response.body.error,/cambió/);
  if(name==="bad-update-result"){assert.match(response.body.error,/antes de reintentar/);assert.ok(logs.includes("Expeditions POST unexpected order update result"));}
  if(name==="nominal"){assert.deepEqual(response.body.item,{id:"EXP-1",orderCode:"ORDER-1",status:"Planificado",createdAt:"2026-01-01"});}
  results.push({name,response:response.status,orderStatus:order.status,expedition:!!expedition,updates,deletes,logs,filters});
 });
 }
 return results;
}

test("Expeditions POST guarded planning and compensation", async (t) => {
  await run(source, (name, fn) => t.test(name, fn));
});
