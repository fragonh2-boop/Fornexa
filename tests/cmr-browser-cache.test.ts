import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveCmrBrowserAccessKey, tryCacheIssuedCmr } from "../lib/cmr-browser-cache.ts";
import { classifyCmrIssueResponse } from "../lib/cmr-issue-response.ts";

const detail = readFileSync("app/dashboard/epod-cmr/[cmr]/CmrDocumentWorkspace.tsx", "utf8");
const creation = readFileSync("app/dashboard/epod-cmr/nuevo/NewCmrWorkspace.tsx", "utf8");
const cmr = "FAKE-CMR";
const unavailable = () => { throw new Error("Browser storage unavailable"); };

test("explicit CMR capability precedes and does not depend on browser storage", () => {
  let reads = 0;
  assert.equal(resolveCmrBrowserAccessKey(cmr, "FAKE-SHARED", () => { reads++; return unavailable(); }), "FAKE-SHARED");
  assert.equal(reads, 0);
});

test("unavailable, malformed or differently shaped local cache yields no local capability", () => {
  for (const read of [unavailable, () => "{", () => "{}", () => "null", () => null, () => '[null,3,"bad",{}]']) {
    assert.equal(resolveCmrBrowserAccessKey(cmr, "", read), "");
  }
});

test("local capability remains limited to the requested document and a string key", () => {
  const read = () => JSON.stringify([null, { id: "OTHER", cmrKey: "FAKE-OTHER" }, { cmrNumber: cmr, cmrKey: "FAKE-LOCAL" }]);
  assert.equal(resolveCmrBrowserAccessKey(cmr, "", read), "FAKE-LOCAL");
  assert.equal(resolveCmrBrowserAccessKey("MISSING", "", read), "");
  assert.equal(resolveCmrBrowserAccessKey(cmr, "", () => JSON.stringify([{ id: cmr, cmrKey: 123 }])), "");
});

test("issued record is prepended once to a valid local cache and existing records are retained", () => {
  const previous = [{ id: "FAKE-OLD" }];
  const issued = { id: cmr, status: "Emitido", cmrKey: "FAKE-KEY" };
  const writes: string[] = [];
  assert.equal(tryCacheIssuedCmr(() => JSON.stringify(previous), value => writes.push(value), issued), true);
  assert.equal(writes.length, 1);
  assert.deepEqual(JSON.parse(writes[0]), [issued, ...previous]);
});

test("failed reads and unexpected local cache shape do not overwrite existing data", () => {
  for (const read of [unavailable, () => "{", () => "{}", () => "null"]) {
    let writes = 0;
    assert.equal(tryCacheIssuedCmr(read, () => { writes++; }, { id: cmr }), false);
    assert.equal(writes, 0);
  }
  assert.equal(tryCacheIssuedCmr(() => "[]", unavailable, { id: cmr }), false);
});

test("detail still consults the server and clears any prior local capability when none remains", () => {
  const guard = detail.indexOf('if(demoData)return;');
  const start = detail.indexOf('const key=resolveCmrBrowserAccessKey(cmr,sharedKey,()=>localStorage.getItem("fornexa-cmr-documents"));');
  const update = detail.indexOf('resolvedKey=key;setAccessKey(key);', start);
  const request = detail.indexOf('fetch(`/api/cmr/${encodeURIComponent(cmr)}`,{cache:"no-store",headers,credentials:"same-origin"})');
  assert.ok(guard >= 0 && start > guard && update > start && request > update);
  assert.match(detail.slice(update, request), /if\(key\)headers\["x-fornexa-key"\]=key/);
});

test("detail issues its normal private GET with explicit key or session despite storage failure", async () => {
  const start = detail.indexOf("const key=resolveCmrBrowserAccessKey(");
  const end = detail.indexOf(";if(!response.ok)", start);
  assert.ok(start >= 0 && end > start);
  const prefix = detail.slice(start, end).replace("const headers:Record<string,string>", "const headers");
  const request = new Function("cmr", "sharedKey", "localStorage", "resolveCmrBrowserAccessKey", "setAccessKey", "fetch",
    "previousKey", "cancelPendingPrint", "setDoc", "setReady", "setIsLive", "setQrStatus", "setQrAttempt",
    "let resolvedKey=previousKey;return (async()=>{"+prefix+";return response})()");
  for (const [sharedKey, expectedHeaders, previousKey] of [
    ["FAKE-SHARED", { "x-fornexa-key": "FAKE-SHARED" }, undefined],
    ["", {}, undefined],
    ["", {}, "FAKE-LOCAL"],
  ] as const) {
    const keys: string[] = [];
    const requests: unknown[] = [];
    const resets: unknown[] = [];
    let reads = 0;
    await request(cmr, sharedKey, { getItem: () => { reads++; return unavailable(); } }, resolveCmrBrowserAccessKey,
      (key: string) => keys.push(key), async (url: string, options: unknown) => {
        if (previousKey) assert.deepEqual(resets, ["print", ["doc", null], ["ready", false], ["live", false], ["qr", null], ["attempt", 1]]);
        requests.push([url, options]); return { ok: true };
      }, previousKey, () => resets.push("print"), (value: unknown) => resets.push(["doc", value]),
      (value: boolean) => resets.push(["ready", value]), (value: boolean) => resets.push(["live", value]),
      (value: unknown) => resets.push(["qr", value]), (increment: (value: number) => number) => resets.push(["attempt", increment(0)]));
    assert.deepEqual(keys, [sharedKey]);
    assert.deepEqual(requests, [["/api/cmr/FAKE-CMR", { cache: "no-store", headers: expectedHeaders, credentials: "same-origin" }]]);
    assert.equal(reads, sharedKey ? 0 : 1);
    if (!previousKey) assert.deepEqual(resets, []);
  }
});

