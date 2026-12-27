import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EMPTY_STOCK_FILTERS, filterStockGridRows, initialWmsStockTab, sortStockGridRows, stockGridRows } from "../lib/wms-stock-grid.ts";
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
  assert.match(page,/initialWmsStockTab\(tab\)/);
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
