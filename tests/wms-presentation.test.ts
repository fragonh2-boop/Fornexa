import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appointmentPresentation, chronologicalAppointments, initialWmsWorkspaceTab } from "../lib/wms-presentation.ts";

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
