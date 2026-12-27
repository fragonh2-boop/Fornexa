import { createSupabaseAdmin } from "./supabase-admin";
import { EMPTY_WMS_DATA, isHuColumnMissingError, type WmsOverviewData } from "./wms";

import type { ScopedStock, StockGridData } from "./wms-stock-grid";

export { isHuColumnMissingError };

// Compatibility fallback requires both a schema error code and the expected
// missing identifier. Permission/network errors must never appear as no stock.
function missingSchemaIdentifier(error: { code?: string; message?: string }, codes: string[], names: string[]) {
  if (!codes.includes(error.code ?? "")) return false;
  const identifiers: string[] = (error.message ?? "").match(/[a-z_][a-z_0-9]*/gi) ?? [];
  return names.some((name) => identifiers.includes(name));
}

const STOCK_LIMIT = 1000;

async function queryWmsQuants(
  tenantId: string,
  warehouseId?: string,
  countStock = false,
) {
  // The admin factory creates an independent stateless client. Keep its actual
  // origin local to the two inventory projections, rather than passing it through.
  const db = createSupabaseAdmin();
  function query(e1: boolean) {
    const options = countStock ? { count: "exact" as const } : undefined;
    const ordered = e1
      ? db.from("inventory_quants").select(
          "id,warehouse_id,bin_id,product_id,owner_party_id,batch_number,serial_number,expiry_date,quantity_on_hand,quantity_reserved,uom,stock_status,flow_state,hu_id,updated_at", options)
          .eq("tenant_id", tenantId).order("updated_at", { ascending: false })
      : db.from("inventory_quants").select(
          "id,warehouse_id,bin_id,product_id,owner_party_id,batch_number,serial_number,expiry_date,quantity_on_hand,quantity_reserved,uom,stock_status,updated_at", options)
          .eq("tenant_id", tenantId).order("updated_at", { ascending: false });
    return (warehouseId ? ordered.eq("warehouse_id", warehouseId).order("id", { ascending: true }) : ordered).limit(STOCK_LIMIT);
  }

  let result = await query(true);
  let schemaReady = true;
  if (result.error) {
    if (!missingSchemaIdentifier(result.error, ["42703", "PGRST204"], ["flow_state", "hu_id"])) {
      throw new Error("No se pudo cargar el inventario de almacenes.", { cause: result.error });
    }
    schemaReady = false;
    result = await query(false);
    if (result.error) throw new Error("No se pudo cargar el inventario de almacenes.", { cause: result.error });
  }
  const quants: WmsOverviewData["quants"] = (result.data ?? []).map((q: any) => ({
    ...q,
    quantity_on_hand: Number(q.quantity_on_hand ?? 0),
    quantity_reserved: Number(q.quantity_reserved ?? 0),
    ...(!schemaReady ? { flow_state: null, hu_id: null } : {}),
  }));
  return { quants, schemaReady, count: result.count };
}

// Only referenced IDs, deduplicated and bounded to 100 per request. Batch
// sequentially per table; the four independent tables can run concurrently.
const STOCK_MASTER_BATCH = 100;
function stockMasterIds(ids: Array<string | null | undefined>) {
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
}
async function readStockMasters<T extends { id: string }>(
  ids: string[],
  query: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  for (let offset = 0; offset < ids.length; offset += STOCK_MASTER_BATCH) {
    const chunk = ids.slice(offset, offset + STOCK_MASTER_BATCH);
    const result = await query(chunk);
    if (result.error) throw new Error("No se pudieron cargar las referencias del stock.", { cause: result.error });
    const requested = new Set(chunk);
    rows.push(...(result.data ?? []).filter(row => requested.has(row.id)));
  }
  return rows;
}
function missingStockMasters(ids: string[], rows: Array<{ id: string }>) {
  const found = new Set(rows.map(row => row.id));
  return ids.some(id => !found.has(id));
}

