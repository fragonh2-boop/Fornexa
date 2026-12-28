import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appointmentPresentation, chronologicalAppointments, initialWmsWorkspaceTab, putawayDestinationOptions, visiblePutawayDestination } from "../lib/wms-presentation.ts";

test("Almacenes: enlaces exactos de las seis vistas, repetidos/ambiguos y E2 vuelven al mapa", () => {
  for (const [slug, label] of [["stock","Stock"],["recepcion","Recepción y Playa"],["ubicacion","Ubicación Dirigida"],["picking","Picking y Tareas"],["carga","Carga y Expedición"]]) assert.equal(initialWmsWorkspaceTab(slug), label);
  for (const slug of [undefined, "", "mapa", "STOCK", "stock ", ["stock"], ["carga","picking"], "reposiciones","Reposición Interna","https://example.com", "../picking"]) assert.equal(initialWmsWorkspaceTab(slug), "Mapa y Ubicaciones");
});
test("Citas: orden por instante real sin modificar registros ni origen", () => {
  const rows = [
    {id:"x", planned_start:"2026-12-27T14:00:00+01:00"},
    {id:"b", planned_start:"2026-12-27T12:00:00Z"},
    {id:"a", planned_start:"2026-12-27T13:00:00+01:00"},
    {id:"invalid", planned_start:"sin fecha"},
    {id:"nozone", planned_start:"2026-12-27T10:00:00"},
  ];
  assert.deepEqual(chronologicalAppointments(rows).map(r=>r.id),["a","b","x","invalid","nozone"]);
  assert.deepEqual(rows.map(r=>r.id),["x","b","a","invalid","nozone"]);
  assert.equal(chronologicalAppointments(rows)[0], rows[2]);
});
test("Citas: dirección, estado y hora explícita (Madrid), desconocidos conservados", () => {
  const row={direction:"OUTBOUND",status:"AT_DOCK",planned_start:"2026-12-27T12:00:00Z",planned_end:"2026-12-27T13:00:00Z"};
  const display=appointmentPresentation(row);
  assert.equal(display.direction,"Salida"); assert.equal(display.status,"En muelle");
  assert.match(display.start,/13:00/); assert.match(display.end,/14:00/);
  const unknown=appointmentPresentation({...row,direction:"UNKNOWN",status:"constructor",planned_start:"sin fecha",planned_end:"2026-12-27T13:00:00"});
  assert.deepEqual(unknown,{direction:"UNKNOWN",status:"constructor",start:"Fecha no verificada",end:"Fecha no verificada"});
});
test("Ocho vistas: navegación antes de indicadores y contenido, CSS común, recursos bajo demanda",()=>{
  const workspace=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const config=readFileSync(new URL("../app/dashboard/integraciones/almacenes/WmsConfigWorkspace.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../app/dashboard/almacenes/wms.module.css",import.meta.url),"utf8");
  for(const source of [workspace,config]){
    assert.ok(source.indexOf("<header className={styles.stockHeader}")>=0);
    assert.ok(source.indexOf("<header className={styles.stockHeader}")<source.indexOf("<nav className={styles.stockNavigation}"));
    assert.ok(source.indexOf("<nav className={styles.stockNavigation}")<source.indexOf("<section ref="));
    assert.match(source,/styles\.workspacePage/);
  }
  assert.match(css,/\.workspacePage\s*\{[^}]*display:\s*flex;[^}]*align-content:\s*start;[^}]*height:\s*100dvh/);
  assert.match(css,/\.workspacePanel\s*\{[^}]*overflow:\s*auto/);
  assert.match(workspace,/panelRef\.current\?\.scrollTo/);
  assert.match(config,/configPanel\.current\?\.scrollTo/);
  assert.match(css,/\.stockNavigation\s*\{[^}]*min-height:\s*44px/);
  assert.match(workspace,/chronologicalAppointments\(appointments\.slice\(0, 6\)\)/);
  assert.match(workspace,/receiptHus\.length === 0/);
  assert.match(workspace,/putawayProposals\.length === 0/);
  assert.match(workspace,/loadHus\.length === 0/);
  assert.match(workspace,/pickMode === "proposals"/);
  assert.match(workspace,/pickingReservations\.unresolvedCount > 0/);
  assert.match(workspace,/data\.e2Enabled === true/);
  assert.match(workspace,/tabIndex=\{tab === t \? 0 : -1\}/);
  assert.match(workspace,/event\.key === "ArrowRight"/);
  assert.match(workspace,/role="tabpanel" aria-labelledby=/);
  assert.match(workspace,/selectedTab === "Reposición Interna" && data\.e2Enabled !== true/);
  assert.match(config,/resourceOpen && <aside/);
  assert.match(config,/className=\{styles.policyGroup\}/);
  assert.match(config,/styles\.stickyActions/);
  assert.match(config,/resourceHeading\.current\?\.focus/);
  assert.match(config,/resourceTrigger\.current\.focus/);
  assert.match(config,/disabled=\{busy\|\|!canWrite\}/);
  for(const slug of ["stock","recepcion","ubicacion","picking","carga"])assert.ok(config.includes('/dashboard/almacenes?tab='+slug));
});

