import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  resolveEffectiveWmsPolicy, selectWmsPickingReservations, wmsPickingConfirmation,
  type WmsPolicyRecord, type WmsQuant, type WmsProduct, type WmsReservation,
} from "../lib/wms.ts";

const asOf = Date.parse("2026-12-26T09:00:00Z");
const policy = (id: string, scope: WmsPolicyRecord["scope"], params: WmsPolicyRecord["params"], extra: Partial<WmsPolicyRecord> = {}): WmsPolicyRecord => ({
  id, scope, warehouse_id: "A", owner_party_id: null, product_id: null, category_code: null,
  policy_version: 1, effective_from: "2026-11-01T00:00:00Z", superseded_at: null, params, ...extra,
});
const product: WmsProduct = {
  id: "p", sku: "P", name: "Synthetic product", category_code: "CAT", uom_base: "UN",
  gross_weight_kg: null, volume_m3: null, is_hazardous: false, is_temperature_controlled: false,
  temp_min_c: null, temp_max_c: null, shelf_life_days: null, is_batch_managed: true,
  is_serial_managed: false, owner_party_id: "owner",
};
const quant = (id: string, warehouse_id: string, extra: Partial<WmsQuant> = {}): WmsQuant => ({
  id, warehouse_id, bin_id: "bin", product_id: "p", owner_party_id: null, batch_number: "LOT",
  serial_number: null, expiry_date: null, quantity_on_hand: 10, quantity_reserved: 2, uom: "UN",
  stock_status: "AVAILABLE", flow_state: "STORED", hu_id: null, updated_at: "2026-12-25T00:00:00Z", ...extra,
});
const reservation = (id: string, quant_id: string, status: WmsReservation["status"] = "ALLOCATED"): WmsReservation => ({
  id, quant_id, status, hu_id: null, order_id: null, order_line_id: null, trip_id: null,
  batch_number: "LOT", serial_number: null, quantity: 2, uom: "UN", created_at: "2026-12-25T00:00:00Z",
});
const policies = [
  policy("base", "WAREHOUSE", { capture_lot_on_pick: false, require_label_scan_on_load: false, require_state_control_on_load: false }),
  policy("owner", "OWNER", { capture_lot_on_pick: true, require_label_scan_on_load: true, require_state_control_on_load: true }, { owner_party_id: "owner" }),
  policy("category", "CATEGORY", { capture_lot_on_pick: false }, { category_code: "CAT", owner_party_id: "owner" }),
  policy("product", "PRODUCT", { capture_lot_on_pick: true }, { product_id: "p", owner_party_id: "owner" }),
  policy("future", "PRODUCT", { capture_lot_on_pick: false }, { product_id: "p", owner_party_id: "owner", effective_from: "2026-12-27T00:00:00Z", policy_version: 2 }),
  policy("superseded", "PRODUCT", { capture_lot_on_pick: false }, { product_id: "p", owner_party_id: "owner", superseded_at: "2026-12-01T00:00:00Z", policy_version: 3 }),
  policy("other", "PRODUCT", { capture_lot_on_pick: false }, { product_id: "p", owner_party_id: "other", policy_version: 4 }),
];
const data = {
  policies, products: [product], quants: [quant("qA", "A"), quant("qB", "B"), quant("qp", "A", {product_id: "notLoaded"})],
  reservations: [reservation("rA", "qA"), reservation("rB", "qB"), reservation("rMissing", "missing"),
    reservation("rProduct", "qp"), reservation("rPicked", "qA", "PICKED")],
};

test("Picking: filtra las reservas ALLOCATED según el almacén real del quant", () => {
  const a = selectWmsPickingReservations(data, "A", asOf);
  assert.deepEqual(a.rows.map(r => r.reservation.id), ["rA", "rProduct"]);
  assert.equal(a.unresolvedCount, 1);
  assert.deepEqual(selectWmsPickingReservations(data, "B", asOf).rows.map(r => r.reservation.id), ["rB"]);
  assert.deepEqual(selectWmsPickingReservations(data, "C", asOf).rows, []);
  assert.equal(a.rows[1].policy, null, "producto no cargado: no inventar política");
});

test("Picking: aplica política de propietario, categoría y producto; excluye políticas futuras/sustituidas", () => {
  const base = resolveEffectiveWmsPolicy(policies, "A", null, null, null, asOf);
  assert.equal(base.capture_lot_on_pick, false);
  const a = selectWmsPickingReservations(data, "A", asOf);
  assert.equal(a.rows[0].policy?.capture_lot_on_pick, true, "el producto exige escanear aun si el almacén no lo exige");
  assert.equal(a.rows[0].policy?.forbid_picking_unlocated, true);
  const after = selectWmsPickingReservations(data, "A", Date.parse("2026-12-28T00:00:00Z"));
  assert.equal(after.rows[0].policy?.capture_lot_on_pick, false, "la política futura se activa solo desde su fecha");
  const explicitOwner = { ...data, quants: [quant("qA", "A", { owner_party_id: "other" })] };
  assert.equal(selectWmsPickingReservations(explicitOwner, "A", asOf).rows[0].policy?.capture_lot_on_pick, false);
});