// The stock view reads only the selected tenant-owned warehouse. It does not
// change the operational overview or fetch any unrelated operational tables.
export async function loadWmsStock(tenantId: string, warehouseId: string): Promise<ScopedStock | null> {
  const db = createSupabaseAdmin();
  const warehouse = await db.from("warehouses").select("id")
    .eq("tenant_id", tenantId).eq("id", warehouseId).limit(1);
  if (warehouse.error) throw new Error("No se pudo verificar el almacén.", { cause: warehouse.error });
  if (!warehouse.data?.length) return null;
  const { quants, count, schemaReady } = await queryWmsQuants(tenantId, warehouseId, true);
  // Missing count is not evidence that a potentially capped result is complete.
  const partial = count == null || count !== quants.length;
  const productIds = stockMasterIds(quants.map(q => q.product_id));
  const binIds = stockMasterIds(quants.map(q => q.bin_id));
  const partyIds = stockMasterIds(quants.map(q => q.owner_party_id));
  const huIds = stockMasterIds(quants.map(q => q.hu_id));
  const [products, rawBins, parties, rawHus] = await Promise.all([
    readStockMasters<StockGridData["products"][number]>(productIds, ids =>
      db.from("products").select("id,sku,name").eq("tenant_id", tenantId).in("id", ids)),
    readStockMasters<StockGridData["bins"][number]>(binIds, ids =>
      db.from("warehouse_bins").select("id,warehouse_id,zone_id,bin_code").eq("tenant_id", tenantId).eq("warehouse_id", warehouseId).in("id", ids)),
    readStockMasters<StockGridData["parties"][number]>(partyIds, ids =>
      db.from("parties").select("id,code,legal_name").eq("tenant_id", tenantId).in("id", ids)),
    readStockMasters<StockGridData["handlingUnits"][number]>(huIds, ids =>
      db.from("handling_units").select("id,warehouse_id,code").eq("tenant_id", tenantId).eq("warehouse_id", warehouseId).in("id", ids)),
  ]);
  const bins = rawBins.filter(bin => bin.warehouse_id === warehouseId);
  const handlingUnits = rawHus.filter(hu => hu.warehouse_id === warehouseId);
  const zoneIds = stockMasterIds(bins.map(bin => bin.zone_id));
  const rawZones = await readStockMasters<StockGridData["zones"][number]>(zoneIds, ids =>
    db.from("warehouse_zones").select("id,warehouse_id,zone_code").eq("tenant_id", tenantId).eq("warehouse_id", warehouseId).in("id", ids));
  const zones = rawZones.filter(zone => zone.warehouse_id === warehouseId);
  const metadataIncomplete = missingStockMasters(productIds, products) || missingStockMasters(binIds, bins) ||
    missingStockMasters(partyIds, parties) || missingStockMasters(huIds, handlingUnits) || missingStockMasters(zoneIds, zones);
  return { warehouseId, quants, partial, schemaReady, metadataIncomplete, products, bins, zones, parties, handlingUnits };
}

