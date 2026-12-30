import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const form = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
const docStart = form.indexOf("<h2>Referencias de archivos</h2>");
const docEnd = form.indexOf("{searchLine &&", docStart);
assert.ok(docStart >= 0 && docEnd > docStart, "Bloque de referencias de archivos no localizado");
const doc = form.slice(docStart, docEnd);
const payload = form.slice(form.indexOf("  function payload()"), form.indexOf("  async function submit("));
const submit = form.slice(form.indexOf("  async function submit("), form.indexOf("  return <form"));

test("Nueva orden: selección de archivo muestra explícitamente que no se adjunta ni se sube", () => {
  assert.match(doc, /Referencias de archivos/);
  assert.match(doc, /Los archivos no se suben ni se adjuntan a la orden al guardarla/);
  assert.match(doc, /aria-describedby="partida-file-reference-help"/);
  assert.match(form, /Guardar la orden no guarda los \{fileReferences.length\} archivo\(s\) seleccionados/);
  assert.doesNotMatch(doc, /storageConfig|localDirectory|Claude Space|\.path|fetch\(|localStorage|FormData/);
  assert.doesNotMatch(payload, /fileReferences|attachments|File|FormData/);
  assert.doesNotMatch(submit, /fileReferences|attachments|FormData/);
});

test("Nueva orden: la selección retiene solo nombre y tamaño y permite elegir de nuevo", () => {
  const match = doc.match(/onChange=\{event => \{([\s\S]*?)\n\s*\}\}/);
  assert.ok(match);
  const onChange = new Function("event", "setFileReferences", match[1]);
  let references = [{ name: "previo.pdf", size: 12 }];
  const setFileReferences = (update: (prev: typeof references) => typeof references) => { references = update(references); };
  const file = { name: "ejemplo.pdf", size: 1024, content: "datos ficticios", path: "/fake/example" };
  const input = { files: [file], value: "fakepath" };
  onChange({ currentTarget: input }, setFileReferences);
  assert.deepEqual(references, [{ name: "previo.pdf", size: 12 }, { name: "ejemplo.pdf", size: 1024 }]);
  assert.equal(input.value, "");
  onChange({ currentTarget: { files: null, value: "" } }, setFileReferences);
  assert.equal(references.length, 2);
  assert.match(doc, /type="button"[^>]*onClick=\{\(\) => setFileReferences\(\[\]\)\}>Quitar toda la selección/);
});

test("Nueva orden: solo preparar otra partida limpia referencias en producción y demo", () => {
  const reset = form.slice(form.indexOf("  function resetForm()"), form.indexOf("  function payload()"));
  assert.match(reset, /setFileReferences\(\[\]\)/);
  assert.equal((submit.match(/mode === "new"\)\s*(?:\{\s*)?resetForm\(\)/g) ?? []).length, 2);
  assert.match(submit, /if \(demoData\) \{[\s\S]*?if \(mode === "new"\) resetForm\(\);[\s\S]*?return;[\s\S]*?fetch\("\/api\/orders"/);
  assert.match(submit, /if \(!response.ok\) throw[\s\S]*?if \(mode === "new"\) \{ resetForm\(\)/);
  assert.match(submit, /else \{ setLastFingerprint\(fingerprint\)/);
  assert.doesNotMatch(submit.slice(submit.indexOf("catch (error)")), /resetForm|setFileReferences/);
});
