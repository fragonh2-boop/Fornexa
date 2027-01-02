import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/dashboard/epod-cmr/[cmr]/CmrDocumentWorkspace.tsx", import.meta.url), "utf8");
// Run exact extracted polling and print callbacks with only known type annotations removed.
// This is a synthetic state/timer harness, not a React rendering or browser test.
const start = source.indexOf(" useEffect(()=>{\n  if(demoData)return;");
const tail = source.slice(start);
const end = tail.search(/^ },\[cmr,sharedKey,demoData(?:,cancelPendingPrint)?\]\);/m);
assert.ok(start >= 0 && end > 0);
const body = tail.slice(" useEffect(()=>{".length,end).replace("const headers:Record<string,string>","const headers").replace("let resolvedKey:string|undefined","let resolvedKey").replaceAll(" as Record<string,unknown>","");
const poll = new Function("demoData","cmr","sharedKey","localStorage","resolveCmrBrowserAccessKey","setAccessKey","fetch","setDoc","setReady","setIsLive","setReadFailure","setQrStatus","setQrAttempt","cancelPendingPrint","readCmrPartyAddress","readGoodsLines","text","readAttachments","readCarriers","objectSummary","signatureStatus","window",body);
const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
type QrStatus = {src: string; state: string};
type FakeRequest = { args: [string, { headers: Record<string,string> }]; resolve: (value: unknown) => void };
function harness() {
 let key="KEY-A", tick: (()=>void)|undefined, canceled=0;
 const calls: FakeRequest[]=[];
 const state: {doc: {remitente?:string}|null;ready:boolean;live:boolean;qrStatus:QrStatus|null;attempt:number;key:string;failure:string|null}={doc:null,ready:false,live:false,qrStatus:null,attempt:0,key:"",failure:null};
 const close=poll(null,"FICT-CMR","",{},()=>key,(k:string)=>state.key=k,(...args: FakeRequest["args"])=>new Promise<unknown>(resolve=>calls.push({args,resolve})),(d:typeof state.doc)=>state.doc=d,(v:boolean)=>state.ready=v,(v:boolean)=>state.live=v,(v:string)=>state.failure=v,(v:QrStatus|null)=>state.qrStatus=v,(fn:(previous:number)=>number)=>state.attempt=fn(state.attempt),()=>canceled++,()=>"",()=>[],(v:unknown)=>String(v??""),()=>[],()=>[],()=>"",()=>"",{setInterval:(fn:()=>void)=>{tick=fn;return 1},clearInterval:()=>{}});
 return {calls,state,get canceled(){return canceled},tick(){tick?.()},setKey(v:string){key=v},close};
}
const response=(sender:string)=>({ok:true,json:async()=>({document:{cmr_number:"FICT-CMR",sender,issued_at:"2020-01-01"}})});

test("context key is exact, distinguishes both route and capability, not a string-concatenation collision",()=>{
 const match=source.match(/<CmrDocumentContext key=\{([^}]+)\}/);
 assert.ok(match);
 const key=new Function("cmr","sharedKey","demoData","return "+match[1]);
 assert.notEqual(key("FICT-A","KEY",null),key("FICT-B","KEY",null));
 assert.notEqual(key("FICT-A","KEY",null),key("FICT-A","KEY2",null));
 assert.notEqual(key("A","BC",null),key("AB","C",null));
 assert.notEqual(key("FICT-A","KEY",null),key("FICT-A","KEY",{}));
 assert.equal(key("FICT-A","KEY",null),key("FICT-A","KEY",null));
 assert.ok(source.includes("demoData={demoData} claimAutoPrint={claimAutoPrint}"));
});

test("cached capability change clears old document and QR before a new GET returns; same key preserves display",async()=>{
 const h=harness();
 h.calls[0].resolve(response("FICT-OLD"));
 await flush();
 assert.equal(h.state.doc?.remitente,"FICT-OLD"); assert.equal(h.state.live,true);
 h.state.qrStatus={src:"FICT-QR-A",state:"ready"};
 h.tick();
 assert.equal(h.state.doc?.remitente,"FICT-OLD"); assert.equal(h.state.attempt,0);
 h.calls[1].resolve(response("FICT-SAME"));
 await flush();
 h.setKey("KEY-B"); h.tick();
 assert.equal(h.calls[2].args[1].headers["x-fornexa-key"],"KEY-B");
 assert.deepEqual({doc:h.state.doc,live:h.state.live,ready:h.state.ready,qrStatus:h.state.qrStatus,attempt:h.state.attempt,canceled:h.canceled},{doc:null,live:false,ready:false,qrStatus:null,attempt:1,canceled:1});
 h.calls[2].resolve(response("FICT-NEW")); await flush();
 assert.equal(h.state.doc?.remitente,"FICT-NEW");assert.equal(h.state.live,true);
 h.setKey("KEY-A");h.tick();assert.equal(h.state.attempt,2);assert.equal(h.state.doc,null);
 h.close();h.calls[3].resolve(response("FICT-LATE"));await flush();assert.equal(h.state.doc,null);
});

