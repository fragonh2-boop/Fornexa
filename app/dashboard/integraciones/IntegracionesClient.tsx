"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import DockConfigWorkspace from "./DockConfigWorkspace";
import EmailWorkspace, { type EmailEvent } from "./EmailWorkspace";
import ComboConfigWorkspace from "./ComboConfigWorkspace";
import StorageConfigWorkspace from "./StorageConfigWorkspace";
import InterfaceConfigWorkspace from "./InterfaceConfigWorkspace";
import type { DashboardBasePath } from "../../components/DashboardNavigation";
import { MetricGrid, ScreenHeader, screenButton } from "../../components/ScreenChrome";
import styles from "./integraciones.module.css";

export type Connector = {
  id: string;
  name: string;
  partner: string;
  family: "Comunicaciones" | "Integraciones";
  type: string;
  direction: "Entrada" | "Salida" | "Bidireccional";
  format: string;
  schedule: string;
  status: "Activo" | "Pendiente" | "Error";
  lastRun: string;
};

export type IntegrationsData = {
  connectors: Connector[];
  queue: string[][];
  mappings: string[][];
  eventsToday: string | null;
};

export default function IntegracionesClient({ data, basePath = "/dashboard", simulation = false, emailHistory }: { data: IntegrationsData; basePath?: DashboardBasePath; simulation?: boolean; emailHistory?: EmailEvent[] }) {
  const { queue, mappings, eventsToday } = data;
  const [tab, setTab] = useState("Conectores");
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState("Todas");
  const [connectors] = useState(data.connectors);
  const [notice, setNotice] = useState("");
  const simulate = simulation ? () => setNotice("Acción simulada. No se ha conectado con ningún proveedor ni guardado cambios.") : undefined;

  const visible = useMemo(() => connectors.filter((c) => {
    const q = search.toLowerCase().trim();
    const matchesFamily = family === "Todas" || c.family === family;
    const matchesSearch = !q || [c.name, c.partner, c.type, c.format, c.status].join(" ").toLowerCase().includes(q);
    return matchesFamily && matchesSearch;
  }), [connectors, search, family]);

  const active = connectors.filter(c => c.status === "Activo").length;
  const errors = connectors.filter(c => c.status === "Error").length;
  const pending = connectors.filter(c => c.status === "Pendiente").length;

  return <main className={styles.page}>
    <ScreenHeader eyebrow="CONNECTIVITY HUB" title="Configuración">
      <button type="button" className={screenButton.secondary} onClick={simulate}>Probar conexión</button>
      <button type="button" className={screenButton.primary} onClick={simulate}>+ Nuevo conector</button>
    </ScreenHeader>
    {notice && <p role="status" className={styles.note}>{notice}</p>}

    <MetricGrid items={[
      { label: "Conectores activos", value: active, detail: "Operativos" },
      { label: "Pendientes", value: pending, detail: "Requieren configuración" },
      { label: "Errores", value: errors, detail: "Requieren revisión", tone: errors ? "error" : undefined },
      { label: "Eventos hoy", value: eventsToday ?? "—", detail: "Entrada + salida" },
    ]} />

    <nav className={styles.filters} aria-label="Pestañas de configuración">{["Conectores", "Combos", "Almacenamiento", "Correo", "Muelles", "Interfaz"].map(name => <button type="button" key={name} className={tab === name ? screenButton.primary : screenButton.secondary} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}{simulation || basePath !== "/dashboard" ? <button type="button" className={screenButton.secondary} disabled>Almacenes</button> : <Link className={screenButton.secondary} href={`${basePath}/integraciones/almacenes`}>Almacenes</Link>}</nav>
    {tab === "Muelles" && !simulation && <DockConfigWorkspace />}
    {tab === "Muelles" && simulation && <p>Configuración de muelles disponible en el entorno autenticado.</p>}
    <div hidden={tab !== "Interfaz"}><InterfaceConfigWorkspace /></div>
    <div hidden={tab !== "Combos"}><ComboConfigWorkspace /></div>

    <div hidden={tab !== "Almacenamiento"}><StorageConfigWorkspace /></div>

    <div hidden={tab !== "Correo"}><EmailWorkspace simulation={simulation} initialHistory={emailHistory} /></div>
    <div hidden={tab !== "Conectores"}>

    <section className={styles.split}>
      <article className={styles.panel}>
        <div className={styles.panelHeader}>
          <div><p className={styles.eyebrow}>CANALES</p><h2>Conectores</h2></div>
          <div className={styles.filters}>
            <select value={family} onChange={e => setFamily(e.target.value)} aria-label="Familia"><option>Todas</option><option>Comunicaciones</option><option>Integraciones</option></select>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar conector..." />
          </div>
        </div>
        <div className={styles.tableWrap}>
          <table><thead><tr><th>Conector</th><th>Empresa</th><th>Tipo</th><th>Dirección</th><th>Formato</th><th>Frecuencia</th><th>Estado</th><th>Última ejecución</th></tr></thead>
          <tbody>{visible.length === 0 && <tr><td colSpan={8}>No hay conectores configurados todavía.</td></tr>}{visible.map(c => <tr key={c.id}><td><strong>{c.name}</strong><small>{c.id} · {c.family}</small></td><td>{c.partner}</td><td>{c.type}</td><td>{c.direction}</td><td>{c.format}</td><td>{c.schedule}</td><td><span className={`${styles.badge} ${styles[c.status.toLowerCase()]}`}>{c.status}</span></td><td>{c.lastRun}</td></tr>)}</tbody></table>
        </div>
      </article>
    </section>

    <section className={styles.twoColumns}>
      <article className={styles.panel}>
        <div className={styles.panelHeader}><div><p className={styles.eyebrow}>TRAZABILIDAD</p><h2>Cola y últimas ejecuciones</h2></div><button className={styles.textButton} onClick={simulate}>Ver logs</button></div>
        <div className={styles.queue}>{queue.length === 0 && <p>Sin ejecuciones registradas.</p>}{queue.map(([id,channel,object,status,time]) => <div className={styles.queueRow} key={id}><div><strong>{object}</strong><span>{id} · {channel}</span></div><span>{status}</span><time>{time}</time></div>)}</div>
      </article>

      <article className={styles.panel}>
        <div className={styles.panelHeader}><div><p className={styles.eyebrow}>MODELO OPERATIVO</p><h2>Mapeo de campos</h2></div><button className={styles.textButton} onClick={simulate}>Editar mapeo</button></div>
        <div className={styles.mapping}>{mappings.length === 0 && <p>Sin mapeos definidos.</p>}{mappings.map(([external,fornexa,type,rule]) => <div className={styles.mappingRow} key={external}><code>{external}</code><span>→</span><strong>{fornexa}</strong><small>{type} · {rule}</small></div>)}</div>
      </article>
    </section>

    <section className={styles.panel}>
      <div className={styles.panelHeader}><div><p className={styles.eyebrow}>ARQUITECTURA</p><h2>Capacidades del hub</h2></div></div>
      <div className={styles.capabilities}>
        {["Email / SMTP", "EDI", "REST API", "SOAP / Web Services", "SFTP / FTP", "CSV · TXT · XML · JSON", "Excel", "Webhooks", "Programaciones", "Colas y reintentos", "Credenciales", "Auditoría y alertas"].map(x => <span key={x}>{x}</span>)}
      </div>
      <p className={styles.note}>Todas las conexiones convergen en el modelo operativo de FORNEXA antes de crear o actualizar partidas, expediciones, viajes, documentos o eventos operativos.</p>
    </section>
    </div>
  </main>;
}
