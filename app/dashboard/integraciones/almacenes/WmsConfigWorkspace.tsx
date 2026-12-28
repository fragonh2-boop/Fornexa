"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { screenButton, screenPanelClass } from "../../../components/ScreenChrome";
import { useWmsData, wmsMutation, type WmsClientData } from "@/lib/wms-client";
import { resolveEffectiveWmsPolicy, type WmsResource } from "@/lib/wms";
import {
  WMS_CONFIGURATION_FIELDS, WMS_POLICY_SCOPES, WMS_RESOURCE_STATUSES, WMS_RESOURCE_TYPES,
  findActiveWmsPolicy, makePolicyTarget, makeWmsPolicyParams, makeWmsResourcePayload,
  policyFieldText, wmsResourceForm, hasWmsResourceDraftChanges, confirmWmsDraftDiscard, type WmsPolicyScope, type WmsResourceForm,
} from "@/lib/wms-configuration";
import styles from "../../almacenes/wms.module.css";

const scopes:Record<WmsPolicyScope,string>={WAREHOUSE:"Almacén",OWNER:"Propietario",CATEGORY:"Categoría",PRODUCT:"Artículo"};
const signature=(row:{id:string;policy_version:number}|null)=>row?`${row.id}:${row.policy_version}`:"new";
const resourceSignature=(row:WmsResource|undefined)=>row?JSON.stringify(row):"new";
const resourceTypes:Record<string,string>={OPERATOR:"Operario",FORKLIFT:"Carretilla elevadora",REACH_TRUCK:"Retráctil",ORDER_PICKER:"Recogepedidos",PALLET_TRUCK:"Transpaleta",ASRS_CRANE:"Transelevador",AGV:"Vehículo autónomo",CONVEYOR:"Transportador"};
const resourceStatuses:Record<string,string>={AVAILABLE:"Disponible",BUSY:"Ocupado",OFFLINE:"Fuera de servicio",MAINTENANCE:"Mantenimiento"};
const yesNo=(value:unknown)=>value===true?"Sí":value===false?"No":String(value??"—");

