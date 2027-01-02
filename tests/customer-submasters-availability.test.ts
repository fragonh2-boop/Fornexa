import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/dashboard/registros/[module]/[id]/CustomerSubmasters.tsx", import.meta.url), "utf8");
const start = source.indexOf("useEffect(() => {");
const end = source.indexOf("}, [id, simulation]);",start);
assert.ok(start >= 0 && end > start);
const body = source.slice(start + "useEffect(() => {".length,end).replace(/\bitem: any\b/g,"item").replace(/\bas Tariff\[\]/g,"");
const helperStart=source.indexOf("async function readCollection");
const helperEnd=helperStart<0 ? -1 : source.indexOf("export default function CustomerSubmasters",helperStart);
const helper=helperStart<0 ? "" : source.slice(helperStart,helperEnd)
  .replace("<T>","").replace("(request: () => Promise<Response>, map: (items: any[]) => T[]): Promise<T[] | null>","(request, map)")
  .replace("item: unknown","item").replace("persistedContact(item: any): boolean","persistedContact(item)").replace("mapTariffs(items: any[]): Tariff[]","mapTariffs(items)").replace("mapServices(items: any[]): Service[]","mapServices(items)").replace(/\bas Tariff\[\]/g,"").replace(/\bitem: any\b/g,"item").replace(/\bline: any\b/g,"line");
