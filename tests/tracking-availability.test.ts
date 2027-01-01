import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../app/tracking/page.tsx", import.meta.url), "utf8");

test("tracking unavailable state is visible before the information card", () => {
  const title = page.indexOf("El seguimiento público aún no está disponible.");
  assert.ok(title >= 0 && title < page.indexOf('className="tracking-card"'));
  assert.ok(page.includes("Aún no se pueden consultar expediciones"));
});

test("unconnected public tracking does not solicit codes or simulate a search", () => {
  assert.doesNotMatch(page, /<form\b|<input\b|<button\b|onSubmit|handleSubmit|Consulta preparada|autoFocus/);
  assert.ok(page.includes("no realiza búsquedas ni muestra el estado real"));
});

test("navigation remains available without identity or credential collection", () => {
  assert.match(page, /href="\/"[^>]*>FORNEXA<\/Link>/);
  assert.match(page, /href="\/login"[^>]*>Mi sesión<\/Link>/);
  assert.doesNotMatch(page, /fetch\(|createSupabase|localStorage|sessionStorage|useState|\/api\//);
});

test("preview distinguishes future capabilities from current availability", () => {
  assert.ok(page.includes("Información pública prevista"));
  assert.ok(page.includes("Información prevista, todavía no disponible"));
  for (const label of ["Estado actual", "Origen, destino", "Hitos de recogida", "Incidencias comunicables"]) assert.ok(page.includes(label));
});
