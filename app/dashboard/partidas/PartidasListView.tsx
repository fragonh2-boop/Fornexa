import Link from "next/link";
import AppShell from "../../components/AppShell";
import DataGrid from "../../components/DataGrid";
import { MetricGrid, ScreenHeader, screenButton, screenPanelClass } from "../../components/ScreenChrome";
import styles from "../expediciones/expediciones.module.css";

export type PartidaListItem = {
  id: string;
  customer: string;
  customerCode: string;
  reference: string;
  route: string;
  goods: string;
  service: string;
  adr: string;
  expedition: string | null;
  status: string;
  createdAt: string;
};

export type ListAvailability = "available" | "context-unconfirmed" | "unavailable";

export default function PartidasListView({ items, basePath = "/dashboard", availability = "available" }: {
  items: PartidaListItem[];
  basePath?: "/dashboard" | "/demo";
  availability?: ListAvailability;
}) {
  const demo = basePath === "/demo";
  const available = availability === "available";
  const abiertas = items.filter(item => !["Completada", "Cancelada"].includes(item.status)).length;
  const pendientes = items.filter(item => !item.expedition && !["Completada", "Cancelada"].includes(item.status)).length;
  const adr = items.filter(item => item.adr.startsWith("ADR")).length;
  const rows = items.map(item => ({
    id: item.id,
    cliente: `${item.customerCode} · ${item.customer}`,
    referencia: item.reference,
    ruta: item.route,
    mercancia: item.goods,
    servicio: item.service,
    adr: item.adr,
    expedicion: item.expedition ?? "Sin asignar",
    estado: item.status,
  }));

  return <AppShell><div className={styles.page}>
    <ScreenHeader eyebrow="PEDIDOS DE CLIENTE" title="Órdenes">
      <Link href={`${basePath}/importar?entidad=partidas`} className={screenButton.secondary}>Importar Excel</Link>
      <Link href={`${basePath}/nuevo/partida`} className={screenButton.primary}>+ Nueva orden</Link>
    </ScreenHeader>
    <MetricGrid items={[
      { label: "Abiertas", value: available ? abiertas : "—" },
      { label: "Pendientes de expediente", value: available ? pendientes : "—" },
      { label: "ADR", value: available ? adr : "—" },
      { label: "Última orden", value: available ? (items[0]?.id ?? "—") : "—", text: true },
    ]} />
    <section className={screenPanelClass}>
      {!available ? <p role="alert"><strong>{availability === "context-unconfirmed" ? "No se ha podido confirmar tu sesión o acceso al listado de órdenes." : "No se ha podido consultar el listado de órdenes."}</strong> Los indicadores no están disponibles. Recarga la página para volver a consultar.</p> : <DataGrid
        storageKey={demo ? "demo-partidas-canonical" : "partidas-canonical"}
        persistPreferences={!demo}
        rowHrefs={rows.map(row => `${basePath}/partidas/${encodeURIComponent(row.id)}`)}
        columns={[
          { key: "id", label: "Orden" },
          { key: "cliente", label: "Cliente" },
          { key: "referencia", label: "Referencia" },
          { key: "ruta", label: "Origen / destino" },
          { key: "mercancia", label: "Mercancía" },
          { key: "servicio", label: "Servicio" },
          { key: "adr", label: "ADR" },
          { key: "expedicion", label: "Expediente" },
          { key: "estado", label: "Estado" },
        ]}
        rows={rows}
        searchPlaceholder="Buscar por orden, cliente, referencia, ruta, servicio, ADR o expediente"
        emptyMessage="No hay órdenes persistidas todavía."
      />}
    </section>
  </div></AppShell>;
}