// Exercise the exact handler and real cache helper with synthetic dependencies.
function makeEmissionRunner() {
  const start = creation.indexOf(" function requireIssuanceReview()");
  const end = creation.indexOf(" async function shareQr(){", start);
  assert.ok(start >= 0 && end > start);
  const emit = creation.slice(start, end).replace("let outcome: CmrIssueOutcome;", "let outcome;");
  return new Function("missing", "issuing", "issued", "simulation", "window", "setIssuing", "setNotice", "parseExpeditionRefs", "expeditionInput", "stopDetails", "form", "sourceLines", "goodsLinesFromPartidas", "fetch", "setIssued", "localStorage", "tryCacheIssuedCmr", "classifyCmrIssueResponse", "setReviewRequired", "const issuingRef={current:false},reviewRequiredRef={current:false},issuedRef={current:false};"+emit+"return emit()");
}

test("server-confirmed emission stays successful when optional local storage fails", async () => {
  const run = makeEmissionRunner();
  for (const storage of [{ getItem: unavailable, setItem: unavailable }, { getItem: () => "{}", setItem: unavailable }, { getItem: () => "[]", setItem: unavailable }]) {
    const result = { id:"FAKE-ID", cmrNumber: cmr, cmrKey: "FAKE-KEY", issuedAt: "2026-01-01", status:"Emitido", detailUrl:"/detail", qrUrl:"/qr", qrPayload:"https://example.test/qr" };
    const notices: string[] = [];
    const confirmed: unknown[] = [];
    const busy: boolean[] = [];
    const review: boolean[] = [];
    let posts = 0;
    await run([], false, null, false, { confirm: () => true }, (value: boolean) => busy.push(value), (value: string) => notices.push(value), () => ["FAKE-EXP"], "", [], { carga: "Origen", entrega: "Destino" }, [], () => [], async () => { posts++; return { ok: true, status:201, json: async () => result }; }, (value: unknown) => confirmed.push(value), storage, tryCacheIssuedCmr, classifyCmrIssueResponse, (value:boolean) => review.push(value));
    assert.equal(posts, 1);
    assert.deepEqual(confirmed, [result]);
    assert.deepEqual(busy, [true, false]);
    assert.deepEqual(review, []);
    assert.match(notices.at(-1) ?? "", /FAKE-CMR emitido.*No se ha podido guardar la copia local.*documento está emitido/);
  }
});

test("failed server response never caches or marks a CMR issued", async () => {
  const run = makeEmissionRunner();
  for (const issue of [
    { status:422, body:{error:"El CMR está incompleto."}, notice:"El CMR está incompleto.", review:[] },
    { status:503, body:{error:"server rejected", issuanceUncertain:true}, notice:"", review:[true] },
    { status:422, body:{error:"server rejected"}, notice:"", review:[true] },
  ]) {
    const notices: string[] = [];
    const review: boolean[] = [];
    let confirmations = 0, accesses = 0;
    await run([], false, null, false, { confirm: () => true }, () => {}, (value: string) => notices.push(value), () => ["FAKE-EXP"], "", [], { carga: "Origen", entrega: "Destino" }, [], () => [], async () => ({ ok: false, status:issue.status, json: async () => issue.body }), () => { confirmations++; }, { getItem: () => { accesses++; }, setItem: () => { accesses++; } }, tryCacheIssuedCmr, classifyCmrIssueResponse, (value:boolean)=>review.push(value));
    assert.equal(confirmations, 0);
    assert.equal(accesses, 0);
    assert.equal(notices.at(-1), issue.notice);
    assert.deepEqual(review, issue.review);
  }
});
