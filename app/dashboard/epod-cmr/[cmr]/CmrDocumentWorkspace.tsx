"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { companyMaster } from "../../../lib/company-master";
import { resolveCmrBrowserAccessKey } from "@/lib/cmr-browser-cache";
import { readCmrPartyAddress } from "@/lib/cmr-party-address";
import styles from "./cmr-document.module.css";

type GoodsLine={marks:string;packages:string;packaging:string;description:string;statisticalNumber:string;weight:string;volume:string;adr?:{declared?:boolean;unNumber?:string;class?:string;labels?:string;packingGroup?:string;tunnelCode?:string;description?:string}};
type SuccessiveCarrier={name:string;taxId?:string;address?:string;country?:string};
type Attachment={title:string;type?:string;reference?:string};
export type CmrView={expedicion:string;viaje:string;fecha:string;estado:string;remitente:string;remitenteDireccion:string;destinatario:string;destinatarioDireccion:string;carga:string;entrega:string;transportista:string;tractor:string;remolque:string;goodsLines:GoodsLine[];senderInstructions:string;carrierReservations:string;particularTerms:string;attachedDocuments:Attachment[];successiveCarriers:SuccessiveCarrier[];carriageCharges:string;cashOnDelivery:string;established:string;firmaExpedidor:string;firmaTransportista:string;firmaDestinatario:string};

export default function CmrDocumentWorkspace({ demoData }: { demoData?: CmrView } = {}){
 const params=useParams<{cmr:string}>(),searchParams=useSearchParams(),didPrint=useRef(false);
 const cmr=decodeURIComponent(params.cmr),sharedKey=searchParams.get("key")??"";
 const claimAutoPrint=useCallback(()=>{if(didPrint.current)return false;didPrint.current=true;return true},[]);
 // A change of explicit context must not preserve the old document, QR or loading state.
 // This key is React-internal only; do not put capability material in the DOM or logs.
 return <CmrDocumentContext key={JSON.stringify([cmr,sharedKey,Boolean(demoData)])} cmr={cmr} sharedKey={sharedKey} searchParams={searchParams} demoData={demoData} claimAutoPrint={claimAutoPrint}/>;
}

