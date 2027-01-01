import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { missingCmrRequiredTextFields, isCmrAdrRegimeMissing } from "../lib/cmr-required-fields.ts";

const required = [
  ["expedidor", "Expedidor"], ["destinatario", "Destinatario"],
  ["carga", "Lugar de carga"], ["entrega", "Lugar de entrega"],
  ["transportista", "Transportista"], ["mercancia", "Mercancía"], ["peso", "Peso bruto"],
] as const;
const complete = Object.fromEntries(required.map(([key]) => [key, "  prueba  "]));

test("all seven required CMR fields reject blank or whitespace without changing server presence rules", () => {
  assert.deepEqual(missingCmrRequiredTextFields({}), required.map(([, label]) => label));
  assert.deepEqual(missingCmrRequiredTextFields(complete), []);
  for (const [key,label] of required) {
    for (const value of ["", "  ", "\t\n", "\u00a0", null, undefined]) {
      assert.deepEqual(missingCmrRequiredTextFields({ ...complete, [key]: value }), [label], `${key}: ${String(value)}`);
    }
  }
});

test("shared validation exactly preserves previous server coercion and ordering, not a new numeric rule", () => {
  for (const value of [undefined, null, "", "  ", " texto ", "0", 0, -1, false, 1, []]) {
    const input = Object.fromEntries(required.map(([key]) => [key, value]));
    const previous = required.filter(([key]) => !String(input[key] ?? "").trim()).map(([, label]) => label);
    assert.deepEqual(missingCmrRequiredTextFields(input), previous);
  }
  assert.deepEqual(missingCmrRequiredTextFields({ ...complete, peso: "0" }), []);
});

test("ADR regime retains exact conditional requirement and treats whitespace as missing", () => {
  for (const adr of [undefined, "", "N", "S"]) {
    for (const adrRegime of [undefined, "", " ", "\t\n", "  1.1.3.6  "]) {
      assert.equal(isCmrAdrRegimeMissing({ adr, adrRegime }), adr === "S" && !adrRegime?.trim());
    }
  }
});

test("UI and API use the same presence rules before issuance, retaining distinct existing guards", () => {
  const ui = readFileSync(new URL("../app/dashboard/epod-cmr/nuevo/NewCmrWorkspace.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../app/api/cmr/route.ts", import.meta.url), "utf8");
  for (const source of [ui,api]) assert.match(source, /import \{ missingCmrRequiredTextFields, isCmrAdrRegimeMissing \} from "@\/lib\/cmr-required-fields";/);
  assert.match(ui, /\.\.\.missingCmrRequiredTextFields\(form\),isCmrAdrRegimeMissing\(form\)&&"Régimen ADR"/);
  assert.match(ui, /form\.source==="expedicion"&&!form\.expediciones\.length&&"Expedición"/);
  assert.match(ui, /hasValidCmrCustomerSelection\(form\.customerIds,availableCustomers\)/);
  assert.match(ui, /disabled=\{missing\.length>0\|\|issuing\|\|reviewRequired\}/);
  assert.match(ui, /Falta: \{missing\.join\(", "\)\}/);
  assert.match(ui, /if\(missing\.length\|\|issuing\|\|issued\|\|issuingRef\.current\|\|reviewRequiredRef\.current\|\|issuedRef\.current\)return;/);
  const simulationGuard = ui.indexOf('if(simulation){setNotice("Emisión simulada:');
  const issueRequest = ui.indexOf('fetch("/api/cmr"');
  assert.ok(simulationGuard >= 0 && issueRequest > simulationGuard);
  assert.match(api, /const missing = missingCmrRequiredTextFields\(input\);/);
  assert.match(api, /if \(!input\.customerIds\?\.length\) missing\.push\("Customer ID"\);/);
  assert.match(api, /if \(isCmrAdrRegimeMissing\(input\)\) missing\.push\("Régimen ADR"\);/);
  const missingResponse = api.indexOf('status: 422');
  const adminCreation = api.indexOf('const supabase = createSupabaseAdmin()');
  assert.ok(missingResponse >= 0 && adminCreation > missingResponse);
});