const invoke=new Function("fetch","id","simulation","setContacts","setTariffs","setServices","setMessage","setContactsAvailability","setTariffsAvailability","setServicesAvailability","tariffReadGeneration",helper+body);
const paths=["contacts","tariffs","services"] as const;
type Kind = typeof paths[number];
type Reply = { ok:boolean; body?:unknown; invalidJson?:boolean } | "reject";
const ok = (items:unknown[]): Exclude<Reply, "reject"> => ({ok:true,body:{items}});
const savedContact = (id="C1",name="Ficticio") => ({id,name,role:null,department:null,phone:null,email:null,language:null,is_primary:true});
const tariffRow=(id:string)=>({id,code:"FICT",name:"Tarifa ficticia",status:"DRAFT",version:1,valid_from:"2027-01-01",valid_to:null,currency:"EUR",service:null,lines:[]});
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function run(replies:Partial<Record<Kind, Reply|Promise<Reply>>>={},id="FICT C/01",simulation=false) {
  const calls:string[]=[];
  const data:Record<Kind,unknown[]>={contacts:[],tariffs:[],services:[]};
  const availability:Record<Kind,string>={contacts:"loading",tariffs:"loading",services:"loading"};
  const messages:string[]=[];
  const setters=(kind:Kind)=>(items:unknown[])=>{data[kind]=items;};
  const setStatus=(kind:Kind)=>(status:string)=>{availability[kind]=status;};
  async function fetch(url:string,options:unknown) {
    calls.push(url); assert.deepEqual(options,{cache:"no-store"});
    const match=paths.find(kind=>url.includes("/"+kind+"?"));
    assert.ok(match);
    const reply=await (replies[match]??ok([]));
    if(reply==="reject") throw Error("synthetic transport failure");
    return {ok:reply.ok,json:async()=>{if(reply.invalidJson) throw Error("synthetic JSON failure"); return reply.body;}};
  }
  const cleanup=invoke(fetch,id,simulation,setters("contacts"),setters("tariffs"),setters("services"),(s:string)=>messages.push(s),setStatus("contacts"),setStatus("tariffs"),setStatus("services"),{current:0});
  return {calls,data,availability,messages,cleanup};
}
test("submasters keep exact three query URLs and all successful mapped collections",async()=>{
  const r=run({contacts:ok([savedContact()]), tariffs:ok([tariffRow("T1")]), services:ok([{code:"S1",name:"Ficticio"}])});
  await settle();
  assert.deepEqual(r.calls,["/api/customers/contacts?customerCode=FICT%20C%2F01","/api/customers/tariffs?customerCode=FICT%20C%2F01","/api/customers/services?partyCode=FICT%20C%2F01&relationship=CONTRACTED"]);
  assert.deepEqual(r.data.contacts,[{id:"C1",name:"Ficticio",role:"",department:"",phone:"",email:"",language:"es",isPrimary:true}]);
  assert.deepEqual(r.data.tariffs,[tariffRow("T1")]); assert.deepEqual(r.data.services,[{code:"S1",name:"Ficticio"}]);
});
test("submasters true empty collections are available",async()=>{
  const r=run(); await settle(); assert.deepEqual(r.availability,{contacts:"available",tariffs:"available",services:"available"});
  assert.deepEqual(r.data,{contacts:[],tariffs:[],services:[]});
});
test("each non-OK response is independently unavailable while successful siblings remain available",async()=>{
  for(const kind of paths){
    const r=run({[kind]:{ok:false,body:{items:[{id:"not-authoritative"}]}}}); await settle();
    for(const k of paths) assert.equal(r.availability[k], k===kind?"unavailable":"available");
    assert.deepEqual(r.data[kind],[]);
  }
});
test("transport, parse and malformed items do not discard successful independent reads",async()=>{
  for(const reply of ["reject",{ok:true,invalidJson:true},{ok:true,body:null},{ok:true,body:{}},{ok:true,body:{items:{}}},{ok:true,body:{items:[null]}},{ok:true,body:{items:[{}]}},{ok:true,body:{items:[savedContact(),savedContact()]}}] as const){
    const r=run({contacts:reply,tariffs:ok([tariffRow("FICT")]),services:ok([{code:"FICT",name:"Ficticio"}])}); await settle();
    assert.deepEqual(r.availability,{contacts:"unavailable",tariffs:"available",services:"available"});
    assert.deepEqual(r.data.tariffs,[tariffRow("FICT")]);
  }
});
test("submasters settle independently without waiting for delayed sibling",async()=>{
  let finish!: (value:Reply)=>void;
  const r=run({contacts:new Promise<Reply>(resolve=>{finish=resolve;}),tariffs:ok([tariffRow("FICT")])});
  await settle(); assert.equal(r.availability.contacts,"loading"); assert.equal(r.availability.tariffs,"available"); assert.equal(r.availability.services,"available");
  finish(ok([])); await settle(); assert.equal(r.availability.contacts,"available");
});
test("unmounted customer ignores late reads and live/demo contexts have separate keyed state",async()=>{
  let finish!: (value:Reply)=>void;
  const r=run({contacts:new Promise<Reply>(resolve=>{finish=resolve;})});
  r.cleanup(); finish(ok([{name:"Other customer"}])); await settle();
  assert.deepEqual(r.data,{contacts:[],tariffs:[],services:[]});
  assert.deepEqual(r.availability,{contacts:"loading",tariffs:"loading",services:"loading"});
  assert.ok(source.includes("key={JSON.stringify([id, simulation])}"));
});
test("new customer and simulation never call APIs",async()=>{
  for(const r of [run({},"nuevo"),run({},"FICT",true)]){await settle(); assert.deepEqual(r.calls,[]);}
  assert.ok(source.includes("simulation ? DEMO_EDITOR_CONTACTS")); assert.ok(source.includes("simulation ? DEMO_EDITOR_TARIFFS"));
});
test("availability is visible per collection; replacement is guarded, General remains selectable",()=>{
  for(const status of ["contactsAvailability","tariffsAvailability","servicesAvailability"]){
    assert.ok(source.includes(status+' === "loading" ? <p role="status">'));
    assert.ok(source.includes(status+' === "unavailable" ? <p role="alert">'));
    assert.ok(source.includes(status+' === "available" && '));
  }
  assert.ok(source.includes('disabled={!contactsEditable} onClick={saveContacts}'));
  const save=source.slice(source.indexOf("async function saveContacts"),source.indexOf("async function createTariff"));
  assert.ok(save.indexOf('if (!contactsEditable || contactsSaveLock.current) return;')>=0);
  assert.ok(save.indexOf('if (!contactsEditable || contactsSaveLock.current) return;')<save.indexOf('fetch("/api/customers/contacts"'));
  const create=source.slice(source.indexOf("async function createTariff"),source.indexOf('if (id === "nuevo") return null;'));
  assert.ok(!create.includes('if (servicesAvailability !== "available") return;'));
  assert.ok(source.includes('La opción General sigue disponible'));
  assert.ok(source.includes('<option value="">General</option>'));
  assert.ok(source.includes('<button type="button" onClick={createTariff}>'));
  assert.ok(create.includes('const refreshed = await readCollection('));
  assert.ok(create.includes('setTariffsAvailability(refreshed === null ? "unavailable" : "available")'));
});

