import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../app/components/DataGrid.tsx", import.meta.url), "utf8");
const begin = source.indexOf("function text("), end = source.indexOf("export default function DataGrid");
assert.ok(begin >= 0 && end > begin);
const helpers = source.slice(begin, end).replaceAll(": GridRow[string]", "");
const filter = source.match(/const processed = useMemo\(\(\) => \{([\s\S]*?)\n  \}, \[rows, columns, query, filters, sort\]\);/);
const empty = source.match(/\{!processed\.length && <div className=\{styles\.empty\}>\{([^}]+)\}<\/div>\}/);
assert.ok(filter && empty, "evaluate the actual processing and empty JSX expression");

const rows = [{ id: "A", estado: "Planificado" }, { id: "B", estado: "Cancelado" }];
const columns = [{ key: "id" }, { key: "estado" }];
const emptyMessage = "No hay expedientes todavía.";

function evaluate(input: typeof rows, query = "", filters: Record<string, string> = {}, sort: object | null = null, message = emptyMessage) {
  const processed = vm.runInNewContext(`${helpers}\n(function(){${filter![1]}})()`, { rows: input, columns, query, filters, sort });
  const label = vm.runInNewContext(`!processed.length ? (${empty![1]}) : null`, { processed, rows: input, emptyMessage: message });
  return { processed, label };
}

test("source-empty preserves the caller's message, even with active filters", () => {
  assert.equal(evaluate([]).label, emptyMessage);
  assert.equal(evaluate([], "A", { estado: "Planificado" }).label, emptyMessage);
  assert.equal(evaluate([], "", {}, null, "No hay resultados.").label, "No hay resultados.");
});

test("global search without a match distinguishes filtered empty", () => {
  const result = evaluate(rows, "inexistente");
  assert.equal(result.processed.length, 0);
  assert.equal(result.label, "No hay resultados con los filtros actuales.");
});

test("column filter without a match distinguishes filtered empty", () => {
  const result = evaluate(rows, "", { estado: "Entregado" });
  assert.equal(result.processed.length, 0);
  assert.equal(result.label, "No hay resultados con los filtros actuales.");
});

test("combined search and column filter with no intersection distinguishes filtered empty", () => {
  assert.equal(evaluate(rows, "Planificado", { estado: "Cancelado" }).label, "No hay resultados con los filtros actuales.");
});

test("a matching row hides the empty message and retains original row index", () => {
  const result = evaluate(rows, "", { estado: "Cancelado" });
  assert.equal(result.label, null);
  assert.equal(result.processed.length, 1);
  assert.equal(result.processed[0].index, 1);
});

test("clearing filters restores rows and sorting preserves link indices", () => {
  assert.equal(evaluate(rows).label, null);
  assert.equal(evaluate(rows).processed.length, 2);
  const sorted = evaluate(rows, "", {}, { key: "estado", direction: "asc" });
  assert.equal(sorted.label, null);
  assert.equal(sorted.processed[0].index, 1);
  assert.equal(sorted.processed[1].index, 0);
  assert.equal(rows[0].id, "A");
});
