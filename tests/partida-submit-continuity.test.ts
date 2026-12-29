import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// Use the actual component handler rather than a duplicate implementation.
const source = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
const start = source.indexOf("  async function submit(");
const end = source.indexOf("\n  return <form", start);
assert.ok(start >= 0 && end > start, "Cannot find PartidaForm submit handler");
assert.match(source, /const submitInFlight = useRef\(false\);/);
const handler = stripTypeScriptTypes(source.slice(start, end));

type Mode = "new" | "keep" | "exit";
type Effect = [string, unknown?];
type StubResponse = { status: number; ok: boolean; json(): Promise<unknown> };
type Reply = StubResponse | (() => Promise<StubResponse>);
type Submission = (event: { preventDefault(): void; nativeEvent: { submitter: { value: Mode } } }) => Promise<unknown>;
const event = (value: Mode) => ({ preventDefault() {}, nativeEvent: { submitter: { value } } });
const response = (status: number, data: unknown): StubResponse => ({
  status, ok: status >= 200 && status < 300, json: async () => data,
});
const success = () => response(201, { item: { id: "PAR-000001", adrWarnings: 0 } });
const warning = (snapshot: string) => response(409, {
  confirmationRequired: true, customerWarnings: [{ reason: "Advertencia" }], customerWarningSnapshot: snapshot,
});

function harness(replies: Reply[], confirm = () => true, lastFingerprint = "") {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
  const effects: Effect[] = [];
  const values = { customerCode: "CLI-001", reference: "ref", packages: 1 };
  let submit: Submission;
  const hooks = {
    setMessage: (value: string) => effects.push(["message", value]),
    setSaving: (value: boolean) => effects.push(["saving", value]),
    setLastFingerprint: (value: string) => effects.push(["finger", value]),
    resetForm: () => { effects.push(["reset"]); values.reference = ""; },
    router: {
      push: (url: string) => effects.push(["push", url]),
      refresh: () => effects.push(["refresh"]),
    },
    window: { confirm },
    lastFingerprint,
    payload: () => ({ ...values }),
  };
  const fetchMock = (url: string, init: { method: string; body: string }) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body) });
    const reply = replies.shift();
    assert.ok(reply, "Unexpected network request");
    return typeof reply === "function" ? reply() : Promise.resolve(reply);
  };
  // Only React state setters, navigation and I/O are mocked. All save decisions
  // are made by the extracted submit function from the TSX.
  const build = new Function("fetch", "hooks", `
    const {setMessage,router,resetForm,setSaving,setLastFingerprint,window,lastFingerprint,payload}=hooks;
    const submitInFlight={current:false},readOnly=false,customer={adrPolicy:"WARN"},serviceCode="S",
      pickup={},delivery={},pickupIsNew=false,deliveryIsNew=false,packages=1,weight="1",
      adrWarnings=[],demoData=false,basePath="/dashboard";
    const normalizeDecimal=x=>x,shouldBlockForPolicy=()=>false;
    ${handler}
    return submit;
  `);
  submit = build(fetchMock, hooks) as Submission;
  return { submit, calls, effects, values };
}
const modes = ["new", "keep", "exit"] as const;
const terminal = (effects: Effect[]) => effects.filter(([kind]) => ["reset", "push", "finger", "refresh"].includes(kind));

