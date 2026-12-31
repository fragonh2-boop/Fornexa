"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { defaultAdrDeclaration, evaluateAdrWarnings, shouldBlockForPolicy, type AdrDeclaration, type AdrFrequency, type AdrPolicy, type HazardStatus } from "@/lib/adr";
import { EMPTY_AD_HOC_ADDRESS, NEW_ADDRESS_OPTION, normalizeAdHocAddress, type AdHocAddressDraft } from "@/lib/ad-hoc-address";
import { getComboConfig, COMBO_UPDATED_EVENT } from "@/lib/combo-config";
import { filterPartidaAddressOptions } from "@/lib/partida-address-search";
import styles from "./partida-form.module.css";

export type CustomerOption = { code: string; name: string; adrControl: boolean; adrFrequency: AdrFrequency; adrPolicy: AdrPolicy; preferredClasses: string[] };
export type AddressOption = {
  id: string; code: string; name: string; address: string; postalCode: string; city: string; countryCode: string; partyCode: string;
  assignments: Array<{ customerCode: string; useForPickup: boolean; useForDelivery: boolean }>;
};
export type ServiceOption = { code: string; name: string };
type ProductOption = { id: string; sku: string; name: string; description: string; uomBase: string };
export type PartidaDemoData = { products: Array<ProductOption & { ownerCustomerCode: string; status: "ACTIVE" | "INACTIVE" }> };

type SaveMode = "new" | "keep" | "exit";

// A typed address behaves like a master address for the rest of the form (pricing zone, summary).
function draftAsOption(draft: AdHocAddressDraft, customerCode: string): AddressOption {
  return { id: "", code: "", name: draft.name, address: draft.addressLine1, postalCode: draft.postalCode.trim().toUpperCase(), city: draft.city, countryCode: draft.countryCode.trim().toUpperCase(), partyCode: customerCode, assignments: [] };
}
type PackagingOption = { id: string; packing_instruction_code?: string | null; packaging_type?: { id: string; code: string; name_es: string; family: string } | null };
type HazmatEntry = {
  id: string; entry_key: string; un_number: string; proper_shipping_name_es: string; class_code: string;
  subsidiary_risks: string[]; packing_group: string | null; hazard_identification_number: string | null;
  tunnel_restriction_code: string | null; limited_quantity_value: number | null; limited_quantity_uom: string | null;
  excepted_quantity_code: string | null; transport_category: number | null; technical_name_required: boolean;
  environmentally_hazardous: boolean | null; edition?: { code: string; status: string } | null;
  hazmat_entry_packaging_options?: PackagingOption[];
};
type GoodsLine = {
  key: string; sku: string; description: string; hazardStatus: HazardStatus; hazmatEntry: HazmatEntry | null;
  technicalName: string; netQuantity: string; quantityUom: string; packageCount: string; packagingTypeId: string;
  rememberForProduct: boolean; articleMessage: string;
  descriptionSource: "none" | "lookup" | "manual";
  classificationSource: "none" | "lookup" | "manual";
  manualClassificationReview: boolean;
};

function newLine(): GoodsLine {
  return { key: crypto.randomUUID(), sku: "", description: "", hazardStatus: "UNKNOWN", hazmatEntry: null, technicalName: "", netQuantity: "", quantityUom: "kg", packageCount: "", packagingTypeId: "", rememberForProduct: false, articleMessage: "", descriptionSource: "none", classificationSource: "none", manualClassificationReview: false };
}

// Only data previously inherited from a lookup is cleared on identity changes.
// A manual classification remains visible but must be reviewed in its new context.
function invalidateArticleIdentity(line: GoodsLine): GoodsLine {
  const inherited = line.classificationSource === "lookup";
  return {
    ...line,
    ...(line.descriptionSource === "lookup" ? { description: "", descriptionSource: "none" as const } : {}),
    ...(inherited ? { hazardStatus: "UNKNOWN" as const, hazmatEntry: null, classificationSource: "none" as const, packagingTypeId: "" } : {}),
    rememberForProduct: false,
    manualClassificationReview: line.classificationSource === "manual",
    articleMessage: inherited ? "Clasificación heredada anterior retirada. Revisa el artículo." : "",
  };
}

function applyArticleLookup(line: GoodsLine, item: { name: string; hazardStatus: HazardStatus; hazmatEntry: HazmatEntry | null }, notice: string): GoodsLine {
  const manual = line.classificationSource === "manual";
  const entryChanged = line.hazmatEntry?.id !== item.hazmatEntry?.id;
  return {
    ...line,
    ...(line.descriptionSource !== "manual" ? { description: item.name, descriptionSource: "lookup" as const } : {}),
    ...(!manual ? {
      hazardStatus: item.hazardStatus, hazmatEntry: item.hazmatEntry, classificationSource: "lookup" as const,
      ...(entryChanged ? { packagingTypeId: "", rememberForProduct: false } : {}),
    } : {}),
    articleMessage: manual ? "Artículo consultado. Clasificación manual conservada; no se ha aplicado ADR del maestro." : notice,
  };
}

function normalizeDecimal(raw: string) {
  let value = raw.trim().replace(/\s/g, "");
  if (!value) return "";
  const comma = value.lastIndexOf(",");
  const dot = value.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = Math.max(comma, dot);
    value = `${value.slice(0, decimal).replace(/[.,]/g, "")}.${value.slice(decimal + 1).replace(/[.,]/g, "")}`;
  } else if (comma >= 0) value = value.replace(/\./g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(value) ? value : "";
}

