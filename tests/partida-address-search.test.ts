import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filterPartidaAddressOptions } from "../lib/partida-address-search.ts";

const address = (id: string, values: Partial<{ code: string; name: string; address: string; postalCode: string; city: string; countryCode: string }> = {}) => ({
  id, code: id, name: "Punto ficticio", address: "Calle de prueba", postalCode: "00001", city: "Ciudad demo", countryCode: "ES", ...values,
});
const a = address("A-01", { name: "Almacén Álamo", address: "Avenida del Río", postalCode: "46001", city: "València" });
const b = address("B-02", { name: "Almacén Beta", address: "Calle Luna", postalCode: "13001", city: "Ciudad B" });
const c = address("C-03", { name: "Destino Gamma", postalCode: "69001", city: "Lyon", countryCode: "FR" });
const assigned = Object.freeze([Object.freeze(a), Object.freeze(b), Object.freeze(c)]);
const ids = (result: ReturnType<typeof filterPartidaAddressOptions>) => result.options.map(row => row.id);

test("normaliza mayúsculas, acentos y espacios; varios términos en campos distintos", () => {
  for (const q of ["  ALAMO   valencia ", "A-01 46001", "RIO es", "almacen avenida 46001"]) {
    assert.deepEqual(ids(filterPartidaAddressOptions(assigned, q, "")), ["A-01"]);
  }
  assert.deepEqual(ids(filterPartidaAddressOptions(assigned, "lyon fr 69001", "")), ["C-03"]);
});

test("consulta vacía conserva todas las opciones y su orden", () => {
  const result = filterPartidaAddressOptions(assigned, "   ", "B-02");
  assert.deepEqual(ids(result), ["A-01", "B-02", "C-03"]);
  assert.equal(result.matchingCount, 3);
  assert.equal(result.retainedSelection, false);
});

test("conserva selección asignada aunque el filtro no coincida, sin duplicar ni reordenar", () => {
  const result = filterPartidaAddressOptions(assigned, "Lyon", "A-01");
  assert.deepEqual(ids(result), ["A-01", "C-03"]);
  assert.equal(result.matchingCount, 1);
  assert.equal(result.retainedSelection, true);
  assert.deepEqual(ids(filterPartidaAddressOptions(assigned, "no existe", "B-02")), ["B-02"]);
  assert.deepEqual(ids(filterPartidaAddressOptions(assigned, "beta", "B-02")), ["B-02"]);
  assert.equal(filterPartidaAddressOptions(assigned, "beta", "B-02").retainedSelection, false);
});

test("sin cliente/uso asignado no añade opciones aunque ID seleccionado pertenezca a otra lista", () => {
  assert.deepEqual(ids(filterPartidaAddressOptions([a], "", "C-03")), ["A-01"]);
  assert.deepEqual(ids(filterPartidaAddressOptions([a], "Lyon", "C-03")), []);
  assert.deepEqual(ids(filterPartidaAddressOptions([], "", "B-02")), []);
  assert.equal(filterPartidaAddressOptions([], "", "B-02").retainedSelection, false);
});

test("sentinela de alta ad hoc no se fabrica ni aparece en los resultados filtrados", () => {
  const result = filterPartidaAddressOptions(assigned, "Luna", "__NEW_ADDRESS__");
  assert.deepEqual(ids(result), ["B-02"]);
  assert.equal(result.retainedSelection, false);
});

test("el formulario enlaza filtros independientes a asignaciones por cliente y uso, no a agenda global", () => {
  const source = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
  assert.match(source, /filterPartidaAddressOptions\(pickupOptions, pickupAddressQuery, pickupAddressId\)/);
  assert.match(source, /filterPartidaAddressOptions\(deliveryOptions, deliveryAddressQuery, deliveryAddressId\)/);
  assert.match(source, /assignment\.customerCode === customerCode && assignment\.useForPickup/);
  assert.match(source, /assignment\.customerCode === customerCode && assignment\.useForDelivery/);
  assert.equal((source.match(/<option value=\{NEW_ADDRESS_OPTION\}>/g) || []).length, 2);
  assert.equal((source.match(/type="search".*event\.key === "Enter".*event\.preventDefault\(\)/g) || []).length, 2);
  assert.equal(source.split('setPickupAddressQuery(""); setDeliveryAddressQuery("");').length - 1, 2);
});

test("A2 mantiene ambos bloques físicos y toda la navegación del formulario", () => {
  const source = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
  const markers = ["RECOGIDA · Origen físico", "Buscar punto de recogida", "Punto de recogida<select", '{pickupIsNew ? <AdHocAddressFields', "ENTREGA · Destino físico", "Buscar punto de entrega", "Punto de entrega<select", '{deliveryIsNew ? <AdHocAddressFields'];
  for (let i=1;i<markers.length;i++) assert.ok(source.indexOf(markers[i]) > source.indexOf(markers[i-1]));
  assert.equal((source.match(/<form\b/g) || []).length, 1);
  assert.match(source, /event\.key === "F4"[^\n]*keepRef\.current\?\.click\(\)/);
  assert.match(source, /event\.key === "F2"[^\n]*exitRef\.current\?\.click\(\)/);
  for(const mode of ["new","keep","exit"]) assert.equal((source.match(new RegExp(`name="saveMode" value="${mode}"`,"g"))||[]).length,1);
});
