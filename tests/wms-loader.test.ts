import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";

type DbError = { code?: string; message: string };
type Result = { data: Record<string, unknown>[] | null; error: DbError | null; count?: number | null };
type Query = { table: string; columns: string; filters: [string, unknown][]; inFilters: [string, unknown[]][]; orders: [string, boolean][]; limit: number; count: boolean };
let results = new Map<string, Result[]>();
let queries: Query[] = [];
let fixture = new Map<string, Record<string, unknown>[]>();
let simulatedServerLimit = 1000;

mock.module(new URL("../lib/supabase-admin.ts", import.meta.url).href, {
  namedExports: { createSupabaseAdmin: () => ({
    from(table: string) {
      const query: Query = { table, columns: "", filters: [], inFilters: [], orders: [], limit: Infinity, count: false };
      queries.push(query);
      const builder = {
        select(columns: string, opts?: { count: string }) { query.columns = columns; query.count = opts?.count === "exact"; return builder; },
        eq(column: string, value: unknown) { query.filters.push([column, value]); return builder; },
        order(column: string, opts?: { ascending?: boolean }) { query.orders.push([column, opts?.ascending !== false]); return builder; },
        limit(n: number) { query.limit = n; return builder; },
        in(column: string, values: unknown[]) { query.inFilters.push([column, values]); return builder; },
        is() { return builder; },
        then(resolve: (value: Result) => unknown) {
          const scripted = results.get(table)?.shift();
          if (scripted) return Promise.resolve(scripted).then(resolve);
          const rows = (fixture.get(table) ?? []).filter(row => query.filters.every(([k,v]) => row[k] === v) && query.inFilters.every(([k,values]) => values.includes(row[k])));
          rows.sort((a,b) => {
            for (const [k, asc] of query.orders) {
              const diff = String(a[k]).localeCompare(String(b[k]));
              if (diff) return asc ? diff : -diff;
            }
            return 0;
          });
          return Promise.resolve({ data: rows.slice(0, Math.min(query.limit, simulatedServerLimit)), error: null, count: query.count ? rows.length : null }).then(resolve);
        },
      };
      return builder;
    },
  }) },
});
const { loadWmsData, loadWmsStock } = await import("../lib/wms-loader.ts");
const tenant = "10000000-0000-4000-8000-000000000001";
const e1Tables = ["warehouse_behavior_policies", "warehouse_resources", "handling_units", "handling_unit_contents", "stock_reservations", "warehouse_tasks"];
beforeEach(() => { results = new Map(); queries = []; fixture = new Map(); simulatedServerLimit = 1000; });
function fail(table: string, error: DbError) { results.set(table, [{ data: null, error }]); }

test("WMS loader propagates RLS, authentication and network errors without empty-stock fallback", async () => {
  for (const table of ["inventory_quants", ...e1Tables]) {
    for (const code of ["42501", "PGRST301", "ETIMEDOUT"]) {
      queries = [];
      const error = { code, message: `cannot read ${table}, state_controlled_at unavailable` };
      fail(table, error);
      await assert.rejects(loadWmsData(tenant), (err: Error) => err.cause === error);
      assert.equal(queries.filter((q) => q.table === table).length, 1, `${table}/${code}: no retry`);
    }
  }
});

test("WMS loader only retries the expected missing inventory/C3 columns", async () => {
  for (const code of ["42703", "PGRST204"]) {
    queries = [];
    fail("inventory_quants", { code, message: "column inventory_quants.flow_state does not exist" });
    const legacy = await loadWmsData(tenant);
    assert.equal(legacy.schemaReady, false);
    assert.equal(queries.filter((q) => q.table === "inventory_quants").length, 2);
    queries = [];
    fail("handling_units", { code, message: "Could not find the 'measured_by' column of 'handling_units'" });
    assert.equal((await loadWmsData(tenant)).schemaReady, true);
    const huQueries = queries.filter((q) => q.table === "handling_units");
    assert.equal(huQueries.length, 2);
    assert.ok(!huQueries[1].columns.includes("measured_by"));
  }
  for (const table of ["inventory_quants", "handling_units"]) {
    const error = { code: "42703", message: "column unexpected_column does not exist" };
    fail(table, error);
    await assert.rejects(loadWmsData(tenant), (err: Error) => err.cause === error);
  }
});