for (const mode of modes) {
  test(`one request wins same-tick contention from ${mode}; later save is allowed`, async () => {
    let finish!: (value: StubResponse) => void;
    const run = harness([() => new Promise(resolve => { finish = resolve; }), success()]);
    const attempts = [run.submit(event(mode)), ...modes.filter(value => value !== mode).map(value => run.submit(event(value)))];
    assert.equal(run.calls.length, 1);
    assert.deepEqual(run.calls[0], { url: "/api/orders", method: "POST", body: { customerCode: "CLI-001", reference: "ref", packages: 1 } });
    assert.equal(run.values.reference, "ref");
    finish(success());
    await Promise.all(attempts);
    assert.deepEqual(terminal(run.effects).map(([kind]) => kind), [mode === "new" ? "reset" : mode === "keep" ? "finger" : "push", "refresh"]);
    if (mode === "exit") assert.ok(run.effects.some(([kind, value]) => kind === "push" && value === "/dashboard/partidas"));
    assert.equal(run.values.reference, mode === "new" ? "" : "ref");
    await run.submit(event(mode));
    assert.equal(run.calls.length, 2);
  });

  test(`warning confirmation stays locked in ${mode}; only the acknowledged second POST follows`, async () => {
    const snapshot = "a".repeat(64);
    let nested: Promise<unknown> | undefined;
    const run = harness([warning(snapshot), success()], () => {
      nested = run.submit(event(mode === "keep" ? "exit" : "keep"));
      assert.equal(run.calls.length, 1, "Reentrant submit must not send another request");
      assert.equal(run.values.reference, "ref");
      return true;
    });
    await run.submit(event(mode));
    await nested;
    assert.equal(run.calls.length, 2);
    assert.equal(run.calls[1].method, "POST");
    assert.deepEqual(run.calls[1].body, { ...run.calls[0].body, acknowledgedCustomerWarnings: true, customerWarningSnapshot: snapshot });
    assert.deepEqual(terminal(run.effects).map(([kind]) => kind), [mode === "new" ? "reset" : mode === "keep" ? "finger" : "push", "refresh"]);
    assert.equal(run.values.reference, mode === "new" ? "" : "ref");
  });

  test(`changed warning after acceptance preserves ${mode} values and sends no third POST`, async () => {
    const run = harness([warning("a".repeat(64)), warning("b".repeat(64)), success()]);
    await run.submit(event(mode));
    assert.equal(run.calls.length, 2);
    assert.deepEqual(terminal(run.effects), []);
    assert.equal(run.values.reference, "ref");
    assert.ok(run.effects.some(([kind, value]) => kind === "message" && String(value).includes("advertencias del cliente han cambiado")));
    // An explicit later submit can proceed, with the original values intact.
    await run.submit(event(mode));
    assert.equal(run.calls.length, 3);
    assert.deepEqual(run.calls[2].body, run.calls[0].body);
  });

  test(`cancel warning in ${mode} preserves values without retry`, async () => {
    const run = harness([warning("a".repeat(64))], () => false);
    await run.submit(event(mode));
    assert.equal(run.calls.length, 1);
    assert.deepEqual(terminal(run.effects), []);
    assert.equal(run.values.reference, "ref");
  });

  for (const [label, makeReply] of [
    ["200 without ID", () => response(200, {})],
    ["201 without ID", () => response(201, {})],
    ["201 blank ID", () => response(201, { item: { id: " " } })],
    ["201 null body", () => response(201, null)],
    ["invalid JSON", () => ({ status: 201, ok: true, json: async () => { throw new Error("invalid JSON"); } })],
    ["network failure", () => () => Promise.reject(new Error("network"))],
  ] satisfies Array<[string, () => Reply]>) {
    test(`ambiguous ${label} preserves ${mode} values`, async () => {
      const run = harness([makeReply()]);
      await run.submit(event(mode));
      assert.equal(run.calls.length, 1);
      assert.deepEqual(terminal(run.effects), []);
      assert.equal(run.values.reference, "ref");
      assert.ok(run.effects.some(([kind, value]) => kind === "message" && String(value).includes("comprueba el listado")));
    });
  }
}

test("F4 still permits an explicitly accepted identical new copy", async () => {
  let confirmed = 0;
  const run = harness([success()], () => { confirmed++; return true; }, JSON.stringify({ customerCode: "CLI-001", reference: "ref", packages: 1 }));
  await run.submit(event("keep"));
  assert.equal(confirmed, 1);
  assert.equal(run.calls.length, 1);
  assert.equal(run.calls[0].method, "POST");
  assert.equal(run.values.reference, "ref");
  assert.deepEqual(terminal(run.effects).map(([kind]) => kind), ["finger", "refresh"]);
});