const saveStart=source.indexOf("async function saveContacts()");
const saveEnd=source.indexOf("async function createTariff()",saveStart);
const saveBody=source.slice(saveStart+"async function saveContacts() {".length,saveEnd).trimEnd().replace(/\}$/, "").replace(/\bitem: any\b/g,"item").replace(/\bindex: number\b/g,"index");
const saveInvoke=new Function("fetch","id","contacts","simulation","contactsEditable","contactsSaveLock","setContactsSaveState","setContacts","setMessage",helper+"return async function(){"+saveBody+"}");
const draft=[{id:"C1",name:"Ficticio",role:"",department:"",phone:"",email:"",language:"es",isPrimary:true}];
function runSave(reply:Reply|Promise<Reply>, submitted= draft, editable=true, simulation=false, status=200) {
  let data=structuredClone(submitted), state="idle", message="";
  const calls:unknown[][]=[];
  const lock={current:false};
  const go=saveInvoke(async(url:string,options:unknown)=>{
    calls.push([url,options]);
    const r=await reply;
    if(r==="reject") throw Error("synthetic transport failure");
    return {ok:r.ok,status,json:async()=>{if(r.invalidJson) throw Error("synthetic JSON failure");return r.body;}};
  },"FICT",submitted,simulation,editable,lock,(v:string)=>{state=v;},(v:typeof draft)=>{data=v;},(v:string)=>{message=v;});
  return {go,calls,lock,result:()=>({data,state,message})};
}
test("contact replacement confirms matching persisted identities and legitimate empty response, exact request unchanged",async()=>{
  for(const [submitted,items] of [[draft,[savedContact()]],[[],[]]] as const) {
    const r=runSave(ok([...items]),[...submitted]); await r.go();
    assert.equal(r.result().state,"idle"); assert.equal(r.lock.current,false);
    assert.match(r.result().message,/^Contactos guardados/);
    assert.equal(r.calls.length,1);
    assert.deepEqual(r.calls[0],["/api/customers/contacts",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({customerCode:"FICT",contacts:submitted})}]);
  }
});
test("prewrite explicit contact rejection retains draft and allows correction",async()=>{
  for(const [status,error] of [[400,"Cada contacto necesita un nombre válido."],[401,"No autorizado."],[403,"No tienes permisos para modificar contactos."],[404,"Cliente no encontrado."]] as const){
    const r=runSave({ok:false,body:{error}},draft,true,false,status);
    await r.go(); assert.deepEqual(r.result(),{data:draft,state:"idle",message:error}); assert.equal(r.lock.current,false);
  }
});
test("malformed success cannot replace draft or permit another PUT before re-read",async()=>{
  for(const reply of [ok([]),ok([savedContact("OTHER")]),ok([savedContact("C1","Otro")]),ok([{id:"C1",name:"Ficticio"}]),ok([savedContact(),savedContact()]),{ok:true,body:{}},{ok:true,body:null},{ok:true,invalidJson:true}] as const) {
    const r=runSave(reply); await r.go(); assert.deepEqual(r.result().data,draft); assert.equal(r.result().state,"uncertain");
    assert.match(r.result().message,/recarga la ficha y comprueba/i); assert.equal(r.lock.current,true);
    await r.go(); assert.equal(r.calls.length,1);
  }
});
test("network or partial-write failure remains unconfirmed and no automatic retry",async()=>{
  for(const reply of ["reject",{ok:false,body:{error:"Error interno"}}] as const) {
    const r=runSave(reply,draft,true,false,500); await r.go();
    assert.deepEqual(r.result().data,draft); assert.equal(r.result().state,"uncertain"); assert.equal(r.lock.current,true);
    await r.go(); assert.equal(r.calls.length,1);
  }
});
test("synchronous in-flight guard, unavailable read and simulation never duplicate replacement",async()=>{
  let finish!:(value:Reply)=>void;
  const r=runSave(new Promise<Reply>(resolve=>{finish=resolve;}));
  const pending=r.go(); const repeated=r.go(); const inFlightCalls=r.calls.length, inFlightState=r.result().state;
  finish(ok([savedContact()])); await Promise.all([pending,repeated]); assert.equal(inFlightCalls,1); assert.equal(inFlightState,"saving"); assert.equal(r.result().state,"idle");
  for(const blocked of [runSave(ok([]),draft,false),runSave(ok([]),draft,true,true)]) {await blocked.go();assert.equal(blocked.calls.length,0);}
});

