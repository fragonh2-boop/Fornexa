import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AppShell from "@/app/components/AppShell";
import { screenButton, screenPanelClass } from "@/app/components/ScreenChrome";
import { getAuthenticatedOrReviewContext } from "@/lib/auth-context";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { projectRequestedPickupDate } from "@/lib/requested-pickup-date";
import styles from "../expediciones.module.css";

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Borrador", PLANNED: "Planificado", ASSIGNED: "Asignado",
  IN_TRANSIT: "En tránsito", DELIVERED: "Entregado", CLOSED: "Cerrado", CANCELLED: "Cancelado",
};

async function readExpedition(tenantId: string, code: string) {
  const supabase = createSupabaseAdmin();
  const { data: expedition, error } = await supabase.from("expeditions")
    .select("code,status,created_at,planned_departure,planned_arrival,order_id")
    .eq("tenant_id", tenantId).eq("code", code).maybeSingle();
  if (error) return { state: "error" as const };
  if (!expedition) return { state: "missing" as const };

  // Resolve only within the authenticated tenant; a simple FK is not a tenant boundary.
  let orderCode: string | null = null;
  let orderUnavailable = false;
  let pickup = projectRequestedPickupDate(null);
  if (expedition.order_id) {
    const { data: order, error: orderError } = await supabase.from("orders")
      .select("code,requested_pickup_start")
      .eq("tenant_id", tenantId).eq("id", expedition.order_id).maybeSingle();
    if (orderError || !order) {
      orderUnavailable = true;
      pickup = projectRequestedPickupDate(undefined);
    } else {
      orderCode = order.code;
      pickup = projectRequestedPickupDate(order.requested_pickup_start);
    }
  }
  return {
    state: "found" as const,
    code: expedition.code,
    status: expedition.status,
    createdAt: expedition.created_at,
    plannedDeparture: expedition.planned_departure,
    plannedArrival: expedition.planned_arrival,
    orderCode, orderUnavailable, pickup,
  };
}

function timestamp(value: string | null) {
  if (value === null) return "Sin fecha";
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "No disponible";
}

export default async function ExpeditionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedOrReviewContext();
  if (!auth) redirect("/login");
  // Next supplies the decoded route segment; do not decode a literal percent twice.
  const { id } = await params;
  if (!id) notFound();
  const result = await readExpedition(auth.tenantId, id);
  if (result.state === "missing") notFound();

  return <AppShell><div className={styles.page}>
    <header>
      <Link href="/dashboard/expediciones" className={screenButton.secondary}>Volver a expedientes</Link>
      <h1>Expediente {result.state === "found" ? result.code : ""}</h1>
      <p>Ficha de consulta · Solo lectura</p>
    </header>
    {result.state === "error" ? <section className={screenPanelClass}>
      <p role="alert">No se ha podido leer el expediente. Vuelve a intentarlo.</p>
    </section> : <section className={screenPanelClass}>
      <h2>Datos del expediente</h2>
      <dl>
        <dt>Estado</dt><dd>{STATUS_LABELS[result.status] ?? result.status}</dd>
        <dt>Pedido vinculado</dt><dd>{result.orderUnavailable ? "Vínculo no verificable" : result.orderCode ?? "Sin pedido vinculado"}</dd>
        <dt>Recogida solicitada del pedido</dt><dd>{result.pickup.requestedDateUnavailable ? "No disponible" : result.pickup.requestedDate || "Sin fecha solicitada"}</dd>
        <dt>Salida prevista</dt><dd>{timestamp(result.plannedDeparture)}</dd>
        <dt>Llegada prevista</dt><dd>{timestamp(result.plannedArrival)}</dd>
        <dt>Creado</dt><dd>{timestamp(result.createdAt)}</dd>
      </dl>
      <p>Albaranes, viajes y documentos: detalle pendiente de incorporación.</p>
    </section>}
  </div></AppShell>;
}
