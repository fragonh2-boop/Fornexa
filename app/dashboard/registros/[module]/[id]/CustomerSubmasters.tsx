"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./record.module.css";
import { DEMO_EDITOR_CONTACTS, DEMO_EDITOR_SERVICES, DEMO_EDITOR_TARIFFS } from "@/lib/preview-demo-customer-editors";

type Contact = { id?: string; name: string; role: string; department: string; phone: string; email: string; language: string; isPrimary: boolean };
type Tariff = { id: string; code: string; name: string; status: string; version: number; valid_from: string; valid_to: string | null; currency: string; service?: { code: string; name: string } | null; lines?: Array<{ pricing_unit: string; unit_price: number }> };
type Service = { code: string; name: string };
const emptyContact = (): Contact => ({ name: "", role: "", department: "", phone: "", email: "", language: "es", isPrimary: false });

type Availability = "loading" | "available" | "unavailable";

async function readCollection<T>(request: () => Promise<Response>, map: (items: any[]) => T[]): Promise<T[] | null> {
  try {
    const response = await request();
    if (!response.ok) return null;
    const result = await response.json();
    if (!Array.isArray(result?.items) || result.items.some((item: unknown) => !item || typeof item !== "object" || Array.isArray(item))) return null;
    return map(result.items);
  } catch {
    return null;
  }
}

function persistedContact(item: any): boolean {
  return Boolean(item && typeof item === "object" &&
    typeof item.id === "string" && item.id.trim() &&
    typeof item.name === "string" &&
    ["role", "department", "phone", "email", "language"].every(field => item[field] === null || typeof item[field] === "string") &&
    typeof item.is_primary === "boolean");
}

function mapTariffs(items: any[]): Tariff[] {
  const valid = items.every(item => typeof item.id === "string" && item.id.trim() &&
    typeof item.code === "string" && typeof item.name === "string" &&
    ["ACTIVE", "DRAFT", "INACTIVE"].includes(item.status) &&
    Number.isInteger(item.version) && item.version > 0 &&
    typeof item.valid_from === "string" && (item.valid_to === null || typeof item.valid_to === "string") &&
    typeof item.currency === "string" &&
    (item.service === null || (item.service && !Array.isArray(item.service) && typeof item.service.code === "string" && typeof item.service.name === "string")) &&
    Array.isArray(item.lines) && item.lines.every((line: any) => line && typeof line === "object" &&
      typeof line.pricing_unit === "string" && ((typeof line.unit_price === "number" && Number.isFinite(line.unit_price)) ||
        (typeof line.unit_price === "string" && line.unit_price.trim() && Number.isFinite(Number(line.unit_price))))));
  if (!valid || new Set(items.map(item => item.id)).size !== items.length) throw new Error("Unconfirmed tariff collection");
  return items as Tariff[];
}

function mapServices(items: any[]): Service[] {
  const valid = items.every(item => typeof item.code === "string" && item.code.trim() && typeof item.name === "string");
  if (!valid || new Set(items.map(item => item.code)).size !== items.length) throw new Error("Unconfirmed service collection");
  return items.map(item => ({ code: item.code, name: item.name }));
}

export default function CustomerSubmasters({ id, simulation = false }: { id: string; simulation?: boolean }) {
  // A new customer or simulation mode must never display previous customer rows or inputs.
  return <CustomerSubmastersState key={JSON.stringify([id, simulation])} id={id} simulation={simulation} />;
}

