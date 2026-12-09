import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const CSS_PATH = resolve(ROOT, "app/dashboard/almacenes/wms.module.css");
const WORKSPACE_PATH = resolve(ROOT, "app/dashboard/almacenes/WmsWorkspace.tsx");
const LAYOUT_PATH = resolve(ROOT, "app/layout.tsx");

const css = readFileSync(CSS_PATH, "utf8");
const workspace = readFileSync(WORKSPACE_PATH, "utf8");
const layout = readFileSync(LAYOUT_PATH, "utf8");

test("Almacenes CSS conserva todas las clases referenciadas por WmsWorkspace", () => {
  const usedClasses = [...new Set([...workspace.matchAll(/styles\.([a-zA-Z0-9_]+)/g)].map((m) => m[1]))].sort();
  assert.ok(usedClasses.length >= 20, "WmsWorkspace debe referenciar sus clases locales");
  for (const cls of usedClasses) {
    assert.match(css, new RegExp(`\\.${cls}\\b`), `Falta regla .${cls} en wms.module.css`);
  }
});

test("Almacenes CSS contiene reglas de contención y envoltura de texto sin recorte ni overflow horizontal", () => {
  assert.doesNotMatch(css, /overflow(-x)?\s*:\s*hidden/i);
  assert.match(
    css,
    /\.page\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;/s,
  );
  assert.match(
    css,
    /\.page\s*>\s*header\s*>\s*div:has\(\[id="wms-wh-select"\]\)\s*\{[^}]*flex:\s*0 1 auto;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s,
  );
  assert.match(
    css,
    /\.panel\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;/s,
  );
  assert.match(css, /\.panelHead\s*>\s*\*\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
  assert.match(css, /\.panelHead\s+h2\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(css, /\.cards\s*\{[^}]*min-width:\s*0;/s);
  assert.match(
    css,
    /\.card\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;/s,
  );
  assert.match(
    css,
    /\.cardHeader\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;[^}]*min-width:\s*0;/s,
  );
  assert.match(css, /\.cardHeader\s*>\s*\*\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
  assert.match(css, /\.cardHeader\s+strong,\s*\.card\s+small\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(
    css,
    /\.cardHeader\s*>\s*\.badge\s*\{[^}]*white-space:\s*normal;[^}]*line-height:\s*1\.35;[^}]*overflow-wrap:\s*anywhere;[^}]*max-width:\s*100%;/s,
  );
  assert.match(
    css,
    /\.scroll\s*\{[^}]*overflow-x:\s*auto;[^}]*min-width:\s*0;[^}]*width:\s*100%;[^}]*max-width:\s*100%;/s,
  );
  assert.match(css, /\.toolbar\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
  assert.match(css, /\.inlineForm\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
  assert.match(css, /\.policyItem\s*\{[^}]*flex-wrap:\s*wrap;[^}]*min-width:\s*0;/s);
});

test("Almacenes CSS adapta tarjetas, badges, controles y padding en ≤760 px y ≤520 px", () => {
  const mq760 = css.split(/@media\s*\(max-width:\s*760px\)\s*\{/)[1]?.split(/@media\s*\(max-width:\s*520px\)/)[0] ?? "";
  const mq520 = css.split(/@media\s*\(max-width:\s*520px\)\s*\{/)[1] ?? "";

  assert.match(mq760, /\.cards,\s*\.policyGrid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);
  assert.match(
    mq760,
    /\.panelHead\s*>\s*\.badge\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;[^}]*max-width:\s*100%;/s,
  );
  assert.match(mq760, /\.toolbar\s*\{[^}]*width:\s*100%;/s);
  assert.match(
    mq760,
    /\.toolbar select,\s*\.toolbar input,\s*\.inlineForm input,\s*\.inlineForm select\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*100%;[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis;/s,
  );

  assert.match(mq520, /\.page\s*>\s*section\s*\{[^}]*padding:\s*12px;/s);
  assert.match(mq520, /\.toolbar button\s*\{[^}]*white-space:\s*normal;[^}]*height:\s*auto;[^}]*max-width:\s*100%;/s);
});

test("La integración visual conserva solo la excepción de densidad existente en <html> y mantiene E2 condicionado", () => {
  // La excepción ya existe en el candidato atómico. La prueba visual aislada
  // sigue exigiendo que su propio parche no la introduzca.
  assert.equal([...layout.matchAll(/\bsuppressHydrationWarning\b/g)].length, 1);
  assert.match(layout, /<html\b[^>]*\bsuppressHydrationWarning\b[^>]*>/);
  assert.match(layout, /<body\b[^>]*><DensityInitializer\s*\/>/);
  assert.match(workspace, /data\.e2Enabled === true/);
});
