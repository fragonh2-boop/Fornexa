import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EMPTY_STOCK_FILTERS, filterStockGridRows, initialWmsStockTab, sortStockGridRows, stockGridRows,
  filterStockColumns, stockColumnChoices, stockSetColumnFilter, stockColumnChoiceMatches, stockColumnLabel, stockColumnValue,
  stockVisibleColumns, stockExpiryLabel, STOCK_GRID_ALL_COLUMNS, STOCK_GRID_OPERATION_COLUMNS, type StockGridRow } from "../lib/wms-stock-grid.ts";
import { EMPTY_WMS_DATA, type WmsBin, type WmsProduct, type WmsQuant, type WmsZone } from "../lib/wms.ts";

const p: WmsProduct = { id:"p", sku:"ART-2", name:"Café molido", category_code:null, uom_base:"KG", gross_weight_kg:null,
  volume_m3:null, is_hazardous:false, is_temperature_controlled:false, temp_min_c:null, temp_max_c:null,
  shelf_life_days:null, is_batch_managed:true,is_serial_managed:false,owner_party_id:"owner" };
const bin: WmsBin = {id:"b",warehouse_id:"A",zone_id:"z",bin_code:"A-01",aisle:null,rack:null,shelf:null,bin_position:null,
  bin_type:"PALLET_RACK",max_weight_kg:null,max_volume_m3:null,max_pallets:3,is_blocked:false,block_reason:null,is_active:true};
const zone: WmsZone = {id:"z",warehouse_id:"A",zone_code:"Z-01",zone_name:"Reserva",zone_type:"STORAGE",temperature_regime:"AMBIENT",is_active:true};
const q=(id:string, extra:Partial<WmsQuant>={}):WmsQuant=>({id,warehouse_id:"A",bin_id:"b",product_id:"p",owner_party_id:"owner",
  batch_number:"LOT-A",serial_number:null,expiry_date:"2027-01-02",quantity_on_hand:10,quantity_reserved:3,uom:"KG",
  stock_status:"AVAILABLE",flow_state:"STORED",hu_id:null,updated_at:"2026-12-26T00:00:00Z",...extra});
const data={...EMPTY_WMS_DATA,products:[p],bins:[bin],zones:[zone],parties:[{id:"owner",code:"OWN",legal_name:"Empresa"}],
 quants:[q("a"),q("b",{quantity_on_hand:2,quantity_reserved:2,uom:"UN",batch_number:"LOT-B"}),
   q("c",{flow_state:"STAGING_CHECKED"}),q("d",{stock_status:"RESERVED",flow_state:"RESERVED"}),
   q("e",{stock_status:"DAMAGED"}),q("f",{bin_id:"missing"}),q("g",{quantity_reserved:11}),
   q("h",{warehouse_id:"B"}),q("i",{flow_state:null}),q("j",{quantity_on_hand:0.3,quantity_reserved:0.1})]};
const rows=stockGridRows(data,"A");
const row=(id:string)=>rows.find(r=>r.id===id)!;

