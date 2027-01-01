import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyCmrIssueResponse, CMR_UNCERTAIN_MESSAGE } from "../lib/cmr-issue-response.ts";

const ui = readFileSync(new URL("../app/dashboard/epod-cmr/nuevo/NewCmrWorkspace.tsx", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/cmr/route.ts", import.meta.url), "utf8");
const issuedBody = {
  id: "synthetic-id", cmrNumber: "CMR-FICT", cmrKey: "fictitious", status: "Emitido",
  issuedAt: "2026-01-01", detailUrl: "/detail", qrUrl: "/qr", qrPayload: "https://example.test/qr",
};
const knownPairs: ReadonlyArray<readonly [number, string]> = [
  [
    401,
    "No autorizado."
  ],
  [
    403,
    "Origen no autorizado."
  ],
  [
    400,
    "El cuerpo debe ser JSON válido."
  ],
  [
    422,
    "El CMR está incompleto."
  ],
  [
    422,
    "Selecciona clientes activos del maestro de este tenant."
  ],
  [
    404,
    "La Expedición indicada no existe en este tenant."
  ],
  [
    404,
    "El Viaje indicado no existe en este tenant."
  ],
  [
    409,
    "No se puede emitir un CMR sobre un Viaje finalizado/cancelado."
  ],
  [
    422,
    "Un CMR asociado a Viaje necesita al menos una Expedición operativa."
  ],
  [
    409,
    "Alguna Expedición del CMR no pertenece al Viaje indicado."
  ],
  [
    409,
    "El Viaje no tiene todas las paradas operativas necesarias para las Expediciones de este CMR."
  ],
  [
    409,
    "Cada Expedición del CMR debe tener exactamente una recogida y una entrega operativas."
  ],
  [
    409,
    "Los datos operativos o permisos han cambiado. Revisa la información antes de emitir."
  ]
];

test("only explicit issuance rejections are safe to retry; route messages remain covered", () => {
  const pairs = [...route.matchAll(/NextResponse\.json\(\{ error: "([^"]+)"[^}\n]*\}, \{ status: (400|401|403|404|409|422) \}\)/g)];
  assert.ok(pairs.length >= 12);
  for (const pair of pairs) assert.equal(classifyCmrIssueResponse(Number(pair[2]), { error: pair[1] }).kind, "rejected");
  for (const [status, error] of knownPairs) {
    assert.equal(classifyCmrIssueResponse(status, {error}).kind, "rejected");
    assert.equal(classifyCmrIssueResponse(status, {error: error + "."}).kind, "uncertain");
    assert.equal(classifyCmrIssueResponse(status === 409 ? 422 : 409, {error}).kind, "uncertain");
    assert.equal(classifyCmrIssueResponse(status, {error, issuanceUncertain: true}).kind, "uncertain");
  }
  for (const status of [400, 401, 403, 404, 409, 422, 500, 503]) {
    assert.equal(classifyCmrIssueResponse(status, {error: "Unrecognized response"}).kind, "uncertain");
  }
});

test("successful issuance requires a complete definitive response", () => {
  assert.equal(classifyCmrIssueResponse(201, issuedBody).kind, "issued");
  for (const value of [null, [], {}, {...issuedBody, id: ""}, {...issuedBody, status: "Borrador"}, {...issuedBody, expeditionIds: [null]}, {...issuedBody, issuanceUncertain: true}]) {
    assert.equal(classifyCmrIssueResponse(201, value).kind, "uncertain");
  }
  assert.equal(classifyCmrIssueResponse(200, issuedBody).kind, "uncertain");
});

type Options = {status?: number; body?: unknown; network?: boolean; invalidJson?: boolean; wait?: Promise<void>; cache?: boolean; simulation?: boolean; missing?: string[]; confirm?: boolean};
type Harness = {emit: () => Promise<void>; calls: unknown[]; state: {review?: boolean; issued?: typeof issuedBody}; notices: string[]; issuingRef: {current:boolean}; reviewRequiredRef:{current:boolean}; issuedRef:{current:boolean}};
function buildHarness(options: Options): Harness {
  const start = ui.indexOf(" function requireIssuanceReview()");
  const end = ui.indexOf(" async function shareQr()", start);
  assert.ok(start >= 0 && end > start);
  const emit = ui.slice(start,end).replace("let outcome: CmrIssueOutcome;", "let outcome;");
  const make = new Function("options", "classifyCmrIssueResponse", `
    const issuingRef={current:false}, reviewRequiredRef={current:false}, issuedRef={current:false};
    const calls=[],notices=[],state={};
    // Deliberately keep render state stale; the synchronous refs must prevent new requests.
    const issuing=false,issued=false, missing=options.missing||[],simulation=!!options.simulation;
    const window={confirm:()=>options.confirm!==false},setIssuing=v=>{state.issuing=v},setNotice=v=>notices.push(v),setReviewRequired=v=>{state.review=v},setIssued=v=>{state.issued=v};
    const form={carga:"FICT-A",entrega:"FICT-B"},expeditionInput="E",stopDetails=[{sequence:1},{sequence:2}],sourceLines=[];
    const parseExpeditionRefs=()=>["E"],goodsLinesFromPartidas=()=>[],localStorage={getItem:()=>null,setItem:()=>{}};
    const tryCacheIssuedCmr=()=>options.cache!==false;
    const fetch=async (url,params)=>{calls.push({url,params});if(options.wait)await options.wait;if(options.network)throw Error("network");return {status:options.status,json:async()=>{if(options.invalidJson)throw Error("bad json");return options.body}}};
    ${emit}
    return {emit,calls,state,notices,issuingRef,reviewRequiredRef,issuedRef};
  `);
  return make(options,classifyCmrIssueResponse) as Harness;
}

test("ambiguous response locks this workspace; reading the list never unlocks it", async () => {
  const uncertain: Options[] = [
    {status:503,body:{error:"x",issuanceUncertain:true}},
    {status:500,body:{error:"x"}},
    {network:true}, {status:201,invalidJson:true},
    {status:201,body:{status:"Emitido",id:"x"}},
    {status:408,body:{error:"x"}},
    {status:422,body:{error:"El CMR está incompleto.",issuanceUncertain:true}},
    ...[400,401,403,404,409,422].map(status=>({status,body:{error:"validation rejected"}})),
  ];
  for (const options of uncertain) {
    const h=buildHarness(options);
    await h.emit(); await h.emit();
    assert.equal(h.calls.length,1); assert.equal(h.reviewRequiredRef.current,true);
    assert.equal(h.state.review,true); assert.equal(h.issuingRef.current,false); assert.equal(h.state.issued,undefined);
  }
  assert.doesNotMatch(ui,/confirmIssuanceReview|He revisado el listado|reviewRequiredRef\.current\s*=\s*false/);
  assert.match(ui,/reviewRequired&&<div role="alert"/);
  assert.match(ui,/target="_blank" rel="noopener noreferrer">Abrir listado de documentos/);
  assert.match(CMR_UNCERTAIN_MESSAGE,/no confirma su inexistencia/);
});

test("explicit rejections permit a fresh intentional submission; success stays locked", async () => {
  for (const [status,error] of knownPairs) {
    const h = buildHarness({status,body:{error}});
    await h.emit(); await h.emit();
    assert.equal(h.calls.length,2); assert.equal(h.reviewRequiredRef.current,false); assert.equal(h.issuedRef.current,false);
  }
  for (const cache of [true,false]) {
    const h=buildHarness({status:201,body:issuedBody,cache});
    await h.emit(); await h.emit();
    assert.equal(h.calls.length,1); assert.equal(h.issuedRef.current,true); assert.equal(h.state.issued?.cmrNumber,"CMR-FICT");
    if (!cache) assert.ok(h.notices.some(n=>n.includes("el documento está emitido")));
  }
  for (const options of [{simulation:true},{missing:["carga"]},{confirm:false}]) {
    const h=buildHarness(options); await h.emit(); assert.equal(h.calls.length,0);
  }
});

test("in-flight and successful submissions cannot be repeated before a render", async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {release=resolve});
  const h=buildHarness({status:201,body:issuedBody,wait});
  const pending=h.emit(); const second=h.emit();
  assert.equal(h.calls.length,1);
  release(); await Promise.all([pending,second]); await h.emit();
  assert.equal(h.calls.length,1); assert.equal(h.issuedRef.current,true);
});
