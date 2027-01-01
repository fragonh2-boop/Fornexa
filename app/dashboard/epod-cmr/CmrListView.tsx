import Link from "next/link";
import DataGrid, { type GridColumn, type GridRow } from "../../components/DataGrid";
import { MetricGrid, ScreenHeader, screenButton } from "../../components/ScreenChrome";
import styles from "./cmr.module.css";

const columns: GridColumn[] = [
  { key: "cmr", label: "CMR" },
  { key: "expedicion", label: "Expedición" },
  { key: "viaje", label: "Viaje" },
  { key: "ruta", label: "Ruta" },
  { key: "fecha", label: "Fecha carga" },
  { key: "firmas", label: "Firmas" },
  { key: "reservas", label: "Reservas" },
  { key: "estado", label: "Estado" },
];
export type CmrListAvailability = "available" | "context-unconfirmed" | "unavailable";

export default function CmrListView({ rows, basePath = "/dashboard", availability = "available" }: {
  rows: GridRow[];
  basePath?: "/dashboard" | "/demo";
  availability?: CmrListAvailability;
}) {
  const demo = basePath === "/demo";
  const available = availability === "available";
  const metrics = {
    activos: rows.filter(row => !["Cerrado", "Entregado"].includes(String(row.estado))).length,
    pendientes: rows.filter(row => String(row.firmas) !== "3/3").length,
    reservas: rows.filter(row => String(row.reservas) !== "Sin reservas").length,
  };

  return <main className={styles.shell}>
    <section className={styles.content}>
      <ScreenHeader eyebrow="DOCUMENTACIÓN DIGITAL" title="Documentos" description="Generación, firma, reservas, evidencias y cierre documental del transporte.">
        <Link href={`${basePath}/epod-cmr/nuevo`} className={screenButton.primary}>+ Nuevo CMR</Link>
      </ScreenHeader>

      <MetricGrid items={[
        { label: "Documentos activos", value: available ? metrics.activos : "—" },
        { label: "Pendientes de firma", value: available ? metrics.pendientes : "—" },
        { label: "Con reservas", value: available ? metrics.reservas : "—" },
      ]} />

      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <div><span>CMR LIVE</span><h2>Documentos recientes</h2></div>
          <p>{demo ? "Ejemplos ficticios de documentación CMR. No se emiten documentos reales." : "Datos reales del modelo CMR en Supabase."}</p>
        </div>
        {!available ? <p role="alert"><strong>{availability === "context-unconfirmed" ? "No se ha podido confirmar tu sesión o acceso al listado de CMR." : "No se ha podido consultar el listado de CMR."}</strong> Los indicadores no están disponibles. Recarga la página; si persiste, verifica la emisión con el responsable antes de volver a emitir.</p> : <DataGrid
          storageKey={demo ? "demo-cmr-documents" : "cmr-documents"}
          persistPreferences={!demo}
          columns={columns}
          rows={rows}
          rowHrefs={rows.map(row => `${basePath}/epod-cmr/${row.cmr}`)}
          searchPlaceholder="Buscar por CMR, expedición, viaje, ruta o estado"
          emptyMessage="No hay documentos CMR disponibles en este listado."
        />}
      </section>
    </section>
  </main>;
}