export default function PartidaForm({ customers, addresses, services, readOnly = false, demoData }: {
  customers: CustomerOption[]; addresses: AddressOption[]; services: ServiceOption[]; readOnly?: boolean; demoData?: PartidaDemoData;
}) {
  const basePath = demoData ? "/demo" : "/dashboard";
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const submitInFlight = useRef(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const [customerCode, setCustomerCode] = useState("");
  const currentCustomerCode = useRef("");
  const articleRequests = useRef(new Map<string, symbol>());
  const [reference, setReference] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [requestedDate, setRequestedDate] = useState("");
  const [pickupAddressId, setPickupAddressId] = useState("");
  const [deliveryAddressId, setDeliveryAddressId] = useState("");
  const [pickupAddressQuery, setPickupAddressQuery] = useState("");
  const [deliveryAddressQuery, setDeliveryAddressQuery] = useState("");
  const [pickupDraft, setPickupDraft] = useState<AdHocAddressDraft>(EMPTY_AD_HOC_ADDRESS);
  const [deliveryDraft, setDeliveryDraft] = useState<AdHocAddressDraft>(EMPTY_AD_HOC_ADDRESS);
  const [packages, setPackages] = useState("");
  const [weight, setWeight] = useState("");
  const [volume, setVolume] = useState("");
  const [linearMeters, setLinearMeters] = useState("");
  const [goodsDescription, setGoodsDescription] = useState("");
  const [adrDeclaration, setAdrDeclaration] = useState<AdrDeclaration>("UNANSWERED");
  const [lines, setLines] = useState<GoodsLine[]>(() => [newLine()]);
  const [searchLine, setSearchLine] = useState<string | null>(null);
  const [hazmatQuery, setHazmatQuery] = useState("");
  const [hazmatResults, setHazmatResults] = useState<HazmatEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastFingerprint, setLastFingerprint] = useState("");
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [productCatalogState, setProductCatalogState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [comboConfig, setComboConfig] = useState(() => getComboConfig("order_service"));
  const [fileReferences, setFileReferences] = useState<Array<{ name: string; size: number }>>([]);

  useEffect(() => {
    function onComboUpdated() { setComboConfig(getComboConfig("order_service")); }
    window.addEventListener(COMBO_UPDATED_EVENT, onComboUpdated);
    return () => {
      window.removeEventListener(COMBO_UPDATED_EVENT, onComboUpdated);
    };
  }, []);

  const effectiveServices = useMemo(() => {
    const list = [...services];
    for (const opt of comboConfig.options) {
      if (!list.some(s => s.code.toLowerCase() === opt.value.toLowerCase() || s.name.toLowerCase() === opt.label.toLowerCase())) {
        list.push({ code: opt.value, name: opt.label });
      }
    }
    return list;
  }, [services, comboConfig.options]);

  const customer = useMemo(() => customers.find(item => item.code === customerCode), [customers, customerCode]);
  const pickupIsNew = pickupAddressId === NEW_ADDRESS_OPTION;
  const deliveryIsNew = deliveryAddressId === NEW_ADDRESS_OPTION;
  const pickup = useMemo(() => pickupIsNew ? draftAsOption(pickupDraft, customerCode) : addresses.find(item => item.id === pickupAddressId), [addresses, pickupAddressId, pickupIsNew, pickupDraft, customerCode]);
  const delivery = useMemo(() => deliveryIsNew ? draftAsOption(deliveryDraft, customerCode) : addresses.find(item => item.id === deliveryAddressId), [addresses, deliveryAddressId, deliveryIsNew, deliveryDraft, customerCode]);
  const pickupOptions = useMemo(() => addresses.filter(item => item.assignments.some(assignment => assignment.customerCode === customerCode && assignment.useForPickup)), [addresses, customerCode]);
  const deliveryOptions = useMemo(() => addresses.filter(item => item.assignments.some(assignment => assignment.customerCode === customerCode && assignment.useForDelivery)), [addresses, customerCode]);
  const filteredPickup = useMemo(() => filterPartidaAddressOptions(pickupOptions, pickupAddressQuery, pickupAddressId), [pickupOptions, pickupAddressQuery, pickupAddressId]);
  const filteredDelivery = useMemo(() => filterPartidaAddressOptions(deliveryOptions, deliveryAddressQuery, deliveryAddressId), [deliveryOptions, deliveryAddressQuery, deliveryAddressId]);
  const adrWarnings = useMemo(() => evaluateAdrWarnings(adrDeclaration, customer?.adrFrequency ?? "NEVER", lines.map(line => ({
    sku: line.sku, description: line.description, hazardStatus: line.hazardStatus, hazmatEntryId: line.hazmatEntry?.id,
    technicalName: line.technicalName, netQuantity: Number(normalizeDecimal(line.netQuantity)) || null,
    quantityUom: line.quantityUom, packageCount: Number(line.packageCount) || null,
    packagingTypeId: line.packagingTypeId, rememberForProduct: line.rememberForProduct,
  }))), [adrDeclaration, customer, lines]);

  useEffect(() => {
    setPickupAddressId(""); setPickupDraft(EMPTY_AD_HOC_ADDRESS); setDeliveryDraft(EMPTY_AD_HOC_ADDRESS);
    setDeliveryAddressId("");
    setPickupAddressQuery(""); setDeliveryAddressQuery("");
    setAdrDeclaration(customer ? defaultAdrDeclaration(customer.adrFrequency) : "UNANSWERED");
  }, [customer]);
  useEffect(() => {
    const code = customer?.code;
    if (!code) { setProductOptions([]); setProductCatalogState("idle"); return; }
    if (demoData) {
      setProductOptions(demoData.products.filter(item => item.ownerCustomerCode === code && item.status === "ACTIVE"));
      setProductCatalogState("ready");
      return;
    }
    const controller = new AbortController();
    setProductCatalogState("loading");
    void fetch(`/api/products?customerCode=${encodeURIComponent(code)}&activeOnly=true&limit=250`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "No se pudo cargar el catálogo de artículos.");
        if (!controller.signal.aborted) { setProductOptions(result.items ?? []); setProductCatalogState("ready"); }
      })
      .catch(() => { if (!controller.signal.aborted) { setProductOptions([]); setProductCatalogState("error"); } });
    return () => controller.abort();
  }, [customer?.code, demoData]);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat || readOnly) return;
      if (event.key === "F4") { event.preventDefault(); keepRef.current?.click(); }
      if (event.key === "F2") { event.preventDefault(); exitRef.current?.click(); }
    }
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [readOnly]);

  function updateLine(key: string, patch: Partial<GoodsLine>) {
    setLines(current => current.map(line => {
      if (line.key !== key) return line;
      const classificationEdited = Object.hasOwn(patch, "hazmatEntry") || (patch.hazardStatus !== undefined && patch.hazardStatus !== line.hazardStatus);
      return {
        ...line, ...patch,
        ...(Object.hasOwn(patch, "description") ? { descriptionSource: "manual" as const } : {}),
        ...(classificationEdited ? { classificationSource: "manual" as const, manualClassificationReview: false } : {}),
      };
    }));
  }

  function changeCustomer(code: string) {
    if (currentCustomerCode.current === code) return;
    currentCustomerCode.current = code;
    articleRequests.current.clear();
    setLines(current => current.map(invalidateArticleIdentity));
    setCustomerCode(code);
  }

  function changeSku(key: string, sku: string) {
    articleRequests.current.delete(key);
    setLines(current => current.map(line => line.key === key
      ? { ...(line.sku.trim().toUpperCase() !== sku.trim().toUpperCase() ? invalidateArticleIdentity(line) : { ...line, articleMessage: "" }), sku }
      : line));
  }

  function removeLine(key: string) {
    articleRequests.current.delete(key);
    setLines(current => current.filter(line => line.key !== key));
  }

  async function lookupArticle(line: GoodsLine) {
    const sku = line.sku.trim().toUpperCase();
    if (!customer || !sku || currentCustomerCode.current !== customer.code) {
      articleRequests.current.delete(line.key);
      return;
    }
    const code = customer.code;
    const token = Symbol();
    articleRequests.current.set(line.key, token);
    const apply = (update: (current: GoodsLine) => GoodsLine) => setLines(current => current.map(item =>
      item.key === line.key && item.sku.trim().toUpperCase() === sku &&
      currentCustomerCode.current === code && articleRequests.current.get(line.key) === token ? update(item) : item));
    if (demoData) {
      const item = demoData.products.find(item => item.ownerCustomerCode === code && item.sku === sku && item.status === "ACTIVE");
      apply(current => item
        ? applyArticleLookup(current, { name: item.name, hazardStatus: "UNKNOWN", hazmatEntry: null }, "Artículo ficticio: clasificación ADR no verificada.")
        : { ...current, articleMessage: "Artículo de muestra no encontrado." });
      return;
    }
    apply(current => ({ ...current, articleMessage: "Consultando maestro de artículos…" }));
    try {
      const response = await fetch(`/api/products/lookup?customerCode=${encodeURIComponent(code)}&sku=${encodeURIComponent(sku)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo consultar el artículo.");
      if (!result.item) return apply(current => ({ ...current, articleMessage: "Artículo nuevo para este cliente. Puedes recordar su clasificación al guardar." }));
      apply(current => applyArticleLookup(current, result.item, result.item.hazmatEntry ? `Clasificación heredada del artículo · ${result.item.assignmentStatus}` : "Artículo conocido sin clasificación ADR enlazada."));
    } catch (error) {
      apply(current => ({ ...current, articleMessage: error instanceof Error ? error.message : "No se pudo consultar el artículo." }));
    }
  }

  async function searchHazmat() {
    if (demoData) { setHazmatResults([]); setMessage("Maestro ADR no consultado en demo. No se simulan clasificaciones oficiales."); return; }
    if (hazmatQuery.trim().length < 2) return setHazmatResults([]);
    setSearching(true);
    try {
      const response = await fetch(`/api/hazmat/search?q=${encodeURIComponent(hazmatQuery)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo consultar el maestro ADR.");
      setHazmatResults(result.items || []);
    } catch (error) { setMessage(error instanceof Error ? error.message : "No se pudo consultar el maestro ADR."); }
    finally { setSearching(false); }
  }

  function chooseHazmat(entry: HazmatEntry) {
    if (!searchLine) return;
    updateLine(searchLine, { hazardStatus: "HAZMAT", hazmatEntry: entry, packagingTypeId: "" });
    setSearchLine(null); setHazmatResults([]); setHazmatQuery("");
  }

  function resetForm() {
    articleRequests.current.clear(); currentCustomerCode.current = "";
    setCustomerCode(""); setReference(""); setServiceCode(""); setRequestedDate(""); setPickupAddressId(""); setDeliveryAddressId(""); setPickupDraft(EMPTY_AD_HOC_ADDRESS); setDeliveryDraft(EMPTY_AD_HOC_ADDRESS);
    setPackages(""); setWeight(""); setVolume(""); setLinearMeters(""); setGoodsDescription("");
    setPickupAddressQuery(""); setDeliveryAddressQuery("");
    setAdrDeclaration("UNANSWERED"); setLines([newLine()]); setLastFingerprint("");
    setFileReferences([]);
    window.setTimeout(() => formRef.current?.querySelector<HTMLInputElement>('input[name="customerCode"]')?.focus(), 0);
  }

  function payload() {
    return {
      customerCode, customerReference: reference, serviceCode, requestedDate,
      pickupAddressId: pickupIsNew ? "" : pickupAddressId, deliveryAddressId: deliveryIsNew ? "" : deliveryAddressId, pickupCode: pickup?.code ?? "", deliveryCode: delivery?.code ?? "",
      pickupNewAddress: pickupIsNew ? pickupDraft : null, deliveryNewAddress: deliveryIsNew ? deliveryDraft : null,
      pickupAddress: pickup?.address ?? "", pickupCountry: pickup?.countryCode ?? "", pickupPostalCode: pickup?.postalCode ?? "", pickupZone: pickup?.postalCode.slice(0, 2) ?? "", shipper: pickup?.partyCode ?? "",
      deliveryAddress: delivery?.address ?? "", deliveryCountry: delivery?.countryCode ?? "", deliveryPostalCode: delivery?.postalCode ?? "", deliveryZone: delivery?.postalCode.slice(0, 2) ?? "", consignee: delivery?.partyCode ?? "",
      packages, grossWeight: normalizeDecimal(weight), volume: normalizeDecimal(volume), linearMeters: normalizeDecimal(linearMeters), goodsDescription, adrDeclaration,
      lines: lines.map(line => ({ sku: line.sku.trim().toUpperCase() || null, description: line.description.trim() || goodsDescription.trim() || "Mercancía sin descripción", hazardStatus: line.hazardStatus, hazmatEntryId: line.hazmatEntry?.id ?? null, technicalName: line.technicalName.trim() || null, netQuantity: normalizeDecimal(line.netQuantity) || null, quantityUom: line.quantityUom || null, packageCount: line.packageCount ? Number(line.packageCount) : null, packagingTypeId: line.packagingTypeId || null, rememberForProduct: line.rememberForProduct })),
      adrWarnings,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitInFlight.current) return;
    if (readOnly) return setMessage("Modo revisión: solo lectura.");
    const mode = ((((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value || "keep") as SaveMode);
    if (!customer) return setMessage("Selecciona un Customer ID válido.");
    if (!serviceCode) return setMessage("Selecciona un servicio.");
    if (!pickup || !delivery) return setMessage("Selecciona puntos de recogida y entrega válidos.");
    const draftErrors = [pickupIsNew ? normalizeAdHocAddress(pickupDraft, "pickup") : null, deliveryIsNew ? normalizeAdHocAddress(deliveryDraft, "delivery") : null]
      .flatMap(result => result && !result.ok ? result.errors : []);
    if (draftErrors.length) return setMessage(draftErrors.join(" "));
    if (!packages || Number(packages) < 1 || !normalizeDecimal(weight)) return setMessage("Bultos y peso son obligatorios y deben ser válidos.");
    if (shouldBlockForPolicy(customer.adrPolicy, adrWarnings)) return setMessage(`La política ADR de este cliente bloquea la confirmación: ${adrWarnings[0]?.message}`);
    if (customer.adrPolicy === "ACKNOWLEDGEMENT" && adrWarnings.length && !window.confirm(`Hay ${adrWarnings.length} advertencia(s) ADR. ¿Quieres guardar y dejar constancia?`)) return;
    if (demoData) {
      if (mode === "exit") { router.push(`${basePath}/partidas`); return; }
      if (mode === "new") resetForm();
      setMessage("Guardado simulado: no se ha creado ninguna partida ni dirección en el maestro.");
      return;
    }
    const body = payload() as ReturnType<typeof payload> & { acknowledgedCustomerWarnings?: boolean; customerWarningSnapshot?: string };
    const fingerprint = JSON.stringify(body);
    if (mode === "keep" && fingerprint === lastFingerprint && !window.confirm("No has modificado ningún dato. ¿Crear otra partida idéntica?")) return setMessage("Guardado cancelado.");
    submitInFlight.current = true;
    setSaving(true); setMessage("");
    const uncertainResult = "No se pudo confirmar la creación de la partida. Se conservan los datos; comprueba el listado antes de volver a guardar.";
    try {
      let response = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => { throw new Error(uncertainResult); });
      let result = await response.json().catch(() => ({}));
      if (response.status === 409 && result?.confirmationRequired && Array.isArray(result.customerWarnings)) {
        const detail = result.customerWarnings.map((warning: { reason?: string }) => `• ${warning.reason ?? "Advertencia activa"}`).join("\n");
        if (!window.confirm(`${result.error}\n\n${detail}\n\n¿Continuar y dejar constancia en auditoría?`)) throw new Error("Guardado cancelado por el usuario.");
        if (typeof result.customerWarningSnapshot !== "string" || !/^[a-f0-9]{64}$/.test(result.customerWarningSnapshot)) {
          throw new Error("No se pudieron verificar las advertencias. Vuelve a guardar para revisarlas.");
        }
        body.acknowledgedCustomerWarnings = true;
        body.customerWarningSnapshot = result.customerWarningSnapshot;
        response = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => { throw new Error(uncertainResult); });
        result = await response.json().catch(() => ({}));
        if (response.status === 409 && result?.confirmationRequired) {
          throw new Error("Las advertencias del cliente han cambiado. Revisa y vuelve a guardar para confirmar las actuales.");
        }
      }
      if (!response.ok) throw new Error(result?.error || "No se pudo guardar la partida.");
      const code = result?.item?.id;
      if (response.status !== 201 || typeof code !== "string" || code.trim() === "" || code !== code.trim()) throw new Error(uncertainResult);
      if (mode === "exit") { router.push(`${basePath}/partidas`); router.refresh(); return; }
      if (mode === "new") { resetForm(); setMessage(`${code} creada. Formulario preparado para una nueva partida.`); }
      else { setLastFingerprint(fingerprint); setMessage(`${code} creada con ${result.item?.adrWarnings ?? 0} advertencia(s) ADR registradas.`); }
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "No se pudo guardar la partida."); }
    finally { submitInFlight.current = false; setSaving(false); }
  }

  return <form ref={formRef} className={styles.form} onSubmit={submit}>
    <div className={styles.mesaHeader}>
      <div><strong>ÓRDENES / MESA OPERATIVA</strong><span>{customer?.name || "Cliente pendiente"} · {serviceCode || "Servicio pendiente"}{requestedDate ? ` · ${requestedDate}` : ""}</span></div>
      <span>{saving ? "Guardando…" : readOnly ? "Solo lectura" : "Datos de trabajo"}</span>
    </div>
    <div className={styles.mesaContainer}>
    <div className={styles.mesa}>
      <div className={styles.mesaPrimary}>
    <section className={styles.card}><div className={styles.cardHeader}><div><p>01 · CLIENTE Y SERVICIO</p><h2>Datos del pedido</h2></div></div><div className={`${styles.grid} ${styles.customerGrid}`}>
      <label>Customer ID maestro<input autoFocus name="customerCode" value={customerCode} onChange={event => changeCustomer(event.target.value.toUpperCase())} list="canonical-customers" required placeholder="CLI-000146" /></label><datalist id="canonical-customers">{customers.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</datalist>
      <label>Cliente<input value={customer?.name ?? ""} readOnly placeholder="Se completa desde el maestro" /></label><label>Referencia cliente<input value={reference} onChange={event => setReference(event.target.value)} /></label>
      <label>Servicio<select required value={serviceCode} className={!serviceCode ? styles.placeholderControl : ""} onChange={event => setServiceCode(event.target.value)}><option value="" disabled>Seleccionar</option>{effectiveServices.map(item => <option key={item.code} value={item.code}>{item.name === item.code ? item.name : `${item.name} · ${item.code}`}</option>)}</select></label><label>Fecha prevista<input type="date" value={requestedDate} onChange={event => setRequestedDate(event.target.value)} /></label>
      <div className={styles.field}><label htmlFor="partida-adr-profile">Perfil ADR</label><input id="partida-adr-profile" value={customer ? ({ NEVER: "Nunca", SOMETIMES: "A veces", ALWAYS: "Siempre" }[customer.adrFrequency]) : ""} readOnly placeholder="Selecciona primero el cliente" />{customer ? <Link className={styles.fieldHelp} href={`${basePath}/registros/clientes/${encodeURIComponent(customer.code)}#control-adr`}>{customer.preferredClasses.length ? `Clases habituales: ${customer.preferredClasses.join(", ")} · Configurar` : "Sin clases habituales configuradas · Configurar"}</Link> : <span className={styles.fieldHelpPlaceholder}>Selecciona un cliente para consultar su configuración</span>}</div>
    </div></section>

    <section className={styles.card}><div className={styles.cardHeader}><div><p>02 · RUTA</p><h2>Recogida y entrega</h2></div></div><div className={`${styles.grid} ${styles.routeGrid}`}>
      <div className={styles.routeBlock}><strong>RECOGIDA · Origen físico</strong>
      <label>Buscar punto de recogida<input type="search" value={pickupAddressQuery} disabled={!customer} placeholder="Código, nombre, calle, CP, ciudad o país" onChange={event => setPickupAddressQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} aria-describedby="partida-pickup-matches" /><span id="partida-pickup-matches" className={styles.fieldHelpPlaceholder} role="status">{customer ? `${filteredPickup.matchingCount} coincidencia(s) de ${pickupOptions.length} asignadas${filteredPickup.retainedSelection ? " · selección actual conservada" : ""}` : "Selecciona primero el cliente"}</span></label>
      <label>Punto de recogida<select value={pickupAddressId} required disabled={!customer} className={!pickupAddressId ? styles.placeholderControl : ""} onChange={event => setPickupAddressId(event.target.value)}><option value="" disabled>Seleccionar</option>{filteredPickup.options.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name} · {item.postalCode} {item.city} · {item.countryCode}</option>)}<option value={NEW_ADDRESS_OPTION}>+ Nueva dirección de recogida</option></select></label>
      {pickupIsNew ? <AdHocAddressFields use="pickup" draft={pickupDraft} customerName={customer?.name ?? ""} onChange={patch => setPickupDraft(current => ({ ...current, ...patch }))} /> : <label>Dirección recogida<input value={pickup ? `${pickup.address} · ${pickup.postalCode} ${pickup.city} · ${pickup.countryCode}` : ""} readOnly /></label>}
      </div>
      <div className={styles.routeBlock}><strong>ENTREGA · Destino físico</strong>
      <label>Buscar punto de entrega<input type="search" value={deliveryAddressQuery} disabled={!customer} placeholder="Código, nombre, calle, CP, ciudad o país" onChange={event => setDeliveryAddressQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} aria-describedby="partida-delivery-matches" /><span id="partida-delivery-matches" className={styles.fieldHelpPlaceholder} role="status">{customer ? `${filteredDelivery.matchingCount} coincidencia(s) de ${deliveryOptions.length} asignadas${filteredDelivery.retainedSelection ? " · selección actual conservada" : ""}` : "Selecciona primero el cliente"}</span></label>
      <label>Punto de entrega<select value={deliveryAddressId} required disabled={!customer} className={!deliveryAddressId ? styles.placeholderControl : ""} onChange={event => setDeliveryAddressId(event.target.value)}><option value="" disabled>Seleccionar</option>{filteredDelivery.options.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name} · {item.postalCode} {item.city} · {item.countryCode}</option>)}<option value={NEW_ADDRESS_OPTION}>+ Nueva dirección de entrega</option></select></label>
      {deliveryIsNew ? <AdHocAddressFields use="delivery" draft={deliveryDraft} customerName={customer?.name ?? ""} onChange={patch => setDeliveryDraft(current => ({ ...current, ...patch }))} /> : <label>Dirección entrega<input value={delivery ? `${delivery.address} · ${delivery.postalCode} ${delivery.city} · ${delivery.countryCode}` : ""} readOnly /></label>}
      </div>
      {customer && (!pickupOptions.length || !deliveryOptions.length) && <Link className={styles.routeHelp} href={`${basePath}/registros/clientes/${encodeURIComponent(customer.code)}#direcciones`}>Este cliente aún no tiene direcciones operativas en el maestro. Puedes escribir una nueva con «+ Nueva dirección» o ir al maestro de direcciones</Link>}
    </div></section>

    <section className={styles.card}><div className={styles.cardHeader}><div><p>03 · MERCANCÍA</p><h2>Magnitudes generales</h2></div></div><div className={`${styles.grid} ${styles.goodsGrid}`}>
      <label className={styles.wide}>Artículo maestro (opcional)<input list="partida-product-catalog" disabled={!customer} value={lines[0]?.sku ?? ""} onChange={event => lines[0] && changeSku(lines[0].key, event.target.value.toUpperCase())} onBlur={() => lines[0] && lookupArticle(lines[0])} placeholder={customer ? "SKU del catálogo del cliente" : "Selecciona primero el cliente"} />{productCatalogState === "loading" && <span className={styles.fieldHelpPlaceholder}>Cargando artículos activos…</span>}{productCatalogState === "error" && <span className={styles.fieldHelpPlaceholder}>No se pudo cargar el selector; puedes escribir un SKU para comprobarlo.</span>}<datalist id="partida-product-catalog">{productOptions.map(item => <option key={item.id} value={item.sku}>{item.name}{item.description ? ` · ${item.description}` : ""}</option>)}</datalist></label>
      <label>Bultos totales<input type="number" min="1" step="1" value={packages} onChange={event => setPackages(event.target.value.replace(/\D/g, ""))} required /></label><label>Peso total (kg)<input inputMode="decimal" value={weight} onChange={event => setWeight(event.target.value.replace(/[^0-9.,]/g, ""))} required placeholder="0,00" /></label>
      <label>Volumen (m³)<input inputMode="decimal" value={volume} onChange={event => setVolume(event.target.value.replace(/[^0-9.,]/g, ""))} placeholder="0,00" /></label><label>Metros lineales<input inputMode="decimal" value={linearMeters} onChange={event => setLinearMeters(event.target.value.replace(/[^0-9.,]/g, ""))} placeholder="0,00" /></label>
      <label className={styles.wide}>Descripción general<input value={goodsDescription} onChange={event => setGoodsDescription(event.target.value)} placeholder="Resumen operativo de la mercancía" /></label>
      {adrDeclaration !== "YES" && lines[0]?.articleMessage && <p className={styles.wide + " " + styles.hint} role="status">{lines[0].articleMessage}</p>}
      {lines.some(line => line.manualClassificationReview) && <p className={styles.wide + " " + styles.warning} role="status">Cambió el cliente o el SKU. Revisa las clasificaciones ADR introducidas manualmente antes de guardar.</p>}
    </div></section>

    <section className={styles.card}><div className={styles.cardHeader}><div><p>04 · CLASIFICACIÓN</p><h2>Mercancías peligrosas</h2></div><span>{adrWarnings.length ? `${adrWarnings.length} avisos` : "Sin avisos"}</span></div>
      <div className={styles.adrChoice}><button type="button" className={adrDeclaration === "NO" ? styles.selected : ""} onClick={() => setAdrDeclaration("NO")}>No contiene ADR</button><button type="button" className={adrDeclaration === "YES" ? styles.selected : ""} onClick={() => setAdrDeclaration("YES")}>Sí contiene ADR</button></div>
      {customer?.adrFrequency === "ALWAYS" && <p className={styles.hint}>Este cliente declara envíos ADR habitualmente. Puedes cambiar la decisión si este pedido es una excepción.</p>}
      {customer?.adrFrequency === "SOMETIMES" && adrDeclaration === "UNANSWERED" && <p className={styles.warning}>Este cliente requiere decidir expresamente si el pedido contiene ADR.</p>}
      {adrDeclaration === "YES" && <div className={styles.lines}>{lines.map((line, index) => <article className={styles.lineCard} key={line.key}>
        <div className={styles.lineHeader}><strong>Línea {index + 1}</strong>{lines.length > 1 && <button type="button" onClick={() => removeLine(line.key)}>Eliminar</button>}</div>
        <div className={styles.grid}><label>SKU del cliente<input list="partida-product-catalog" value={line.sku} onChange={event => changeSku(line.key, event.target.value.toUpperCase())} onBlur={() => lookupArticle(line)} placeholder="Referencia del artículo" /></label><label>Artículo / mercancía<input value={line.description} onChange={event => updateLine(line.key, { description: event.target.value })} placeholder="Descripción concreta" /></label></div>
        {line.articleMessage && <p className={styles.hint}>{line.articleMessage}</p>}
        <div className={styles.lineChoice}><button type="button" className={line.hazardStatus === "NON_HAZARDOUS" ? styles.selected : ""} onClick={() => updateLine(line.key, { hazardStatus: "NON_HAZARDOUS", hazmatEntry: null })}>No peligrosa</button><button type="button" className={line.hazardStatus === "HAZMAT" ? styles.selected : ""} onClick={() => { updateLine(line.key, { hazardStatus: "HAZMAT" }); setSearchLine(line.key); }}>Peligrosa</button></div>
        {line.hazardStatus === "HAZMAT" && <>{line.hazmatEntry ? <div className={styles.adrSummary}><div><small>{line.hazmatEntry.edition?.code ?? "ADR"}</small><strong>UN {line.hazmatEntry.un_number} · {line.hazmatEntry.proper_shipping_name_es}</strong><span>Clase {line.hazmatEntry.class_code}{line.hazmatEntry.packing_group ? ` · GE ${line.hazmatEntry.packing_group}` : ""}{line.hazmatEntry.tunnel_restriction_code ? ` · Túnel ${line.hazmatEntry.tunnel_restriction_code}` : ""}</span></div><button type="button" onClick={() => setSearchLine(line.key)}>Cambiar</button></div> : <button type="button" className={styles.searchButton} onClick={() => setSearchLine(line.key)}>Buscar en maestro ADR verificado</button>}
          {line.hazmatEntry?.technical_name_required && <label className={styles.singleLabel}>Nombre técnico obligatorio<input value={line.technicalName} onChange={event => updateLine(line.key, { technicalName: event.target.value })} placeholder="Composición técnica que justifica la clasificación" /></label>}
          <div className={styles.grid}><label>Cantidad neta<input inputMode="decimal" value={line.netQuantity} onChange={event => updateLine(line.key, { netQuantity: event.target.value.replace(/[^0-9.,]/g, "") })} /></label><label>Unidad<select value={line.quantityUom} onChange={event => updateLine(line.key, { quantityUom: event.target.value })}><option value="kg">kg</option><option value="L">L</option><option value="g">g</option><option value="ml">ml</option></select></label><label>Número de bultos<input type="number" min="0" value={line.packageCount} onChange={event => updateLine(line.key, { packageCount: event.target.value.replace(/\D/g, "") })} /></label><label>Embalaje ADR<select value={line.packagingTypeId} onChange={event => updateLine(line.key, { packagingTypeId: event.target.value })}><option value="">Pendiente de seleccionar</option>{(line.hazmatEntry?.hazmat_entry_packaging_options ?? []).map(option => option.packaging_type && <option key={option.id} value={option.packaging_type.id}>{option.packaging_type.code} · {option.packaging_type.name_es}</option>)}</select></label></div>
          {line.sku && line.hazmatEntry && <label className={styles.remember}><input type="checkbox" checked={line.rememberForProduct} onChange={event => updateLine(line.key, { rememberForProduct: event.target.checked })} /> Recordar esta clasificación para el artículo y cliente</label>}
        </>}
      </article>)}<button type="button" className={styles.addLine} onClick={() => setLines(current => [...current, newLine()])}>+ Añadir línea de mercancía</button></div>}
      {adrWarnings.length > 0 && <div className={styles.warningList}><strong>Revisión ADR</strong>{adrWarnings.map((warning, index) => <p key={`${warning.code}-${index}`}>{warning.message}</p>)}<small>Se guardarán como advertencias auditadas. La política del cliente decide si bloquean.</small></div>}
    </section>

      </div>
      <aside className={styles.mesaInspector} aria-label="Resumen y referencias de la orden">
        <details className={styles.inspectorCard} open>
          <summary>Resumen operativo</summary>
          <dl className={styles.mesaSummary}>
            <div><dt>Bultos</dt><dd>{packages || "—"}</dd></div>
            <div><dt>Peso (kg)</dt><dd>{weight || "—"}</dd></div>
            <div><dt>Volumen (m³)</dt><dd>{volume || "—"}</dd></div>
            <div><dt>Metros lineales</dt><dd>{linearMeters || "—"}</dd></div>
          </dl>
        </details>
        <p className={styles.inspectorNotice} role="status">ADR: {adrDeclaration === "YES" ? "Sí" : adrDeclaration === "NO" ? "No" : "Pendiente"} · {adrWarnings.length} aviso(s)</p>
        <details className={styles.inspectorCard}>
          <summary>Referencias de archivos ({fileReferences.length})</summary>
          <section className={styles.card}>
      <div className={styles.cardHeader}>
        <div>
          <p>05 · DOCUMENTACIÓN</p>
          <h2>Referencias de archivos</h2>
        </div>
        <span>{fileReferences.length} archivo(s) seleccionados</span>
      </div>
      <div className={styles.grid}>
        <div className={styles.wide}>
          <p id="partida-file-reference-help" className={styles.hint}>
            La selección es temporal y solo muestra el nombre y tamaño. Los archivos no se suben ni se adjuntan a la orden al guardarla.
          </p>
          <label>
            Seleccionar archivos como referencia temporal
            <input
              type="file"
              multiple
              aria-describedby="partida-file-reference-help"
              disabled={saving}
              onChange={event => {
                const files = event.currentTarget.files;
                if (!files || !files.length) return;
                const added = Array.from(files).map(file => ({ name: file.name, size: file.size }));
                setFileReferences(prev => [...prev, ...added]);
                event.currentTarget.value = "";
              }}
            />
          </label>
          {fileReferences.length > 0 && (
            <>
              <ul style={{ margin: "12px 0 0", paddingLeft: "18px", fontSize: "13px", color: "#37475a" }}>
                {fileReferences.map((file, idx) => (
                  <li key={idx}>
                    <strong>{file.name}</strong> ({Math.round(file.size / 1024)} KB)
                  </li>
                ))}
              </ul>
              <button type="button" className={styles.addLine} disabled={saving} onClick={() => setFileReferences([])}>Quitar toda la selección</button>
            </>
          )}
        </div>
      </div>
    </section>
        </details>
        <p className={styles.inspectorNotice}>Los archivos seleccionados son referencias temporales; no se suben ni se adjuntan al guardar.</p>
      </aside>
    </div>
    </div>

    {searchLine && <div className={styles.modalBackdrop} role="presentation" onMouseDown={() => setSearchLine(null)}><section className={styles.modal} role="dialog" aria-modal="true" aria-label="Buscar clasificación ADR" onMouseDown={event => event.stopPropagation()}><div className={styles.modalHeader}><div><p>MAESTRO OFICIAL</p><h2>Clasificar mercancía</h2></div><button type="button" onClick={() => setSearchLine(null)}>Cerrar</button></div><div className={styles.searchRow}><input autoFocus value={hazmatQuery} onChange={event => setHazmatQuery(event.target.value)} onKeyDown={event => event.key === "Enter" && (event.preventDefault(), searchHazmat())} placeholder="Número ONU o designación oficial" /><button type="button" onClick={searchHazmat} disabled={searching}>{searching ? "Buscando…" : "Buscar"}</button></div>{hazmatResults.length ? <div className={styles.results}>{hazmatResults.map(entry => <button type="button" key={entry.id} onClick={() => chooseHazmat(entry)}><strong>UN {entry.un_number}</strong><span>{entry.proper_shipping_name_es}</span><small>Clase {entry.class_code}{entry.packing_group ? ` · GE ${entry.packing_group}` : ""} · {entry.edition?.code}</small></button>)}</div> : <p className={styles.empty}>Busca sobre ediciones ADR activadas por un administrador. Si no hay resultados, el pedido puede conservarse con advertencia para revisión.</p>}</section></div>}

    {message && <p className={styles.message} role="status">{message}</p>}
    {fileReferences.length > 0 && <p className={styles.warning} role="status">Guardar la orden no guarda los {fileReferences.length} archivo(s) seleccionados. Guardar y nueva elimina esta selección temporal.</p>}
    <div className={styles.saveBar}><Link href={`${basePath}/partidas`}>Volver a Órdenes</Link><div className={styles.saveActions}><button type="submit" name="saveMode" value="new" className={styles.secondary} disabled={saving || readOnly}>Guardar y nueva</button><button ref={keepRef} type="submit" name="saveMode" value="keep" disabled={saving || readOnly}>Guardar y mantener <kbd>F4</kbd></button><button ref={exitRef} type="submit" name="saveMode" value="exit" disabled={saving || readOnly}>Guardar y salir <kbd>F2</kbd></button></div></div>
  </form>;
}

