import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/api/cmr/route.ts", import.meta.url), "utf8");
const runnable = stripTypeScriptTypes(source.replace(/^import .*;$/gm, "").replace(/^export /gm, ""));
const complete = { expedidor:"S",destinatario:"R",carga:"C",entrega:"E",transportista:"T",mercancia:"G",customerIds:["A"],bultos:"2",peso:"5",adr:"N" };
type RpcPayload = { p_tenant_id: string; p_actor_id: string; p_document: {status:string}; p_parties: unknown[]; p_goods: unknown[]; p_stops: unknown[]; p_event: {transportStops:number} };
async function invoke(results: unknown[], input = complete, authenticated = true, origin = "https://example.test") {
  let count = 0;
  const args: RpcPayload[] = [];
  const reads: string[] = [];
  const supabase = {
    from(table: string) {
      reads.push(table);
      assert.ok(["parties","cmr_documents"].includes(table));
      return { select(){return this},eq(){return this},in(){return Promise.resolve({data:[{code:"A"}],error:null})},like(){return this},order(){return this},limit(){return Promise.resolve({data:[],error:null})}};
    },
    rpc(name: string,payload: RpcPayload) {
      assert.equal(name,"fornexa_issue_cmr_atomic");
      args.push(payload);
      return {single(){const r=results[count++]; return r instanceof Error ? Promise.reject(r) : Promise.resolve(r)}};
    }
  };
  const make = new Function("getAuthenticatedContext","createCmrKey","createSupabaseAdmin","numericValue","missingCmrRequiredTextFields","isCmrAdrRegimeMissing","NextResponse","console", runnable+"\nreturn POST;");
  const POST=make(async()=>authenticated?{tenantId:"tenant",userId:"actor"}:null,()=>"fictional-key",()=>supabase,(v: unknown)=>v==null?null:Number(v),()=>[],()=>false,{json:(body: unknown,opts: Record<string,unknown>)=>({body,...opts})},{error(){}});
  const response=await POST({headers:new Headers({origin}),nextUrl:new URL("https://example.test/api/cmr"),json:async()=>input});
  return {response,args,count,reads};
}
const success={data:{id:"doc",status:"Emitido",issued_at:"time",stops:[{},{}]},error:null};
const err=(message: string)=>({data:null,error:{code:"P0001",message}});
test("CMR POST sends the entire manual issuance to one RPC and returns existing response contract",async()=>{
 const {response,args,count}=await invoke([success]);
 assert.equal(count,1);assert.equal(response.status,201);assert.equal(response.body.cmrKey,"fictional-key");assert.equal(response.headers["Cache-Control"],"no-store");
 const p=args[0];assert.equal(p.p_tenant_id,"tenant");assert.equal(p.p_actor_id,"actor");assert.equal(p.p_document.status,"Emitido");assert.equal(p.p_parties.length,3); assert.equal(p.p_goods.length,1);assert.equal(p.p_stops.length,2);assert.equal(p.p_event.transportStops,2);
});
test("confirmed parent number collision is the only retry",async()=>{
 const r=await invoke([err("CMR_NUMBER_COLLISION"),success]);assert.equal(r.count,2);assert.equal(r.response.status,201);
 const e=await invoke(Array(10).fill(err("CMR_NUMBER_COLLISION")));assert.equal(e.count,10);assert.equal(e.response.status,500);
});
test("confirmed transaction rejection or stale scope never retries",async()=>{
 for(const [msg,status] of [["CMR_TRANSACTION_REJECTED",500],["CMR_SCOPE_CHANGED",409]] as const){const r=await invoke([err(msg)]);assert.equal(r.count,1);assert.equal(r.response.status,status);assert.equal(r.response.body.cmrKey,undefined)}
});
test("ambiguous response never retries, returns no key and shows uncertainty",async()=>{
 for(const result of [new Error("lost"),{data:null,error:null},{data:null,error:{code:"23505",message:"cmr_number"}},{...success,data:{...success.data,stops:[]}}]){
  const r=await invoke([result]);assert.equal(r.count,1);assert.equal(r.response.status,503);assert.equal(r.response.body.issuanceUncertain,true);assert.equal(r.response.body.cmrKey,undefined);
 }
});
test("unauthenticated or foreign origin cannot call mutation",async()=>{
 for(const [authenticated,origin] of [[false,"https://example.test"],[true,"https://other.test"]] as const){const r=await invoke([],complete,authenticated,origin);assert.equal(r.count,0);assert.ok([401,403].includes(r.response.status));assert.equal(r.reads.length,0)}
});
