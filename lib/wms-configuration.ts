import type { WmsBehaviorPolicyParams, WmsPolicyRecord, WmsResource } from "./wms.ts";

export const WMS_POLICY_SCOPES = ["WAREHOUSE", "OWNER", "CATEGORY", "PRODUCT"] as const;
export type WmsPolicyScope = typeof WMS_POLICY_SCOPES[number];
export type WmsPolicyTarget = { warehouse_id: string; scope: WmsPolicyScope; owner_party_id: string | null; product_id: string | null; category_code: string | null };
type Field = { key: keyof WmsBehaviorPolicyParams; label: string; group: string; warehouseOnly?: boolean } & (
  { type: "boolean" } | { type: "choice"; options: readonly string[] } | { type: "number"; min: number; max: number; decimals: number }
);
export const WMS_CONFIGURATION_FIELDS: readonly Field[] = [
  {group:"Recepción",key:"capture_lot_on_receipt",label:"Capturar lote en entrada",type:"boolean"},
  {group:"Recepción",key:"capture_expiry_on_receipt",label:"Capturar caducidad en entrada",type:"boolean"},
  {group:"Ubicación",key:"allow_mixed_lots_in_bin",label:"Mezclar lotes",type:"boolean"},
  {group:"Picking",key:"rotation",label:"Rotación de propuesta de picking",type:"choice",options:["FEFO","FIFO","LIFO","LEFO"],warehouseOnly:true},
  {group:"Picking",key:"capture_lot_on_pick",label:"Escanear lote en picking",type:"boolean"},
  {group:"Carga",key:"require_label_scan_on_load",label:"Escaneo de etiqueta",type:"boolean"},
  {group:"Carga",key:"require_state_control_on_load",label:"Control de estado",type:"boolean"},
  {group:"Carga",key:"require_weight_measurement",label:"Exigir peso si no consta declarado",type:"boolean"},
  {group:"Carga",key:"require_volume_measurement",label:"Exigir volumen si no consta declarado",type:"boolean"},
  {group:"Carga",key:"weight_tolerance_pct",label:"Tolerancia de peso (%)",type:"number",min:0,max:100,decimals:2},
  {group:"Carga",key:"volume_tolerance_pct",label:"Tolerancia de volumen (%)",type:"number",min:0,max:100,decimals:2},
  {group:"Carga",key:"allow_cross_dock",label:"Permitir cross-dock",type:"boolean"},
  {group:"Recursos",key:"require_resource_certification",label:"Exigir certificación del recurso",type:"boolean"},
];
const byKey = new Map<string,Field>(WMS_CONFIGURATION_FIELDS.map(f=>[f.key,f]));
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function makePolicyTarget(warehouseId:string, scope:WmsPolicyScope, owner:string, product:string, category:string): WmsPolicyTarget {
  if(!idPattern.test(warehouseId)||!WMS_POLICY_SCOPES.includes(scope)) throw Error("Selecciona un almacén y ámbito válidos.");
  const ownerId=scope==="WAREHOUSE"?null:owner||null;
  const productId=scope==="PRODUCT"?product||null:null;
  const categoryCode=scope==="CATEGORY"?category.trim()||null:null;
  if((ownerId&&!idPattern.test(ownerId))||(productId&&!idPattern.test(productId))) throw Error("Identificador de propietario o artículo no válido.");
  if(scope==="OWNER"&&!ownerId) throw Error("Selecciona el propietario.");
  if(scope==="PRODUCT"&&!productId) throw Error("Selecciona el artículo.");
  if(scope==="CATEGORY"&&!categoryCode) throw Error("Selecciona la categoría.");
  return {warehouse_id:warehouseId,scope,owner_party_id:ownerId,product_id:productId,category_code:categoryCode};
}
export function findActiveWmsPolicy(policies:WmsPolicyRecord[], target:WmsPolicyTarget):WmsPolicyRecord|null {
  const match=policies.filter(p=>p.superseded_at===null&&p.warehouse_id===target.warehouse_id&&p.scope===target.scope&&
    p.owner_party_id===target.owner_party_id&&p.product_id===target.product_id&&p.category_code===target.category_code);
  if(match.length>1) throw Error("Hay más de una política activa para el ámbito. Requiere revisión.");
  return match[0]??null;
}
export function policyFieldText(value:unknown) {
  return typeof value==="boolean"||typeof value==="string"||typeof value==="number"?String(value):"";
}
function validatedNumber(input:string,min:number,max:number,decimals:number,label:string) {
  if(!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input)|| (input.split(".")[1]?.length??0)>decimals) throw Error(`${label}: número válido con hasta ${decimals} decimales.`);
  const n=Number(input);if(!Number.isFinite(n)||n<min||n>max)throw Error(`${label}: entre ${min} y ${max}.`);
  return n;
}
// UPSERT_POLICY replaces JSON, not patches it. Keep every undisplayed and
// unchanged parameter exactly as stored, including E2 fields, and remove only
// an explicitly inherited field. Never expose the permanent picking invariant.
export function makeWmsPolicyParams(original:WmsPolicyRecord["params"],edits:Record<string,string>,scope:WmsPolicyScope) {
  const params:Record<string,unknown>={...original};
  for(const [key,input] of Object.entries(edits)){
    const field=byKey.get(key);if(!field||(field.warehouseOnly&&scope!=="WAREHOUSE"))throw Error("Parámetro no editable para este ámbito.");
    if(input===""){delete params[key];continue;}
    if(field.type==="boolean"){
      if(input!=="true"&&input!=="false")throw Error(`${field.label}: selecciona sí, no o heredado.`);
      params[key]=input==="true";
    }else if(field.type==="choice"){
      if(!field.options.includes(input))throw Error(`${field.label}: opción no válida.`);
      params[key]=input;
    }else params[key]=validatedNumber(input,field.min,field.max,field.decimals,field.label);
  }
  return params;
}

