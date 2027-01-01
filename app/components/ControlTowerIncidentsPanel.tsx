import Link from "next/link";
import type { ControlTowerIncidents } from "../../lib/control-tower-incidents";
import styles from "../dashboard/dashboard.module.css";

export default function ControlTowerIncidentsPanel({ data }: { data: ControlTowerIncidents | null }) {
  const sources = data ? [
    { title: "Paradas de viaje en estado Incidencia", source: data.transport, label: "Incidencia", action: "Abrir viaje" },
    { title: "Citas No presentadas · " + (data.dockDate ?? "Fecha no disponible") + " (Madrid)",
      source: data.docks, label: "No presentada", action: "Abrir Muelles" },
  ] : [];
  return (
    <article className={styles.panel}>
      <div className={styles.panelTitle}>
        <div><p className={styles.eyebrow}>EXCEPCIONES</p><h2>Incidencias registradas</h2></div>
      </div>
      {!data && <p className={styles.itemState}>No disponible en este modo.</p>}
      {data && <p>La prioridad de cita no es la severidad de la incidencia. Esta vista no calcula SLA ni asigna responsables.</p>}
      {sources.map(({ title, source, label, action }) => (
        <section key={title}>
          <h3>{title}</h3>
          {source.state === "unavailable" && <p className={styles.itemState}>Datos no disponibles.</p>}
          {source.state !== "unavailable" && <p className={styles.itemState}>Registros mostrados: {source.rows.length} {source.state === "partial" ? "(lectura parcial)" : "(en esta fuente y alcance)"}</p>}
          {source.state === "partial" && <p className={styles.itemState}>Lectura parcial (hasta 50 registros); puede haber más o registros sin verificar.</p>}
          {source.state === "ok" && source.rows.length === 0 && <p className={styles.itemState}>Sin registros en esta fuente y alcance.</p>}
          {source.rows.length > 0 && (
            <div className={styles.table}>
              <div className={`${styles.rowTrips} ${styles.head}`}><span>Referencia</span><span>Parada / inicio previsto</span><span>Estado registrado</span><span>Consultar</span></div>
              {source.rows.map(row => (
                <Link href={row.href} key={row.id} className={styles.rowTrips}>
                  <strong>{row.reference}</strong><span>{row.detail}{row.appointmentPriority !== undefined && <><br /><small>Prioridad de cita: {row.appointmentPriority}</small></>}</span><span>{label}</span><span>{action}</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      ))}
    </article>
  );
}
