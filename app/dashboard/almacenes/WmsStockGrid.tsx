"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { screenButton } from "../../components/ScreenChrome";
import {
  EMPTY_STOCK_FILTERS, STOCK_GRID_PAGE_SIZES, STOCK_GRID_COLUMNS, STOCK_GRID_ALL_COLUMNS, STOCK_GRID_OPERATION_COLUMNS,
  filterStockGridRows, sortStockGridRows, stockGridRows, stockVisibleColumns, filterStockColumns,
  stockColumnValue, stockColumnLabel, stockColumnChoiceMatches, stockExpiryLabel, stockColumnChoices, stockSetColumnFilter,
  type ScopedStock, type StockGridSortKey, type StockGridRow, type StockColumnFilters, type StockColumnValue, type StockColumnSelectionMode,
} from "@/lib/wms-stock-grid";
import type { WmsOverviewData, WmsQuant } from "@/lib/wms";
import styles from "./wms.module.css";

const amount = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 3 });
const columnLabel = (key: StockGridSortKey) => STOCK_GRID_COLUMNS.find(column => column.key === key)?.label ?? key;
const displayValue = (value: StockColumnValue, key?: StockGridSortKey) => {
  if (value === null || value === "") return "—";
  if (typeof value === "number") return amount.format(value);
  return key === "expiry" ? stockExpiryLabel(value) : value;
};

type FilterMenu = { key: StockGridSortKey; anchor: HTMLButtonElement; left: number; top: number; width: number; maxHeight: number };
type ColumnChoice = { value: StockColumnValue; count: number; unavailable?: true };

function ColumnFilterMenu({ menu, choices, selection, onApply, onClose, onSort }: {
  menu: FilterMenu;
  choices: ColumnChoice[];
  selection: readonly StockColumnValue[] | undefined;
  onApply: (selected: StockColumnValue[], universe: StockColumnValue[], mode: StockColumnSelectionMode) => void;
  onClose: (restoreFocus: boolean) => void;
  onSort: (direction: "asc" | "desc") => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const universe = useMemo(() => choices.map(choice => choice.value), [choices]);
  const [selected, setSelected] = useState<StockColumnValue[]>(() => [...(selection ?? universe)]);
  const [mode, setMode] = useState<StockColumnSelectionMode>("custom");
  const checked = useMemo(() => new Set(selected), [selected]);
  const visible = useMemo(() => choices.filter(choice => stockColumnChoiceMatches(choice.value, query, menu.key)), [choices, query, menu.key]);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    input.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !menu.anchor.contains(event.target)) {
        closeRef.current(false);
      }
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeRef.current(true); }
    };
    const resize = () => closeRef.current(true);
    document.addEventListener("pointerdown", dismiss);
    // Escape closes the menu before native fullscreen is exited, if the browser allows it.
    document.addEventListener("keydown", keyboard, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", keyboard, true);
      window.removeEventListener("resize", resize);
    };
  }, [menu.anchor]);
  const everyVisible = visible.length > 0 && visible.every(choice => checked.has(choice.value));
  function toggleVisible() {
    setMode("custom");
    setSelected(previous => {
      const next = new Set(previous);
      for (const choice of visible) {
        if (everyVisible) next.delete(choice.value);
        else next.add(choice.value);
      }
      return [...next];
    });
  }
  return <div ref={panel} id="wms-stock-column-filter-menu" role="dialog" aria-label={`Filtrar ${columnLabel(menu.key)}`} className={styles.stockFilterMenu}
    style={{ left: menu.left, top: menu.top, width: menu.width, maxHeight: menu.maxHeight }}>
    <div className={styles.stockMenuHeading}><strong>{columnLabel(menu.key)}</strong>
      <button type="button" className={styles.stockIconButton} aria-label="Cerrar filtro" onClick={() => onClose(true)}>×</button></div>
    <div className={styles.stockMenuSort}>
      <button type="button" onClick={() => onSort("asc")}>↑ Ascendente</button>
      <button type="button" onClick={() => onSort("desc")}>↓ Descendente</button>
    </div>
    <label className={styles.stockMenuSearch}>Buscar valores<input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar en la columna" /></label>
    <div className={styles.stockMenuActions}>
      <button type="button" onClick={() => { setSelected([...universe]); setMode("all"); }}>Todos</button>
      <button type="button" onClick={() => { setSelected([]); setMode("none"); }}>Ninguno</button>
      <button type="button" disabled={!visible.length} onClick={toggleVisible}>{everyVisible ? "Quitar visibles" : "Marcar visibles"}</button>
    </div>
    <div className={styles.stockChoiceList} role="group" aria-label="Valores de la columna">
      {visible.map(choice => <label key={JSON.stringify(choice.value)} className={styles.stockChoice}>
        <input type="checkbox" checked={checked.has(choice.value)} onChange={() => { setMode("custom"); setSelected(previous =>
          previous.includes(choice.value) ? previous.filter(value => value !== choice.value) : [...previous, choice.value]); }} />
        <span>{menu.key === "expiry" && choice.value !== null && choice.value !== "" ? displayValue(choice.value, menu.key) : stockColumnLabel(choice.value)}{choice.unavailable && <small> · Fuera de la carga actual</small>}</span><small>{choice.count}</small>
      </label>)}
      {!visible.length && <small>No hay valores en la muestra cargada.</small>}
    </div>
    <small className={styles.stockMenuCount}>{selected.length} de {universe.length} seleccionados · recuento de registros cargados</small>
    <div className={styles.stockMenuFooter}>
      <button type="button" className={screenButton.secondary} onClick={() => onClose(true)}>Cancelar</button>
      <button type="button" className={screenButton.primary} onClick={() => onApply(selected, universe, mode)}>Aplicar filtro</button>
    </div>
  </div>;
}

