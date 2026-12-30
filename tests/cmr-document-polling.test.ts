import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/dashboard/epod-cmr/[cmr]/CmrDocumentWorkspace.tsx", import.meta.url), "utf8");
const start = source.indexOf(" useEffect(()=>{\n  if(demoData)return;");
const end = source.indexOf(" },[cmr,sharedKey,demoData]);", start);
assert.ok(start >= 0 && end > start);
// Run the actual polling effect with a fake timer, fetch and state setters. No network.
const effect = source.slice(start + " useEffect(()=>{".length, end)
  .replace("const headers:Record<string,string>", "const headers")
  .replaceAll(" as Record<string,unknown>", "");
const run = new Function(
  "demoData", "cmr", "sharedKey", "localStorage", "resolveCmrBrowserAccessKey", "setAccessKey",
  "fetch", "setDoc", "setReady", "setIsLive", "readCmrPartyAddress", "readGoodsLines",
  "text", "readAttachments", "readCarriers", "objectSummary", "signatureStatus", "window", effect,
);

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
type FakeResponse = { ok: boolean; json?: () => Promise<unknown> };
const ok = (sender: string): FakeResponse => ({ ok: true, json: async () => ({ document: { sender, issued_at: "2020-01-01" } }) });
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function harness(demoData: unknown = null) {
  const calls: Array<ReturnType<typeof pending<FakeResponse>>> = [];
  const documents: Array<string | null> = [];
  const keys: string[] = [], ready: boolean[] = [], live: boolean[] = [];
  let tick: (() => unknown) | undefined, milliseconds = 0, cleared = false, reads = 0;
  const cleanup = run(
    demoData, "FICT-CMR", "FICT-KEY", {}, () => { reads++; return "FICT-KEY"; },
    (key: string) => keys.push(key),
    () => { const request = pending<FakeResponse>(); calls.push(request); return request.promise; },
    (doc: { remitente?: string } | null) => documents.push(doc?.remitente ?? null),
    (value: boolean) => ready.push(value), (value: boolean) => live.push(value),
    () => "", () => [], (value: unknown) => String(value ?? ""), () => [], () => [],
    () => "", () => "",
    { setInterval(fn: () => unknown, delay: number) { tick = fn; milliseconds = delay; return 42; },
      clearInterval(id: number) { assert.equal(id, 42); cleared = true; } },
  );
  return { calls, documents, keys, ready, live, get milliseconds() { return milliseconds; },
    get reads() { return reads; }, get cleared() { return cleared; },
    poll() { return tick?.(); }, close() { cleanup?.(); } };
}

test("polling waits for current GET before another tick; a later denial cannot be undone by an older success", async () => {
  const h = harness();
  assert.equal(h.milliseconds, 15000);
  h.poll(); h.poll();
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve(ok("FICT-OLD"));
  await flush();
  assert.deepEqual(h.documents, ["FICT-OLD"]);
  h.poll();
  assert.equal(h.calls.length, 2);
  h.calls[1].resolve({ ok: false });
  await flush();
  assert.deepEqual(h.documents, ["FICT-OLD", null]);
  h.close();
});

test("denied then successful next GET can load again, not stuck in flight", async () => {
  const h = harness();
  h.poll();
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve({ ok: false });
  await flush();
  h.poll();
  h.calls[1].resolve(ok("FICT-NEW"));
  await flush();
  assert.deepEqual(h.documents, [null, "FICT-NEW"]);
  h.close();
});

test("polling stays serial while response JSON is still pending", async () => {
  const h = harness();
  const body = pending<unknown>();
  h.calls[0].resolve({ ok: true, json: () => body.promise });
  await flush();
  h.poll();
  assert.equal(h.calls.length, 1);
  body.resolve({ document: { sender: "FICT", issued_at: "2020-01-01" } });
  await flush();
  h.poll();
  assert.equal(h.calls.length, 2);
  h.close();
});

test("closing or changing context invalidates pending failure, success and scheduled callbacks", async () => {
  for (const response of [{ ok: false }, ok("FICT-OLD")]) {
    const previous = harness();
    previous.close();
    assert.equal(previous.cleared, true);
    const current = harness();
    current.calls[0].resolve(ok("FICT-NEW"));
    await flush();
    previous.calls[0].resolve(response);
    await flush();
    previous.poll();
    assert.equal(previous.calls.length, 1);
    assert.deepEqual(previous.documents, []);
    assert.deepEqual(previous.ready, []);
    assert.deepEqual(previous.live, []);
    assert.deepEqual(current.documents, ["FICT-NEW"]);
    current.close();
  }
});

test("network rejection restores retry availability and closing during decode ignores completion", async () => {
  const h = harness();
  h.calls[0].reject(new Error("Ficticio"));
  await flush();
  assert.deepEqual(h.documents, [null]);
  h.poll();
  assert.equal(h.calls.length, 2);
  const body = pending<unknown>();
  h.calls[1].resolve({ ok: true, json: () => body.promise });
  await flush();
  h.close();
  body.resolve({ document: { sender: "FICT", issued_at: "2020-01-01" } });
  await flush();
  assert.deepEqual(h.documents, [null]);
});

test("demo mode has no private fetch, key resolution or polling timer", () => {
  const h = harness({ fictitious: true });
  assert.equal(h.calls.length, 0);
  assert.equal(h.reads, 0);
  assert.equal(h.milliseconds, 0);
});
