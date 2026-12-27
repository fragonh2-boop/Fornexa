"use client";
import { useEffect, useMemo, useState } from "react";
import { screenButton } from "../../components/ScreenChrome";
import {
  EMPTY_STOCK_FILTERS, STOCK_GRID_PAGE_SIZES, filterStockGridRows, sortStockGridRows,
  stockGridRows, type ScopedStock, type StockGridFilters, type StockGridSortKey,
} from "@/lib/wms-stock-grid";
import type { WmsOverviewData, WmsQuant } from "@/lib/wms";
import styles from "./wms.module.css";

const columns: Array<{ key: StockGridSortKey; label: string }> = [
  { key: "sku", label: "SKU" }, { key: "product", label: "Artículo" },
  { key: "bin", label: "Ubicación" }, { key: "zone", label: "Zona" }, { key: "owner", label: "Propietario" },
  { key: "lot", label: "Lote" }, { key: "serial", label: "Serie" }, { key: "expiry", label: "Caducidad" },
  { key: "hu", label: "HU / LPN" }, { key: "physical", label: "Físico" }, { key: "reserved", label: "Reservado" },
  { key: "balance", label: "Saldo registrado" }, { key: "uom", label: "Ud." }, { key: "quality", label: "Calidad" },
  { key: "flow", label: "Flujo" }, { key: "picking", label: "Picking" },
];
const filters: Array<{ key: Exclude<keyof StockGridFilters, "search">; label: string }> = [
  { key: "zone", label: "Zona" }, { key: "owner", label: "Propietario" }, { key: "quality", label: "Calidad" },
  { key: "flow", label: "Estado de flujo" }, { key: "picking", label: "Picking" },
];
const amount = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 3 });

type StockSnapshot = { source: WmsOverviewData; warehouseId: string; result: ScopedStock | null; error: string | null };