function CustomerSubmastersState({ id, simulation }: { id: string; simulation: boolean }) {
  const [contacts, setContacts] = useState<Contact[]>(() => simulation ? DEMO_EDITOR_CONTACTS.map(item => ({ ...item })) : []);
  const [tariffs, setTariffs] = useState<Tariff[]>(() => simulation ? DEMO_EDITOR_TARIFFS : []);
  const [services, setServices] = useState<Service[]>(() => simulation ? DEMO_EDITOR_SERVICES : []);
  const [contactsAvailability, setContactsAvailability] = useState<Availability>(simulation ? "available" : "loading");
  const [tariffsAvailability, setTariffsAvailability] = useState<Availability>(simulation ? "available" : "loading");
  const [servicesAvailability, setServicesAvailability] = useState<Availability>(simulation ? "available" : "loading");
  const [contactsSaveState, setContactsSaveState] = useState<"idle" | "saving" | "uncertain">("idle");
  const contactsSaveLock = useRef(false);
  const tariffReadGeneration = useRef(0);
  const contactsEditable = contactsAvailability === "available" && contactsSaveState === "idle";
  const [message, setMessage] = useState("");
  const [tariffForm, setTariffForm] = useState({ code: "", name: "", serviceCode: "", validFrom: "", validTo: "", pricingUnit: "SHIPMENT", unitPrice: "", currency: "EUR", activate: true });

  useEffect(() => {
    if (simulation || id === "nuevo") return;
    let active = true;
    void readCollection(
      () => fetch(`/api/customers/contacts?customerCode=${encodeURIComponent(id)}`, { cache: "no-store" }),
      items => {
        if (!items.every(persistedContact) || new Set(items.map(item => item.id)).size !== items.length) throw new Error("Unconfirmed contact collection");
        return items.map((item: any) => ({ id: item.id, name: item.name ?? "", role: item.role ?? "", department: item.department ?? "", phone: item.phone ?? "", email: item.email ?? "", language: item.language ?? "es", isPrimary: Boolean(item.is_primary) }));
      },
    ).then(items => {
      if (!active) return;
      setContacts(items ?? []);
      setContactsAvailability(items === null ? "unavailable" : "available");
    });
    const tariffGeneration = ++tariffReadGeneration.current;
    void readCollection(
      () => fetch(`/api/customers/tariffs?customerCode=${encodeURIComponent(id)}`, { cache: "no-store" }),
      mapTariffs,
    ).then(items => {
      if (!active || tariffGeneration !== tariffReadGeneration.current) return;
      setTariffs(items ?? []);
      setTariffsAvailability(items === null ? "unavailable" : "available");
    });
    void readCollection(
      () => fetch(`/api/customers/services?partyCode=${encodeURIComponent(id)}&relationship=CONTRACTED`, { cache: "no-store" }),
      mapServices,
    ).then(items => {
      if (!active) return;
      setServices(items ?? []);
      setServicesAvailability(items === null ? "unavailable" : "available");
    });
    return () => { active = false; };
  }, [id, simulation]);

  function updateContact(index: number, field: keyof Contact, value: string | boolean) {
    setContacts(current => current.map((contact, contactIndex) => contactIndex === index ? { ...contact, [field]: value } : field === "isPrimary" && value ? { ...contact, isPrimary: false } : contact));
  }
  async function saveContacts() {
    if (simulation) { setMessage("DEMO · Guardado de contactos simulado. Los cambios no se han guardado."); return; }
    if (!contactsEditable || contactsSaveLock.current) return;
    setMessage("");
    contactsSaveLock.current = true;
    setContactsSaveState("saving");
    let uncertain = false;
    try {
      const response = await fetch("/api/customers/contacts", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerCode: id, contacts }) });
      const result = await response.json();
      const singleFieldResponse = result && typeof result === "object" && !Array.isArray(result) && Object.keys(result).length === 1;
      if (!response.ok) {
        // Only exact, non-contradictory API rejections are known to precede replacing contacts.
        if (singleFieldResponse && (
          (response.status === 400 && result.error === "Cada contacto necesita un nombre válido.") ||
          (response.status === 401 && result.error === "No autorizado.") ||
          (response.status === 403 && result.error === "No tienes permisos para modificar contactos.") ||
          (response.status === 404 && result.error === "Cliente no encontrado.")
        )) {
          setMessage(result.error);
          return;
        }
        throw new Error("Unconfirmed contact replacement");
      }
      // This endpoint returns exactly { items } with HTTP 200, in input order.
      if (response.status !== 200 || !singleFieldResponse || !Array.isArray(result.items) || result.items.length !== contacts.length ||
          !result.items.every((item: any, index: number) => persistedContact(item) &&
            item.name === contacts[index].name.trim() && (!contacts[index].id || item.id === contacts[index].id)) ||
          new Set(result.items.map((item: any) => item.id)).size !== result.items.length) {
        throw new Error("Unconfirmed contact response");
      }
      setContacts(result.items.map((item: any) => ({ id: item.id, name: item.name ?? "", role: item.role ?? "", department: item.department ?? "", phone: item.phone ?? "", email: item.email ?? "", language: item.language ?? "es", isPrimary: Boolean(item.is_primary) })));
      setMessage("Contactos guardados.");
    } catch {
      uncertain = true;
      setContactsSaveState("uncertain");
      setMessage("No se ha podido confirmar el guardado de contactos. El borrador sigue visible; recarga la ficha y comprueba los datos guardados antes de repetir.");
    } finally {
      if (!uncertain) {
        contactsSaveLock.current = false;
        setContactsSaveState("idle");
      }
    }
  }
  async function createTariff() {
    setMessage("");
    if (simulation) {
      if (!tariffForm.code.trim() || !tariffForm.name.trim() || !tariffForm.validFrom || !tariffForm.unitPrice.trim()) { setMessage("Completa código, nombre, fecha de alta e importe para simular la tarifa."); return; }
      setMessage("DEMO · Creación de tarifa simulada. No se ha creado ni activado ninguna tarifa."); return;
    }
    const response = await fetch("/api/customers/tariffs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerCode: id, ...tariffForm }) });
    const result = await response.json();
    if (!response.ok) return setMessage(result.error || "No se pudo crear la tarifa.");
    const tariffGeneration = ++tariffReadGeneration.current;
    setTariffsAvailability("loading");
    const refreshed = await readCollection(
      () => fetch(`/api/customers/tariffs?customerCode=${encodeURIComponent(id)}`, { cache: "no-store" }),
      mapTariffs,
    );
    if (tariffGeneration === tariffReadGeneration.current) {
      setTariffs(refreshed ?? []);
      setTariffsAvailability(refreshed === null ? "unavailable" : "available");
    }
    setTariffForm(current => ({ ...current, code: "", name: "", validFrom: "", validTo: "", unitPrice: "" }));
    setMessage(`Tarifa ${result.item.code} v${result.item.version} creada${result.item.status === "ACTIVE" ? " y activada" : " como borrador"}.`);
  }

  if (id === "nuevo") return null;
  return <>
    <section className={styles.card} id="contactos"><h2>Contactos</h2><p>Responsables diferenciados para tráfico, pedidos, facturación, incidencias y emergencia ADR.</p>
      {contactsSaveState === "saving" && <p role="status">Guardando contactos…</p>}
      {contactsSaveState === "uncertain" && <p role="alert">Guardado de contactos sin confirmar. Recarga la ficha y verifica los datos antes de volver a guardar.</p>}
      {contactsAvailability === "loading" ? <p role="status">Cargando contactos…</p> : contactsAvailability === "unavailable" ? <p role="alert">No se han podido consultar los contactos. Recarga la ficha.</p> : contacts.length === 0 && <p>No hay contactos registrados.</p>}
      <div className={styles.stack}>{contactsAvailability === "available" && contacts.map((contact, index) => <div className={styles.submasterRow} key={contact.id ?? index}>
        <label>Nombre<input disabled={!contactsEditable} value={contact.name} onChange={event => updateContact(index, "name", event.target.value)} /></label><label>Función<input disabled={!contactsEditable} value={contact.role} onChange={event => updateContact(index, "role", event.target.value)} placeholder="Tráfico, facturación…" /></label><label>Departamento<input disabled={!contactsEditable} value={contact.department} onChange={event => updateContact(index, "department", event.target.value)} /></label><label>Teléfono<input disabled={!contactsEditable} value={contact.phone} onChange={event => updateContact(index, "phone", event.target.value)} /></label><label>Email<input type="email" disabled={!contactsEditable} value={contact.email} onChange={event => updateContact(index, "email", event.target.value)} /></label><label className={styles.checkLabel}><input type="checkbox" disabled={!contactsEditable} checked={contact.isPrimary} onChange={event => updateContact(index, "isPrimary", event.target.checked)} /> Principal</label><button type="button" disabled={!contactsEditable} onClick={() => setContacts(current => current.filter((_, contactIndex) => contactIndex !== index))}>Quitar</button>
      </div>)}</div><div className={styles.inlineActions}><button type="button" disabled={!contactsEditable} onClick={() => setContacts(current => [...current, emptyContact()])}>+ Añadir contacto</button><button type="button" disabled={!contactsEditable} onClick={saveContacts}>Guardar contactos</button></div>
    </section>
    <section className={styles.card} id="tarifas"><h2>Tarifas</h2><p>Versiones con vigencia. Una tarifa activa se sustituye mediante una nueva versión y los pedidos conservan su fotografía histórica.</p>
      {tariffsAvailability === "loading" ? <p role="status">Cargando tarifas…</p> : tariffsAvailability === "unavailable" ? <p role="alert">No se han podido consultar las tarifas. Recarga la ficha.</p> : tariffs.length === 0 && <p>No hay tarifas registradas.</p>}
      <div className={styles.tariffList}>{tariffsAvailability === "available" && tariffs.map(tariff => <article key={tariff.id}><div><strong>{tariff.code} · v{tariff.version}</strong><span>{tariff.name}</span></div><div><b>{tariff.status === "ACTIVE" ? "Activa" : tariff.status === "DRAFT" ? "Borrador" : "Inactiva"}</b><small>{tariff.valid_from} → {tariff.valid_to ?? "sin baja"} · {tariff.service?.name ?? "General"}</small></div><strong>{tariff.lines?.[0]?.unit_price ?? "—"} {tariff.currency}</strong></article>)}</div>
      {servicesAvailability === "loading" ? <p role="status">Cargando catálogo de servicios…</p> : servicesAvailability === "unavailable" ? <p role="alert">No se ha podido consultar el catálogo de servicios. La opción General sigue disponible; úsala solo si corresponde a una tarifa general.</p> : services.length === 0 && <p>No hay servicios disponibles en esta consulta.</p>}
      <div className={styles.tariffForm}><label>Código<input value={tariffForm.code} onChange={event => setTariffForm(current => ({ ...current, code: event.target.value.toUpperCase() }))} placeholder="TF-CLIENTE-01" /></label><label>Nombre<input value={tariffForm.name} onChange={event => setTariffForm(current => ({ ...current, name: event.target.value }))} /></label><label>Servicio<select value={tariffForm.serviceCode} onChange={event => setTariffForm(current => ({ ...current, serviceCode: event.target.value }))}><option value="">General</option>{servicesAvailability === "available" && services.map(service => <option value={service.code} key={service.code}>{service.name} · {service.code}</option>)}</select></label><label>Alta<input type="date" value={tariffForm.validFrom} onChange={event => setTariffForm(current => ({ ...current, validFrom: event.target.value }))} /></label><label>Baja<input type="date" value={tariffForm.validTo} onChange={event => setTariffForm(current => ({ ...current, validTo: event.target.value }))} /></label><label>Unidad<select value={tariffForm.pricingUnit} onChange={event => setTariffForm(current => ({ ...current, pricingUnit: event.target.value }))}><option value="SHIPMENT">Envío</option><option value="PALLET">Palet</option><option value="KG">kg</option><option value="TON">Tonelada</option><option value="KM">km</option><option value="STOP">Parada</option></select></label><label>Importe<input inputMode="decimal" value={tariffForm.unitPrice} onChange={event => setTariffForm(current => ({ ...current, unitPrice: event.target.value.replace(/[^0-9.,]/g, "") }))} /></label><label className={styles.checkLabel}><input type="checkbox" checked={tariffForm.activate} onChange={event => setTariffForm(current => ({ ...current, activate: event.target.checked }))} /> Activar</label></div><div className={styles.inlineActions}><button type="button" onClick={createTariff}>Crear nueva versión</button></div>
      {message && <p className={styles.message}>{message}</p>}
    </section>
  </>;
}