export default function WmsConfigWorkspace() {
  const {data,loading,error,load}=useWmsData();
  const [warehouse,setWarehouse]=useState(""), [section,setSection]=useState<"Políticas"|"Recursos">("Políticas");
  const [scope,setScope]=useState<WmsPolicyScope>("WAREHOUSE"),[owner,setOwner]=useState(""),[product,setProduct]=useState(""),[category,setCategory]=useState("");
  const [edits,setEdits]=useState<Record<string,string>>({}),[expectedPolicy,setExpectedPolicy]=useState<string|null>(null);
  const [resourceId,setResourceId]=useState(""),[resource,setResource]=useState<WmsResourceForm>(()=>wmsResourceForm()),[expectedResource,setExpectedResource]=useState("new");
  const [resourceBaseline,setResourceBaseline]=useState<WmsResourceForm>(()=>wmsResourceForm());
  const [resourceOpen,setResourceOpen]=useState(false);
  const configPanel=useRef<HTMLElement>(null);
  const resourceHeading=useRef<HTMLHeadingElement>(null);
  const resourceTrigger=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{if(resourceOpen&&section==="Recursos")resourceHeading.current?.focus();},[resourceOpen,section]);
  const [asOf,setAsOf]=useState(()=>Date.now());
  const [busy,setBusy]=useState(false),[message,setMessage]=useState<{ok:boolean;text:string}|null>(null);
  const mutex=useRef(false);
  const wid=warehouse||data.warehouses[0]?.id||"";
  const selectedWarehouse=data.warehouses.find(w=>w.id===wid);
  const pendingEdits=Object.keys(edits).length;
  const resourceDirty=resourceOpen&&hasWmsResourceDraftChanges(resource,resourceBaseline);
  const allowDiscard=(policy:boolean,resourceDraft:boolean)=>confirmWmsDraftDiscard(policy&&pendingEdits>0,resourceDraft&&resourceDirty,message=>window.confirm(message));
  const policies=data.policies.filter(p=>p.warehouse_id===wid&&p.superseded_at===null);
  const resources=data.resources.filter(r=>r.warehouse_id===wid);
  const categories=[...new Set(data.products.map(p=>p.category_code).filter((x):x is string=>!!x))].sort();
  const bounded=data.policies.length>=500||data.resources.length>=500;
  const canWrite=data.canConfigure&&data.schemaReady&&!bounded&&!loading&&!error&&!!wid;
  let target:ReturnType<typeof makePolicyTarget>|null=null,current:ReturnType<typeof findActiveWmsPolicy>=null,validation="";
  try{
    target=makePolicyTarget(wid,scope,owner,product,category);
    if(target.owner_party_id&&!data.parties.some(p=>p.id===target?.owner_party_id))throw Error("El propietario no está en los datos cargados.");
    if(target.product_id&&!data.products.some(p=>p.id===target?.product_id))throw Error("El artículo no está en los datos cargados.");
    if(target.category_code&&!categories.includes(target.category_code))throw Error("La categoría no está en los datos cargados.");
    current=findActiveWmsPolicy(data.policies,target);
  }catch(e){validation=e instanceof Error?e.message:"Selecciona un ámbito válido.";}
  const isFuture=!!current&&Date.parse(current.effective_from)>asOf;
  const productRow=data.products.find(p=>p.id===product);
  const effective=resolveEffectiveWmsPolicy(data.policies,wid,scope==="WAREHOUSE"?null:owner||productRow?.owner_party_id,scope==="PRODUCT"?product:null,scope==="CATEGORY"?category:productRow?.category_code,asOf);
  const resetPolicy=()=>{setEdits({});setExpectedPolicy(null);};
  const resetResource=()=>{const form=wmsResourceForm();setResourceId("");setResource(form);setResourceBaseline(form);setExpectedResource("new");};
  const closeResource=()=>{resetResource();setResourceOpen(false);if(resourceTrigger.current?.isConnected)resourceTrigger.current.focus();};
  const requestCloseResource=()=>{if(!allowDiscard(false,true))return;closeResource();};
  const openNewResource=(trigger:HTMLButtonElement)=>{if(!allowDiscard(false,true))return;resourceTrigger.current=trigger;resetResource();setResourceOpen(true);};
  const selectPolicy=(id:string)=>{const p=policies.find(x=>x.id===id);if(!p)return;if(p.scope==="PRODUCT"&&p.category_code!==null){setMessage({ok:false,text:"Esta política histórica combina artículo y categoría. Requiere reconciliación; no se modificará desde el formulario."});return;}if(!allowDiscard(true,false))return;setScope(p.scope);setOwner(p.owner_party_id??"");setProduct(p.product_id??"");setCategory(p.category_code??"");resetPolicy();};
  const selectResource=(id:string)=>{const r=resources.find(x=>x.id===id);const form=wmsResourceForm(r);setResourceId(r?.id??"");setResource(form);setResourceBaseline(form);setExpectedResource(resourceSignature(r));};
  const openResource=(id:string,trigger:HTMLButtonElement)=>{if(!allowDiscard(false,true))return;resourceTrigger.current=trigger;selectResource(id);setResourceOpen(true);};
  const editPolicy=(key:string,value:string)=>{if(expectedPolicy===null)setExpectedPolicy(signature(current));setEdits(prev=>({...prev,[key]:value}));};
  const editResource=<K extends keyof WmsResourceForm>(key:K,value:WmsResourceForm[K])=>setResource(prev=>({...prev,[key]:value}));
  async function fresh(){
    const response=await fetch("/api/wms",{cache:"no-store"});
    if(!response.ok)throw Error("No se pudo verificar la configuración actual. No se guardó nada.");
    const result=await response.json() as WmsClientData;
    if(!result.canConfigure||!result.schemaReady||result.policies.length>=500||result.resources.length>=500||
      !result.warehouses.some(w=>w.id===wid))throw Error("No se puede verificar el alcance o los permisos de configuración.");
    return result;
  }
  async function savePolicy(e:FormEvent){
    e.preventDefault();if(!canWrite||!target||validation||isFuture||mutex.current||!Object.keys(edits).length)return;
    mutex.current=true;setBusy(true);setMessage(null);
    try{
      const latest=await fresh(),active=findActiveWmsPolicy(latest.policies,target);
      if(signature(active)!==(expectedPolicy??signature(current)))throw Error("Otra versión de esta política ha cambiado. Actualiza y revisa los cambios antes de guardar.");
      if(active&&Date.parse(active.effective_from)>Date.now())throw Error("La política tiene vigencia futura. No se puede adelantar aquí.");
      const params=makeWmsPolicyParams(active?.params??{},edits,target.scope);
      const result=await wmsMutation("UPSERT_POLICY",{...target,params});
      if(!result.ok)throw Error(result.error||"No se pudo versionar la política.");
      resetPolicy();setAsOf(Date.now());await load();setMessage({ok:true,text:"Nueva versión guardada. La política anterior conserva su histórico."});
    }catch(e){setMessage({ok:false,text:e instanceof Error?e.message:"No se pudo guardar la política."});}
    finally{setBusy(false);mutex.current=false;}
  }
  async function saveResource(e:FormEvent){
    e.preventDefault();if(!canWrite||mutex.current)return;
    mutex.current=true;setBusy(true);setMessage(null);
    try{
      const payload=makeWmsResourcePayload(wid,resource),latest=await fresh();
      const matches=latest.resources.filter(r=>r.warehouse_id===wid&&r.code===payload.code);
      if(matches.length>1||resourceSignature(matches[0])!==expectedResource)
        throw Error("El recurso ya existe o ha cambiado. Actualiza y selecciona su registro para editarlo.");
      if(resourceId&&matches[0]?.id!==resourceId)throw Error("El recurso seleccionado no coincide con el código.");
      const result=await wmsMutation("UPSERT_RESOURCE",payload);
      if(!result.ok)throw Error(result.error||"No se pudo guardar el recurso.");
      closeResource();setAsOf(Date.now());await load();setMessage({ok:true,text:"Recurso guardado y auditado."});
    }catch(e){setMessage({ok:false,text:e instanceof Error?e.message:"No se pudo guardar el recurso."});}
    finally{setBusy(false);mutex.current=false;}
  }
  return <main className={`${styles.page} ${styles.workspacePage}`}>
    <header className={styles.stockHeader}>
      <div className={styles.stockHeading}><h1>Almacenes</h1></div>
      <div className={styles.toolbar}>
        <label htmlFor="wms-config-wh" className={styles.eyebrow}>Almacén</label>
        <div className={styles.warehouseField}><select id="wms-config-wh" aria-label="Almacén a configurar" aria-describedby={selectedWarehouse?"wms-config-wh-name":undefined} value={wid} disabled={busy} onChange={e=>{if(!allowDiscard(true,true))return;setWarehouse(e.target.value);setScope("WAREHOUSE");setOwner("");setProduct("");setCategory("");resetPolicy();closeResource();}}>{data.warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</select>{selectedWarehouse&&<small id="wms-config-wh-name" className={styles.warehouseName}>{selectedWarehouse.code} · {selectedWarehouse.name}</small>}</div>
        <button type="button" className={screenButton.secondary} disabled={busy||loading} onClick={()=>{setAsOf(Date.now());void load();}}>Actualizar</button>
      </div>
    </header>
    <nav className={styles.stockNavigation} aria-label="Navegación de almacenes">
      <div className={styles.workspaceTabs}>
        <Link href="/dashboard/almacenes" prefetch={false}>Mapa y Ubicaciones</Link>
        <Link href="/dashboard/almacenes?tab=stock" prefetch={false}>Stock</Link>
        <Link href="/dashboard/almacenes?tab=recepcion" prefetch={false}>Recepción y Playa</Link>
        <Link href="/dashboard/almacenes?tab=ubicacion" prefetch={false}>Ubicación Dirigida</Link>
        <Link href="/dashboard/almacenes?tab=picking" prefetch={false}>Picking y Tareas</Link>
        <Link href="/dashboard/almacenes?tab=carga" prefetch={false}>Carga y Expedición</Link>
      </div>
      <span className={`${styles.configNavLink} ${styles.selected}`} aria-current="page">Configurar almacén</span>
    </nav>
    <div className={styles.segmented} aria-label="Configuración de almacenes">{(["Políticas","Recursos"] as const).map(s=><button type="button" key={s} onClick={()=>{configPanel.current?.scrollTo({top:0,left:0});setSection(s);}} aria-pressed={section===s} className={section===s?styles.selected:""}>{s}</button>)}<Link href="/dashboard/integraciones" className={screenButton.secondary}>Configuración general</Link></div>
    {loading&&<p role="status">Cargando configuración…</p>}
    {error&&<p role="alert" className={styles.errorBanner}>{error}</p>}
    {!data.canConfigure&&!loading&&!error&&<p className={styles.notice}>Solo lectura: se requiere el rol OWNER, ADMIN o PLANNER para guardar cambios.</p>}
    {bounded&&<p role="alert" className={styles.notice}>Se alcanzó el límite de registros cargados. No se habilita edición sin inventario completo de políticas y recursos.</p>}
    {message&&<p role="status" className={message.ok?styles.successBanner:styles.errorBanner}>{message.text}</p>}
    <section ref={configPanel} className={`${screenPanelClass} ${styles.workspacePanel}`} aria-label={section} tabIndex={0}>
      {section==="Políticas"?<div className={styles.panel}>
        <h2>Políticas versionadas · {policies.length} registros activos cargados</h2>
        <p>Herencia: almacén → propietario → categoría → artículo. Las excepciones se guardan por ámbito; «Heredado» elimina solo esa excepción. Picking sin ubicar: siempre prohibido.</p>
        <div className={styles.scroll}><table className={styles.table}><thead><tr><th>Ámbito</th><th>Propietario</th><th>Categoría / Artículo</th><th>Versión</th><th>Vigencia</th><th>Acción</th></tr></thead><tbody>
          {!loading&&!error&&policies.length===0&&<tr><td colSpan={6} className={styles.emptyState}>No hay políticas activas en los datos cargados; revisa los valores vigentes.</td></tr>}
          {policies.map(p=><tr key={p.id}><td>{scopes[p.scope]}</td><td>{data.parties.find(x=>x.id===p.owner_party_id)?.legal_name??(p.owner_party_id?"No cargado":"—")}</td><td>{p.category_code??data.products.find(x=>x.id===p.product_id)?.sku??(p.product_id?"No cargado":"—")}</td><td>{p.policy_version}</td><td>{new Date(p.effective_from).toLocaleString("es-ES")}</td><td><button type="button" className={screenButton.secondary} disabled={busy} onClick={()=>selectPolicy(p.id)}>Ver / editar</button></td></tr>)}
        </tbody></table></div>
        <form className={styles.panel} onSubmit={savePolicy}>
          <div className={styles.toolbar}>
            <label>Ámbito <select value={scope} disabled={busy} onChange={e=>{if(!allowDiscard(true,false))return;setScope(e.target.value as WmsPolicyScope);setOwner("");setProduct("");setCategory("");resetPolicy();}}>{WMS_POLICY_SCOPES.map(s=><option key={s} value={s}>{scopes[s]}</option>)}</select></label>
            {scope!=="WAREHOUSE"&&<label>Propietario <select value={owner} disabled={busy} onChange={e=>{if(!allowDiscard(true,false))return;setOwner(e.target.value);resetPolicy();}}><option value="">{scope==="OWNER"?"Seleccionar…":"Todos / sin excepción de propietario"}</option>{data.parties.map(p=><option key={p.id} value={p.id}>{p.code} · {p.legal_name}</option>)}</select></label>}
            {scope==="CATEGORY"&&<label>Categoría <select value={category} disabled={busy} onChange={e=>{if(!allowDiscard(true,false))return;setCategory(e.target.value);resetPolicy();}}><option value="">Seleccionar…</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>}
            {scope==="PRODUCT"&&<label>Artículo <select value={product} disabled={busy} onChange={e=>{if(!allowDiscard(true,false))return;setProduct(e.target.value);resetPolicy();}}><option value="">Seleccionar…</option>{data.products.map(p=><option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></label>}
          </div>
          {validation&&<p className={styles.notice}>{validation}</p>}
          {isFuture&&<p className={styles.notice}>La política seleccionada tiene vigencia futura. Edición deshabilitada para no adelantar su aplicación.</p>}
          <h3>{current?`Nueva versión de política ${current.policy_version}`:"Nueva política para el ámbito"}</h3>
          {[...new Set(WMS_CONFIGURATION_FIELDS.filter(f=>!f.warehouseOnly||scope==="WAREHOUSE").map(f=>f.group))].map(group=><fieldset key={group} className={styles.policyGroup}>
            <legend>{group}</legend>
            <div className={styles.policyGrid}>{WMS_CONFIGURATION_FIELDS.filter(f=>f.group===group&&(!f.warehouseOnly||scope==="WAREHOUSE")).map(field=>{
            const value=edits[field.key]??policyFieldText(current?.params[field.key]);
            return <label className={styles.configField} key={field.key}>
              <strong>{field.label}</strong><small className={styles.policyValue}>Vigente: {effective[field.key] == null ? "Sin valor informado" : yesNo(effective[field.key])} · En este ámbito: {current?.params[field.key] === undefined ? "heredado / base" : "definido"}{Object.prototype.hasOwnProperty.call(edits,field.key)&&<span className={styles.policyDirty}>Edición pendiente</span>}</small>
              {field.type==="boolean"?<select aria-label={field.label} value={value} disabled={!canWrite||busy||isFuture||!!validation} onChange={e=>editPolicy(field.key,e.target.value)}><option value="">Heredado</option><option value="true">Sí</option><option value="false">No</option></select>
                :field.type==="choice"?<select aria-label={field.label} value={value} disabled={!canWrite||busy||isFuture||!!validation} onChange={e=>editPolicy(field.key,e.target.value)}><option value="">Heredado</option>{value&&!field.options.includes(value)&&<option value={value}>{value} (valor previo)</option>}{field.options.map(v=><option key={v}>{v}</option>)}</select>
                :<><input aria-label={field.label} type="number" placeholder="Heredado" min={field.min} max={field.max} step={10**-field.decimals} value={value} disabled={!canWrite||busy||isFuture||!!validation} onChange={e=>editPolicy(field.key,e.target.value)}/><small className={styles.policyHelp}>{field.min}–{field.max}; hasta {field.decimals} decimales. Vacío = heredar.</small></>}
            </label>;
          })}</div></fieldset>)}
          <p>El resto de parámetros conservan su valor registrado. Algunos controles del modelo todavía requieren desarrollo operativo; no se ofrecen aquí como ajustes activos.</p>
          <div className={`${styles.toolbar} ${styles.stickyActions}`}><span className={styles.policySaveStatus} role="status" data-dirty={pendingEdits>0}>{pendingEdits ? `${pendingEdits} ${pendingEdits===1?"edición pendiente":"ediciones pendientes"} de guardar` : "Sin ediciones pendientes"}</span><button type="submit" className={screenButton.primary} disabled={!canWrite||busy||!!validation||isFuture||!Object.keys(edits).length}>Guardar nueva versión</button><button type="button" className={screenButton.secondary} disabled={busy||!Object.keys(edits).length} onClick={resetPolicy}>Descartar cambios</button></div>
        </form>
      </div>:<div className={styles.panel}>
        <div className={styles.panelHead}><h2>Recursos del almacén · {resources.length} cargados</h2>
          <button type="button" className={screenButton.secondary} disabled={busy||!canWrite} onClick={e=>openNewResource(e.currentTarget)}>Nuevo recurso</button>
        </div>
        <div className={styles.scroll}><table className={styles.table}><thead><tr><th>Código</th><th>Nombre</th><th>Tipo</th><th>Estado</th><th>Capacidad</th><th>Certificaciones</th><th>Acción</th></tr></thead><tbody>
          {!loading&&!error&&resources.length===0&&<tr><td colSpan={7} className={styles.emptyState}>No hay recursos en los datos cargados para este almacén.</td></tr>}
          {resources.map(r=><tr key={r.id}><td>{r.code}</td><td>{r.name}</td><td>{resourceTypes[r.resource_type]??r.resource_type}</td><td>{r.is_active?(resourceStatuses[r.status]??r.status):"Inactivo"}</td><td>{r.max_lift_height_m??"—"} m / {r.max_weight_kg??"—"} kg</td><td>{r.certifications.join(", ")||"—"}</td><td><button type="button" className={screenButton.secondary} disabled={busy} onClick={e=>openResource(r.id,e.currentTarget)}>Ver / editar</button></td></tr>)}
        </tbody></table></div>
        {resourceOpen && <aside className={styles.resourceDrawer} aria-label="Formulario de recurso" onKeyDown={e=>{if(e.key==="Escape"&&!busy){e.stopPropagation();requestCloseResource();}}}>
        <form className={styles.panel} onSubmit={saveResource}>
          <div className={styles.panelHead}><h3 ref={resourceHeading} tabIndex={-1}>{resourceId?"Editar recurso":"Crear recurso"}</h3>
            <button type="button" className={styles.stockIconButton} aria-label="Cerrar formulario" title="Cerrar formulario" disabled={busy} onClick={requestCloseResource}>×</button></div>
          <div className={styles.policyGrid}>
            <label className={styles.configField}>Código <input required value={resource.code} maxLength={100} disabled={!canWrite||busy||!!resourceId} onChange={e=>editResource("code",e.target.value)}/></label>
            <label className={styles.configField}>Nombre <input required value={resource.name} maxLength={200} disabled={!canWrite||busy} onChange={e=>editResource("name",e.target.value)}/></label>
            <label className={styles.configField}>Tipo <select value={resource.resource_type} disabled={!canWrite||busy} onChange={e=>editResource("resource_type",e.target.value)}>{WMS_RESOURCE_TYPES.map(t=><option key={t} value={t}>{resourceTypes[t]??t}</option>)}</select></label>
            <label className={styles.configField}>Estado <select value={resource.status} disabled={!canWrite||busy} onChange={e=>editResource("status",e.target.value)}>{WMS_RESOURCE_STATUSES.map(t=><option key={t} value={t}>{resourceStatuses[t]??t}</option>)}</select></label>
            <label className={styles.configField}>Altura máxima (m) <input type="number" value={resource.max_lift_height_m} min="0.01" max="999.99" step="0.01" disabled={!canWrite||busy} onChange={e=>editResource("max_lift_height_m",e.target.value)}/><small>Opcional; mayor de cero, hasta 999,99 m.</small></label>
            <label className={styles.configField}>Peso máximo (kg) <input type="number" value={resource.max_weight_kg} min="0.01" max="99999999.99" step="0.01" disabled={!canWrite||busy} onChange={e=>editResource("max_weight_kg",e.target.value)}/><small>Opcional; mayor de cero, dos decimales.</small></label>
            <label className={styles.configField}>Certificaciones (separadas por comas) <input value={resource.certifications} disabled={!canWrite||busy} onChange={e=>editResource("certifications",e.target.value)}/></label>
            <label className={styles.configField}>Turno <input value={resource.shift_code} disabled={!canWrite||busy} onChange={e=>editResource("shift_code",e.target.value)}/></label>
            <label className={styles.configField}><span><input type="checkbox" checked={resource.is_active} disabled={!canWrite||busy} onChange={e=>editResource("is_active",e.target.checked)}/> Activo para operaciones</span></label>
          </div>
          <div className={styles.toolbar}><span className={styles.policySaveStatus} role="status" data-dirty={resourceDirty}>{resourceDirty?"Cambios del recurso pendientes de guardar":"Sin cambios pendientes"}</span><button type="submit" className={screenButton.primary} disabled={!canWrite||busy}>Guardar recurso</button><button type="button" className={screenButton.secondary} disabled={busy} onClick={()=>selectResource(resourceId)}>Descartar cambios</button></div>
        </form>
        </aside>}
      </div>}
    </section>
  </main>;
}