export default function WmsStockGrid({ data, warehouseId, refreshing }: { data: WmsOverviewData; warehouseId: string; refreshing: boolean }) {
  const [snapshot, setSnapshot] = useState<StockSnapshot | null>(null);
  useEffect(() => {
    if (!warehouseId || refreshing) return;
    const controller = new AbortController();
    async function readStock() {
      try {
        const res = await fetch(`/api/wms/stock?warehouse_id=${encodeURIComponent(warehouseId)}`, {
          cache: "no-store", signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok || json.warehouseId !== warehouseId || !Array.isArray(json.quants) ||
            typeof json.partial !== "boolean" || typeof json.metadataIncomplete !== "boolean" ||
            !Array.isArray(json.products) || !Array.isArray(json.bins) || !Array.isArray(json.zones) ||
            !Array.isArray(json.parties) || !Array.isArray(json.handlingUnits) ||
            json.quants.some((q: WmsQuant) => q.warehouse_id !== warehouseId) ||
            [...json.bins, ...json.zones, ...json.handlingUnits].some(row => row.warehouse_id !== warehouseId)) {
          throw new Error("No se pudo cargar el stock del almacén.");
        }
        if (!controller.signal.aborted) setSnapshot({ source: data, warehouseId, result: json, error: null });
      } catch {
        if (!controller.signal.aborted) setSnapshot({ source: data, warehouseId, result: null, error: "No se pudo cargar el stock. Pulsa Actualizar para reintentar." });
      }
    }
    void readStock();
    return () => controller.abort();
  }, [warehouseId, data, refreshing]);
  const currentSnapshot = !refreshing && snapshot?.source === data && snapshot.warehouseId === warehouseId ? snapshot : null;
  const stock = currentSnapshot?.result;

  const [values,setValues] = useState<StockGridFilters>(EMPTY_STOCK_FILTERS);
  const [sort,setSort] = useState<{ key: StockGridSortKey; direction: "asc" | "desc" }>({ key: "sku", direction: "asc" });
  const [page,setPage] = useState(0), [size,setSize] = useState<number>(25);
  const rows = useMemo(() => stock ? stockGridRows(stock, warehouseId) : [], [stock, warehouseId]);
  const shown = useMemo(() => sortStockGridRows(filterStockGridRows(rows, values), sort.key, sort.direction), [rows, values, sort]);
  const pages = Math.max(1, Math.ceil(shown.length / size)), current = Math.min(page, pages - 1);
  function change(key: keyof StockGridFilters, value: string) { setValues(prev => ({ ...prev, [key]: value })); setPage(0); }
  if (!warehouseId || !stock) return <section className={styles.panel} aria-label="Grid de stock">
    <h2>Stock del almacén</h2>
    {currentSnapshot?.error ? <p role="alert">{currentSnapshot.error}</p> :
      <p role="status">{warehouseId ? "Cargando stock del almacén…" : "Selecciona un almacén."}</p>}
  </section>;
  return <section className={styles.panel} aria-label="Grid de stock">
    <div className={styles.panelHead}>
      <div><p className={styles.eyebrow}>INVENTARIO POR UBICACIÓN Y LOTE</p><h2>Stock del almacén</h2></div>
      <button type="button" className={screenButton.secondary} onClick={() => {setValues(EMPTY_STOCK_FILTERS);setPage(0);}}>Limpiar filtros</button>
    </div>
    <div className={styles.toolbar}>
      <label>Buscar <input aria-label="Buscar stock" value={values.search} onChange={e => change("search", e.target.value)} placeholder="SKU, lote, ubicación, HU…" /></label>
      {filters.map(({key,label}) => <label key={key}>{label} <select aria-label={`Filtrar stock por ${label}`} value={values[key]} onChange={e => change(key,e.target.value)}>
        <option value="">Todos</option>{[...new Set(rows.map(r => r[key]))].sort((a,b)=>a.localeCompare(b,"es",{numeric:true})).map(v=><option key={v}>{v}</option>)}
      </select></label>)}
    </div>
    <p role="status">{shown.length} de {rows.length} registros cargados. El saldo es físico menos reservado registrado; no suma unidades distintas. Picking es orientativo: el servidor valida disponibilidad y reglas de negocio al operar. La carga actual está limitada a 1.000 quants del almacén seleccionado. Los datos maestros no cargados se identifican en las filas.</p>
    {stock.partial && <p role="status">Carga parcial: los filtros y páginas solo cubren los registros recibidos; puede haber más stock en este almacén.</p>}
    {stock.metadataIncomplete && <p role="status">Referencias incompletas: faltan datos maestros de algunos registros; la búsqueda por nombre o código puede no encontrarlos.</p>}
    <div className={`${styles.scroll} ${styles.stockGridScroll}`} role="region" aria-label="Desplazar grid de stock" tabIndex={0}>
      <table className={`${styles.table} ${styles.stockGrid}`} aria-label="Stock físico, reservado y saldo por registro">
        <thead><tr>{columns.map(({key,label})=><th key={key} scope="col" aria-sort={sort.key===key ? (sort.direction==="asc"?"ascending":"descending") : "none"}>
          <button type="button" className={styles.gridSort} onClick={() => {setSort({key,direction:sort.key===key&&sort.direction==="asc"?"desc":"asc"});setPage(0);}}>{label}{sort.key===key ? (sort.direction==="asc"?" ↑":" ↓") : ""}</button>
        </th>)}</tr></thead>
        <tbody>
          {shown.length===0&&<tr><td colSpan={columns.length}>{stock.partial || stock.metadataIncomplete ? "No hay coincidencias entre los registros y referencias cargados; no se puede descartar más stock." : "No hay registros con estos filtros."}</td></tr>}
          {shown.slice(current*size,(current+1)*size).map(row=><tr key={row.id}>{columns.map(({key})=>{
            const value=row[key];
            return <td key={key}>{key==="picking" ? <><span className={`${styles.badge} ${row.picking==="Candidato"?styles.badgeOk:styles.badgeWarn}`}>{row.picking}</span><small>{row.reason}</small></> : typeof value==="number" ? (Number.isFinite(value) ? amount.format(value) : "—") : value || "—"}</td>;
          })}</tr>)}
        </tbody>
      </table>
    </div>
    <div className={styles.toolbar}>
      <label>Filas por página <select value={size} onChange={e=>{setSize(Number(e.target.value));setPage(0);}}>{STOCK_GRID_PAGE_SIZES.map(n=><option key={n}>{n}</option>)}</select></label>
      <button type="button" className={screenButton.secondary} disabled={current===0} onClick={()=>setPage(current-1)}>Anterior</button>
      <span>Página {current+1} de {pages}</span>
      <button type="button" className={screenButton.secondary} disabled={current>=pages-1} onClick={()=>setPage(current+1)}>Siguiente</button>
    </div>
  </section>;
}
