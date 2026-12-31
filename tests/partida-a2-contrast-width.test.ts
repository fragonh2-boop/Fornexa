import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../app/dashboard/nuevo/partida/partida-form.module.css", import.meta.url), "utf8");

function luminance(hex: string) {
  return (hex.match(/../g) || []).map(x => parseInt(x, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function ratio(a: string, b: string) {
  return (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
}

test("contraste de placeholders y ayudas activas en las superficies previstas", () => {
  assert.match(css, /\.grid input::placeholder\{color:#526276;opacity:1\}/);
  assert.match(css, /\.grid select\.placeholderControl\{color:#526276\}/);
  assert.match(css, /\.fieldHelp,\.fieldHelpPlaceholder\{min-height:18px;color:#526276/);
  for (const bg of ["ffffff", "f5f7fa", "f8fafc"]) assert.ok(ratio("526276", bg) >= 4.5);
});
test("el estado deshabilitado y el enlace de ayuda conservan su estilo", () => {
  assert.match(css, /\.grid select:disabled\{background:#f5f7fa;color:#8793a3;cursor:not-allowed\}/);
  assert.ok(css.indexOf(".grid select:disabled") > css.indexOf(".grid select.placeholderControl"));
  assert.match(css, /\.fieldHelp\{color:#086d9f;/);
});
test("solo la fila anidada de nueva dirección se apila a ancho de contenedor limitado", () => {
  assert.match(css, /@container mesa-main \(max-width:932px\)\{\.mesaPrimary \.routeBlock \.adHocRow\{grid-template-columns:minmax\(0,1fr\)\}\}/);
  assert.match(css, /\.mesaPrimary \.customerGrid,\.mesaPrimary \.goodsGrid,\.mesaPrimary \.routeGrid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
  assert.match(css, /@container mesa-shell \(min-width:820px\)/);
  assert.match(css, /@container mesa-main \(max-width:500px\)/);
  // Model of available width, not a rendered browser measurement.
  const postal = (w: number) => ((w - 128) / 2 - 90) / 2.6;
  assert.ok(postal(501) < 40 && postal(560) < 50 && postal(620) === 60);
  assert.equal(postal(932), 120);
  assert.ok(postal(933) > 120);
});