function CmrDocumentContext({cmr,sharedKey,searchParams,demoData,claimAutoPrint}:{cmr:string;sharedKey:string;searchParams:ReturnType<typeof useSearchParams>;demoData?:CmrView;claimAutoPrint:()=>boolean}){
 // The previous at-most-once automatic print intent remains owned by the outer mount.
 const pendingPrint=useRef<{id:number}|null>(null);
 const cancelPendingPrint=useCallback(()=>{const token=pendingPrint.current;if(token){pendingPrint.current=null;window.clearTimeout(token.id)}},[]);
 const [doc,setDoc]=useState<CmrView|null>(demoData??null),[ready,setReady]=useState(Boolean(demoData)),[isLive,setIsLive]=useState(false),[accessKey,setAccessKey]=useState(""),[qrAttempt,setQrAttempt]=useState(0),[qrStatus,setQrStatus]=useState<{src:string;state:"ready"|"error"}|null>(null);
 const [readFailure,setReadFailure]=useState<"access-unconfirmed"|"unavailable">("unavailable");
 const retryQuery=qrAttempt?`${accessKey?"&":"?"}attempt=${qrAttempt}`:"";
 const qrSrc=isLive?(accessKey?`/api/cmr/${encodeURIComponent(cmr)}/qr?key=${encodeURIComponent(accessKey)}${retryQuery}`:`/api/cmr/${encodeURIComponent(cmr)}/qr${retryQuery}`):"";
 const qrState=demoData?"error":qrStatus?.src===qrSrc?qrStatus.state:"loading";
 const printDocument=useCallback(()=>{if(!doc||!isLive||qrState!=="ready")return;window.print()},[doc,isLive,qrState]);
 const exportPdf=useCallback(()=>{if(!doc||!isLive||qrState!=="ready")return;const previousTitle=document.title;document.title=`${cmr}-${doc.expedicion}`;window.print();window.setTimeout(()=>{document.title=previousTitle},500)},[cmr,doc,isLive,qrState]);
 const retryQr=()=>{setQrStatus(null);setQrAttempt(attempt=>attempt+1)};

 useEffect(()=>{
  if(demoData)return;
  let cancelled=false,inFlight=false;
  let resolvedKey:string|undefined;
  async function refresh(){
   if(cancelled||inFlight)return;
   inFlight=true;
   try{const key=resolveCmrBrowserAccessKey(cmr,sharedKey,()=>localStorage.getItem("fornexa-cmr-documents"));if(resolvedKey!==undefined&&resolvedKey!==key){cancelPendingPrint();setDoc(null);setReady(false);setIsLive(false);setQrStatus(null);setQrAttempt(attempt=>attempt+1)}resolvedKey=key;setAccessKey(key);const headers:Record<string,string>={};if(key)headers["x-fornexa-key"]=key;const response=await fetch(`/api/cmr/${encodeURIComponent(cmr)}`,{cache:"no-store",headers,credentials:"same-origin"});if(!response.ok){if(!cancelled){cancelPendingPrint();setDoc(null);setReadFailure(response.status===401||response.status===403?"access-unconfirmed":"unavailable");setReady(true)}return}const result=await response.json();if(cancelled)return;const item=result?.document;if(!item||typeof item!=="object"||Array.isArray(item)||item.cmr_number!==cmr.toUpperCase())throw new Error("CMR response not confirmed");const meta=(item.metadata&&typeof item.metadata==="object"?item.metadata:{}) as Record<string,unknown>;const cmrMeta=(meta.cmr&&typeof meta.cmr==="object"?meta.cmr:{}) as Record<string,unknown>;const canonicalSignatures=Array.isArray(result.canonical?.signatures)?result.canonical.signatures:[];setDoc({expedicion:item.expedition_id||"—",viaje:item.trip_id||"—",fecha:new Date(item.issued_at).toLocaleDateString("es-ES"),estado:item.status,remitente:item.sender,remitenteDireccion:readCmrPartyAddress(result.canonical?.parties,"sender"),destinatario:item.recipient,destinatarioDireccion:readCmrPartyAddress(result.canonical?.parties,"consignee"),carga:item.pickup_location,entrega:item.delivery_location,transportista:item.carrier,tractor:item.vehicle_registration||"—",remolque:item.trailer_registration||"—",goodsLines:readGoodsLines(cmrMeta,item),senderInstructions:text(cmrMeta.senderInstructions)||item.instructions||"Sin instrucciones particulares",carrierReservations:text(cmrMeta.carrierReservations)||"Sin reservas",particularTerms:text(cmrMeta.particularTerms)||"Sin estipulaciones particulares",attachedDocuments:readAttachments(cmrMeta.attachedDocuments),successiveCarriers:readCarriers(cmrMeta.successiveCarriers),carriageCharges:objectSummary(cmrMeta.carriageCharges,"Según acuerdo comercial"),cashOnDelivery:objectSummary(cmrMeta.cashOnDelivery,"Sin reembolso"),established:[text(cmrMeta.establishedAt),text(cmrMeta.establishedOn)].filter(Boolean).join(" · ")||new Date(item.issued_at).toLocaleDateString("es-ES"),firmaExpedidor:signatureStatus(canonicalSignatures,"sender",item.sender),firmaTransportista:signatureStatus(canonicalSignatures,"carrier",item.carrier),firmaDestinatario:signatureStatus(canonicalSignatures,"consignee",item.recipient)});setIsLive(true);setReady(true)}catch{if(!cancelled){cancelPendingPrint();setDoc(null);setReadFailure("unavailable");setReady(true)}}finally{inFlight=false}
  }
  refresh();const timer=window.setInterval(refresh,15000);return()=>{cancelled=true;window.clearInterval(timer)};
 },[cmr,sharedKey,demoData,cancelPendingPrint]);
 useLayoutEffect(()=>()=>cancelPendingPrint(),[cancelPendingPrint]);
 useLayoutEffect(()=>{if(!ready||!doc||!isLive||qrState!=="ready"||searchParams.get("print")!=="1")cancelPendingPrint()},[ready,doc,isLive,qrState,searchParams,cancelPendingPrint]);
 useEffect(()=>{if(ready&&doc&&isLive&&qrState==="ready"&&searchParams.get("print")==="1"&&claimAutoPrint()){const token={id:0};token.id=window.setTimeout(()=>{if(pendingPrint.current!==token)return;pendingPrint.current=null;exportPdf()},50);pendingPrint.current=token}},[ready,doc,isLive,qrState,searchParams,exportPdf,claimAutoPrint]);

 if(!ready)return <CmrStatus message="Cargando CMR…"/>;
 if(!doc)return <CmrStatus message={readFailure==="access-unconfirmed"?"No hay un CMR accesible con esta clave o sesión. Comprueba el acceso.":"No se ha podido confirmar la consulta del CMR. Revisa la conexión o vuelve a consultar."}/>;

 const adrLines=doc.goodsLines.filter(line=>line.adr?.declared||line.adr?.unNumber||line.adr?.class);

 return <main className={styles.page}>
  <header className={styles.appHeader}><div><Link href={demoData?"/demo/epod-cmr":"/dashboard/epod-cmr"} className={styles.back}>← Documentos</Link><h1>{cmr}</h1>{demoData&&<p>Documento ficticio no emitido · Sin clave, QR ni firma oficial.</p>}<p>{doc.expedicion} · {doc.viaje} · {doc.estado}</p>{!demoData&&qrState==="error"?<div className={styles.qrNotice} role="alert"><span>El QR no se ha podido cargar. Reinténtalo; si el acceso ha caducado, genera uno nuevo antes de imprimir o exportar.</span><button type="button" onClick={retryQr}>Reintentar QR</button></div>:null}</div><div className={styles.actions}><button type="button" className={styles.secondary} onClick={printDocument} disabled={qrState!=="ready"}>{demoData?"Imprimir (no emitido)":qrState==="loading"?"Preparando QR…":qrState==="error"?"QR no disponible":"Imprimir"}</button><button type="button" className={styles.primary} onClick={exportPdf} disabled={qrState!=="ready"}>{demoData?"Exportar PDF (no emitido)":qrState==="loading"?"Preparando QR…":qrState==="error"?"QR no disponible":"Exportar PDF"}</button></div></header>
  <section className={styles.paper}>
   <div className={styles.paperHeader}><div><strong>CARTA DE PORTE INTERNACIONAL</strong><span>Convention relative au contrat de transport international de marchandises par route (CMR)</span></div><div className={styles.documentNumber}><span>N.º CMR</span><strong>{cmr}</strong>{isLive&&qrState!=="error"?<img className={qrState==="ready"?styles.qrReady:styles.qrPending} src={qrSrc} alt={`QR ${cmr}`} onLoad={()=>setQrStatus({src:qrSrc,state:"ready"})} onError={()=>setQrStatus({src:qrSrc,state:"error"})}/>:null}{isLive&&qrState!=="ready"?<span className={styles.qrStatus}>{qrState==="error"?"QR no disponible":"Preparando QR"}</span>:null}</div></div>
   <div className={styles.gridTwo}>
    <article><span className={styles.boxNumber}>1</span><h2>Expedidor</h2><strong>{doc.remitente}</strong><p>{doc.remitenteDireccion}</p></article><article><span className={styles.boxNumber}>16</span><h2>Transportista</h2><strong>{doc.transportista}</strong><p>Tractor: {doc.tractor}<br/>Remolque: {doc.remolque}</p></article>
    <article><span className={styles.boxNumber}>2</span><h2>Destinatario</h2><strong>{doc.destinatario}</strong><p>{doc.destinatarioDireccion}</p></article><article><span className={styles.boxNumber}>17</span><h2>Transportistas sucesivos</h2><p>{doc.successiveCarriers.length?doc.successiveCarriers.map((carrier,index)=><span key={`${carrier.name}-${index}`}>{carrier.name}{carrier.taxId?` · ${carrier.taxId}`:""}{carrier.address?<><br/>{carrier.address}</>:null}<br/></span>):"No declarados"}</p></article>
    <article><span className={styles.boxNumber}>3</span><h2>Lugar previsto para la entrega</h2><p>{doc.entrega}</p></article><article><span className={styles.boxNumber}>18</span><h2>Reservas y observaciones del transportista</h2><p>{doc.carrierReservations}</p></article>
    <article><span className={styles.boxNumber}>4</span><h2>Lugar y fecha de carga</h2><p>{doc.carga}</p></article><article><span className={styles.boxNumber}>19</span><h2>Estipulaciones particulares</h2><p>{doc.particularTerms}</p></article>
    <article><span className={styles.boxNumber}>5</span><h2>Documentos anexos</h2><p>{doc.attachedDocuments.length?doc.attachedDocuments.map((item,index)=><span key={`${item.title}-${index}`}>{item.title}{item.reference?` · ${item.reference}`:""}<br/></span>):"Sin documentos anexos declarados"}</p></article><article><span className={styles.boxNumber}>20</span><h2>Gastos / portes</h2><p>{doc.carriageCharges}</p></article>
   </div>
   <table className={styles.goods}><thead><tr className={styles.goodsIdentity}><th scope="colgroup" colSpan={7}>CMR {cmr} · Mercancías</th></tr><tr className={styles.goodsHead}><th scope="col">6 Marcas y números</th><th scope="col">7 Nº bultos</th><th scope="col">8 Embalaje</th><th scope="col">9 Naturaleza</th><th scope="col">10 N.º estadístico</th><th scope="col">11 Peso bruto</th><th scope="col">12 Volumen</th></tr></thead><tbody>{doc.goodsLines.map((line,index)=><tr className={styles.goodsRow} key={`${line.marks}-${index}`}><td>{line.marks}</td><td>{line.packages}</td><td>{line.packaging}</td><td>{line.description}</td><td>{line.statisticalNumber}</td><td>{line.weight}</td><td>{line.volume}</td></tr>)}</tbody></table>
   {adrLines.length?<section className={styles.adrBox}><strong>MERCANCÍA PELIGROSA (ADR)</strong>{adrLines.map((line,index)=><p key={`${line.adr?.unNumber}-${index}`}>ONU {line.adr?.unNumber||"—"} · Clase {line.adr?.class||"—"} · Etiquetas {line.adr?.labels||"—"} · Grupo embalaje {line.adr?.packingGroup||"—"}{line.adr?.tunnelCode?` · Túnel ${line.adr.tunnelCode}`:""}{line.adr?.description?` · ${line.adr.description}`:""}</p>)}</section>:null}
   <div className={styles.gridTwoBottom}><article><span className={styles.boxNumber}>13</span><h2>Instrucciones del remitente</h2><p>{doc.senderInstructions}</p></article><article><span className={styles.boxNumber}>14</span><h2>Instrucciones de pago / portes</h2><p>{doc.carriageCharges}</p></article><article><span className={styles.boxNumber}>15</span><h2>Reembolso</h2><p>{doc.cashOnDelivery}</p></article><article><span className={styles.boxNumber}>21</span><h2>Formalizado en / fecha</h2><p>{doc.established}</p></article></div>
   <section className={styles.signatures}><article><span>22</span><h2>Firma y sello del expedidor</h2><div className={styles.signatureState}><strong>{doc.remitente}</strong><br/>{doc.remitenteDireccion}<br/>{doc.firmaExpedidor}</div></article><article><span>23</span><h2>Firma y sello del transportista</h2><div className={styles.signatureState}><strong>{doc.transportista}</strong><br/>{doc.firmaTransportista}</div></article><article><span>24</span><h2>Recibo de la mercancía / destinatario</h2><div className={styles.signatureState}><strong>{doc.destinatario}</strong><br/>{doc.firmaDestinatario}</div></article></section>
   <footer className={styles.paperFooter}><span>{demoData?"DEMO · Documento ficticio sin validez ni trazabilidad oficial":<>Generado por {companyMaster.tradeName} · Documento electrónico con trazabilidad</>}</span><span>{doc.fecha} · {cmr}</span></footer>
  </section>
 </main>
}

