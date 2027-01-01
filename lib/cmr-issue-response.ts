export type IssuedCmr = {id:string;cmrNumber:string;cmrKey:string;status:string;issuedAt:string;detailUrl:string;qrUrl:string;qrPayload:string;expeditionIds?:string[]};
export type CmrIssueOutcome = {kind:"issued";document:IssuedCmr}|{kind:"rejected";message:string}|{kind:"uncertain"};
export const CMR_UNCERTAIN_MESSAGE = "No se pudo confirmar la emisión del CMR. Puede haberse emitido. No vuelvas a emitir este documento ni desde otra sesión hasta aclararlo. El listado permite buscarlo, pero no confirma su inexistencia. Si no puedes identificarlo, solicita una comprobación al administrador.";
const knownRejectedResponses: ReadonlyArray<readonly [number,string]> = [
  [
    401,
    "No autorizado."
  ],
  [
    403,
    "Origen no autorizado."
  ],
  [
    400,
    "El cuerpo debe ser JSON válido."
  ],
  [
    422,
    "El CMR está incompleto."
  ],
  [
    422,
    "Selecciona clientes activos del maestro de este tenant."
  ],
  [
    404,
    "La Expedición indicada no existe en este tenant."
  ],
  [
    404,
    "El Viaje indicado no existe en este tenant."
  ],
  [
    409,
    "No se puede emitir un CMR sobre un Viaje finalizado/cancelado."
  ],
  [
    422,
    "Un CMR asociado a Viaje necesita al menos una Expedición operativa."
  ],
  [
    409,
    "Alguna Expedición del CMR no pertenece al Viaje indicado."
  ],
  [
    409,
    "El Viaje no tiene todas las paradas operativas necesarias para las Expediciones de este CMR."
  ],
  [
    409,
    "Cada Expedición del CMR debe tener exactamente una recogida y una entrega operativas."
  ],
  [
    409,
    "Los datos operativos o permisos han cambiado. Revisa la información antes de emitir."
  ]
];
/** This is a conservative browser decision, not server-side idempotency. */
export function classifyCmrIssueResponse(status:number,value:unknown):CmrIssueOutcome {
  if(!value||typeof value!=="object"||Array.isArray(value))return {kind:"uncertain"};
  const result=value as Partial<IssuedCmr>&{issuanceUncertain?:unknown;error?:unknown};
  if(result.issuanceUncertain===true)return {kind:"uncertain"};
  // Only current route's explicit pre-write rejections and atomic scope rejection.
  if(typeof result.error==="string"&&knownRejectedResponses.some(([code,message])=>code===status&&message===result.error))return {kind:"rejected",message:result.error};
  if(status!==201||result.status!=="Emitido")return {kind:"uncertain"};
  const required=[result.id,result.cmrNumber,result.cmrKey,result.issuedAt,result.detailUrl,result.qrUrl,result.qrPayload];
  if(required.some(v=>typeof v!=="string"||!v.trim()))return {kind:"uncertain"};
  if(result.expeditionIds!==undefined&&(!Array.isArray(result.expeditionIds)||result.expeditionIds.some(v=>typeof v!=="string")))return {kind:"uncertain"};
  return {kind:"issued",document:result as IssuedCmr};
}