test("unexpected 4xx status/message or contradictory error shape keeps replacement unconfirmed",async()=>{
  for(const [status,body] of [
    [400,{error:"Unexpected gateway error"}],
    [401,{error:"Cliente no encontrado."}],
    [403,{error:"No autorizado."}],
    [404,{error:"Cliente no encontrado.",items:[]}],
    [400,{error:"Cada contacto necesita un nombre válido.",ok:true}],
    [409,{error:"Cada contacto necesita un nombre válido."}],
  ] as const){
    const r=runSave({ok:false,body},draft,true,false,status); await r.go();
    assert.deepEqual(r.result().data,draft); assert.equal(r.result().state,"uncertain"); assert.equal(r.lock.current,true);
    await r.go(); assert.equal(r.calls.length,1);
  }
});
test("non-200 successes and contradictory success envelopes cannot confirm replacement",async()=>{
  for(const [status,body] of [
    [201,{items:[savedContact()]}],[202,{items:[savedContact()]}],[204,{items:[savedContact()]}],
    [200,{items:[savedContact()],error:"Unexpected"}],[200,{items:[savedContact()],error:null}],
    [200,{items:[savedContact()],ok:false}],
  ] as const){
    const r=runSave({ok:true,body},draft,true,false,status); await r.go();
    assert.deepEqual(r.result().data,draft); assert.equal(r.result().state,"uncertain"); assert.equal(r.lock.current,true);
    await r.go(); assert.equal(r.calls.length,1);
  }
});

