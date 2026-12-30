import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/components/OrderEditorWorkspace.tsx", import.meta.url), "utf8");
const realPage = readFileSync(new URL("../app/dashboard/partidas/[id]/page.tsx", import.meta.url), "utf8");
const demoPage = readFileSync(new URL("../app/demo/partidas/[id]/page.tsx", import.meta.url), "utf8");
const namespace = source.slice(source.indexOf("  const attachmentScope ="), source.indexOf("  const [attachments, setAttachments]"));
const begin = source.indexOf("() => {", source.indexOf("const [attachments, setAttachments]"));
const end = source.indexOf("\n  });", begin);
const initializer = source.slice(begin, end) + "\n}";
const effectStart = source.indexOf("  useEffect(() => {", source.indexOf("// Local references never enter read-only"));
const effectEnd = source.indexOf("\n  const serviceOptions", effectStart);
const effect = source.slice(effectStart, effectEnd);
const a = { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", code: "PT-123" };
const b = { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", code: "PT-123" };
const demo = { id: "PT-123", code: "PT-123" };
const refs = [{ id: "a", name: "synthetic.pdf", size: 12, path: "/synthetic/a" }];

function fixture() {
  const values = new Map<string, string>([["fornexa_order_attachments_PT-123", JSON.stringify(refs)]]);
  const reads: string[] = [], writes: string[] = [];
  const localStorage = {
    getItem: (key: string) => { reads.push(key); return values.get(key) ?? null; },
    setItem: (key: string, value: string) => { writes.push(key); values.set(key, value); },
  };
  return { values, reads, writes, localStorage };
}
function runRead(store: ReturnType<typeof fixture>, order: typeof a, basePath: string, readOnly = false) {
  return Function("initialOrder", "basePath", "simulation", "readOnly", "window", "localStorage", namespace + "return (" + initializer + ")();")(
    order, basePath, basePath === "/demo", readOnly, {}, store.localStorage,
  );
}
function runWrite(store: ReturnType<typeof fixture>, order: typeof a, basePath: string, readOnly = false) {
  return Function("initialOrder", "basePath", "simulation", "readOnly", "window", "localStorage", "attachments", "useEffect", namespace + effect)(
    order, basePath, basePath === "/demo", readOnly, {}, store.localStorage, refs, (fn: () => void) => fn(),
  );
}

test("detalle: referencias antiguas por código no se leen ni migran; pedidos homónimos aislados", () => {
  const store = fixture();
  assert.deepEqual(runRead(store, a, "/dashboard"), []);
  assert.deepEqual(runRead(store, b, "/dashboard"), []);
  runWrite(store, a, "/dashboard");
  assert.deepEqual(runRead(store, a, "/dashboard"), refs);
  assert.deepEqual(runRead(store, b, "/dashboard"), []);
  assert.equal(store.values.get("fornexa_order_attachments_PT-123"), JSON.stringify(refs));
  assert.ok(store.reads.every(key => key.includes("_v2:")));
});

test("detalle: demo con un ID igual al UUID real permanece separado", () => {
  const store = fixture();
  runWrite(store, a, "/dashboard");
  assert.deepEqual(runRead(store, { ...demo, id: a.id }, "/demo"), []);
  runWrite(store, demo, "/demo");
  assert.deepEqual(runRead(store, demo, "/demo"), refs);
  assert.deepEqual(runRead(store, a, "/dashboard"), refs);
});

test("detalle: solo lectura no consulta ni persiste referencias locales", () => {
  const store = fixture();
  runWrite(store, a, "/dashboard");
  const count = store.writes.length;
  assert.deepEqual(runRead(store, a, "/dashboard", true), []);
  runWrite(store, a, "/dashboard", true);
  assert.equal(store.reads.length, 0);
  assert.equal(store.writes.length, count);
  assert.match(source, /function handleFileUpload\([^\n]+\) \{\n    if \(readOnly\) return;/);
  assert.match(source, /function removeAttachment\([^\n]+\) \{\n    if \(readOnly\) return;/);
  assert.match(source, /async function handleSave[\s\S]*?if \(e\) e.preventDefault\(\);\n    if \(readOnly \|\| saving\) return;/);
  assert.match(source, /async function handleRelaunch\(\) \{\n    if \(readOnly\) return;/);
  assert.match(source, /\{readOnly \? <p>Las referencias locales no están disponibles en modo solo lectura/);
  assert.match(source, /\{!readOnly && attachments.length > 0/);
});

test("detalle: navegación remonta estado de referencias y snapshot antiguo no lo duplica", () => {
  assert.match(realPage, /key=\{\`\$\{orderData.id\}:\$\{Boolean\(auth.isReview\)\}\`\}/);
  assert.match(demoPage, /key=\{orderData.id\}/);
  assert.match(source, /attachments: undefined,/);
  assert.doesNotMatch(source, /localStorage\.(getItem|setItem)\(\`fornexa_order_attachments_\$\{/);
});