test("Picking: el botón refleja rechazo, lote válido y ausencia de política", () => {
  const { rows } = selectWmsPickingReservations(data, "A", asOf);
  const a = rows[0], unknown = rows[1];
  assert.equal(wmsPickingConfirmation(a.reservation, a.policy, "").canConfirm, false);
  assert.equal(wmsPickingConfirmation(a.reservation, a.policy, "OTHER").canConfirm, false);
  assert.equal(wmsPickingConfirmation(a.reservation, a.policy, " LOT ").canConfirm, true);
  assert.match(wmsPickingConfirmation(a.reservation, a.policy, "OTHER").requirement, /WMS_LOT_MISMATCH/);
  assert.equal(wmsPickingConfirmation(unknown.reservation, unknown.policy, "LOT").canConfirm, false);
  const relaxed = resolveEffectiveWmsPolicy(policies, "A", null, null, null, asOf);
  assert.equal(wmsPickingConfirmation(a.reservation, relaxed, "").canConfirm, true);
  assert.equal(wmsPickingConfirmation({ batch_number: null }, a.policy, "").canConfirm, true);
});

test("Carga: política específica del propietario, sin aplicar la de producto", () => {
  const base = resolveEffectiveWmsPolicy(policies, "A", null, null, null, asOf);
  const actual = resolveEffectiveWmsPolicy(policies, "A", "owner", null, null, asOf);
  assert.equal(base.require_label_scan_on_load, false);
  assert.equal(actual.require_label_scan_on_load, true);
  assert.equal(actual.require_state_control_on_load, true);
  assert.equal(actual.capture_lot_on_pick, true);
  assert.equal(resolveEffectiveWmsPolicy(policies, "B", "owner", null, null, asOf).require_label_scan_on_load, true, "no hereda la política de A");
});

test("Pantalla usa las filas verificadas y muestra las reglas antes de confirmar", () => {
  const workspace = readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx", import.meta.url), "utf8");
  const pick = workspace.slice(workspace.indexOf("/* TAB 4: PICKING"), workspace.indexOf("/* TAB 5:"));
  assert.match(pick, /pickingReservations\.rows\.map/);
  assert.match(pick, /wmsPickingConfirmation\(res, policy, inp\.scannedBatch\)/);
  assert.match(pick, /disabled=\{!data\.canEdit \|\| busy \|\| !batchMatches\}/);
  assert.match(pick, /<small>\{pickingRule\}<\/small>/);
  assert.match(pick, /reservas sin inventario verificable/);
  assert.match(workspace, /data\.policies, hu\.warehouse_id, hu\.owner_party_id/);
  assert.match(workspace, /loadPolicy\.require_state_control_on_load && !hu\.state_controlled_at/);
  assert.match(workspace, /Escanea la etiqueta exacta antes de cargar/);
});

test("Carga: emitir etiqueta refleja el control previo que exige el servidor", () => {
  const workspace = readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx", import.meta.url), "utf8");
  const actionIndex = workspace.indexOf('void runAction("LABEL"');
  assert.ok(actionIndex > 0);
  const labelButton = workspace.slice(workspace.lastIndexOf("<button", actionIndex), actionIndex);
  const disabledExpression = labelButton.match(/disabled=\{([^}]+)\}/)?.[1];
  assert.ok(disabledExpression, "Debe existir condición disabled para emitir etiqueta");
  // Exercise the real rendered button expression rather than duplicating its condition.
  const isDisabled = new Function("data", "busy", "loadPolicy", "hu", "return (" + disabledExpression + ");");
  const required = resolveEffectiveWmsPolicy(policies, "A", "owner", null, null, asOf);
  const optional = resolveEffectiveWmsPolicy(policies, "A", null, null, null, asOf);
  assert.equal(isDisabled({ canEdit: true }, false, required, { state_controlled_at: null }), true, "el servidor rechaza la etiqueta sin control obligatorio");
  assert.equal(isDisabled({ canEdit: true }, false, required, { state_controlled_at: "2026-12-26T08:00:00Z" }), false);
  assert.equal(isDisabled({ canEdit: true }, false, optional, { state_controlled_at: null }), false);
  assert.equal(isDisabled({ canEdit: false }, false, optional, { state_controlled_at: null }), true);
  assert.equal(isDisabled({ canEdit: true }, true, optional, { state_controlled_at: null }), true);
  for (const migration of ["20261019120000_wms_c3_server_load_controls.sql", "20261208120000_wms_e2_replenishment_atomic.sql"]) {
    const sql = readFileSync(new URL("../supabase/migrations/" + migration, import.meta.url), "utf8");
    const labelBranch = sql.match(/elsif p_action = 'LABEL' then([\s\S]*?)elsif p_action = 'LOAD' then/)?.[1];
    assert.ok(labelBranch);
    assert.match(labelBranch, /fornexa_wms_effective_policy\(p_tenant, v_hu\.warehouse_id, v_hu\.owner_party_id, null\)/);
    assert.match(labelBranch, /fornexa_wms_policy_bool\(v_policy, 'require_state_control_on_load', true\)[\s\S]*?v_hu\.state_controlled_at is null[\s\S]*?raise exception 'WMS_CONTROL_PENDING'/);
  }
  assert.match(labelButton, /aria-describedby=\{`wms-label-control-\$\{hu\.id\}`\}/);
  const labelSection = workspace.slice(actionIndex, workspace.indexOf("{hu.label_issued_at &&", actionIndex));
  assert.match(labelSection, /<small id=\{`wms-label-control-\$\{hu\.id\}`\}>/);
  assert.match(labelSection, /Supera el control de estado antes de emitir la etiqueta/);
});