function StockInspector({ row, onClose }: { row: StockGridRow; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeButton.current?.focus(); }, [row.id]);
  return <aside id="wms-stock-inspector" className={styles.stockInspector} aria-label="Detalle del registro seleccionado" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <div className={styles.stockInspectorHeading}>
      <div><small>DETALLE DE STOCK</small><h3>{row.sku}</h3><span>{row.product || "Artículo no cargado"}</span></div>
      <button ref={closeButton} type="button" className={styles.stockIconButton} onClick={onClose} aria-label="Cerrar detalle">×</button>
    </div>
    <p className={styles.stockInspectorNotice}>{row.picking}: {row.reason}</p>
    <dl>{STOCK_GRID_COLUMNS.filter(column => !["sku", "product"].includes(column.key)).map(column => (
      <div key={column.key}><dt>{column.label}</dt><dd>{displayValue(stockColumnValue(row, column.key), column.key)}</dd></div>
    ))}</dl>
    <small>El saldo registrado no es disponibilidad garantizada. Las operaciones mantienen sus validaciones de servidor.</small>
  </aside>;
}

type StockSnapshot = { source: WmsOverviewData; warehouseId: string; result: ScopedStock | null; error: string | null };

type StockGridProps = { data: WmsOverviewData; warehouseId: string; refreshing: boolean; refreshRevision: number };

// Only the view survives a refresh. The snapshot, page and transient panels belong
// to the keyed request component and are discarded even if the overview reload fails.
function useStockGridView() {
  const [search, setSearch] = useState("");
  const [columnFilters, setColumnFilters] = useState<StockColumnFilters>({});
  const [visibleKeys, setVisibleKeys] = useState<StockGridSortKey[]>(STOCK_GRID_OPERATION_COLUMNS);
  const [sort,setSort] = useState<{ key: StockGridSortKey; direction: "asc" | "desc" }>({ key: "sku", direction: "asc" });
  const [size,setSize] = useState<number>(25);
  return { search, setSearch, columnFilters, setColumnFilters, visibleKeys, setVisibleKeys, sort, setSort, size, setSize };
}