export async function loadWmsData(
  tenantId: string,
  warehouseId?: string,
  options: { includeE2?: boolean } = {},
): Promise<WmsOverviewData> {
  const db = createSupabaseAdmin();

  const basePromises = [
    db
      .from("warehouses")
      .select("id,code,name,status,owner_party_id")
      .eq("tenant_id", tenantId)
      .order("code")
      .limit(500),
    db
      .from("warehouse_zones")
      .select("id,warehouse_id,zone_code,zone_name,zone_type,temperature_regime,is_active")
      .eq("tenant_id", tenantId)
      .order("zone_code")
      .limit(1000),
    db
      .from("warehouse_bins")
      .select(
        "id,warehouse_id,zone_id,bin_code,aisle,rack,shelf,bin_position,bin_type,max_weight_kg,max_volume_m3,max_pallets,is_blocked,block_reason,is_active",
      )
      .eq("tenant_id", tenantId)
      .order("bin_code")
      .limit(1000),
    db
      .from("products")
      .select(
        "id,sku,name,category_code,uom_base,gross_weight_kg,volume_m3,is_hazardous,is_temperature_controlled,temp_min_c,temp_max_c,shelf_life_days,is_batch_managed,is_serial_managed,owner_party_id",
      )
      .eq("tenant_id", tenantId)
      .order("sku")
      .limit(500),
    db
      .from("parties")
      .select("id,code,legal_name")
      .eq("tenant_id", tenantId)
      .order("code")
      .limit(500),
    db
      .from("orders")
      .select("id,code")
      .eq("tenant_id", tenantId)
      .order("code")
      .limit(500),
    db
      .from("warehouse_docks")
      .select("id,warehouse_id,code,name")
      .eq("tenant_id", tenantId)
      .order("code")
      .limit(500),
    db
      .from("dock_appointments")
      .select("id,code,warehouse_id,dock_id,direction,status,planned_start,planned_end,order_id,expedition_id")
      .eq("tenant_id", tenantId)
      .in("status", ["CONFIRMED", "CHECKED_IN", "AT_DOCK", "OPERATION_ENDED"])
      .order("planned_start", { ascending: false })
      .limit(300),
    db
      .from("inventory_movements")
      .select(
        "id,movement_number,warehouse_id,movement_type,product_id,source_bin_id,destination_bin_id,quantity,uom,batch_number,operator_id,status,completed_at,created_at",
      )
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(500),
  ];

  const baseResults = await Promise.all(basePromises);
  if (baseResults.some((r) => r.error)) {
    throw new Error("No se pudieron cargar los datos maestros de almacenes.");
  }

  const { quants: quantsData, schemaReady: quantSchemaReady } = await queryWmsQuants(tenantId, warehouseId);
  let schemaReady = quantSchemaReady;

  let policies: WmsOverviewData["policies"] = [];
  let resources: WmsOverviewData["resources"] = [];
  let handlingUnits: WmsOverviewData["handlingUnits"] = [];
  let huContents: WmsOverviewData["huContents"] = [];
  let reservations: WmsOverviewData["reservations"] = [];
  let tasks: WmsOverviewData["tasks"] = [];
  let replenishmentRules: WmsOverviewData["replenishmentRules"] = [];
  let proposals: WmsOverviewData["proposals"] = [];

  if (schemaReady) {
    const e1Results = await Promise.all([
      db
        .from("warehouse_behavior_policies")
        .select("id,warehouse_id,owner_party_id,scope,product_id,category_code,policy_version,effective_from,superseded_at,params")
        .eq("tenant_id", tenantId)
        .is("superseded_at", null)
        .order("policy_version", { ascending: false })
        .limit(500),
      db
        .from("warehouse_resources")
        .select("id,warehouse_id,code,name,resource_type,status,max_lift_height_m,max_weight_kg,certifications,shift_code,is_active")
        .eq("tenant_id", tenantId)
        .order("code")
        .limit(500),
      db
        .from("handling_units")
        .select(
          "id,warehouse_id,code,code_type,hu_type,state,current_bin_id,current_dock_id,owner_party_id,parent_hu_id,gross_weight_kg,volume_m3,label_issued_at,state_controlled_at,state_controlled_by,measured_at,measured_by,is_active,created_at,updated_at",
        )
        .eq("tenant_id", tenantId)
        .order("code")
        .limit(1000),
      db
        .from("handling_unit_contents")
        .select("id,handling_unit_id,product_id,batch_number,serial_number,expiry_date,quantity,uom")
        .eq("tenant_id", tenantId)
        .limit(1000),
      db
        .from("stock_reservations")
        .select("id,quant_id,hu_id,order_id,order_line_id,trip_id,batch_number,serial_number,quantity,uom,status,created_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(1000),
      db
        .from("warehouse_tasks")
        .select(
          "id,warehouse_id,task_type,priority,state,assigned_resource_id,source_bin_id,destination_bin_id,hu_id,product_id,quantity,uom,idempotency_key,reject_code,reject_detail,created_at,completed_at",
        )
        .eq("tenant_id", tenantId)
        .order("priority", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(1000),
    ]);

    const polRes = e1Results[0];
    const resRes = e1Results[1];
    let husRes: { data?: any; error?: any } = e1Results[2];
    const contRes = e1Results[3];
    const stRes = e1Results[4];
    const taskRes = e1Results[5];

    if (husRes.error && isHuColumnMissingError(husRes.error) && missingSchemaIdentifier(
      husRes.error, ["42703", "PGRST204"],
      ["state_controlled_at", "state_controlled_by", "measured_at", "measured_by"],
    )) {
      // Fallback without C-3 columns strictly if migration is not applied yet (MUST-2)
      husRes = await db
        .from("handling_units")
        .select(
          "id,warehouse_id,code,code_type,hu_type,state,current_bin_id,current_dock_id,owner_party_id,parent_hu_id,gross_weight_kg,volume_m3,label_issued_at,is_active,created_at,updated_at",
        )
        .eq("tenant_id", tenantId)
        .order("code")
        .limit(1000);
    }

    const e1Tables = ["warehouse_behavior_policies", "warehouse_resources", "handling_units", "handling_unit_contents", "stock_reservations", "warehouse_tasks"];
    const e1Errors = [polRes, resRes, husRes, contRes, stRes, taskRes]
      .map((result, index) => ({ error: result.error, table: e1Tables[index] }))
      .filter((result) => result.error);
    const operationalError = e1Errors.find(({ error, table }) =>
      !missingSchemaIdentifier(error, ["42P01", "PGRST205"], [table]));
    if (operationalError) {
      throw new Error("No se pudieron cargar los datos operativos de almacenes.", { cause: operationalError.error });
    }
    if (e1Errors.length > 0) {
      schemaReady = false;
    } else {
      policies = (polRes.data ?? []) as any;
      resources = (resRes.data ?? []).map((r: any) => ({
        ...r,
        max_lift_height_m: r.max_lift_height_m !== null ? Number(r.max_lift_height_m) : null,
        max_weight_kg: r.max_weight_kg !== null ? Number(r.max_weight_kg) : null,
        certifications: Array.isArray(r.certifications) ? r.certifications : [],
      }));
      handlingUnits = (husRes.data ?? []).map((h: any) => ({
        ...h,
        gross_weight_kg: h.gross_weight_kg !== null ? Number(h.gross_weight_kg) : null,
        volume_m3: h.volume_m3 !== null ? Number(h.volume_m3) : null,
        state_controlled_at: h.state_controlled_at ?? null,
        state_controlled_by: h.state_controlled_by ?? null,
        measured_at: h.measured_at ?? null,
        measured_by: h.measured_by ?? null,
      }));
      huContents = (e1Results[3].data ?? []).map((c: any) => ({
        ...c,
        quantity: Number(c.quantity ?? 0),
      }));
      reservations = (e1Results[4].data ?? []).map((s: any) => ({
        ...s,
        quantity: Number(s.quantity ?? 0),
      }));
      tasks = (e1Results[5].data ?? []).map((t: any) => ({
        ...t,
        quantity: t.quantity !== null ? Number(t.quantity) : null,
      }));
    }

    if (options.includeE2) {
      const e2Results = await Promise.all([
        db
          .from("replenishment_rules")
          .select("id,warehouse_id,product_id,destination_bin_id,min_quantity,max_quantity,reorder_quantity,consolidation,active,created_at,updated_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(500),
        db
          .from("wms_proposals")
          .select("id,warehouse_id,rule_id,product_id,source_bin_id,source_quant_id,destination_bin_id,suggested_quantity,target_hu_id,status,rejection_reason,task_id,created_by,approved_by,executed_by,created_at,updated_at")
          .eq("tenant_id", tenantId)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);

      const e2Tables = ["replenishment_rules", "wms_proposals"];
      const e2Errors = [e2Results[0].error, e2Results[1].error]
        .map((error, index) => ({ error, table: e2Tables[index] }))
        .filter((result) => result.error);

      const operationalE2Error = e2Errors.find(({ error, table }) =>
        Boolean(error) && !missingSchemaIdentifier(error!, ["42P01", "PGRST205"], [table]));

      if (operationalE2Error) {
        throw operationalE2Error.error;
      }

      if (!e2Results[0].error && e2Results[0].data) {
        replenishmentRules = e2Results[0].data.map((r: any) => ({
          ...r,
          min_quantity: Number(r.min_quantity ?? 0),
          max_quantity: Number(r.max_quantity ?? 0),
          reorder_quantity: Number(r.reorder_quantity ?? 0),
        }));
      }
      if (!e2Results[1].error && e2Results[1].data) {
        proposals = e2Results[1].data.map((p: any) => ({
          ...p,
          suggested_quantity: Number(p.suggested_quantity ?? 0),
        }));
      }
    }
  }

  const filterWh = <T extends { warehouse_id: string }>(rows: T[]): T[] =>
    warehouseId ? rows.filter((r) => r.warehouse_id === warehouseId) : rows;

  return {
    ...EMPTY_WMS_DATA,
    schemaReady,
    warehouses: (baseResults[0].data ?? []) as any,
    zones: filterWh((baseResults[1].data ?? []) as any),
    bins: filterWh(
      ((baseResults[2].data ?? []) as any[]).map((b) => ({
        ...b,
        max_weight_kg: b.max_weight_kg !== null ? Number(b.max_weight_kg) : null,
        max_volume_m3: b.max_volume_m3 !== null ? Number(b.max_volume_m3) : null,
        max_pallets: Number(b.max_pallets ?? 1),
      })),
    ),
    products: ((baseResults[3].data ?? []) as any[]).map((p) => ({
      ...p,
      gross_weight_kg: p.gross_weight_kg !== null ? Number(p.gross_weight_kg) : null,
      volume_m3: p.volume_m3 !== null ? Number(p.volume_m3) : null,
      temp_min_c: p.temp_min_c !== null ? Number(p.temp_min_c) : null,
      temp_max_c: p.temp_max_c !== null ? Number(p.temp_max_c) : null,
    })),
    parties: (baseResults[4].data ?? []) as any,
    orders: (baseResults[5].data ?? []) as any,
    docks: filterWh((baseResults[6].data ?? []) as any),
    appointments: filterWh((baseResults[7].data ?? []) as any),
    movements: filterWh(
      ((baseResults[8].data ?? []) as any[]).map((m) => ({
        ...m,
        quantity: Number(m.quantity ?? 0),
        resource_id: m.resource_id ?? null,
      })),
    ),
    quants: filterWh(quantsData),
    policies: filterWh(policies),
    resources: filterWh(resources),
    handlingUnits: filterWh(handlingUnits),
    huContents,
    reservations,
    tasks: filterWh(tasks),
    replenishmentRules: filterWh(replenishmentRules),
    proposals: filterWh(proposals),
  };
}