test("Stock grid: ámbito almacén y saldo registrado por unidad, sin sumar unidades distintas",()=>{
  assert.equal(rows.length,9);assert.equal(rows.some(r=>r.id==="h"),false);
  assert.equal(row("a").sku,"ART-2");assert.equal(row("a").bin,"A-01");assert.equal(row("a").owner,"OWN · Empresa");
  assert.equal(row("a").physical,10);assert.equal(row("a").reserved,3);assert.equal(row("a").balance,7);
  assert.equal(row("b").balance,0);assert.equal(row("b").uom,"UN");assert.equal(row("a").uom,"KG");
  assert.equal(row("j").balance,0.2);assert.equal(row("g").balance,null,"cantidades inconsistentes no se presentan como saldo cero");
});
test("Stock grid: estado candidato orientativo, estado legado, calidad, saldo y datos incompletos diferenciados",()=>{
  assert.equal(row("a").picking,"Candidato");assert.equal(row("d").picking,"Candidato");
  assert.equal(row("b").picking,"Bloqueado");assert.match(row("b").reason,/saldo/);
  assert.equal(row("c").picking,"Bloqueado");assert.equal(row("i").flow,"NULL · Legado");
  assert.equal(row("e").picking,"Bloqueado");assert.match(row("e").reason,/calidad/);
  assert.equal(row("f").picking,"Sin verificar");assert.equal(row("g").picking,"Sin verificar");
});
test("Stock grid: búsqueda sin acentos, filtros combinados y orden numérico sin alterar filas",()=>{
  assert.equal(filterStockGridRows(rows,{...EMPTY_STOCK_FILTERS,search:"cafe"}).length,9);
  assert.deepEqual(filterStockGridRows(rows,{...EMPTY_STOCK_FILTERS,search:"LOT-B",zone:"Z-01",owner:"OWN · Empresa"}).map(r=>r.id),["b"]);
  assert.deepEqual(filterStockGridRows(rows,{...EMPTY_STOCK_FILTERS,quality:"DAMAGED",picking:"Candidato"}),[]);
  assert.equal(sortStockGridRows(rows,"physical","asc")[0].id,"j");
  assert.equal(sortStockGridRows(rows,"balance","desc").at(-1)?.id,"g");
  assert.equal(rows[0].id,"a");
});
test("Stock grid: pestaña independiente del mapa, controles y advertencia de alcance",()=>{
  const workspace=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const grid=readFileSync(new URL("../app/dashboard/almacenes/WmsStockGrid.tsx",import.meta.url),"utf8");
  assert.match(workspace,/"Mapa y Ubicaciones",\s*"Stock"/);
  assert.match(workspace,/tab === "Stock" && <WmsStockGrid/);
  assert.doesNotMatch(workspace,/Stock físico \/ Reservado/);
  assert.match(grid,/aria-sort=/);assert.match(grid,/Filas por página/);assert.match(grid,/1\.000 quants/);
  assert.match(grid,/el servidor valida disponibilidad/);assert.match(grid,/Limpiar filtros/);
});

