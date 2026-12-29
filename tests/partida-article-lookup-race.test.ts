import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stripTypeScriptTypes } from "node:module";

const form = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");

function harness() {
  const pure = stripTypeScriptTypes(form.slice(form.indexOf("function invalidateArticleIdentity("), form.indexOf("function normalizeDecimal(")));
  const handlers = stripTypeScriptTypes(form.slice(form.indexOf("  function updateLine("), form.indexOf("  async function searchHazmat()")));
  const code = pure + handlers + `
    let customer={code:"C-A"},demoData=null,lines=[{key:"L1",sku:"A",description:"",descriptionSource:"none",hazardStatus:"UNKNOWN",hazmatEntry:null,classificationSource:"none",manualClassificationReview:false,rememberForProduct:false,packagingTypeId:"",articleMessage:"",netQuantity:"10",technicalName:"",quantityUom:"kg",packageCount:"2"}],pending=[];
    const currentCustomerCode={current:"C-A"},articleRequests={current:new Map()};
    const setLines=fn=>{lines=fn(lines)};
    const setCustomerCode=code=>{customer=code?{code}:null};
    const fetch=url=>new Promise(resolve=>pending.push({url,resolve}));
    return {
      lookup:()=>lookupArticle({...lines.find(line=>line.key==="L1")}),
      lookupFor:key=>lookupArticle({...lines.find(line=>line.key===key)}),
      changeSku,changeCustomer,removeLine,updateLine,
      line:(key="L1")=>lines.find(line=>line.key===key),
      reply:(i,item,ok=true)=>pending[i].resolve({ok,json:async()=>ok?{item}:{error:"Fallo antiguo"}}),
      pending,
      reset:()=>{articleRequests.current.clear();currentCustomerCode.current="";setCustomerCode("");lines=[{...lines[0],key:"L2",sku:"",hazmatEntry:null}]},
      add:(key)=>{lines.push({...lines[0],key,sku:"C"})},
      demo:()=>{demoData={products:[{ownerCustomerCode:"C-A",sku:"A",name:"Ejemplo",status:"ACTIVE"}]}},
    };`;
  return new Function(code)();
}

const known = (name: string, id: string) => ({ name, hazardStatus: "HAZMAT", hazmatEntry: { id }, assignmentStatus: "VERIFIED" });

test("Partidas: respuestas tardías de SKU distinto, mismo SKU y secuencia A-B-A no contaminan", async () => {
  const h = harness();
  const a = h.lookup();
  h.changeSku("L1", "B");
  const b = h.lookup();
  h.reply(1, known("B", "ADR-B")); await b;
  h.reply(0, known("A", "ADR-A")); await a;
  assert.equal(h.line().hazmatEntry.id, "ADR-B");
  assert.equal(h.line().description, "B");
  const firstB = h.lookup(), secondB = h.lookup();
  h.reply(3, known("B2", "ADR-B2")); await secondB;
  h.reply(2, known("B1", "ADR-B1")); await firstB;
  assert.equal(h.line().hazmatEntry.id, "ADR-B2");
  const old = h.lookup();
  h.changeSku("L1", "A");
  h.changeSku("L1", "B");
  const current = h.lookup();
  h.reply(4, known("B antiguo", "ADR-OLD")); await old;
  assert.equal(h.line().hazmatEntry, null);
  h.reply(5, known("B actual", "ADR-NEW")); await current;
  assert.equal(h.line().hazmatEntry.id, "ADR-NEW");
});

test("Partidas: cambio de cliente, SKU vacío, error antiguo y respuesta no encontrada tardía", async () => {
  const h = harness();
  const a = h.lookup();
  h.changeCustomer("C-B");
  h.reply(0, known("Cliente anterior", "ADR-A")); await a;
  assert.equal(h.line().hazmatEntry, null);
  const c = h.lookup();
  h.changeSku("L1", "");
  h.reply(1, known("SKU previo", "ADR-C")); await c;
  assert.equal(h.line().hazmatEntry, null);
  h.changeSku("L1", "E");
  const oldError = h.lookup();
  h.changeSku("L1", "F");
  const current = h.lookup();
  h.reply(3, known("F", "ADR-F")); await current;
  const notice = h.line().articleMessage;
  h.reply(2, null, false); await oldError;
  assert.equal(h.line().articleMessage, notice);
  const missing = h.lookup(), next = h.lookup();
  h.reply(5, known("F2", "ADR-F2")); await next;
  h.reply(4, null); await missing;
  assert.equal(h.line().hazmatEntry.id, "ADR-F2");
  assert.doesNotMatch(h.line().articleMessage, /Artículo nuevo/);
});

