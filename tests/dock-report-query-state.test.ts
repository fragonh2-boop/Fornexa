import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const report = readFileSync(new URL("../app/dashboard/muelles/DockReports.tsx", import.meta.url), "utf8");

type Warehouse = {id: string};
const warehouses = [{id:"W1"},{id:"W2"}];
function testRender(queryReady: boolean, truncated: boolean, warehouse: string, rows: Warehouse[] = warehouses) {
  // Evaluate the source's actual selection and report visibility expressions.
  // Legacy report JSX is unconditional, hence the true fallback for the regression.
  const wid = report.match(/const wid = ([^,\n]+),/)?.[1];
  assert.ok(wid);
  const available = report.match(/const warehouseAvailable = ([^;]+);/)?.[1] ?? "true";
  const ready = report.match(/const reportReady = ([^;]+);/)?.[1] ?? "true";
  const selection = report.match(/<select value=\{([^}]+)\}/)?.[1];
  assert.ok(selection);
  return Function("queryReady", "data", "warehouse", `const wid = ${wid}; const warehouseAvailable = ${available}; const reportReady = ${ready}; return {wid, reportReady, selection: ${selection}};`)(queryReady, {truncated, warehouses:rows}, warehouse);
}

test("dock reports do not render old numbers for an unconfirmed period or failed initial query", () => {
  assert.equal(testRender(false,false,"W1").reportReady,false);
  assert.equal(testRender(false,false,"",[]).reportReady,false);
  assert.match(report,/!loading && !queryReady && \([\s\S]*?La consulta del periodo no está confirmada/);
});

test("dock reports do not present incomplete query totals as completed reports", () => {
  assert.equal(testRender(true,true,"W1").reportReady,false);
  assert.match(report,/queryReady && data\.truncated && \([\s\S]*?Informe incompleto/);
});

test("dock report selection never silently switches a removed warehouse", () => {
  assert.deepEqual(testRender(true,false,"W9"),{wid:"W9",reportReady:false,selection:""});
  assert.deepEqual(testRender(true,false,"",[]),{wid:"",reportReady:false,selection:""});
  assert.match(report,/!warehouseAvailable && <option value="" disabled>Selecciona un almacén/);
});

test("complete reports still show real zero and all five report surfaces only within the guard", () => {
  assert.deepEqual(testRender(true,false,""),{wid:"W1",reportReady:true,selection:"W1"});
  assert.deepEqual(testRender(true,false,"W2"),{wid:"W2",reportReady:true,selection:"W2"});
  const body = report.match(/\{reportReady && <>\s*([\s\S]+?)\s*<\/>\}/)?.[1];
  assert.ok(body);
  for (const witness of ["<MetricGrid", "Utilización por muelle", "<h2>Estados</h2>", "<h2>Puntualidad y espera</h2>", "<h2>Causas registradas</h2>", "Sin causas registradas.", "value: kpis.noShows"]) {
    assert.ok(body.includes(witness), witness);
  }
  assert.equal(body.match(/<section/g)?.length, 4);
  assert.match(report,/\{reportReady && <>\s*<MetricGrid[\s\S]*?<\/>\}\s*<\/main>/);
});