test("Almacenes: altura automática para controles nativos, sin invadir iconos ni casillas", () => {
  const css = readFileSync(new URL("../app/dashboard/almacenes/wms.module.css",import.meta.url),"utf8");
  const fieldSelector = '.workspacePage :is(select,input:not([type="checkbox"],[type="radio"],[type="hidden"]))';
  const desktop = css.slice(css.indexOf(fieldSelector)).split("}")[0];
  assert.ok(desktop.startsWith(fieldSelector));
  assert.match(desktop,/box-sizing:\s*border-box/);
  assert.match(desktop,/height:\s*auto/);
  assert.match(desktop,/min-height:\s*max\(36px, calc\(1\.4em \+ 14px\)\)/);
  assert.match(desktop,/padding:\s*6px 10px/);
  assert.match(desktop,/line-height:\s*1\.4/);
  assert.match(desktop,/border:\s*1px solid #68798a/);
  assert.doesNotMatch(css,/\.policyGroup \.configField input, \.policyGroup \.configField select\s*\{[^}]*height:\s*34px/);
  // Content budget, not Chromium rendering: line height plus vertical padding/borders.
  for (const font of [12,14,16,20,28,32]) {
    const line=1.4*font;
    for (const min of [36,44]) assert.ok(Math.max(min,line+14)-14>=line-1e-8);
  }
  assert.match(css,/\.workspacePage select\s*\{\s*padding-inline-end:\s*28px/);
  assert.match(css,/\.stockFilterButton, \.stockIconButton\s*\{[^}]*width: 28px;[^}]*padding: 0;/);
  assert.match(css,/\.stockFilterButton svg, \.stockIconButton svg\s*\{[^}]*width: 16px; height: 16px; flex: none;/);
  assert.match(css,/@media \(max-width: 760px\), \(pointer: coarse\)\s*\{[^}]*min-height: max\(44px, calc\(1\.4em \+ 14px\)\); font-size: 16px/);
});

test("Almacenes: cuadrícula de políticas alinea campos sin alturas rígidas y limita tarjetas solitarias", () => {
  const css=readFileSync(new URL("../app/dashboard/almacenes/wms.module.css",import.meta.url),"utf8");
  assert.match(css,/\.policyGroup \.policyGrid\s*\{[^}]*repeat\(auto-fill, minmax\(min\(100%, 230px\), 1fr\)\)/);
  assert.match(css,/@supports \(grid-template-rows: subgrid\)\s*\{\s*\.policyGroup \.configField\s*\{[^}]*grid-row: span 4; grid-template-rows: subgrid/);
  assert.match(css,/\.policyGroup \.configField\s*>\s*strong\s*\{[^}]*grid-row:\s*1/);
  assert.match(css,/\.policyGroup \.configField\s*>\s*\.policyValue\s*\{[^}]*grid-row:\s*2/);
  assert.match(css,/\.policyGroup \.configField\s*>\s*:is\(input,select\)\s*\{[^}]*grid-row:\s*3/);
  assert.match(css,/\.policyGroup \.configField\s*>\s*\.policyHelp\s*\{[^}]*grid-row:\s*4/);
  assert.match(css,/\.policyGroup \.configField\s*\{ grid-row: auto; grid-template-rows: auto auto auto auto; \}/);
});

test("Almacenes: las acciones conservan sus colores semánticos y foco, incluidos iconos", () => {
  const css=readFileSync(new URL("../app/dashboard/almacenes/wms.module.css",import.meta.url),"utf8");
  const shared=readFileSync(new URL("../app/components/screen.module.css",import.meta.url),"utf8");
  assert.doesNotMatch(css,/\.toolbar button,\s*\.toolbar select/);
  for(const match of css.matchAll(/(?:^|\n)(?:\.workspacePage )?\.toolbar button\s*\{([^}]+)\}/g)) {
    assert.doesNotMatch(match[1],/(?:background|color|border-color)\s*:/);
  }
  assert.match(shared,/\.primary\{color:#ffffff;background:var\(--ui-accent\);border-color:var\(--ui-accent\)\}/);
  assert.match(shared,/\.button:disabled\{[^}]*cursor:not-allowed/);
  assert.match(css,/\.workspacePage :is\(select,input,button,a\):focus-visible\s*\{[^}]*outline: 2px solid var\(--ui-focus\)/);
  assert.match(css,/\.workspaceTabs > \.selected, \.stockNavigation > \.selected, \.segmented > \.selected\s*\{[^}]*background: var\(--ui-accent-soft\)/);
});

test("Almacenes: nombre largo siempre legible y cambios de política pendientes explícitos", () => {
  const workspace=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const config=readFileSync(new URL("../app/dashboard/integraciones/almacenes/WmsConfigWorkspace.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../app/dashboard/almacenes/wms.module.css",import.meta.url),"utf8");
  assert.match(css,/\.warehouseField\s*\{[^}]*flex: 0 1 400px/);
  assert.match(css,/\.warehouseName\s*\{[^}]*overflow-wrap: anywhere/);
  for(const [source,id] of [[workspace,"wms-wh-name"],[config,"wms-config-wh-name"]]) {
    assert.ok(source.includes('"' + id + '"'));
    assert.match(source,/aria-describedby=\{selectedWarehouse\s*\?/);
    assert.match(source,/className=\{styles\.warehouseName\}>\{selectedWarehouse\.code\} · \{selectedWarehouse\.name\}/);
  }
  assert.match(config,/const pendingEdits=Object\.keys\(edits\)\.length/);
  assert.match(config,/Object\.prototype\.hasOwnProperty\.call\(edits,field\.key\)/);
  assert.match(config,/Edición pendiente/);
  assert.match(config,/role="status" data-dirty=\{pendingEdits>0\}/);
  assert.match(config,/disabled=\{!canWrite\|\|busy\|\|!!validation\|\|isFuture\|\|!Object\.keys\(edits\)\.length\}/);
});

test("Ubicación dirigida: los filtros del mapa no ocultan un hueco válido de otro régimen o zona", () => {
  const bins = [
    {id:"cold",warehouse_id:"w1",zone_id:"cold-zone",is_active:true,is_blocked:false},
    {id:"ambient",warehouse_id:"w1",zone_id:"ambient-zone",is_active:true,is_blocked:false},
    {id:"blocked",warehouse_id:"w1",zone_id:"cold-zone",is_active:true,is_blocked:true},
    {id:"inactive",warehouse_id:"w1",zone_id:"cold-zone",is_active:false,is_blocked:false},
    {id:"other",warehouse_id:"w2",zone_id:"ambient-zone",is_active:true,is_blocked:false},
  ];
  const zones = [{id:"cold-zone",temperature_regime:"CHILLED"},{id:"ambient-zone",temperature_regime:"AMBIENT"}];
  const workspace = readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  // Exercise the map's real filter expression against a synthetic snapshot.
  const source = workspace.match(/const mapBins = useMemo\(\s*\(\) =>\s*(data\.bins\.filter\([\s\S]+?\}\)),\s*\[data\.bins/);
  assert.ok(source);
  const mapFilter = new Function("data","activeWarehouseId","zoneFilter","tempFilter","zones","return "+source[1]);
  const map = mapFilter({bins},"w1","ambient-zone","AMBIENT",zones) as typeof bins;
  assert.deepEqual(map.map(b=>b.id),["ambient"]);
  const destinations = putawayDestinationOptions(bins,"w1");
  assert.deepEqual(destinations.map(b=>b.id),["cold","ambient"]);
  assert.equal(visiblePutawayDestination(destinations,"cold"),"cold");
  assert.deepEqual(putawayDestinationOptions(bins,"w2").map(b=>b.id),["other"]);
  assert.deepEqual(putawayDestinationOptions(bins,""),[]);
  assert.equal(bins.length,5);
});

test("Ubicación dirigida: una selección ausente, bloqueada, inactiva o de otro almacén no se confirma", () => {
  const bins = [
    {id:"valid",warehouse_id:"w1",is_active:true,is_blocked:false},
    {id:"blocked",warehouse_id:"w1",is_active:true,is_blocked:true},
    {id:"inactive",warehouse_id:"w1",is_active:false,is_blocked:false},
    {id:"other",warehouse_id:"w2",is_active:true,is_blocked:false},
  ];
  const options = putawayDestinationOptions(bins,"w1");
  for (const id of ["", "removed", "blocked", "inactive", "other"]) {
    assert.equal(visiblePutawayDestination(options,id),"",id);
  }
  assert.equal(visiblePutawayDestination(options,"valid"),"valid");
  assert.equal(visiblePutawayDestination(putawayDestinationOptions([],"w1"),"valid"),"");
});

test("Ubicación dirigida: selector y PUTAWAY comparten destino disponible, sin cambiar el motor", () => {
  const workspace = readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const section = workspace.slice(workspace.indexOf("/* TAB 3:"),workspace.indexOf("/* TAB 4:"));
  assert.match(workspace,/putawayDestinationOptions\(data\.bins, activeWarehouseId\)/);
  assert.match(workspace,/computePutawayProposal\(\{[\s\S]*?bins: data\.bins,/);
  assert.match(section,/visiblePutawayDestination\(destinationOptions, sel\.binId\)/);
  assert.match(section,/value=\{destinationBinId\}/);
  assert.match(section,/destinationOptions\.map\(/);
  assert.doesNotMatch(section,/mapBins/);
  assert.match(section,/sel\.binId && !destinationBinId && <small role="status">/);
  assert.match(section,/disabled=\{!data\.canEdit \|\| busy \|\| !destinationBinId\}/);
  assert.match(section,/runAction\("PUTAWAY", \{\s*hu_id: prop\.hu_id,\s*destination_bin_id: destinationBinId,\s*resource_id: sel\.resourceId \|\| null,/);
});