function AdHocAddressFields({ use, draft, customerName, onChange }: { use: "pickup" | "delivery"; draft: AdHocAddressDraft; customerName: string; onChange: (patch: Partial<AdHocAddressDraft>) => void }) {
  const label = use === "pickup" ? "recogida" : "entrega";
  return <fieldset className={styles.adHocAddress} aria-label={`Nueva dirección de ${label}`}>
    <legend>Nueva dirección de {label}</legend>
    <label>Nombre del punto (opcional)<input value={draft.name} onChange={event => onChange({ name: event.target.value })} placeholder={use === "pickup" ? "Almacén, fábrica…" : "Tienda, destinatario…"} /></label>
    <label>Calle y número<input value={draft.addressLine1} onChange={event => onChange({ addressLine1: event.target.value })} required placeholder="Calle, número, nave…" /></label>
    <div className={styles.adHocRow}>
      <label>Código postal<input value={draft.postalCode} onChange={event => onChange({ postalCode: event.target.value.toUpperCase() })} required inputMode="text" maxLength={12} /></label>
      <label>Población<input value={draft.city} onChange={event => onChange({ city: event.target.value })} required /></label>
      <label>País<input value={draft.countryCode} onChange={event => onChange({ countryCode: event.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 2) })} required maxLength={2} placeholder="ES" /></label>
    </div>
    <label className={styles.remember}><input type="checkbox" checked={draft.saveToMaster} onChange={event => onChange({ saveToMaster: event.target.checked })} />Guardar en el maestro de direcciones{customerName ? ` de ${customerName}` : " del cliente"} como punto de {label}</label>
  </fieldset>;
}
