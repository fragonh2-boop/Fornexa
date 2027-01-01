import { type GridRow } from "../../components/DataGrid";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getAuthenticatedOrReviewContext } from "@/lib/auth-context";
import CmrListView from "./CmrListView";
import type { CmrListAvailability } from "./CmrListView";

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("es-ES").format(date);
}

async function getDocuments(): Promise<{ rows: GridRow[]; availability: CmrListAvailability }> {
  try {
    const auth = await getAuthenticatedOrReviewContext();
    if (!auth) return { rows: [], availability: "context-unconfirmed" };

    const supabase = createSupabaseAdmin();
    const { data, error } = await supabase
      .from("cmr_documents")
      .select(`
      id,
      cmr_number,
      status,
      pickup_location,
      delivery_location,
      carrier_reservations,
      issued_at,
      trip_id,
      cmr_expeditions (
        sequence,
        expedition:expeditions!cmr_expeditions_expedition_id_fkey ( code )
      ),
      cmr_signatures ( role )
    `)
      .eq("tenant_id", auth.tenantId)
      .eq("cmr_expeditions.expedition.tenant_id", auth.tenantId)
      .order("issued_at", { ascending: false });

    if (error || !Array.isArray(data)) {
      console.error("CMR: error al leer Supabase", error);
      return { rows: [], availability: "unavailable" };
    }

    const rows = data.map((document: any) => {
      const expeditions = [...(document.cmr_expeditions ?? [])].sort((a: any, b: any) => (a.sequence ?? 0) - (b.sequence ?? 0));
      const expeditionCodes = expeditions.map((item: any) => item.expedition?.code).filter(Boolean);
      const signatures = document.cmr_signatures ?? [];
      const reservations = String(document.carrier_reservations || "").trim();
      return {
        cmr: document.cmr_number as string,
        expedicion: expeditionCodes.length ? expeditionCodes.join(", ") : "—",
        viaje: document.trip_id || "—",
        ruta: `${document.pickup_location || "—"} → ${document.delivery_location || "—"}`,
        fecha: formatDate(document.issued_at),
        firmas: `${signatures.length}/3`,
        reservas: reservations ? reservations : "Sin reservas",
        estado: document.status || "—",
      } satisfies GridRow;
    });
    return { rows, availability: "available" };
  } catch (error) {
    console.error("CMR: no se pudo cargar el listado", error);
    return { rows: [], availability: "unavailable" };
  }
}

export default async function CmrPage() {
  const { rows, availability } = await getDocuments();
  return <CmrListView rows={rows} availability={availability} />;
}
