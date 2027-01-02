import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source=readFileSync(new URL("../app/dashboard/epod-cmr/nuevo/NewCmrWorkspace.tsx",import.meta.url),"utf8");
const start=source.indexOf(" async function openAudit()");
const end=source.indexOf(" return <main",start);
assert.ok(start>=0&&end>start);
const handler=source.slice(start,end).replace("(event:unknown)","(event)").replaceAll(" as AuditEvent","");
const run=new Function("simulation","issued","fetch","setAudit","setNotice","auditReadRef","setAuditLoading","setAuditError",handler+"\nreturn openAudit();");
type DocumentRef={id:string;cmrNumber:string;cmrKey:string};
type Reply={ok:boolean;json:()=>Promise<unknown>};
function pending<T>() {
  let resolve!: (value:T)=>void, reject!: (reason:unknown)=>void;
  const promise=new Promise<T>((res,rej)=>{resolve=res;reject=rej});
  return {promise,resolve,reject};
}
function harness(simulation=false,issued:DocumentRef|null={id:"FICT-ID",cmrNumber:"FICT-CMR",cmrKey:"FICT-KEY"}){
 const state:{audit:unknown;loading:boolean;error:boolean;notice:string}={audit:null,loading:false,error:false,notice:"CMR emitido; aviso local previo"};
 const calls:Array<ReturnType<typeof pending<Reply>> & {url:string;options:unknown}>=[], auditReadRef={current:0};
 return {state,calls,open(){return run(simulation,issued,(url:string,options:unknown)=>{const p=pending<Reply>();calls.push({...p,url,options});return p.promise},(audit:unknown)=>state.audit=audit,(notice:string)=>state.notice=notice,auditReadRef,(loading:boolean)=>state.loading=loading,(error:boolean)=>state.error=error) as Promise<void>}};
}
const reply=(body:unknown,ok=true):Reply=>({ok,json:async()=>body});
const document={id:"FICT-ID",cmr_number:"FICT-CMR"};
const auditReply=(events:unknown,ok=true)=>reply({document,events},ok);

test("CMR audit only reports an empty history when the successful response contains an empty events array",async()=>{
 const h=harness();const reading=h.open();assert.equal(h.state.loading,true);
 h.calls[0].resolve(auditReply([]));await reading;
 assert.deepEqual(h.state.audit,[]);assert.equal(h.state.loading,false);assert.equal(h.state.error,false);
 assert.equal(h.state.notice,"CMR emitido; aviso local previo");
 assert.deepEqual([h.calls[0].url,h.calls[0].options],["/api/cmr/FICT-CMR",{headers:{"x-fornexa-key":"FICT-KEY"}}]);
});

test("CMR audit rejects missing, malformed or unreadable event data; confirmed empty is never fabricated",async()=>{
 for(const body of [null, {}, {document}, ...[null,{},[null],[{}],[{event_type:5,occurred_at:"2027-01-02T00:00:00Z"}],[{event_type:"work_finished",occurred_at:"invalid"}]].map(events=>({document,events}))]){
  const h=harness();const reading=h.open();h.calls[0].resolve(reply(body));await reading;
  assert.equal(h.state.audit,null);assert.equal(h.state.error,true);assert.equal(h.state.loading,false);
  assert.equal(h.state.notice,"CMR emitido; aviso local previo");
 }
});

test("CMR audit accepts canonical signatures without event id and keeps readable rows",async()=>{
 const h=harness();const events=[{id:"FICT-EVENT",event_type:"work_finished",occurred_at:"2027-01-02T00:00:00Z"},{event_type:"signature_added",occurred_at:"2027-01-02T00:01:00Z",payload:{role:"carrier",canonical:true}}];
 const reading=h.open();h.calls[0].resolve(auditReply(events));await reading;
 assert.deepEqual(h.state.audit,events);assert.equal(h.state.error,false);
});