export default function WmsStockGrid({ data, warehouseId, refreshing, refreshRevision }: StockGridProps) {
  const view = useStockGridView();
  return <StockGridRequest key={`${refreshRevision}:${refreshing}`} data={data} warehouseId={warehouseId} refreshing={refreshing} view={view} />;
}

function StockGridRequest({ data, warehouseId, refreshing, view }: Omit<StockGridProps, "refreshRevision"> & { view: ReturnType<typeof useStockGridView> }) {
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
            typeof json.partial !== "boolean" || typeof json.metadataIncomplete !== "boolean" || typeof json.schemaReady !== "boolean" ||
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

  const { search, setSearch, columnFilters, setColumnFilters, visibleKeys, setVisibleKeys, sort, setSort, size, setSize } = view;
  const [page,setPage] = useState(0);
  const [menu, setMenu] = useState<FilterMenu | null>(null);
  const [inspectorId, setInspectorId] = useState<string | null>(null);
  const inspectorTrigger = useRef<HTMLButtonElement | null>(null);
  const rows = useMemo(() => stock ? stockGridRows(stock, warehouseId) : [], [stock, warehouseId]);
  const searchRows = useMemo(() => filterStockGridRows(rows, { ...EMPTY_STOCK_FILTERS, search }), [rows, search]);
  const shown = useMemo(() => sortStockGridRows(filterStockColumns(searchRows, columnFilters), sort.key, sort.direction), [searchRows, columnFilters, sort]);
  const columns = useMemo(() => stockVisibleColumns(visibleKeys), [visibleKeys]);
  const choices = useMemo(() => menu ? stockColumnChoices(rows, searchRows, columnFilters, menu.key) : [], [rows, searchRows, columnFilters, menu]);
  const pages = Math.max(1, Math.ceil(shown.length / size)), current = Math.min(page, pages - 1);
  const pageRows = shown.slice(current * size, (current + 1) * size);
  const selectedRow = pageRows.find(row => row.id === inspectorId);
  const activeFilters = STOCK_GRID_ALL_COLUMNS.filter(key => columnFilters[key] !== undefined);
  const tableWidth = columns.reduce((total, column) => total + column.width, 0);
  function closeMenu(restoreFocus: boolean) {
    if (restoreFocus && menu?.anchor.isConnected) menu.anchor.focus();
    setMenu(null);
  }
  function openMenu(key: StockGridSortKey, anchor: HTMLButtonElement) {
    if (menu?.key === key) { closeMenu(true); return; }
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(290, Math.max(160, window.innerWidth - 16));
    const maxHeight = Math.min(460, Math.max(180, window.innerHeight - 16));
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - maxHeight - 8));
    setMenu({ key, anchor, left, top, width, maxHeight });
  }
  function resetPage() { setPage(0); setInspectorId(null); }
  function clearColumn(key: StockGridSortKey) {
    setColumnFilters(previous => { const next = { ...previous }; delete next[key]; return next; });
    resetPage();
  }
  function clearFilters() { closeMenu(false); setSearch(""); setColumnFilters({}); resetPage(); }
  function chooseSort(key: StockGridSortKey, direction: "asc" | "desc") {
    setSort({ key, direction }); resetPage(); closeMenu(true);
  }
  function setView(next: StockGridSortKey[]) {
    closeMenu(false);
    setVisibleKeys(next);
    if (!stockVisibleColumns(next).some(column => column.key === sort.key)) setSort({ key: "sku", direction: "asc" });
    resetPage();
  }
  function closeInspector() {
    setInspectorId(null);
    if (inspectorTrigger.current?.isConnected) inspectorTrigger.current.focus();
  }
  if (!warehouseId || !stock) return <section className={styles.stockGridPanel} aria-label="Grid de stock">
    <h2>Stock del almacén</h2>
    {currentSnapshot?.error ? <p role="alert">{currentSnapshot.error}</p> :
      <p role="status">{warehouseId ? "Cargando stock del almacén…" : "Selecciona un almacén."}</p>}
  </section>;
  return <section className={styles.stockGridPanel} aria-label="Grid de stock">
    <div className={styles.stockToolbar}>
      <label className={styles.stockSearch}>Buscar <input aria-label="Buscar stock" value={search} onChange={event => { setSearch(event.target.value); resetPage(); closeMenu(false); }} placeholder="SKU, lote, ubicación, HU…" /></label>
      <button type="button" className={screenButton.secondary} onClick={clearFilters}>Limpiar filtros{activeFilters.length ? ` (${activeFilters.length})` : ""}</button>
      <div className={styles.stockViewControls}>
        <button type="button" className={screenButton.secondary} aria-pressed={visibleKeys.length === STOCK_GRID_ALL_COLUMNS.length} onClick={() => setView(STOCK_GRID_ALL_COLUMNS)}>Vista completa</button>
        <button type="button" className={screenButton.secondary} aria-pressed={visibleKeys.length === STOCK_GRID_OPERATION_COLUMNS.length && STOCK_GRID_OPERATION_COLUMNS.every(key => visibleKeys.includes(key))} onClick={() => setView(STOCK_GRID_OPERATION_COLUMNS)}>Vista operativa</button>
        <details className={styles.stockColumnChooser}>
          <summary>Columnas ({columns.length})</summary>
          <div className={styles.stockColumnChooserList}>{STOCK_GRID_COLUMNS.map(column => {
            const pinned = "pinned" in column && column.pinned;
            return <label key={column.key}><input type="checkbox" checked={pinned || visibleKeys.includes(column.key)} disabled={pinned}
              onChange={() => setView(visibleKeys.includes(column.key) ? visibleKeys.filter(key => key !== column.key) : [...visibleKeys, column.key])} />
              {column.label}{pinned ? " · fija" : ""}</label>;
          })}</div>
        </details>
      </div>
    </div>
    {activeFilters.length > 0 && <div className={styles.stockActiveFilters} aria-label="Filtros activos">
      {activeFilters.map(key => <button key={key} type="button" onClick={() => clearColumn(key)} aria-label={`Quitar filtro de ${columnLabel(key)}`}>
        {columnLabel(key)}: {columnFilters[key]?.length ?? 0} valores <span aria-hidden="true">×</span>
      </button>)}
    </div>}
    <div className={styles.stockStatus} role="status">
      <strong>{shown.length} de {rows.length} registros cargados</strong>
      <span>Límite: 1.000 quants del almacén seleccionado.</span>
      {stock.partial && <span className={styles.stockWarning}>Carga parcial: los filtros y páginas solo cubren los registros recibidos; puede haber más stock.</span>}
      {stock.metadataIncomplete && <span className={styles.stockWarning}>Referencias incompletas: faltan datos maestros de algunos registros; la búsqueda puede no encontrarlos.</span>}
      {!stock.schemaReady && <span className={styles.stockWarning}>Esquema legado: Flujo y HU no verificados. Los campos ausentes no confirman su estado operativo.</span>}
    </div>
    <div className={selectedRow ? `${styles.stockGridBody} ${styles.stockGridWithInspector}` : styles.stockGridBody}>
      <div className={`${styles.scroll} ${styles.stockGridScroll}`} role="region" aria-label="Desplazar grid de stock" tabIndex={0} onScroll={() => { if (menu) closeMenu(false); }}>
        <table className={`${styles.table} ${styles.stockGrid}`} style={{ minWidth: tableWidth, width: tableWidth }} aria-label="Stock físico, reservado y saldo por registro">
          <colgroup>{columns.map(column => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
          <thead><tr>{columns.map(({key,label}) => <th key={key} scope="col" data-stock-column={key} aria-sort={sort.key===key ? (sort.direction==="asc"?"ascending":"descending") : "none"}>
            <div className={styles.stockColumnHead}>
              <button type="button" className={styles.gridSort} onClick={() => chooseSort(key, sort.key===key && sort.direction==="asc"?"desc":"asc")}>{label}{sort.key===key ? (sort.direction==="asc"?" ↑":" ↓") : ""}</button>
              <button type="button" className={`${styles.stockFilterButton} ${columnFilters[key]!==undefined ? styles.stockFilterActive : ""}`}
                aria-label={`Filtrar ${label}${columnFilters[key]!==undefined ? " (activo)" : ""}`}
                aria-expanded={menu?.key===key} aria-haspopup="dialog" aria-controls={menu?.key===key ? "wms-stock-column-filter-menu" : undefined}
                onClick={event => openMenu(key,event.currentTarget)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12l-4.5 5.2v4.3L6.5 14V8.2z" /></svg></button>
            </div>
          </th>)}</tr></thead>
          <tbody>
            {shown.length===0 && <tr><td colSpan={columns.length}>{stock.partial || stock.metadataIncomplete ? "No hay coincidencias entre los registros y referencias cargados; no se puede descartar más stock." : rows.length ? (!stock.schemaReady ? "No hay coincidencias con los datos disponibles. Flujo y HU no verificados." : "No hay resultados con los filtros actuales.") : "No hay registros de stock en la consulta del almacén."}</td></tr>}
            {pageRows.map(row => <tr key={row.id} data-selected={selectedRow?.id===row.id}>{columns.map(({key})=>{
              const label = displayValue(stockColumnValue(row,key),key);
              return <td key={key} data-stock-column={key} title={key==="picking" ? row.reason : label}>
                {key==="sku" ? <button type="button" className={styles.stockRowLink} aria-label={`Detalle de ${row.sku}, ubicación ${row.bin}, lote ${row.lot || "sin lote"}`} aria-expanded={selectedRow?.id===row.id} aria-controls={selectedRow?.id===row.id ? "wms-stock-inspector" : undefined}
                  onClick={event => { inspectorTrigger.current=event.currentTarget; setInspectorId(previous => previous===row.id ? null : row.id); closeMenu(false); }}>{row.sku}</button> :
                  key==="picking" ? <span className={`${styles.badge} ${row.picking==="Candidato"?styles.badgeOk:styles.badgeWarn}`} aria-label={`${row.picking}: ${row.reason}`}>{row.picking}</span> : label}
              </td>;
            })}</tr>)}
          </tbody>
        </table>
      </div>
      {selectedRow && <StockInspector row={selectedRow} onClose={closeInspector} />}
    </div>
    <div className={styles.stockFooter}>
      <span>Saldo = físico − reservado registrado. No suma unidades distintas. Picking orientativo: el servidor valida disponibilidad y reglas de negocio al operar.</span>
      <div className={styles.stockPagination}>
        <label>Filas por página <select value={size} onChange={event=>{setSize(Number(event.target.value));resetPage();closeMenu(false);}}>{STOCK_GRID_PAGE_SIZES.map(n=><option key={n}>{n}</option>)}</select></label>
        <button type="button" className={screenButton.secondary} disabled={current===0} onClick={()=>{setPage(current-1);setInspectorId(null);closeMenu(false);}}>Anterior</button>
        <span>Página {current+1} de {pages}</span>
        <button type="button" className={screenButton.secondary} disabled={current>=pages-1} onClick={()=>{setPage(current+1);setInspectorId(null);closeMenu(false);}}>Siguiente</button>
      </div>
    </div>
    {menu && <ColumnFilterMenu key={menu.key} menu={menu} choices={choices} selection={columnFilters[menu.key]}
      onApply={(selected, universe, mode) => { setColumnFilters(previous => stockSetColumnFilter(previous,menu.key,selected,universe,mode)); resetPage(); closeMenu(true); }}
      onClose={closeMenu} onSort={direction => chooseSort(menu.key,direction)} />}
  </section>;
}
