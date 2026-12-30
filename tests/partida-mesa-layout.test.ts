import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const form = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/dashboard/nuevo/partida/partida-form.module.css", import.meta.url), "utf8");

test("mesa preserves existing keyboard and single submit modes", () => {
  assert.match(form, /if \(event\.repeat \|\| readOnly\) return/);
  assert.match(form, /event\.key === "F4"[^\n]*keepRef\.current\?\.click\(\)/);
  assert.match(form, /event\.key === "F2"[^\n]*exitRef\.current\?\.click\(\)/);
  for (const mode of ["new", "keep", "exit"]) {
    assert.equal((form.match(new RegExp(`name="saveMode" value="${mode}"`, "g")) || []).length, 1);
  }
  assert.equal((form.match(/<form\b/g) || []).length, 1);
  assert.match(form, /onSubmit=\{submit\}/);
});
test("mesa keeps ADR before collapsible secondary details and modal outside container", () => {
  assert.ok(form.indexOf("<details") > form.indexOf("Revisión ADR"));
  assert.ok(form.indexOf("{searchLine &&") > form.indexOf("</aside>"));
  assert.match(form, /\/details>\s*<p className=\{styles\.inspectorNotice\}>Los archivos seleccionados/);
});
test("mesa has container-width responsive guards (source only, not a visual test)", () => {
  assert.match(css, /\.mesaContainer\{container-type:inline-size;min-width:0\}/);
  assert.doesNotMatch(css, /\.form\{container-type:/);
  assert.match(css, /@container \(min-width:1050px\).*minmax\(0,3fr\).*minmax\(240px,1fr\)/);
  assert.match(css, /@container \(max-width:560px\).*height:44px/);
});