export const WMS_RESOURCE_TYPES = ["OPERATOR","FORKLIFT","REACH_TRUCK","ORDER_PICKER","PALLET_TRUCK","ASRS_CRANE","AGV","CONVEYOR"] as const;
export const WMS_RESOURCE_STATUSES = ["AVAILABLE","BUSY","OFFLINE","MAINTENANCE"] as const;
export type WmsResourceForm = {
  code:string;name:string;resource_type:string;status:string;max_lift_height_m:string;max_weight_kg:string;
  certifications:string;shift_code:string;is_active:boolean;
};
export function wmsResourceForm(resource?:WmsResource|null):WmsResourceForm {
  return {code:resource?.code??"",name:resource?.name??"",resource_type:resource?.resource_type??"OPERATOR",
    status:resource?.status??"AVAILABLE",max_lift_height_m:resource?.max_lift_height_m==null?"":String(resource.max_lift_height_m),
    max_weight_kg:resource?.max_weight_kg==null?"":String(resource.max_weight_kg),certifications:resource?.certifications.join(", ")??"",
    shift_code:resource?.shift_code??"",is_active:resource?.is_active??true};
}
// Compare with the form as opened, not with a master that may refresh while editing.
export function hasWmsResourceDraftChanges(form:WmsResourceForm,baseline:WmsResourceForm):boolean {
  return (Object.keys(baseline) as Array<keyof WmsResourceForm>).some(key=>form[key]!==baseline[key]);
}

// Guard only implicit local context resets. Saving and explicit discard retain their existing paths.
export function confirmWmsDraftDiscard(policyPending:boolean,resourcePending:boolean,confirm:(message:string)=>boolean):boolean {
  if(!policyPending&&!resourcePending)return true;
  const subject=policyPending&&resourcePending?"la política y el recurso":policyPending?"la política":"el recurso";
  return confirm(`Hay cambios sin guardar en ${subject}. ¿Descartarlos y continuar?`);
}
export function makeWmsResourcePayload(warehouseId:string,form:WmsResourceForm) {
  if(!idPattern.test(warehouseId))throw Error("Selecciona un almacén válido.");
  const code=form.code.trim(),name=form.name.trim();
  if(!code||!name||code.length>100||name.length>200)throw Error("Código y nombre obligatorios (máximo 100 y 200 caracteres).");
  if(!WMS_RESOURCE_TYPES.some(t=>t===form.resource_type)||!WMS_RESOURCE_STATUSES.some(t=>t===form.status))throw Error("Tipo o estado de recurso no válido.");
  const certifications=[...new Set(form.certifications.split(",").map(x=>x.trim()).filter(Boolean))];
  if(certifications.length>40||certifications.some(x=>x.length>100))throw Error("Certificaciones: máximo 40, de hasta 100 caracteres.");
  return {warehouse_id:warehouseId,code,name,resource_type:form.resource_type,status:form.status,
    max_lift_height_m:form.max_lift_height_m.trim()===""?null:validatedNumber(form.max_lift_height_m.trim(),0.01,999.99,2,"Altura máxima"),
    max_weight_kg:form.max_weight_kg.trim()===""?null:validatedNumber(form.max_weight_kg.trim(),0.01,99_999_999.99,2,"Peso máximo"),
    certifications,shift_code:form.shift_code.trim()||null,is_active:form.is_active};
}
