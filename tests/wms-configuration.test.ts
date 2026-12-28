import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  WMS_CONFIGURATION_FIELDS, findActiveWmsPolicy, makePolicyTarget, makeWmsPolicyParams,
  makeWmsResourcePayload, wmsResourceForm, hasWmsResourceDraftChanges, confirmWmsDraftDiscard, type WmsResourceForm,
} from "../lib/wms-configuration.ts";
import type { WmsPolicyRecord } from "../lib/wms.ts";

const wh="20000000-0000-4000-a000-000000000001", owner="30000000-0000-4000-a000-000000000001", product="40000000-0000-4000-a000-000000000001";
const target=makePolicyTarget(wh,"OWNER",owner,product,"CAT");
test("Configuración WMS: identidad de ámbito exacta y sin campos residuales",()=>{
  assert.deepEqual(makePolicyTarget(wh,"WAREHOUSE",owner,product,"CAT"),{warehouse_id:wh,scope:"WAREHOUSE",owner_party_id:null,product_id:null,category_code:null});
  assert.deepEqual(target,{warehouse_id:wh,scope:"OWNER",owner_party_id:owner,product_id:null,category_code:null});
  assert.deepEqual(makePolicyTarget(wh,"PRODUCT",owner,product,"CAT"),{warehouse_id:wh,scope:"PRODUCT",owner_party_id:owner,product_id:product,category_code:null});
  assert.deepEqual(makePolicyTarget(wh,"CATEGORY","",product," CAT "),{warehouse_id:wh,scope:"CATEGORY",owner_party_id:null,product_id:null,category_code:"CAT"});
  assert.throws(()=>makePolicyTarget(wh,"OWNER","","",""),/propietario/);
  assert.throws(()=>makePolicyTarget(wh,"PRODUCT",owner,"",""),/artículo/);
  assert.throws(()=>makePolicyTarget(wh,"CATEGORY","","",""),/categoría/);
});
test("Configuración WMS: identifica solo la versión activa del ámbito",()=>{
  const base:WmsPolicyRecord={id:"p",...target,policy_version:2,effective_from:"2026-12-01T00:00:00Z",superseded_at:null,params:{capture_lot_on_pick:true}};
  const older={...base,id:"old",policy_version:1,superseded_at:"2026-11-30T00:00:00Z"};
  const elsewhere={...base,id:"other",warehouse_id:product};
  assert.equal(findActiveWmsPolicy([older,elsewhere,base],target)?.id,"p");
  assert.equal(findActiveWmsPolicy([older,elsewhere],target),null);
  assert.throws(()=>findActiveWmsPolicy([base,{...base,id:"duplicate"}],target),/más de una/);
});
test("Configuración WMS: modifica solo campos editados, herencia explícita y E2 intacto",()=>{
  const original={capture_lot_on_pick:true,weight_tolerance_pct:5,consolidation:"BY_BATCH" as const,min_qty:10,forbid_picking_unlocated:true as const};
  const result=makeWmsPolicyParams(original,{capture_lot_on_pick:"false",weight_tolerance_pct:""},"OWNER");
  assert.deepEqual(result,{capture_lot_on_pick:false,consolidation:"BY_BATCH",min_qty:10,forbid_picking_unlocated:true});
  assert.equal(original.weight_tolerance_pct,5);
  assert.deepEqual(makeWmsPolicyParams({}, {weight_tolerance_pct:"2.50"},"WAREHOUSE"),{weight_tolerance_pct:2.5});
  for(const [key,value] of [["forbid_picking_unlocated","false"],["consolidation","NO"],["require_qa_check","true"],["weight_tolerance_pct","-1"],["volume_tolerance_pct","101"],["weight_tolerance_pct","1.234"],["capture_lot_on_pick","1"],["rotation","UNKNOWN"]]){
    assert.throws(()=>makeWmsPolicyParams({}, {[key]:value},"WAREHOUSE"));
  }
  assert.throws(()=>makeWmsPolicyParams({},{rotation:"FIFO"},"OWNER"));
  assert.ok(WMS_CONFIGURATION_FIELDS.every(f=>f.key!=="forbid_picking_unlocated"&&f.key!=="replenishment_trigger"));
});
test("Configuración WMS: recurso con límites visibles, campos vacíos opcionales y código estable",()=>{
  const form:WmsResourceForm={...wmsResourceForm(),code:"F-1",name:"Carretilla",resource_type:"FORKLIFT",max_lift_height_m:"12.50",max_weight_kg:"",certifications:"ADR, ADR, Formación"};
  assert.deepEqual(makeWmsResourcePayload(wh,form),{warehouse_id:wh,code:"F-1",name:"Carretilla",resource_type:"FORKLIFT",status:"AVAILABLE",max_lift_height_m:12.5,max_weight_kg:null,certifications:["ADR","Formación"],shift_code:null,is_active:true});
  for(const changes of [{max_lift_height_m:"0"},{max_lift_height_m:"1000"},{max_weight_kg:"1.234"},{code:""},{resource_type:"UNKNOWN"},{status:"BAD"}])
    assert.throws(()=>makeWmsResourcePayload(wh,{...form,...changes}));
});
test("Configuración WMS: submenú, permisos, preflight y escrituras via RPC existente",()=>{
  const route=readFileSync(new URL("../app/dashboard/integraciones/almacenes/WmsConfigWorkspace.tsx",import.meta.url),"utf8");
  const config=readFileSync(new URL("../app/dashboard/integraciones/IntegracionesClient.tsx",import.meta.url),"utf8");
  const operational=readFileSync(new URL("../app/dashboard/almacenes/WmsWorkspace.tsx",import.meta.url),"utf8");
  const api=readFileSync(new URL("../app/api/wms/route.ts",import.meta.url),"utf8");
  assert.match(config,/basePath = "\/dashboard"/);
  assert.match(config,/simulation \|\| basePath !== "\/dashboard" \? <button[^>]+disabled>Almacenes<\/button> : <Link[^>]+href=\{`\$\{basePath\}\/integraciones\/almacenes`\}>Almacenes<\/Link>/);
  assert.doesNotMatch(operational,/"Recursos y Políticas"/);assert.match(operational,/Configurar almacén/);
  assert.match(route,/data\.canConfigure&&data\.schemaReady/);
  assert.match(route,/signature\(active\)!==/);assert.match(route,/resourceSignature\(matches\[0\]\)!==expectedResource/);
  assert.match(route,/wmsMutation\("UPSERT_POLICY",\{\.\.\.target,params\}\)/);
  assert.match(route,/wmsMutation\("UPSERT_RESOURCE",payload\)/);
  assert.doesNotMatch(route,/wmsMutation\("(?:REPLENISH|EVALUATE_REPLENISHMENT)/);
  assert.match(api,/CONFIG_ROLES = new Set\(\["OWNER", "ADMIN", "PLANNER"\]\)/);
});

test("Configuración WMS: confirmación solo para borradores afectados, cancelación explícita",()=>{
  for(const policy of [false,true])for(const resource of [false,true])for(const answer of [false,true]){
    const messages:string[]=[];
    const ok=confirmWmsDraftDiscard(policy,resource,message=>{messages.push(message);return answer;});
    assert.equal(ok,(!policy&&!resource)||answer);
    assert.equal(messages.length,policy||resource?1:0);
    if(policy)assert.match(messages[0],/política/);
    if(resource)assert.match(messages[0],/recurso/);
  }
});
test("Configuración WMS: detectar todos los campos de recurso, restaura limpio al volver al original",()=>{
  const baseline=wmsResourceForm();
  const original=structuredClone(baseline);
  assert.equal(hasWmsResourceDraftChanges({...baseline},baseline),false);
  for(const key of Object.keys(baseline) as Array<keyof WmsResourceForm>){
    const value=typeof baseline[key]==="boolean"?!baseline[key]:baseline[key]+"x";
    const changed={...baseline,[key]:value};
    assert.equal(hasWmsResourceDraftChanges(changed,baseline),true,key);
    assert.equal(hasWmsResourceDraftChanges({...changed,[key]:baseline[key]},baseline),false,key);
  }
  assert.deepEqual(baseline,original);
});
test("Configuración WMS: guardas antes de los seis cambios de contexto de política",()=>{
  const source=readFileSync(new URL("../app/dashboard/integraciones/almacenes/WmsConfigWorkspace.tsx",import.meta.url),"utf8");
  assert.match(source,/const allowDiscard=\(policy:boolean,resourceDraft:boolean\)=>confirmWmsDraftDiscard\(policy&&pendingEdits>0,resourceDraft&&resourceDirty,message=>window.confirm\(message\)\)/);
  // Execute the actual simple inline handlers with controlled setter spies.
  // This is an isolated source-handler test, not a React/browser render.
  const cases=[
    ["Warehouse","true,true",["setWarehouse","setScope","setOwner","setProduct","setCategory","resetPolicy","closeResource"]],
    ["Scope","true,false",["setScope","setOwner","setProduct","setCategory","resetPolicy"]],
    ["Owner","true,false",["setOwner","resetPolicy"]],
    ["Category","true,false",["setCategory","resetPolicy"]],
    ["Product","true,false",["setProduct","resetPolicy"]],
  ] as const;
  const setters=["setWarehouse","setScope","setOwner","setProduct","setCategory","resetPolicy","closeResource"];
  for(const [name,flags,expected] of cases){
    const start=source.indexOf(`onChange={e=>{if(!allowDiscard(${flags}))return;set${name}(e.target.value`);
    assert.ok(start>=0,name);
    const body=source.slice(start+"onChange={e=>{".length).split("}}")[0].replace(" as WmsPolicyScope","");
    const run=new Function("e","allowDiscard",...setters,body);
    for(const answer of [false,true]){
      const recorded:string[]=[];
      let calls=0;
      run({target:{value:"new"}},(...args:boolean[])=>{calls++;assert.equal(args.join(","),flags);return answer;},...setters.map(set=>()=>recorded.push(set)));
      assert.equal(calls,1);
      assert.deepEqual(recorded,answer?expected:[],name);
    }
  }
  const historical=source.split("const selectPolicy=")[1].split("\n")[0];
  assert.ok(historical.indexOf("Requiere reconciliación")<historical.indexOf("if(!allowDiscard(true,false))return;"));
  assert.match(historical,/if\(!allowDiscard\(true,false\)\)return;setScope\(p.scope\)/);
});
test("Configuración WMS: recursos con confirmación antes del reemplazo o cierre, guardado y descarte explícito intactos",()=>{
  const source=readFileSync(new URL("../app/dashboard/integraciones/almacenes/WmsConfigWorkspace.tsx",import.meta.url),"utf8");
  assert.match(source,/const resourceDirty=resourceOpen&&hasWmsResourceDraftChanges\(resource,resourceBaseline\)/);
  for(const name of ["requestCloseResource","openNewResource","openResource"]){
    const line=source.split(`const ${name}=`)[1].split("\n")[0];
    assert.match(line,/=>\{if\(!allowDiscard\(false,true\)\)return;/,name);
  }
  assert.match(source,/setResource\(form\);setResourceBaseline\(form\);setExpectedResource/);
  assert.match(source,/e.stopPropagation\(\);requestCloseResource\(\)/);
  assert.match(source,/onClick=\{requestCloseResource\}/);
  assert.match(source,/onClick=\{e=>openResource\(r.id,e.currentTarget\)\}/);
  assert.match(source,/role="status" data-dirty=\{resourceDirty\}/);
  assert.match(source,/closeResource\(\);setAsOf\(Date.now\(\)\);await load\(\)/);
  assert.match(source,/onClick=\{\(\)=>selectResource\(resourceId\)\}>Descartar cambios/);
  assert.match(source,/onClick=\{resetPolicy\}>Descartar cambios/);
  assert.match(source,/configPanel.current\?\.scrollTo\(\{top:0,left:0\}\);setSection\(s\)/);
});