test("malformed tariff headers or service options are independently unavailable",async()=>{
  const validRow={...tariffRow("T1"),service:{code:"S1",name:"Ficticio"},lines:[{pricing_unit:"SHIPMENT",unit_price:10}]};
  const valid=run({tariffs:ok([validRow]),services:ok([{code:"S1",name:"Ficticio"}])});await settle();
  assert.equal(valid.availability.tariffs,"available");assert.deepEqual(valid.data.tariffs,[validRow]);
  for(const rows of [[{}],[{...tariffRow("T1"),status:"UNKNOWN"}],[{...tariffRow("T1"),version:null}],[{...tariffRow("T1"),service:{name:{}}}],[{...tariffRow("T1"),lines:[{pricing_unit:"SHIPMENT",unit_price:{}}]}],[{...tariffRow("T1"),lines:undefined}],[tariffRow("T1"),tariffRow("T1")]]){
    const r=run({tariffs:ok(rows),services:ok([{code:"S1",name:"Ficticio"}])});await settle();
    assert.equal(r.availability.tariffs,"unavailable");assert.equal(r.availability.services,"available");assert.deepEqual(r.data.tariffs,[]);
  }
  for(const rows of [[{}],[{code:"",name:"Ficticio"}],[{code:"S1",name:null}],[{code:"S1",name:"A"},{code:"S1",name:"B"}]]){
    const r=run({services:ok(rows),tariffs:ok([tariffRow("T1")])});await settle();
    assert.equal(r.availability.services,"unavailable");assert.equal(r.availability.tariffs,"available");assert.deepEqual(r.data.services,[]);
  }
});
const createStart=source.indexOf("async function createTariff()");
const createEnd=source.indexOf('if (id === "nuevo") return null;',createStart);
const createBody=source.slice(createStart+"async function createTariff() {".length,createEnd).trimEnd().replace(/\}$/, "").replace(/\bas Tariff\[\]/g,"");
const createInvoke=new Function("fetch","id","simulation","tariffForm","setMessage","setTariffs","setTariffsAvailability","setTariffForm","tariffReadGeneration",helper+"return async function(){"+createBody+"}");
function race(initial:Promise<Reply>,refreshes:Promise<Reply>[]) {
  const generation={current:0};
  const calls:unknown[][]=[];
  let tariffs:unknown[]=[],availability="loading",message="";
  let getCount=0;
  async function fetch(url:string,options:any) {
    calls.push([url,options]);
    if(options?.method==="POST") return {ok:true,json:async()=>({item:{code:"FICT",version:1,status:"DRAFT"}})};
    const reply= url.includes("/tariffs?") ? await (getCount++===0 ? initial : refreshes[getCount-2]!) : ok([]);
    if(reply==="reject") throw Error("synthetic transport failure");
    return {ok:reply.ok,json:async()=>{if(reply.invalidJson) throw Error("synthetic JSON failure");return reply.body;}};
  }
  const setRows=(items:unknown[])=>{tariffs=items;};
  const setAvailability=(s:string)=>{availability=s;};
  const id="FICT";
  const tariffForm={code:"FICT",name:"Tarifa ficticia",serviceCode:"",validFrom:"2027-01-01",validTo:"",pricingUnit:"SHIPMENT",unitPrice:"10",currency:"EUR",activate:false};
  invoke(fetch,id,false,()=>{},setRows,()=>{},()=>{},()=>{},setAvailability,()=>{},generation);
  const create=createInvoke(fetch,id,false,tariffForm,(s:string)=>{message=s;},setRows,setAvailability,()=>{},generation);
  return {create,calls,tariffForm,result:()=>({tariffs,availability,message})};
}
test("later post-create tariff refresh cannot be overwritten by delayed initial GET",async()=>{
  for(const oldReply of [ok([tariffRow("OLD")]),{ok:false,body:{error:"unavailable"}}] as const) {
    let finishInitial!:(r:Reply)=>void;
    const r=race(new Promise<Reply>(resolve=>{finishInitial=resolve;}),[Promise.resolve(ok([tariffRow("NEW")]))]);
    await r.create(); assert.deepEqual(r.result().tariffs,[tariffRow("NEW")]);assert.equal(r.result().availability,"available");
    finishInitial(oldReply);await settle();
    assert.deepEqual(r.result().tariffs,[tariffRow("NEW")]);assert.equal(r.result().availability,"available");
    assert.deepEqual(r.calls.filter(([,opt])=>(opt as {method?:string})?.method==="POST"),[["/api/customers/tariffs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({customerCode:"FICT",...r.tariffForm})}]]);
  }
});
test("latest tariff refresh wins, including unavailable state, over previous GET",async()=>{
  let finishOlder!:(r:Reply)=>void;
  const r=race(Promise.resolve(ok([])),[new Promise<Reply>(resolve=>{finishOlder=resolve;}),Promise.resolve({ok:false,body:{error:"unavailable"}})]);
  await settle();
  const older=r.create();await settle();
  await r.create();assert.equal(r.result().availability,"unavailable");
  finishOlder(ok([tariffRow("STALE")]));await older;
  assert.equal(r.result().availability,"unavailable");assert.deepEqual(r.result().tariffs,[]);
});
