import Link from "next/link";
import AppShell from "../../components/AppShell";
import DataGrid from "../../components/DataGrid";
import { MetricGrid, ScreenHeader, screenButton, screenPanelClass } from "../../components/ScreenChrome";
import styles from "./expediciones.module.css";

export type ExpedicionListItem = {
  id: string;
  pedido: string | null;
  albaranesCount: number;
  origen: string | null;
  destino: string | null;
  servicio: string | null;
  estado: string;
  viajesCount: number;
  viajeActual: string | null;
  createdAt: string;
};

export type ListAvailability = "available" | "context-unconfirmed" | "unavailable";

export default function ExpedicionesListView({ items, basePath = "/dashboard", availability = "available" }: {
  items: ExpedicionListItem[];
  basePath?: "/dashboard" | "/demo";
  availability?: ListAvailability;
}) {
  const demo = basePath === "/demo";
  const available = availability === "available";
  const rows = items.map(item => ({
    id: item.id,
    pedido: item.pedido || "—",
    albaranes: `${item.albaranesCount} ${item.albaranesCount === 1 ? "albarán" : "albaranes"}`,
    ruta: `${item.origen || "—"} → ${item.destino || "—"}`,
    viajes: item.viajesCount
      ? `${item.viajesCount} ${item.viajesCount === 1 ? "viaje" : "viajes"}${item.viajeActual ? ` · actual ${item.viajeActual}` : ""}`
      : "Sin asignar",
    servicio: item.servicio || "Varios",
    estado: item.estado || "Planificado",
  }));
  const groupedAlbaranes = items.reduce((total, item) => total + item.albaranesCount, 0);
  const multiTrip = items.filter(item => item.viajesCount > 1).length;
  const activos = items.filter(item => item.estado !== "Entregado" && item.estado !== "Cerrado" && item.estado !== "Cancelado").length;

  return <AppShell><div className={styles.page}>
    <ScreenHeader eyebrow="EXPEDIENTE LOGÍSTICO" title="Expedientes" description="Unidad operativa persistente: nace de un pedido y puede recorrer uno o varios viajes.">
      <Link href={`${basePath}/importar?entidad=expediciones`} className={screenButton.secondary}>Importar Excel</Link>
      <Link href={`${basePath}/nuevo/expedicion`} className={screenButton.primary}>+ Nuevo expediente</Link>
    </ScreenHeader>
    <MetricGrid items={[
      { label: "Activos", value: available ? activos : "—" },
      { label: "Albaranes consolidados", value: available ? groupedAlbaranes : "—" },
      { label: "Multiviaje", value: available ? multiTrip : "—" },
      { label: "Último expediente", value: available ? (items[0]?.id ?? "—") : "—", text: true },
    ]} />
    <section className={screenPanelClass}>
      {!available ? <p role="alert"><strong>{availability === "context-unconfirmed" ? "No se ha podido confirmar tu sesión o acceso al listado de expedientes." : "No se ha podido consultar el listado de expedientes."}</strong> Los indicadores no están disponibles. Recarga la página para volver a consultar.</p> : <DataGrid
        storageKey={demo ? "demo-expediciones" : "expediciones"}
        persistPreferences={!demo}
        columns={[
          { key: "id", label: "Expediente" },
          { key: "pedido", label: "Pedido" },
          { key: "albaranes", label: "Albaranes" },
          { key: "ruta", label: "Ruta" },
          { key: "viajes", label: "Viajes / tramo actual" },
          { key: "servicio", label: "Servicio" },
          { key: "estado", label: "Estado" },
        ]}
        rows={rows}
        rowHrefs={demo ? undefined : items.map(item => `/dashboard/expediciones/${encodeURIComponent(item.id)}`)}
        searchPlaceholder="Buscar por expediente, pedido, viaje, ruta, servicio o estado"
        emptyMessage="No hay expedientes todavía. Se crean automáticamente al consolidar albaranes de un pedido."
      />}
    </section>
  </div></AppShell>;
}
