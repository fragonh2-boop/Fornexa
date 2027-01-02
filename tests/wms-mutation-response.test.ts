import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const client = readFileSync(new URL("../lib/wms-client.ts", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx", import.meta.url), "utf8");
const engine = readFileSync(new URL("../lib/wms.ts", import.meta.url), "utf8");

// Execute exact handler/RPC error mapping source with a fake fetch.
// No server, React scheduler, runtime mutation or database interaction.
const mapSource = engine.slice(engine.indexOf("const WMS_ERROR_CODES"), engine.indexOf("export interface WmsBehaviorPolicyParams")) +
  engine.slice(engine.indexOf("export function wmsRpcFailure"), engine.indexOf("export function validateWmsActionPayloadSecurity"));
const mapError = Function(stripTypeScriptTypes(mapSource.replaceAll("export ", "")) + "\nreturn wmsRpcFailure;")();
const start = client.indexOf("const UNCONFIRMED_WMS_RESULT");
const mutationSource = client.slice(start < 0 ? client.indexOf("export async function wmsMutation") : start);
const makeMutation = Function("fetch", "wmsRpcFailure", stripTypeScriptTypes(mutationSource.replace("export async function", "async function")) + "\nreturn wmsMutation;");
const actionSource = workspace.slice(workspace.indexOf("  async function runAction"), workspace.indexOf("  const productById"));
const makeAction = Function("wmsMutation", "setBusy", "setFeedback", "load", stripTypeScriptTypes(actionSource) + "\nreturn runAction;");

type Reply = { status: number; body: unknown; badJson?: boolean } | Error;
function harness(reply: Reply) {
  const calls: { url: string; options: RequestInit }[] = [];
  const feedback: unknown[] = [];
  const busy: boolean[] = [];
  let loads = 0;
  const mutation = makeMutation(async (url: string, options: RequestInit) => {
    calls.push({url, options});
    if (reply instanceof Error) throw reply;
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => { if (reply.badJson) throw new Error("malformed"); return reply.body; },
    };
  }, mapError);
  const action = makeAction(mutation, (value: boolean) => busy.push(value), (value: unknown) => feedback.push(value), async () => { loads++; });
  return { mutation, action, calls, feedback, busy, loads: () => loads };
}

test("WMS preserves exact request fields and one call for a confirmed result", async () => {
  const payload = { hu_id: "fictitious-hu", scanned_code: "FICT-A" };
  const result = { ok: true, action: "LOAD", hu: { id: "fictitious-hu" }, task_id: "fictitious-task" };
  const h = harness({ status: 200, body: { result } });
  assert.deepEqual(await h.mutation("LOAD", payload, "FICT-key"), { ok: true, data: result });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, "/api/wms");
  assert.equal(h.calls[0].options.method, "POST");
  assert.deepEqual(h.calls[0].options.headers, { "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(String(h.calls[0].options.body)), { action: "LOAD", payload, idempotency_key: "FICT-key" });
  await h.action("LOAD", payload);
  assert.equal(h.calls.length, 2);
  assert.match(JSON.parse(String(h.calls[1].options.body)).idempotency_key, /^WMS-LOAD-\d+-[a-z0-9]+$/);
  assert.deepEqual(h.busy, [true, false]);
  assert.equal(h.loads(), 1);
  assert.deepEqual(h.feedback, [null, { ok: true, message: "El servidor confirma la operación LOAD." }]);
});

test("WMS preserves known explicit rejections and never implies no state changes", async () => {
  const cases: { status: number; body: { error: string; code?: string; details?: unknown } }[] = [
    { status: 422, body: { code: "WMS_LABEL_MISMATCH", error: mapError({message:"WMS_LABEL_MISMATCH"}).error } },
    { status: 409, body: { code: "WMS_SOURCE_STOCK_DEPLETED", error: mapError({message:"WMS_SOURCE_STOCK_DEPLETED"}).error, details: {ok:false, proposal_status:"CANCELLED"} } },
    { status: 401, body: { code: "WMS_FORBIDDEN", error: "No autorizado." } },
    { status: 400, body: { error: "JSON no válido." } },
    { status: 422, body: { code: "WMS_INVALID_RECEIPT_QUANTITY", error: "La cantidad debe ser mayor que cero." } },
  ];
  for (const reply of cases) {
    const h = harness(reply);
    const res = await h.mutation("LOAD", {});
    assert.equal(res.ok, false);
    assert.equal(res.code, reply.body.code);
    assert.ok(res.error.includes(reply.body.error));
    assert.match(res.error, /servidor ha rechazado/);
    assert.match(res.error, /Comprueba el estado antes de volver a intentarlo/);
    assert.equal(h.calls.length, 1);
  }
});

test("WMS treats network, 5xx, unknown 4xx and malformed results as unconfirmed", async () => {
  const cases: Reply[] = [
    new Error("network"),
    {status:503, body:{error:"No se pudo completar",code:"WMS_UNEXPECTED_ERROR"}},
    {status:503, body:{error:"WMS_LABEL_MISMATCH",code:"WMS_LABEL_MISMATCH"}},
    {status:400, body:{error:"unknown"}},
    {status:422, body:{error:"unknown",code:"WMS_UNKNOWN"}},
    {status:401, body:null},
    {status:200, body:null}, {status:200, body:[]}, {status:200, body:{}},
    {status:200, body:{result:null}}, {status:200, body:{result:{ok:false}}},
    {status:200, body:{result:{ok:true,action:"PICK"}}},
    {status:200, body:{error:"conflict",result:{ok:true,action:"LOAD"}}},
    {status:200, body:{result:{ok:true,action:"LOAD",error:"conflict"}}},
    {status:201, body:{result:{ok:true,action:"LOAD"}}},
    {status:200, body:{result:{ok:true,action:"LOAD"}},badJson:true},
  ];
  for (const reply of cases) {
    const h = harness(reply);
    await h.action("LOAD", {});
    assert.equal(h.calls.length, 1);
    assert.equal(h.loads(), 0);
    assert.deepEqual(h.busy, [true,false]);
    const feedback = h.feedback[1] as {ok: boolean; message: string};
    assert.equal(feedback.ok, false);
    assert.match(feedback.message, /No se ha podido confirmar.*comprueba el estado real antes de volver a intentarlo/);
    assert.doesNotMatch(feedback.message, /rechazada|auditada/);
  }
});

test("WMS accepts actual existing alternative success shapes without changing the config consumers", async () => {
  const cases = [
    ["UPSERT_POLICY", {ok:true,action:"UPSERT_POLICY",policy:{id:"P"}}],
    ["UPSERT_RESOURCE", {ok:true,action:"UPSERT_RESOURCE",resource:{id:"R"}}],
    ["CONTROL_STATE", {ok:true,action:"CONTROL_STATE",status:"REJECTED",hu:{id:"HU"}}],
    ["LOAD", {ok:true,action:"LOAD",idempotent_replay:true,task_id:"T"}],
    ["EVALUATE_REPLENISHMENT", {ok:true,proposals:[],count:0}],
    ["REPLENISH", {ok:true,action:"REPLENISH",proposal_id:"P",status:"EXECUTED"}],
  ] as const;
  for (const [action,result] of cases) {
    const h = harness({status:200,body:{result}});
    assert.deepEqual(await h.mutation(action, {}), {ok:true,data:result});
    assert.equal(h.calls.length,1);
  }
  const invalid = harness({status:200,body:{result:{ok:true,proposals:[],count:1}}});
  assert.equal((await invalid.mutation("EVALUATE_REPLENISHMENT", {})).ok,false);
});

test("WMS LOADED presentation does not imply separately verified audit evidence", () => {
  const loaded = workspace.match(/hu\.state === "LOADED" && \([\s\S]*?<span[^>]+>\s*([^<]+?)\s*<\/span>/);
  assert.ok(loaded);
  assert.equal(loaded[1].trim(), "Cargada en vehículo");
});
