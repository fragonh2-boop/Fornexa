import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const form = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/dashboard/nuevo/partida/partida-form.module.css", import.meta.url), "utf8");

test("mesa continua conserva una única estructura de formulario y acciones", () => {
  assert.equal((form.match(/<form\b/g) || []).length, 1);
  assert.match(form, /onSubmit=\{submit\}/);
  assert.match(form, /event\.key === "F4"[^\n]*keepRef\.current\?\.click\(\)/);
  assert.match(form, /event\.key === "F2"[^\n]*exitRef\.current\?\.click\(\)/);
  for (const mode of ["new", "keep", "exit"]) assert.equal((form.match(new RegExp(`name="saveMode" value="${mode}"`, "g")) || []).length, 1);
  assert.match(form, /if \(submitInFlight\.current\) return/);
  assert.match(form, /response\.status !== 201/);
});
test("mesa continua agrupa recogida antes de entrega sin ocultar ADR", () => {
  const route = ["RECOGIDA · Origen físico", "Punto de recogida<select", '{pickupIsNew ? <AdHocAddressFields', "ENTREGA · Destino físico", "Punto de entrega<select", '{deliveryIsNew ? <AdHocAddressFields'];
  for (let i = 1; i < route.length; i++) assert.ok(form.indexOf(route[i]) > form.indexOf(route[i - 1]));
  for (const token of ["01 · CLIENTE Y SERVICIO", "02 · RUTA", "03 · MERCANCÍA", "04 · CLASIFICACIÓN", "05 · DOCUMENTACIÓN"]) assert.ok(form.includes(token));
  assert.ok(form.indexOf("<details") > form.indexOf("Revisión ADR"));
  assert.match(form, /\/details>\s*<p className=\{styles\.inspectorNotice\}>Los archivos seleccionados/);
});
test("mesa continua tiene criterios adaptativos por ancho real (fuente, no prueba visual)", () => {
  assert.match(css, /\.mesaContainer\{container-name:mesa-shell\}/);
  assert.match(css, /\.mesaPrimary\{container-type:inline-size;container-name:mesa-main;gap:0/);
  assert.match(css, /\.mesaPrimary>\.card\+\.card\{border-top:/);
  assert.match(css, /@container mesa-shell \(min-width:820px\).*minmax\(190px,23%\)/);
  assert.match(css, /@container mesa-main \(max-width:500px\).*height:44px/);
});