test("WMS loader identifies missing E1 tables but never swallows a simultaneous permission failure", async () => {
  for (const code of ["42P01", "PGRST205"]) {
    fail("warehouse_tasks", { code, message: "relation public.warehouse_tasks does not exist" });
    assert.equal((await loadWmsData(tenant)).schemaReady, false);
  }
  fail("warehouse_tasks", { code: "42P01", message: "relation public.warehouse_tasks does not exist" });
  const denied = { code: "42501", message: "permission denied for warehouse_resources" };
  fail("warehouse_resources", denied);
  await assert.rejects(loadWmsData(tenant), (err: Error) => err.cause === denied);
});

test("WMS loader keeps tenant filters and loaded stock across all queries", async () => {
  results.set("inventory_quants", [{ data: [{ id: "quant", warehouse_id: "warehouse", quantity_on_hand: "5", quantity_reserved: "2" }], error: null }]);
  const data = await loadWmsData(tenant, "warehouse");
  assert.equal(data.schemaReady, true);
  assert.equal(data.quants[0].quantity_on_hand, 5);
  assert.equal(data.quants[0].quantity_reserved, 2);
  assert.equal(queries.length, 16);
  for (const query of queries) assert.ok(query.filters.some(([key, value]) => key === "tenant_id" && value === tenant), query.table);
});

test("disabled E2 does not query tables absent from the production schema", async () => {
  const data = await loadWmsData(tenant, undefined, { includeE2: false });
  assert.equal(data.schemaReady, true);
  assert.deepEqual(data.proposals, []);
  assert.deepEqual(data.replenishmentRules, []);
  assert.ok(!queries.some(({ table }) => ["replenishment_rules", "wms_proposals"].includes(table)));
});

const A = "20000000-0000-4000-8000-000000000001";
const B = "20000000-0000-4000-8000-000000000002";
const otherTenant = "10000000-0000-4000-8000-000000000099";
function stockFixture() {
  fixture.set("warehouses", [{ id:A, tenant_id:tenant }, { id:B, tenant_id:tenant }, { id:"other", tenant_id:otherTenant }]);
  fixture.set("inventory_quants", [
    ...Array.from({ length: 1002 }, (_,i) => ({ id: "A-" + String(i).padStart(4,"0"), tenant_id:tenant, warehouse_id:A, updated_at:"2026-12-26", quantity_on_hand:10, quantity_reserved:2 })).reverse(),
    { id:"B-before", tenant_id:tenant, warehouse_id:B, updated_at:"2026-12-25", quantity_on_hand:5, quantity_reserved:1 },
    { id:"foreign", tenant_id:otherTenant, warehouse_id:B, updated_at:"2026-12-27", quantity_on_hand:99, quantity_reserved:0 },
  ]);
}
test("Stock: warehouse filter precedes cap, tenant authority and deterministic order are enforced", async () => {
  stockFixture();
  const b = await loadWmsStock(tenant,B);
  assert.deepEqual(b?.quants.map(q => q.id), ["B-before"]);
  assert.equal(b?.partial,false);
  assert.deepEqual(queries.map(q=>q.table),["warehouses","inventory_quants"]);
  assert.deepEqual(queries[1].filters,[["tenant_id",tenant],["warehouse_id",B]]);
  assert.deepEqual(queries[1].orders,[["updated_at",false],["id",true]]);
  assert.equal(queries[1].limit,1000);
  assert.equal(queries[1].count,true);
  const a = await loadWmsStock(tenant,A);
  assert.equal(a?.quants.length,1000);
  assert.equal(a?.partial,true);
  assert.equal(a?.quants[0].id,"A-0000");
  assert.equal(a?.quants.at(-1)?.id,"A-0999");
  assert.equal((await loadWmsData(tenant)).quants.some(q=>q.id==="B-before"),false,"operational overview remains unchanged");
  assert.deepEqual((await loadWmsData(tenant,B)).quants.map(q=>q.id),["B-before"]);
});
test("Stock: legacy fallback preserves tenant/warehouse scope and count", async () => {
  stockFixture();
  fail("inventory_quants",{code:"42703",message:"column inventory_quants.flow_state does not exist"});
  const result = await loadWmsStock(tenant,B);
  assert.equal(result?.schemaReady,false);
  assert.deepEqual(result?.quants.map(q=>q.id),["B-before"]);
  assert.equal(result?.quants[0].flow_state,null);
  assert.equal(result?.partial,false);
  assert.deepEqual(queries[1].filters,queries[2].filters);
  assert.deepEqual(queries[1].orders,queries[2].orders);
  assert.equal(queries[2].count,true);
});
test("Stock: inaccessible warehouse returns no data, errors propagate, unknown count stays partial", async () => {
  stockFixture();
  assert.equal(await loadWmsStock(tenant,"other"),null);
  assert.equal(queries.some(q=>q.table==="inventory_quants"),false);
  for (const table of ["warehouses","inventory_quants"]) {
    const err = {code:"42501",message:"Permission denied: "+table};
    fail(table,err);
    await assert.rejects(loadWmsStock(tenant,B),(e:Error)=>e.cause===err);
  }
  results.set("inventory_quants",[{data:[],error:null,count:null}]);
  assert.equal((await loadWmsStock(tenant,B))?.partial,true);
  fixture.set("inventory_quants",[]);
  const empty = await loadWmsStock(tenant,B);
  assert.deepEqual(empty?.quants,[]);
  assert.equal(empty?.partial,false);
});
test("Stock: a server cap below the requested limit is still reported as partial", async () => {
  stockFixture();
  simulatedServerLimit=10;
  const result = await loadWmsStock(tenant,A);
  assert.equal(result?.quants.length,10);
  assert.equal(result?.partial,true);
});

