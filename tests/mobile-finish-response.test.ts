import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyFinishReply } from "../mobile-driver/finish-response.ts";

const cmrUi = readFileSync(new URL("../mobile-driver/App.tsx", import.meta.url), "utf8");
const tripUi = readFileSync(new URL("../mobile-driver/TripApp.tsx", import.meta.url), "utf8");
const timestamp = "2027-01-02T00:00:00.000Z";
const previous = "2026-12-31T12:00:00.000Z";
const tripClosed = { ok: true, trip: "TRIP-FICT", completedAt: timestamp, accessRevoked: true };
const tripAlready = { ok: true, trip: "TRIP-FICT", alreadyCompleted: true };
const cmrClosed = { ok: true, status: "Cerrado", finishedAt: timestamp };
const cmrAlready = { ok: true, alreadyFinished: true };
type Scenario = { status: number; body: unknown; network?: boolean; invalidJson?: boolean; changedTrip?: boolean };

function buildHarness(surface: "trip" | "cmr", options: Scenario) {
  const ui = surface === "trip" ? tripUi : cmrUi;
  const start = ui.indexOf(surface === "trip" ? "  async function finishTrip()" : "  async function finishWork()");
  const end = ui.indexOf(surface === "trip" ? "  if (selectedStop && stopAction)" : "  function startNewWork()", start);
  assert.ok(start >= 0 && end > start);
  const make = new Function("options", "classifyFinishReply", "previous", `
    const API_URL="https://example.test", token="fictitious-token", key="fictitious-key";
    const trip={trip:{id:"trip-fict",code:"TRIP-FICT",status:"IN_PROGRESS",actual_end:previous}};
    const state={trip,loading:false,reads:0}, calls=[], notices=[];
    const setLoading=v=>{state.loading=v};
    const setTrip=fn=>{state.trip=fn(state.trip)};
    const loadTransport=async()=>{state.reads++};
    const Alert={alert:(title,message)=>notices.push({title,message})};
    const messageFor=(error,fallback)=>error instanceof Error ? error.message : fallback;
    const fetch=async (url,params)=> {
      calls.push({url,params});
      if(options.changedTrip) state.trip={trip:{id:"other-fict",code:"OTHER",status:"IN_PROGRESS"}};
      if(options.network) throw Error("offline");
      return {ok:options.status>=200&&options.status<300,status:options.status,json:async()=>{if(options.invalidJson)throw Error("bad json");return options.body}};
    };
    ${ui.slice(start,end)}
    return {finish:${surface === "trip" ? "finishTrip" : "finishWork"},state,calls,notices};
  `);
  return make(options,classifyFinishReply,previous);
}

test("closed trip uses only the server timestamp and explicit revocation", async () => {
  const h=buildHarness("trip",{status:200,body:tripClosed});
  await h.finish();
  assert.equal(h.state.trip.trip.status,"COMPLETED");
  assert.equal(h.state.trip.trip.actual_end,timestamp);
  assert.match(h.notices[0].message,/ha sido revocado/);
  assert.equal(h.calls[0].url,"https://example.test/api/mobile/trips/current/finish");
  assert.equal(h.calls[0].params.method,"POST");
  assert.equal(h.calls[0].params.headers["x-fornexa-trip-token"],"fictitious-token");
  assert.match(h.calls[0].params.headers["x-idempotency-key"],/^finish-trip-\d+$/);
});

test("already completed trip preserves the original timestamp, makes no revocation claim", async () => {
  const h=buildHarness("trip",{status:200,body:tripAlready});
  await h.finish();
  assert.equal(h.state.trip.trip.status,"COMPLETED");
  assert.equal(h.state.trip.trip.actual_end,previous);
  assert.match(h.notices[0].message,/no ha sido confirmado/);
});

test("in-flight trip identity swap does not close the new trip", async () => {
  const h=buildHarness("trip",{status:200,body:tripClosed,changedTrip:true});
  await h.finish();
  assert.equal(h.state.trip.trip.id,"other-fict");
  assert.equal(h.state.trip.trip.status,"IN_PROGRESS");
});