test("Partidas: datos heredados se retiran al cambiar identidad y no eliminan datos manuales", async () => {
  const h = harness(), initial = h.lookup();
  h.reply(0, known("A", "ADR-A")); await initial;
  h.updateLine("L1", { packagingTypeId: "pack", rememberForProduct: true });
  h.changeSku("L1", "B");
  assert.equal(h.line().description, "");
  assert.equal(h.line().hazardStatus, "UNKNOWN");
  assert.equal(h.line().hazmatEntry, null);
  assert.equal(h.line().packagingTypeId, "");
  assert.equal(h.line().rememberForProduct, false);
  assert.equal(h.line().netQuantity, "10");
  assert.match(h.line().articleMessage, /retirada/);
  const b = h.lookup();
  h.updateLine("L1", { description: "Manual", hazardStatus: "HAZMAT", hazmatEntry: { id: "MANUAL" } });
  h.reply(1, known("B", "ADR-B")); await b;
  assert.equal(h.line().description, "Manual");
  assert.equal(h.line().hazmatEntry.id, "MANUAL");
  h.changeCustomer("C-C");
  assert.equal(h.line().description, "Manual");
  assert.equal(h.line().hazmatEntry.id, "MANUAL");
  assert.equal(h.line().manualClassificationReview, true);
  h.updateLine("L1", { hazardStatus: "NON_HAZARDOUS", hazmatEntry: null });
  assert.equal(h.line().manualClassificationReview, false);
  h.updateLine("L1", { description: "" });
  const c = h.lookup();
  h.reply(2, known("C", "ADR-C")); await c;
  assert.equal(h.line().description, "");
  assert.equal(h.line().hazardStatus, "NON_HAZARDOUS");
});

test("Partidas: borrado y reset invalidan solicitudes, sin interferir otras líneas", async () => {
  const h = harness();
  h.add("L2");
  const a = h.lookup(), b = h.lookupFor("L2");
  h.removeLine("L1");
  h.reply(0, known("A", "ADR-A")); await a;
  h.reply(1, known("C", "ADR-C")); await b;
  assert.equal(h.line("L1"), undefined);
  assert.equal(h.line("L2").hazmatEntry.id, "ADR-C");
  const c = h.lookupFor("L2");
  h.reset();
  h.reply(2, known("C antiguo", "ADR-OLD")); await c;
  assert.equal(h.line("L2").hazmatEntry, null);
  assert.match(form, /function resetForm\(\) \{\s*articleRequests.current.clear\(\); currentCustomerCode.current = ""/);
});

test("Partidas demo: la consulta es local y no sustituye la clasificación manual", async () => {
  const h = harness();
  h.demo();
  h.updateLine("L1", { hazardStatus: "HAZMAT", hazmatEntry: { id: "MANUAL" } });
  await h.lookup();
  assert.equal(h.pending.length, 0);
  assert.equal(h.line().hazmatEntry.id, "MANUAL");
  assert.equal(h.line().description, "Ejemplo");
});

test("Partidas: ambas entradas SKU y el cliente usan invalidación; revisión visible sin nuevos bloqueos", () => {
  assert.match(form, /onChange=\{event => changeCustomer\(event.target.value.toUpperCase\(\)\)\}/);
  assert.match(form, /changeSku\(lines\[0\].key, event.target.value.toUpperCase\(\)\)/);
  assert.match(form, /changeSku\(line.key, event.target.value.toUpperCase\(\)\)/);
  assert.match(form, /onClick=\{\(\) => removeLine\(line.key\)\}/);
  assert.match(form, /lines.some\(line => line.manualClassificationReview\)/);
  const payload = form.slice(form.indexOf("  function payload()"), form.indexOf("  return <form"));
  assert.doesNotMatch(payload, /manualClassificationReview|classificationSource|descriptionSource|articleRequests/);
});
