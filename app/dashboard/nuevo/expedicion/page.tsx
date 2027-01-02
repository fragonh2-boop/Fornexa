import { redirect } from "next/navigation";
import { getAuthenticatedOrReviewContext } from "@/lib/auth-context";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { projectRequestedPickupDate } from "@/lib/requested-pickup-date";
import type { AvailableOrder } from "./ExpeditionForm";
import NewExpeditionView from "./NewExpeditionView";

export const dynamic = "force-dynamic";

// The committed FK uses a partial unique index, so the usual reverse embedding is an array.
// Also accept explicit to-one object/null shapes without counting them as orphaned orders.
function validLinkedExpedition(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && Boolean(item.id.trim()) && typeof item.code === "string";
}

function validExpeditionsEmbedding(value: unknown): boolean {
  return value === null || (Array.isArray(value) ? value.every(validLinkedExpedition) : validLinkedExpedition(value));
}

async function readAvailableOrders(auth: { tenantId: string }) {
  try {
    const supabase = createSupabaseAdmin();
    const { data, error } = await supabase
      .from("orders")
      .select(`
      code,status,packages,gross_weight,volume,adr,requested_pickup_start,
      customer:parties!orders_customer_id_fkey(code,trade_name,legal_name),
      pickup:party_addresses!orders_pickup_address_id_fkey(city,code),
      delivery:party_addresses!orders_delivery_address_id_fkey(city,code),
      service:service_catalog!orders_service_id_fkey(name),
      expeditions(id,code)
    `)
      .eq("tenant_id", auth.tenantId)
      .not("status", "in", "(COMPLETED,CANCELLED)")
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data) || data.some(order => !order || typeof order.code !== "string" || !order.code.trim() || !validExpeditionsEmbedding(order.expeditions)) ||
        new Set(data.map(order => order.code)).size !== data.length) {
      console.error("Nueva expedición: error al cargar partidas", error);
      return { data: [], ordersAvailability: "unavailable" as const };
    }
    return { data, ordersAvailability: "available" as const };
  } catch (error) {
    console.error("Nueva expedición: error al cargar partidas", error);
    return { data: [], ordersAvailability: "unavailable" as const };
  }
}

function adrLabel(value: unknown) {
  if (!value || typeof value !== "object") return "Sin declarar";
  const adr = value as Record<string, unknown>;
  if (adr.declared === false) return "No ADR";
  if (adr.declared === true || String(adr.declared ?? "").toUpperCase() === "S") {
    return ["ADR", String(adr.regime ?? "").trim(), String(adr.unNumber ?? "").trim()].filter(Boolean).join(" · ");
  }
  return "Sin declarar";
}

export default async function NewExpeditionPage() {
  const auth = await getAuthenticatedOrReviewContext();
  if (!auth) redirect("/login");

  const { data, ordersAvailability } = await readAvailableOrders(auth);

  const orders: AvailableOrder[] = (data ?? [])
    .filter((order: any) => order.expeditions === null || (Array.isArray(order.expeditions) && !(order.expeditions?.length)))
    .map((order: any) => ({
      code: order.code,
      customerCode: order.customer?.code ?? "—",
      customer: order.customer?.trade_name ?? order.customer?.legal_name ?? "—",
      route: `${order.pickup?.city ?? order.pickup?.code ?? "—"} → ${order.delivery?.city ?? order.delivery?.code ?? "—"}`,
      service: order.service?.name ?? "—",
      goods: [
        order.packages != null ? `${order.packages} bultos` : null,
        order.gross_weight != null ? `${Number(order.gross_weight).toLocaleString("es-ES")} kg` : null,
        order.volume != null ? `${Number(order.volume).toLocaleString("es-ES")} m³` : null,
      ].filter(Boolean).join(" · ") || "—",
      adr: adrLabel(order.adr),
      requestedPickup: projectRequestedPickupDate(order.requested_pickup_start),
    }));

  return <NewExpeditionView orders={orders} readOnly={Boolean(auth.isReview)} ordersAvailability={ordersAvailability} />;
}