test("unconfirmed trip responses retain local state and warn before retry", async () => {
  const cases: Scenario[] = [
    {status:500,body:{error:"El viaje se cerró, pero no se pudo revocar el acceso Mobile."}},
    {status:500,body:{error:"No se pudo finalizar el viaje."}},
    {status:401,body:{}},{status:404,body:{}},
    {status:200,body:{},network:true},{status:200,body:{},invalidJson:true},
    {status:200,body:{ok:true}},{status:200,body:{...tripClosed,accessRevoked:false}},
    {status:200,body:{...tripClosed,trip:"OTHER"}},
    {status:200,body:{...tripClosed,completedAt:"bad"}},
    {status:200,body:{...tripAlready,accessRevoked:true}},
    {status:200,body:{...tripAlready,completedAt:timestamp}},
    {status:200,body:{...tripClosed,error:"contradiction"}},
    {status:409,body:{error:"unknown"}},
    {status:422,body:{error:"unknown"}},{status:201,body:tripClosed},
    {status:200,body:[]},{status:200,body:null},
  ];
  for (const options of cases) {
    const h=buildHarness("trip", options);
    await h.finish();
    assert.equal(h.state.trip.trip.status,"IN_PROGRESS");
    assert.equal(h.state.trip.trip.actual_end,previous);
    assert.equal(h.calls.length,1);
    assert.equal(h.state.loading,false);
    assert.match(h.notices[0].message,/antes de volver a finalizar/);
  }
  const outcome=classifyFinishReply("trip",500,cases[0]!.body,"TRIP-FICT");
  assert.match(outcome.message,/se cerró, pero no pudo revocar/);
});

test("CMR refreshes only on confirmed existing server replies and distinguishes prior closure", async () => {
  for (const [body,title] of [[cmrClosed,"Trabajo finalizado"],[cmrAlready,"Trabajo ya finalizado"]] as const) {
    const h=buildHarness("cmr",{status:200,body});
    await h.finish();
    assert.equal(h.state.reads,1);
    assert.equal(h.notices[0].title,title);
    assert.doesNotMatch(h.notices[0].message,/evento queda registrado/);
    assert.equal(h.calls[0].url,"https://example.test/api/mobile/cmr/fictitious-key/finish");
    assert.equal(h.calls[0].params.method,"POST");
    assert.equal(h.calls[0].params.headers["x-fornexa-key"],"fictitious-key");
    assert.match(h.calls[0].params.headers["x-idempotency-key"],/^finish-fictitious-key-\d+$/);
  }
});

test("unconfirmed CMR replies never claim success or refresh as if closed", async () => {
  for (const options of [
    {status:500,body:{}},{status:200,body:{},network:true},{status:200,body:{},invalidJson:true},
    {status:200,body:{ok:true,status:"Cerrado"}},{status:200,body:{...cmrClosed,alreadyFinished:true}},
    {status:200,body:{...cmrAlready,error:"contradiction"}},{status:401,body:{}},
    {status:422,body:{error:"unrecognized"}},{status:200,body:null}
  ]) {
    const h=buildHarness("cmr",options);
    await h.finish();
    assert.equal(h.state.reads,0);
    assert.equal(h.calls.length,1);
    assert.equal(h.state.loading,false);
    assert.match(h.notices[0].message,/antes de volver a finalizar/);
  }
});

test("existing explicit business rejections remain visible", async () => {
  const tripErrors=["El viaje está cancelado.","El viaje no tiene paradas operativas.","Quedan 1 parada(s) sin completar.","Quedan 2 parada(s) operativa(s) sin completar."];
  for (const error of tripErrors) {
    const h=buildHarness("trip",{status:409,body:{error}});
    await h.finish();
    assert.equal(h.notices[0].title,"Cierre rechazado");
    assert.equal(h.notices[0].message,error);
    assert.equal(h.state.trip.trip.status,"IN_PROGRESS");
  }
  const error="Todas las paradas deben estar completadas antes de finalizar el trabajo.";
  const h=buildHarness("cmr",{status:422,body:{error}});
  await h.finish();
  assert.equal(h.notices[0].title,"Cierre rechazado");
  assert.equal(h.notices[0].message,error);
  assert.equal(h.state.reads,0);
});