// The fixtures deliberately put the requested labels beyond the old global cap.
function stockMasterFixture() {
  stockFixture();
  const label = { product_id:"p-z", bin_id:"b-z", owner_party_id:"o-z", hu_id:"h-z" };
  fixture.set("inventory_quants", [
    { id:"q-b", tenant_id:tenant, warehouse_id:B, updated_at:"2026-12-27", quantity_on_hand:10, quantity_reserved:1, ...label },
    { id:"q-b2", tenant_id:tenant, warehouse_id:B, updated_at:"2026-12-26", quantity_on_hand:5, quantity_reserved:0, ...label },
  ]);
  const scoped = { tenant_id:tenant, warehouse_id:B };
  fixture.set("products", [...Array.from({length:500},(_,i)=>({id:"p-"+i,tenant_id:tenant,sku:"A"+i,name:"Otro"})),
    {id:"p-z",tenant_id:tenant,sku:"Z-SKU",name:"Artículo Z"}, {id:"p-foreign",tenant_id:otherTenant,sku:"FOREIGN"}]);
  fixture.set("parties", [...Array.from({length:500},(_,i)=>({id:"o-"+i,tenant_id:tenant,code:"A"+i,legal_name:"Otro"})),
    {id:"o-z",tenant_id:tenant,code:"Z-OWNER",legal_name:"Propietario Z"}]);
  fixture.set("warehouse_bins", [...Array.from({length:1000},(_,i)=>({id:"b-"+i,...scoped,bin_code:"A"+i,zone_id:null})),
    {id:"b-z",...scoped,bin_code:"Z-BIN",zone_id:"z-z"}]);
  fixture.set("warehouse_zones", [...Array.from({length:1000},(_,i)=>({id:"z-"+i,...scoped,zone_code:"A"+i})),
    {id:"z-z",...scoped,zone_code:"Z-ZONE"}]);
  fixture.set("handling_units", [...Array.from({length:1000},(_,i)=>({id:"h-"+i,...scoped,code:"A"+i})),
    {id:"h-z",...scoped,code:"Z-HU"}]);
}
test("Stock: referenced masters beyond global limits and duplicate references are resolved once", async () => {
  stockMasterFixture();
  const stock = await loadWmsStock(tenant,B);
  assert.ok(stock);
  assert.equal(stock.partial,false);
  assert.equal(stock.metadataIncomplete,false);
  assert.deepEqual(stock.products.map(p=>p.sku),["Z-SKU"]);
  assert.deepEqual(stock.parties.map(p=>p.code),["Z-OWNER"]);
  assert.deepEqual(stock.bins.map(p=>p.bin_code),["Z-BIN"]);
  assert.deepEqual(stock.zones.map(p=>p.zone_code),["Z-ZONE"]);
  assert.deepEqual(stock.handlingUnits.map(p=>p.code),["Z-HU"]);
  const master = queries.slice(2);
  assert.equal(master.length,5);
  for (const q of master) {
    assert.ok(q.filters.some(([k,v])=>k==="tenant_id" && v===tenant),q.table);
    assert.deepEqual(q.inFilters.map(([k,v])=>[k,v.length]),[["id",1]],q.table);
    if (["warehouse_bins","warehouse_zones","handling_units"].includes(q.table)) {
      assert.ok(q.filters.some(([k,v])=>k==="warehouse_id" && v===B),q.table);
    }
  }
  const {stockGridRows,filterStockGridRows,EMPTY_STOCK_FILTERS}=await import("../lib/wms-stock-grid.ts");
  const rows=stockGridRows(stock,B);
  for (const search of ["Z-SKU","Z-OWNER","Z-BIN","Z-ZONE","Z-HU"]) {
    assert.equal(filterStockGridRows(rows,{...EMPTY_STOCK_FILTERS,search}).length,2,search);
  }
});
test("Stock: missing or foreign master references are not treated as complete stock metadata", async () => {
  stockMasterFixture();
  const rows=fixture.get("inventory_quants")!;
  rows[0].product_id="p-foreign";
  const bin=fixture.get("warehouse_bins")!.at(-1)!;
  bin.warehouse_id=A;
  // A bin outside the warehouse must not cause a zone query.
  const stock=await loadWmsStock(tenant,B);
  assert.ok(stock);
  assert.equal(stock.partial,false);
  assert.equal(stock.metadataIncomplete,true);
  assert.deepEqual(stock.products.map(p=>p.id),["p-z"]);
  assert.deepEqual(stock.bins,[]);
  assert.deepEqual(stock.zones,[]);
  assert.ok(!queries.some(q=>q.table==="warehouse_zones"));
});
test("Stock: every master read propagates database errors; missing rows differ from failed queries", async () => {
  for (const table of ["products","parties","warehouse_bins","warehouse_zones","handling_units"]) {
    stockMasterFixture();
    const error={code:"42501",message:"Permission denied "+table};
    fail(table,error);
    await assert.rejects(loadWmsStock(tenant,B),(e:Error)=>e.cause===error,table);
  }
  stockMasterFixture();
  fixture.set("warehouse_zones",[]);
  const stock=await loadWmsStock(tenant,B);
  assert.equal(stock?.metadataIncomplete,true);
  assert.equal(stock?.partial,false);
});
test("Stock: ID batches are bounded and non-overlapping; server-short metadata stays incomplete", async () => {
  stockFixture();
  fixture.set("inventory_quants",Array.from({length:201},(_,i)=>({
    id:"q-"+i,tenant_id:tenant,warehouse_id:B,product_id:"p-"+i,updated_at:"2026-12-27",quantity_on_hand:1,quantity_reserved:0
  })));
  fixture.set("products",Array.from({length:201},(_,i)=>({id:"p-"+i,tenant_id:tenant,sku:"SKU-"+i,name:"Producto "+i})));
  const stock=await loadWmsStock(tenant,B);
  assert.equal(stock?.metadataIncomplete,false);
  assert.equal(stock?.products.length,201);
  const q=queries.filter(q=>q.table==="products");
  assert.deepEqual(q.map(q=>q.inFilters[0][1].length),[100,100,1]);
  assert.equal(new Set(q.flatMap(q=>q.inFilters[0][1])).size,201);
  assert.equal(queries.filter(q=>!["warehouses","inventory_quants","products"].includes(q.table)).length,0);
  // A partial master response, with all quants returned, must not look complete.
  results.set("products",[{data:[],error:null}]);
  assert.equal((await loadWmsStock(tenant,B))?.metadataIncomplete,true);
});
test("Stock: legacy fallback never queries absent HU table and null associations stay valid", async () => {
  stockMasterFixture();
  for (const q of fixture.get("inventory_quants")!) { q.owner_party_id=null; q.hu_id=null; }
  fixture.get("warehouse_bins")!.at(-1)!.zone_id=null;
  fail("inventory_quants",{code:"42703",message:"column inventory_quants.flow_state does not exist"});
  const stock=await loadWmsStock(tenant,B);
  assert.equal(stock?.schemaReady,false);
  assert.equal(stock?.metadataIncomplete,false);
  assert.ok(!queries.some(q=>["parties","handling_units","warehouse_zones"].includes(q.table)));
});