test("Stock grid: request scoped to warehouse, never fall back to tenant-wide quants",()=>{
  const workspace=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const grid=readFileSync(new URL("../app/dashboard/almacenes/WmsStockGrid.tsx",import.meta.url),"utf8");
  const route=readFileSync(new URL("../app/api/wms/stock/route.ts",import.meta.url),"utf8");
  assert.match(route,/getAuthenticatedContext\(\)/);
  assert.match(route,/loadWmsStock\(auth\.tenantId, warehouseId\.toLowerCase\(\)\)/);
  assert.match(route,/if \(!stock\).*404/);
  assert.match(route,/Cache-Control.*no-store/);
  assert.doesNotMatch(route,/export async function POST/);
  assert.match(grid,/fetch\(`\/api\/wms\/stock\?warehouse_id=\$\{encodeURIComponent\(warehouseId\)\}`/);
  assert.match(grid,/controller\.abort\(\)/);
  assert.match(grid,/snapshot\?\.source === data && snapshot\.warehouseId === warehouseId/);
  assert.match(grid,/stock \? stockGridRows\(stock, warehouseId\) : \[\]/);
  assert.match(grid,/Carga parcial/);
  assert.match(grid,/no se puede descartar más stock/);
  assert.match(workspace,/refreshing=\{loading\}/);
});

test("Stock grid: enlace directo solo permite la vista Stock; valores inválidos vuelven al mapa",()=>{
  assert.equal(initialWmsStockTab("stock"),"Stock");
  for (const value of [undefined, "", "Stock", "mapa", "Reposición Interna", "reposiciones", "/dashboard", ["stock"], ["stock","stock"], ["stock","reposiciones"]]) {
    assert.equal(initialWmsStockTab(value),"Mapa y Ubicaciones");
  }
  const page=readFileSync(new URL("../app/dashboard/almacenes/page.tsx",import.meta.url),"utf8");
  assert.match(page,/await searchParams/);
  assert.match(page,/initialWmsWorkspaceTab\(tab\)/);
  assert.match(page,/key=\{initialTab\} defaultTab=\{initialTab\}/);
});

test("Stock grid: missing zone master is distinguishable from a null zone assignment",()=>{
  assert.equal(stockGridRows({...data,zones:[]},"A")[0].zone,"Zona no cargada");
  assert.equal(stockGridRows({...data,bins:[{...bin,zone_id:null}]},"A")[0].zone,"Sin zona");
  assert.equal(stockGridRows({...data,bins:[]},"A")[0].zone,"Zona no cargada");
});
test("Stock grid: incomplete labels qualify empty search even with complete quant count",()=>{
  const grid=readFileSync(new URL("../app/dashboard/almacenes/WmsStockGrid.tsx",import.meta.url),"utf8");
  assert.match(grid,/stock\.partial \|\| stock\.metadataIncomplete/);
  assert.match(grid,/Referencias incompletas/);
  assert.match(grid,/typeof json\.metadataIncomplete !== "boolean"/);
  assert.doesNotMatch(grid,/stockGridRows\(\{ \.\.\.data/);
});

test("Excel stock: OR dentro de columna, AND entre columnas, vacío explícito y limpieza",()=>{
  const filters=stockSetColumnFilter({}, "quality", ["AVAILABLE","DAMAGED"], ["AVAILABLE","DAMAGED","RESERVED"]);
  assert.deepEqual(filters,{quality:["AVAILABLE","DAMAGED"]});
  const combined=stockSetColumnFilter(filters,"flow",["STORED"],["STORED","RESERVED","STAGING_CHECKED","NULL · Legado"]);
  assert.deepEqual(filterStockColumns(rows,combined).map(r=>r.id),["a","b","e","f","g","j"]);
  assert.deepEqual(filterStockColumns(rows,{quality:[]}),[]);
  assert.deepEqual(stockSetColumnFilter({quality:[]},"quality",["DAMAGED","AVAILABLE","RESERVED"],["AVAILABLE","DAMAGED","RESERVED"]),{});
  assert.deepEqual(stockSetColumnFilter({},"quality",["AVAILABLE","AVAILABLE","unknown"],["AVAILABLE","RESERVED"]),{quality:["AVAILABLE"]});
  assert.deepEqual(stockSetColumnFilter({},"quality",[],["AVAILABLE"]),{quality:[]});
});
test("Excel stock: facets preserve loaded values and count against other filters, not themselves",()=>{
  const searchRows=filterStockGridRows(rows,{...EMPTY_STOCK_FILTERS,search:"LOT-A"});
  const choices=stockColumnChoices(rows,searchRows,{quality:["DAMAGED"],flow:["STORED"]},"quality");
  assert.deepEqual(choices.map(c=>[c.value,c.count]),[["AVAILABLE",4],["DAMAGED",1],["RESERVED",0]]);
  const lotChoices=stockColumnChoices(rows,searchRows,{quality:["DAMAGED"]},"lot");
  assert.deepEqual(lotChoices.map(c=>[c.value,c.count]),[["LOT-A",1],["LOT-B",0]]);
  assert.equal(choices.length,3);
  assert.equal(rows.length,9,"the loaded snapshot must not be changed");
});
test("Excel stock: blanks, zero, null and non-finite quantities remain distinct",()=>{
  const invalid:StockGridRow={...row("a"),id:"invalid",physical:Number.NaN};
  assert.equal(stockColumnValue(invalid,"physical"),null);
  assert.equal(stockColumnLabel(0),"0");
  assert.equal(stockColumnLabel(null),"Sin dato verificado");
  assert.equal(stockColumnLabel(""),"Vacío");
  assert.equal(stockColumnChoiceMatches("Café","cafe"),true);
  assert.equal(stockColumnChoiceMatches(0.2,"0,2"),true);
  assert.equal(stockColumnChoiceMatches(0.2,"0.2"),true);
  assert.deepEqual(filterStockColumns(rows,{balance:[0]}).map(r=>r.id),["b"]);
  assert.deepEqual(filterStockColumns(rows,{balance:[null]}).map(r=>r.id),["g"]);
  assert.deepEqual(stockColumnChoices([invalid,row("a")],[invalid,row("a")],{},"physical").map(c=>c.value),[10,null]);
});
test("Stock views: pinned identifiers cannot be removed, canonical order and no data mutation",()=>{
  assert.equal(STOCK_GRID_ALL_COLUMNS.length,16);
  assert.deepEqual(stockVisibleColumns([]).map(c=>c.key),["sku","product"]);
  assert.deepEqual(stockVisibleColumns(["balance","sku","balance","bin"]).map(c=>c.key),["sku","product","balance","bin"]);
  assert.equal(stockVisibleColumns(STOCK_GRID_ALL_COLUMNS).length,16);
  assert.deepEqual(stockVisibleColumns(STOCK_GRID_OPERATION_COLUMNS).map(c=>c.key),["sku","product","physical","reserved","balance","uom","bin","lot","expiry","picking"]);
  assert.ok(stockVisibleColumns(STOCK_GRID_OPERATION_COLUMNS).reduce((sum,c)=>sum+c.width,0)<=1180);
  assert.equal(STOCK_GRID_ALL_COLUMNS.length,16);
  assert.equal(stockVisibleColumns(STOCK_GRID_ALL_COLUMNS)[0].width,145);
});
test("Stock focus layout: operational metrics collapse, header contains filters, inspector is read-only",()=>{
  const workspace=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const grid=readFileSync(new URL("../app/dashboard/almacenes/WmsStockGrid.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../app/dashboard/almacenes/wms.module.css",import.meta.url),"utf8");
  assert.doesNotMatch(workspace,/<MetricGrid/);
  assert.match(workspace,/<details className=\{styles.stockIndicators\}/);
  assert.match(grid,/useState<StockGridSortKey\[\]>\(STOCK_GRID_OPERATION_COLUMNS\)/);
  assert.match(workspace,/requestFullscreen\(\)/);
  assert.match(workspace,/fullscreenchange/);
  assert.match(workspace,/document\.exitFullscreen/);
  assert.match(grid,/<thead>[\s\S]*?aria-expanded=\{menu\?\.key===key\}/);
  assert.match(grid,/stockColumnChoices\(rows, searchRows, columnFilters, menu\.key\)/);
  assert.match(grid,/type="checkbox" checked=\{checked\.has\(choice\.value\)\}/);
  assert.match(grid,/stockActiveFilters/);
  assert.match(grid,/role="dialog" aria-label=\{/);
  assert.match(grid,/event\.key === "Escape"/);
  assert.match(grid,/selectedRow && <StockInspector/);
  assert.match(grid,/id="wms-stock-inspector"/);
  assert.doesNotMatch(grid,/wmsMutation|method:\s*"POST"/);
  assert.doesNotMatch(grid,/localStorage|sessionStorage/);
  assert.match(css,/\.stockPage\s*\{[^}]*height:\s*100dvh/);
  assert.match(css,/\.stockGridBody\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(css,/\.stockGridWithInspector\s*\{[^}]*position:\s*relative;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css,/\.stockInspector\s*\{[^}]*position:\s*absolute/);
  assert.match(css,/\.stockFilterButton,\s*\.stockIconButton\s*\{[^}]*width:\s*28px;[^}]*padding:\s*0;/);
  assert.match(css,/\.stockFilterButton svg,\s*\.stockIconButton svg\s*\{[^}]*width:\s*16px;[^}]*flex:\s*none/);
  assert.match(css,/\.stockGridScroll\s*\{[^}]*overflow:\s*auto/);
  assert.doesNotMatch(css,/max-height:\s*65vh/);
  assert.match(css,/data-stock-column="product"[^}]*left:\s*145px/);
  assert.match(css,/max-width:\s*760px\),\s*\(max-height:\s*600px\)/);
});

test("Stock: caducidad española visible y filtro compatible con el identificador ISO",()=>{
  assert.equal(stockExpiryLabel("2027-01-02"),"02/01/2027");
  assert.equal(stockExpiryLabel(""),"");
  assert.equal(stockColumnChoiceMatches("2027-01-02","02/01/2027","expiry"),true);
  assert.equal(stockColumnChoiceMatches("2027-01-02","2027-01-02","expiry"),true);
  assert.equal(stockColumnChoiceMatches("2027-01-02","02/01/2027","lot"),false);
  assert.equal(stockColumnChoiceMatches(null,"Sin dato verificado","expiry"),true);
});

test("Stock: las preferencias pertenecen al almacén; cada revisión descarta la petición y la selección transitoria",()=>{
  const workspace=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const grid=readFileSync(new URL("../app/dashboard/almacenes/WmsStockGrid.tsx",import.meta.url),"utf8");
  const client=readFileSync(new URL("../lib/wms-client.ts",import.meta.url),"utf8");
  assert.match(workspace,/<WmsStockGrid key=\{activeWarehouseId\}[^>]*refreshRevision=\{refreshRevision\}/);
  assert.match(client,/const \[refreshRevision, setRefreshRevision\] = useState\(0\)/);
  assert.match(client,/const load = useCallback\(async \(\) => \{\s*setRefreshRevision\(previous => previous \+ 1\);\s*setLoading\(true\)/);
  assert.match(client,/return \{ data, loading, refreshRevision, error, setError, load \}/);
  const view=grid.slice(grid.indexOf("function useStockGridView()"),grid.indexOf("export default function WmsStockGrid"));
  const request=grid.slice(grid.indexOf("function StockGridRequest("));
  for(const name of ["search","columnFilters","visibleKeys","sort","size"])assert.match(view,new RegExp(`const \\[${name},`));
  for(const name of ["snapshot","page","menu","inspectorId"]) {
    assert.doesNotMatch(view,new RegExp(`const \\[${name},`));
    assert.match(request,new RegExp(`const \\[${name},`));
  }
  assert.match(grid,/<StockGridRequest key=\{`\$\{refreshRevision\}:\$\{refreshing\}`\}/);
  assert.match(request,/if \(!warehouseId \|\| refreshing\) return;/);
  assert.match(request,/if \(!controller\.signal\.aborted\) setSnapshot/);
  assert.match(request,/return \(\) => controller\.abort\(\)/);
  assert.match(request,/const currentSnapshot = !refreshing && snapshot\?\.source === data && snapshot\.warehouseId === warehouseId \? snapshot : null/);
  assert.match(request,/const \[page,setPage\] = useState\(0\)/);
  assert.match(request,/const \[menu, setMenu\] = useState<FilterMenu \| null>\(null\)/);
  assert.match(request,/const \[inspectorId, setInspectorId\] = useState<string \| null>\(null\)/);
});

test("Stock: los filtros conservados se aplican exclusivamente a registros de la nueva muestra",()=>{
  const selected=stockSetColumnFilter({},"quality",["AVAILABLE"],["AVAILABLE","DAMAGED"]);
  const oldRows=[{...row("a"),id:"old",quality:"AVAILABLE" as const}];
  const newRows=[{...row("a"),id:"fresh",physical:20,quality:"AVAILABLE" as const},{...row("e"),id:"damaged",quality:"DAMAGED" as const}];
  assert.deepEqual(filterStockColumns(oldRows,selected).map(r=>r.id),["old"]);
  assert.deepEqual(filterStockColumns(newRows,selected).map(r=>r.id),["fresh"]);
  assert.equal(filterStockColumns(newRows,selected)[0].physical,20);
  assert.deepEqual(filterStockColumns([newRows[1]],selected),[]);
  assert.deepEqual(filterStockColumns(newRows,{}).map(r=>r.id),["fresh","damaged"]);
});


test("Stock: selección ausente tras refresco sigue visible y reaplicar no la elimina",()=>{
  const existing={sku:["A"]};
  const fresh=[{...row("a"),sku:"B"}];
  const choices=stockColumnChoices(fresh,fresh,existing,"sku");
  assert.deepEqual(choices,[{value:"A",count:0,unavailable:true},{value:"B",count:1}]);
  const after=stockSetColumnFilter(existing,"sku",existing.sku,choices.map(c=>c.value));
  assert.deepEqual(after,existing);
  assert.deepEqual(filterStockColumns([{...row("a"),sku:"A"}, ...fresh],after).map(r=>r.sku),["A"]);
});
test("Stock: selección explícita no se amplía al reaplicar tras reducir o vaciar la muestra",()=>{
  const existing={sku:["A"]};
  for (const fresh of [[{...row("a"),sku:"A"}],[]]) {
    const choices=stockColumnChoices(fresh,fresh,existing,"sku");
    assert.deepEqual(stockSetColumnFilter(existing,"sku",existing.sku,choices.map(c=>c.value)),existing);
  }
  assert.deepEqual(stockSetColumnFilter({sku:[]},"sku",[],[]),{sku:[]});
  assert.deepEqual(stockSetColumnFilter(existing,"sku",["A"],["A"],"all"),{});
  assert.deepEqual(stockSetColumnFilter(existing,"sku",[],["A"],"none"),{sku:[]});
  assert.deepEqual(stockSetColumnFilter({},"sku",[],[],"none"),{sku:[]});
  assert.deepEqual(stockSetColumnFilter({sku:[]},"sku",[],[],"all"),{});
  assert.deepEqual(stockSetColumnFilter(existing,"sku",["A","B"],["A","B"]),{});
});
test("Stock: controles explícitos de selección y aviso de valores fuera de carga",()=>{
  const grid=readFileSync("app/dashboard/almacenes/WmsStockGrid.tsx","utf8");
  assert.match(grid,/setMode\("all"\)/);
  assert.match(grid,/setMode\("none"\)/);
  assert.match(grid,/choice\.unavailable && <small> · Fuera de la carga actual<\/small>/);
  assert.match(grid,/stockSetColumnFilter\(previous,menu\.key,selected,universe,mode\)/);
});

test("Stock: la muestra realmente vacía se distingue de los filtros sin coincidencias",()=>{
  const grid=readFileSync("app/dashboard/almacenes/WmsStockGrid.tsx","utf8");
  const expression=grid.match(/shown\.length===0 && <tr><td colSpan=\{columns\.length\}>\{([^}]+)\}/)?.[1];
  assert.ok(expression);
  const emptyLabel=new Function("stock","rows", "return "+expression);
  const complete={partial:false,metadataIncomplete:false,schemaReady:true};
  assert.equal(emptyLabel(complete,[]),"No hay registros de stock en la consulta del almacén.");
  assert.equal(emptyLabel(complete,[{}]),"No hay resultados con los filtros actuales.");
  assert.equal(emptyLabel({...complete,schemaReady:false},[]),"No hay registros de stock en la consulta del almacén.");
  assert.equal(emptyLabel({...complete,schemaReady:false},[{}]),"No hay coincidencias con los datos disponibles. Flujo y HU no verificados.");
  for(const scope of [{...complete,partial:true},{...complete,metadataIncomplete:true}]){
    for(const rows of [[],[{}]]) assert.match(emptyLabel(scope,rows),/no se puede descartar más stock/);
  }
});

test("Stock: el esquema legado y una respuesta sin indicador explícito no aparentan disponibilidad plena",()=>{
  const grid=readFileSync("app/dashboard/almacenes/WmsStockGrid.tsx","utf8");
  const expression=grid.match(/if \((!res\.ok \|\| json\.warehouseId[^]*?)\) \{\n\s*throw new Error/)?.[1];
  assert.ok(expression);
  const reject=new Function("res","json","warehouseId","return "+expression.replace("(q: WmsQuant)","(q)"));
  const valid={warehouseId:"A",quants:[],partial:false,metadataIncomplete:false,schemaReady:true,products:[],bins:[],zones:[],parties:[],handlingUnits:[]};
  assert.equal(reject({ok:true},valid,"A"),false);
  assert.equal(reject({ok:true},{...valid,schemaReady:false},"A"),false);
  assert.equal(reject({ok:true},{...valid,schemaReady:undefined},"A"),true);
  assert.equal(reject({ok:true},{...valid,schemaReady:"true"},"A"),true);
  assert.match(grid,/!stock\.schemaReady && <span className=\{styles\.stockWarning\}>[^<]*Flujo y HU no verificados/);
});