test("CMR audit request failure and malformed JSON clear old audit and preserve issuance notice",async()=>{
 for(const kind of ["403","network","json"]){
  const h=harness();let reading=h.open();h.calls[0].resolve(auditReply([]));await reading;
  reading=h.open();assert.equal(h.state.audit,null);
  if(kind==="network")h.calls[1].reject(new Error("FICT"));
  else if(kind==="json")h.calls[1].resolve({ok:true,json:async()=>{throw new Error("FICT")}});
  else h.calls[1].resolve(auditReply([],false));
  await reading;assert.equal(h.state.audit,null);assert.equal(h.state.error,true);assert.equal(h.state.loading,false);
  assert.equal(h.state.notice,"CMR emitido; aviso local previo");
  reading=h.open();assert.equal(h.state.error,false);h.calls[2].resolve(auditReply([]));await reading;
  assert.deepEqual(h.state.audit,[]);assert.equal(h.state.error,false);
 }
});

test("CMR audit out-of-order responses cannot override the latest read or finish its loading state",async()=>{
 const h=harness(),older=h.open(),latest=h.open();
 h.calls[0].resolve(auditReply([]));await older;
 assert.equal(h.state.audit,null);assert.equal(h.state.loading,true);
 h.calls[1].resolve(reply({},false));await latest;
 assert.equal(h.state.audit,null);assert.equal(h.state.error,true);assert.equal(h.state.loading,false);
 const olderFailure=h.open(),newest=h.open();h.calls[3].resolve(auditReply([]));await newest;
 h.calls[2].reject(new Error("FICT"));await olderFailure;
 assert.deepEqual(h.state.audit,[]);assert.equal(h.state.error,false);
});

test("CMR audit remains inert in demo or without an issued document",async()=>{
 for(const h of [harness(true),harness(false,null)]){await h.open();assert.equal(h.calls.length,0);assert.equal(h.state.loading,false);assert.equal(h.state.audit,null)}
});

test("missing events collection and explicitly empty events collection are not interchangeable",async()=>{
 const absent=harness(),empty=harness();
 const a=absent.open(),b=empty.open();
 absent.calls[0].resolve(reply({document}));empty.calls[0].resolve(auditReply([]));await Promise.all([a,b]);
 assert.notDeepEqual(absent.state.audit,empty.state.audit);
 assert.equal(absent.state.error,true);assert.equal(empty.state.error,false);
});
test("audit loading and failure do not replace the issuance notice or display an empty-history modal",()=>{
 assert.ok(source.includes('auditLoading&&<div role="status"'));
 assert.ok(source.includes('auditError&&<div role="alert"'));
 assert.ok(source.includes('notice&&<div className={styles.notice}>{notice}</div>'));
 assert.ok(source.includes('{audit&&<div className={styles.modalBackdrop}'));
 assert.ok(source.includes('audit.length?audit.map((event,index)'));
 assert.ok(source.includes('typeof event.id==="string"&&event.id?event.id:'));
});

test("CMR audit never displays events from missing or mismatched document identity",async()=>{
 const events=[{event_type:"signature_added",occurred_at:"2027-01-02T00:00:00Z"}];
 for(const invalid of [undefined,null,{}, {id:"OTHER",cmr_number:"FICT-CMR"}, {id:"FICT-ID",cmr_number:"OTHER"}, {id:"FICT-ID"}]){
  const h=harness();const reading=h.open();h.calls[0].resolve(reply({document:invalid,events}));await reading;
  assert.equal(h.state.audit,null);assert.equal(h.state.error,true);
 }
 const h=harness(false,{id:"FICT-ID",cmrNumber:"fict-cmr",cmrKey:"FICT-KEY"});const reading=h.open();h.calls[0].resolve(auditReply(events));await reading;
 assert.deepEqual(h.state.audit,events);
});

test("issued document remains immutable in this mounted workspace; simulation cannot issue",()=>{
 const setters=[...source.matchAll(/\bsetIssued\(/g)];assert.equal(setters.length,1);
 const issuance=source.slice(source.indexOf(" async function emit()"),source.indexOf(" async function shareQr()"));
 assert.ok(issuance.includes("if(missing.length||issuing||issued||issuingRef.current||reviewRequiredRef.current||issuedRef.current)return;"));
 assert.ok(issuance.indexOf("if(simulation)")<issuance.indexOf("issuedRef.current=true;"));
 assert.ok(issuance.indexOf("issuedRef.current=true;")<issuance.indexOf("setIssued(result);"));
 assert.ok(source.includes("const completeness=Math.round(((10-missing.length)/10)*100),locked=Boolean(issued);"));
});
