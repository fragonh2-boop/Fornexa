import type { WmsOverviewData, WmsQuant } from "./wms.ts";

// Minimal read model for the scoped Stock endpoint; operational masters stay separate.
export type StockGridData = {
  quants: WmsQuant[];
  products: Array<Pick<WmsOverviewData["products"][number], "id" | "sku" | "name">>;
  bins: Array<Pick<WmsOverviewData["bins"][number], "id" | "warehouse_id" | "zone_id" | "bin_code">>;
  zones: Array<Pick<WmsOverviewData["zones"][number], "id" | "warehouse_id" | "zone_code">>;
  parties: WmsOverviewData["parties"];
  handlingUnits: Array<Pick<WmsOverviewData["handlingUnits"][number], "id" | "warehouse_id" | "code">>;
};
export type ScopedStock = StockGridData & {
  warehouseId: string;
  partial: boolean;
  metadataIncomplete: boolean;
  schemaReady: boolean;
};

export type StockGridRow = {
  id: string;
  sku: string;
  product: string;
  bin: string;
  zone: string;
  owner: string;
  lot: string;
  serial: string;
  expiry: string;
  hu: string;
  physical: number;
  reserved: number;
  balance: number | null;
  uom: string;
  quality: string;
  flow: string;
  picking: "Candidato" | "Bloqueado" | "Sin verificar";
  reason: string;
};

export type StockGridFilters = { search: string; zone: string; owner: string; quality: string; flow: string; picking: string };
export const EMPTY_STOCK_FILTERS: StockGridFilters = { search: "", zone: "", owner: "", quality: "", flow: "", picking: "" };
export type StockGridSortKey = Exclude<keyof StockGridRow, "id" | "reason">;
export const STOCK_GRID_PAGE_SIZES = [25, 50, 100] as const;

// A shareable entry point only; unrecognised or repeated query values keep the map.
export function initialWmsStockTab(tab: string | string[] | undefined): "Stock" | "Mapa y Ubicaciones" {
  return tab === "stock" ? "Stock" : "Mapa y Ubicaciones";
}

export function stockGridRows(
  data: StockGridData,
  warehouseId: string,
): StockGridRow[] {
  const productById = new Map(data.products.map(p => [p.id, p]));
  const binById = new Map(data.bins.filter(b => b.warehouse_id === warehouseId).map(b => [b.id, b]));
  const zoneById = new Map(data.zones.filter(z => z.warehouse_id === warehouseId).map(z => [z.id, z]));
  const partyById = new Map(data.parties.map(p => [p.id, p]));
  const huById = new Map(data.handlingUnits.filter(h => h.warehouse_id === warehouseId).map(h => [h.id, h]));
  const code = (q: WmsQuant, balance: number | null, valid: boolean): Pick<StockGridRow, "picking" | "reason"> => {
    if (!valid) return { picking: "Sin verificar", reason: "Faltan datos de artículo, ubicación o cantidad." };
    if (q.flow_state !== "STORED" && q.flow_state !== "RESERVED") {
      return { picking: "Bloqueado", reason: "Stock sin ubicar o en un estado no apto para picking." };
    }
    if (q.stock_status !== "AVAILABLE" && q.stock_status !== "RESERVED") {
      return { picking: "Bloqueado", reason: "Estado de calidad no disponible." };
    }
    if (balance === null || balance <= 0) return { picking: "Bloqueado", reason: "Sin saldo registrado." };
    return { picking: "Candidato", reason: "El servidor valida reservas, lote, caducidad y políticas al operar." };
  };
  return data.quants.filter(q => q.warehouse_id === warehouseId).map(q => {
    const product = productById.get(q.product_id), bin = binById.get(q.bin_id);
    const zone = bin?.zone_id ? zoneById.get(bin.zone_id) : undefined;
    const owner = q.owner_party_id ? partyById.get(q.owner_party_id) : undefined;
    const hu = q.hu_id ? huById.get(q.hu_id) : undefined;
    const valid = Number.isFinite(q.quantity_on_hand) && Number.isFinite(q.quantity_reserved) &&
      q.quantity_on_hand >= 0 && q.quantity_reserved >= 0 && q.quantity_reserved <= q.quantity_on_hand;
    const balance = valid ? Math.round((q.quantity_on_hand - q.quantity_reserved) * 1000) / 1000 : null;
    return {
      id: q.id, sku: product?.sku ?? "Sin artículo cargado", product: product?.name ?? "",
      bin: bin?.bin_code ?? "Ubicación no cargada", zone: zone?.zone_code ?? (bin && !bin.zone_id ? "Sin zona" : "Zona no cargada"),
      owner: owner ? `${owner.code} · ${owner.legal_name}` : q.owner_party_id ? "Propietario no cargado" : "Sin propietario",
      lot: q.batch_number ?? "", serial: q.serial_number ?? "", expiry: q.expiry_date ?? "",
      hu: hu?.code ?? (q.hu_id ? "HU no cargada" : ""), physical: q.quantity_on_hand,
      reserved: q.quantity_reserved, balance, uom: q.uom, quality: q.stock_status,
      flow: q.flow_state ?? "NULL · Legado",
      ...code(q, balance, valid && !!product && !!bin),
    };
  });
}
const searchable = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");

export function filterStockGridRows(rows: StockGridRow[], filters: StockGridFilters) {
  const query = searchable(filters.search.trim());
  return rows.filter(r =>
    (!filters.zone || r.zone === filters.zone) &&
    (!filters.owner || r.owner === filters.owner) &&
    (!filters.quality || r.quality === filters.quality) &&
    (!filters.flow || r.flow === filters.flow) &&
    (!filters.picking || r.picking === filters.picking) &&
    (!query || searchable([r.sku, r.product, r.bin, r.zone, r.owner, r.lot, r.serial, r.hu].join(" ")).includes(query)),
  );
}

export function sortStockGridRows(rows: StockGridRow[], key: StockGridSortKey, direction: "asc" | "desc") {
  return [...rows].sort((a,b) => {
    const x = a[key], y = b[key];
    if (x === null || y === null) return x === y ? a.id.localeCompare(b.id) : x === null ? 1 : -1;
    const result = typeof x === "number" && typeof y === "number"
      ? x - y
      : String(x).localeCompare(String(y), "es", { numeric: true, sensitivity: "base" });
    return (direction === "asc" ? result : -result) || a.id.localeCompare(b.id);
  });
}
