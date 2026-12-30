import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const list = source("app/dashboard/expediciones/ExpedicionesListView.tsx");
const loader = source("app/dashboard/expediciones/page.tsx");
const tower = source("app/dashboard/page.tsx");

function capture(text: string, pattern: RegExp): string {
  const match = text.match(pattern);
  assert.ok(match?.[1], "No se encontró el contrato en el código");
  return match[1];
}

const listExpression = capture(list, /const activos = (.*);/);
const statusLabels = vm.runInNewContext("(" + capture(loader, /const STATUS_LABELS: Record<string, string> = (\{[\s\S]*?\});/) + ")") as Record<string, string>;
const excluded = capture(tower, /count\("expeditions"\)\.not\("status", "in", "\(([^)]*)\)"\)/).split(",");
const countList = (items: { estado: string }[]) => vm.runInNewContext(listExpression, { items });

test("Expediciones: activos coincide con el criterio de Control Tower en los siete estados", () => {
  assert.deepEqual(Object.keys(statusLabels).sort(), ["ASSIGNED", "CANCELLED", "CLOSED", "DELIVERED", "DRAFT", "IN_TRANSIT", "PLANNED"]);
  assert.deepEqual(excluded, ["DELIVERED", "CLOSED", "CANCELLED"]);
  for (const [status, estado] of Object.entries(statusLabels)) {
    assert.equal(countList([{ estado }]), excluded.includes(status) ? 0 : 1, status);
  }
  assert.equal(countList(Object.values(statusLabels).map(estado => ({ estado }))), 4);
  assert.equal(countList([]), 0);
});

test("El indicador cuenta documentos CMR totales y no presume emisión", () => {
  assert.match(tower, /^\s*count\("cmr_documents"\),$/m);
  assert.equal((tower.match(/count\("cmr_documents"\)/g) ?? []).length, 1);
  assert.match(tower, /select\("id", \{ count: "exact", head: true \}\)\.eq\("tenant_id", tenant\)/);
  assert.doesNotMatch(tower, /CMR emitidos/);
  const metrics = capture(tower, /return \{\s*metrics: (\[[\s\S]*?\]),\s*shipments, parts, trips,/);
  const result = vm.runInNewContext(metrics, {
    activeExpeditions: { count: 4 }, openOrders: { count: 2 },
    runningTrips: { count: 1 }, cmrs: { count: 6 },
  }) as string[][];
  assert.equal(result[3][0], "6");
  assert.equal(result[3][1], "Documentos CMR");
});

test("Control Tower conserva la etiqueta correcta en vacío y en lectura fallida", () => {
  const labels = capture(tower, /const METRIC_LABELS = (\[[^\n]*\]);/);
  const result = vm.runInNewContext("const METRIC_LABELS = " + labels + ";\n" +
    "({ empty: " + capture(tower, /const EMPTY: Overview = (\{[^\n]*\});/) +
    ", unavailable: " + capture(tower, /const UNAVAILABLE: Overview = (\{[^\n]*\});/) + " })") as {
      empty: { metrics: string[][] }; unavailable: { metrics: string[][]; readError: boolean };
    };
  assert.equal(result.empty.metrics[3][0], "0");
  assert.equal(result.empty.metrics[3][1], "Documentos CMR");
  assert.equal(result.unavailable.metrics[3][0], "—");
  assert.equal(result.unavailable.metrics[3][1], "Documentos CMR");
  assert.equal(result.unavailable.readError, true);
});
