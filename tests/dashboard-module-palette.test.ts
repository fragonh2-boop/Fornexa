import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dashboardModuleMatches, dashboardNavigation, isPaletteShortcut, isPlusShortcut } from "../app/components/DashboardNavigation.ts";

const source = readFileSync(new URL("../app/components/DashboardSidebarView.tsx", import.meta.url), "utf8");

test("palette mirrors navigation and conditional support without leaking across demo and review", () => {
  for (const [basePath, showTickets, count] of [["/dashboard",false,16],["/dashboard",true,17],["/demo",false,16],["/demo",true,16]] as const) {
    const matches=dashboardModuleMatches("",basePath,showTickets);
    assert.equal(matches.length,count);
    assert.deepEqual(matches.slice(0,16).map(item=>item.href),dashboardNavigation.map(([,suffix])=>basePath+suffix));
    assert.ok(matches.every(item=>item.href===basePath||item.href.startsWith(basePath+"/")));
    assert.equal(matches.some(item=>item.href.endsWith("/tickets")),basePath==="/dashboard"&&showTickets);
  }
  assert.deepEqual(dashboardModuleMatches("soporte","/dashboard",false),[]);
  assert.equal(dashboardModuleMatches("soporte","/dashboard",true)[0].href,"/dashboard/tickets");
  assert.deepEqual(dashboardModuleMatches("tickets","/demo",true),[]);
});

test("palette searches accents, labels and module paths without generating arbitrary destinations", () => {
  for (const query of ["ordenes","ÓRDENES","partidas"]) assert.equal(dashboardModuleMatches(query,"/dashboard",false)[0].href,"/dashboard/partidas");
  assert.equal(dashboardModuleMatches("tarifas ofertas","/dashboard",false)[0].href,"/dashboard/ofertas-tarifas");
  assert.equal(dashboardModuleMatches("control  tower","/demo",false)[0].href,"/demo");
  assert.equal(dashboardModuleMatches("cmr","/demo",false)[0].href,"/demo/epod-cmr");
  for (const query of ["FICT-001","https://example.test","javascript:","/login"]) assert.deepEqual(dashboardModuleMatches(query,"/dashboard",true),[]);
});

test("keyboard shortcut avoids repeat, alternate combinations, IME and prevented events", () => {
  const event={key:"k",ctrlKey:true,metaKey:false,altKey:false,shiftKey:false,repeat:false,isComposing:false,defaultPrevented:false};
  assert.equal(isPaletteShortcut(event),true);
  assert.equal(isPaletteShortcut({...event,ctrlKey:false,metaKey:true,key:"K"}),true);
  assert.equal(isPaletteShortcut({...event,ctrlKey:false}),false);
  assert.equal(isPaletteShortcut({...event,metaKey:true}),false);
  for(const key of ["altKey","shiftKey","repeat","isComposing","defaultPrevented"] as const) assert.equal(isPaletteShortcut({...event,[key]:true}),false);
  assert.equal(isPaletteShortcut({...event,key:"+"}),false);
  assert.equal(isPlusShortcut({...event,key:"+",code:"Equal",ctrlKey:false,shiftKey:true}),true);
});

test("accessible modal uses local known links, explicit focus and blocks creation shortcut while open", () => {
  assert.match(source,/aria-haspopup="dialog"/);
  assert.match(source,/<dialog[^>]*aria-labelledby="fornexa-palette-title"/);
  assert.match(source,/dialog\.showModal\(\)/);
  assert.match(source,/searchRef\.current\?\.focus\(\)/);
  assert.match(source,/onKeyDown=\{handlePaletteKey\}/);
  assert.match(source,/dialogRef\.current\?\.open[^\n]*return;/);
  assert.match(source,/target\.closest\("input, textarea, select/);
  assert.match(source,/if \(!isPlusShortcut\(event\)\) return;/);
  assert.match(source,/dashboardModuleMatches\(query, basePath, showTickets\)/);
  assert.match(source,/prefetch=\{demo \? false : undefined\}/);
  assert.doesNotMatch(source,/fetch\(|localStorage|sessionStorage|createSupabase|auth-context/);
});