test("denial cancels pending print without altering generic failure semantics",async()=>{
 const h=harness();h.calls[0].resolve({ok:false,status:401});await flush();
 assert.deepEqual({doc:h.state.doc,failure:h.state.failure,canceled:h.canceled},{doc:null,failure:"access-unconfirmed",canceled:1});
 h.close();
});

function autoHarness(didPrint={current:false}){
 const line=source.split("\n").find(x=>x.startsWith(" useEffect(()=>{if(ready&&doc"));
 assert.ok(line);
 const fn=line.slice(" useEffect(()=>{".length,line.indexOf("},[ready"));
 const pendingPrint:{current:{id:number}|null}={current:null};const callbacks:Array<()=>void>=[],clears:number[]=[];let prints=0;
 const win={setTimeout(cb:()=>void,ms:number){assert.equal(ms,50);callbacks.push(cb);return callbacks.length},clearTimeout(id:number){clears.push(id)}};
 const exec=new Function("ready","doc","isLive","qrState","searchParams","didPrint","window","exportPdf","pendingPrint","claimAutoPrint",fn);
 const claimLine=source.split("\n").find(x=>x.startsWith(" const claimAutoPrint="));
 const claimBody=claimLine?.slice(claimLine.indexOf("()=>{")+5,claimLine.lastIndexOf("},[]"));
 const claim=claimBody?new Function("didPrint",claimBody):()=>false;
 const cancelLine=source.split("\n").find(x=>x.startsWith(" const cancelPendingPrint="));
 const cancelBody=cancelLine?.slice(cancelLine.indexOf("()=>{")+5,cancelLine.lastIndexOf("},[]"));
 const cancel=cancelBody?new Function("pendingPrint","window",cancelBody):()=>{};
 const cancelTimer=()=>cancel(pendingPrint,win);
 const layout=source.split("\n").find(x=>x.startsWith(" useLayoutEffect(()=>()=>cancelPendingPrint()"));
 const layoutSetup=layout?new Function("cancelPendingPrint","return "+layout.slice(" useLayoutEffect(".length,layout.indexOf(",[cancelPendingPrint]"))):()=>()=>()=>{};
 const cleanup=layoutSetup(cancelTimer)();
 return {callbacks,clears,get prints(){return prints},schedule({ready=true,doc={} as unknown,live=true,qr="ready",flag="1"}={}){exec(ready,doc,live,qr,{get:()=>flag},didPrint,win,()=>prints++,pendingPrint,()=>claim(didPrint))},unmount(){cleanup()},didPrint};
}

test("automatic printing keeps at-most-once intent across child contexts; canceled callback cannot print stale DOM even if invoked",()=>{
 const outer={current:false},h=autoHarness(outer);
 h.schedule();assert.equal(h.didPrint.current,true);assert.equal(h.callbacks.length,1);
 h.unmount();h.callbacks[0]();
 assert.equal(h.prints,0);assert.deepEqual(h.clears,[1]);
 const child=autoHarness(outer);child.schedule();assert.equal(child.callbacks.length,0);
 assert.ok(source.includes("useLayoutEffect(()=>()=>cancelPendingPrint(),[cancelPendingPrint])"));
});

test("uncancelled auto print remains one-shot and no additional trigger is introduced",()=>{
 const h=autoHarness();h.schedule();h.callbacks[0]();assert.equal(h.prints,1);
 h.schedule();assert.equal(h.callbacks.length,1);
});

test("an older QR resource cannot become ready for the same key after a capability round trip",()=>{
 const srcStart=source.indexOf(" const retryQuery=");
 const srcEnd=source.indexOf(" const printDocument=",srcStart);
 assert.ok(srcStart>=0&&srcEnd>srcStart);
 const get=new Function("isLive","accessKey","qrAttempt","cmr","demoData","qrStatus",source.slice(srcStart,srcEnd)+"\nreturn {qrSrc,qrState};");
 const old=get(true,"KEY-A",0,"FICT-CMR",null,null);
 const current=get(true,"KEY-A",2,"FICT-CMR",null,{src:old.qrSrc,state:"ready"});
 assert.notEqual(old.qrSrc,current.qrSrc);
 assert.equal(current.qrState,"loading");
});

test("auto print still requires explicit print=1, confirmed document, live mode and ready QR",()=>{
 for(const bad of [{flag:"0"},{ready:false},{doc:null},{live:false},{qr:"loading"},{qr:"error"}]){
  const h=autoHarness();h.schedule(bad);assert.equal(h.callbacks.length,0);assert.equal(h.didPrint.current,false);
 }
});