function CmrStatus({message}:{message:string}){
 return <main style={{minHeight:"100vh",display:"grid",placeItems:"center",padding:24,background:"#eef3f9"}}><section style={{maxWidth:560,padding:28,borderRadius:16,background:"white",border:"1px solid #dbe4ef",fontFamily:"Arial, sans-serif",color:"#172033"}}>{message}</section></main>
}

function signatureStatus(signatures:unknown[],role:"sender"|"carrier"|"consignee",partyName:string){
 const signature=signatures.find(raw=>raw&&typeof raw==="object"&&(raw as Record<string,unknown>).role===role) as Record<string,unknown>|undefined;
 if(!signature)return "Firma pendiente.";
 const signer=text(signature.signer_name);
 const signedAt=text(signature.signed_at);
 const signedAtMs=Date.parse(signedAt);
 const signedAtLabel=Number.isFinite(signedAtMs)?new Date(signedAtMs).toLocaleString("es-ES"):"fecha no disponible";
 const details=[signer?`Firmado por ${signer}`:"Firma electrónica registrada",partyName?`· ${partyName}`:"",`· ${signedAtLabel}`];
 return details.filter(Boolean).join(" ");
}
function readGoodsLines(meta:Record<string,unknown>,item:Record<string,unknown>):GoodsLine[]{
 const source=Array.isArray(meta.goodsLines)?meta.goodsLines:[];
 if(source.length)return source.map((raw)=>{const line=(raw&&typeof raw==="object"?raw:{}) as Record<string,unknown>;const adr=(line.adr&&typeof line.adr==="object"?line.adr:{}) as Record<string,unknown>;return{marks:text(line.marks)||String(item.expedition_id||item.cmr_number||"—"),packages:numberText(line.packages),packaging:text(line.packaging)||"—",description:text(line.description)||"—",statisticalNumber:text(line.statisticalNumber)||"—",weight:unit(line.weight,"kg"),volume:unit(line.volume,"m³"),adr:{declared:Boolean(adr.declared),unNumber:text(adr.unNumber),class:text(adr.class),labels:text(adr.labels),packingGroup:text(adr.packingGroup),tunnelCode:text(adr.tunnelCode),description:text(adr.description)}}});
 const adr=(item.adr&&typeof item.adr==="object"?item.adr:{}) as Record<string,unknown>;
 return[{marks:String(item.expedition_id||item.cmr_number||"—"),packages:numberText(item.packages),packaging:text(item.packaging)||"—",description:text(item.goods_description)||"—",statisticalNumber:"—",weight:unit(item.gross_weight,"kg"),volume:unit(item.volume,"m³"),adr:{declared:text(adr.declared)==="S",unNumber:text(adr.unNumber),class:text(adr.class),labels:text(adr.labels),packingGroup:text(adr.packingGroup),tunnelCode:text(adr.tunnelCode),description:text(adr.description)}}];
}
function readAttachments(value:unknown):Attachment[]{return Array.isArray(value)?value.map(raw=>{const item=(raw&&typeof raw==="object"?raw:{}) as Record<string,unknown>;return{title:text(item.title),type:text(item.type),reference:text(item.reference)}}).filter(item=>item.title):[]}
function readCarriers(value:unknown):SuccessiveCarrier[]{return Array.isArray(value)?value.map(raw=>{const item=(raw&&typeof raw==="object"?raw:{}) as Record<string,unknown>;return{name:text(item.name),taxId:text(item.taxId),address:text(item.address),country:text(item.country)}}).filter(item=>item.name):[]}
function objectSummary(value:unknown,fallbackValue:string){if(!value||typeof value!=="object"||Array.isArray(value))return fallbackValue;const entries=Object.entries(value as Record<string,unknown>).filter(([,v])=>String(v??"").trim());return entries.length?entries.map(([key,v])=>`${key}: ${String(v)}`).join(" · "):fallbackValue}
function text(value:unknown){return String(value??"").trim()}
function numberText(value:unknown){const n=Number(value);return Number.isFinite(n)&&n!==0?n.toLocaleString("es-ES"):text(value)||"—"}
function unit(value:unknown,suffix:string){const n=Number(value);return Number.isFinite(n)&&n!==0?`${n.toLocaleString("es-ES")} ${suffix}`:text(value)||"—"}
