import { getAuthenticatedContext } from "./auth-context";
import { createSupabaseAdmin } from "./supabase-admin";
import { calendarParts, shiftDate, zonedInstant } from "./operational-calendar";

const DISPLAY_LIMIT = 50;
const TIMEZONE = "Europe/Madrid";
type DockPriorityLabel = "Baja" | "Normal" | "Alta" | "Urgente" | "No disponible";
type Row = { id: string; reference: string; detail: string; href: string; appointmentPriority?: DockPriorityLabel };
type Source = { state: "ok" | "partial" | "unavailable"; rows: Row[] };
export type ControlTowerIncidents = { transport: Source; docks: Source; dockDate: string | null };
const unavailable = (): Source => ({ state: "unavailable", rows: [] });
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function safeCode(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= 120 && value !== "." && value !== ".." &&
    !/[\/\\\x00-\x1f\x7f]/.test(value);
}

async function transportIncidents(tenant: string): Promise<Source> {
  try {
    const db = createSupabaseAdmin();
    const stops = await db.from("trip_stops").select("id,tenant_id,trip_id,sequence,status")
      .eq("tenant_id", tenant).eq("status", "INCIDENT").order("id").limit(DISPLAY_LIMIT + 1);
    if (stops.error || !Array.isArray(stops.data)) return unavailable();
    const rows: Row[] = [];
    let partial = stops.data.length > DISPLAY_LIMIT;
    const sampled = stops.data.slice(0, DISPLAY_LIMIT);
    const valid = sampled.filter(row => row.tenant_id === tenant && row.status === "INCIDENT" &&
      uuid(row.id) && uuid(row.trip_id) && Number.isInteger(row.sequence) && row.sequence >= 0);
    partial ||= valid.length !== sampled.length;
    const tripIds = [...new Set(valid.map(row => row.trip_id))];
    if (!tripIds.length) return { state: partial ? "partial" : "ok", rows };
    // Parent tenant checked explicitly; a stop FK alone is insufficient.
    const trips = await db.from("trips").select("id,tenant_id,code")
      .eq("tenant_id", tenant).in("id", tripIds).limit(DISPLAY_LIMIT + 1);
    if (trips.error || !Array.isArray(trips.data)) return unavailable();
    const seen = new Set<string>();
    for (const stop of valid) {
      const parents = trips.data.filter(trip => trip.id === stop.trip_id);
      if (parents.length !== 1 || parents[0].tenant_id !== tenant ||
          !safeCode(parents[0].code) || seen.has(stop.id)) {
        partial = true;
        continue;
      }
      seen.add(stop.id);
      rows.push({ id: stop.id, reference: parents[0].code, detail: "Parada " + stop.sequence,
        href: "/dashboard/viajes/" + encodeURIComponent(parents[0].code) });
    }
    return { state: partial ? "partial" : "ok", rows };
  } catch {
    return unavailable();
  }
}

// Appointment priority is a recorded booking property, not incident severity or SLA.
function dockPriorityLabel(value: unknown): DockPriorityLabel {
  switch (value) {
    case "LOW": return "Baja";
    case "NORMAL": return "Normal";
    case "HIGH": return "Alta";
    case "URGENT": return "Urgente";
    default: return "No disponible";
  }
}

async function dockIncidents(tenant: string, from: string, until: string): Promise<Source> {
  try {
    const db = createSupabaseAdmin();
    const result = await db.from("dock_appointments").select("id,tenant_id,code,status,planned_start,planned_end,priority")
      .eq("tenant_id", tenant).eq("status", "NO_SHOW").lt("planned_start", until)
      .gt("planned_end", from).order("planned_start").order("id").limit(DISPLAY_LIMIT + 1);
    if (result.error || !Array.isArray(result.data)) return unavailable();
    let partial = result.data.length > DISPLAY_LIMIT;
    const rows: Row[] = [];
    const seen = new Set<string>();
    for (const row of result.data.slice(0, DISPLAY_LIMIT)) {
      const start = Date.parse(row.planned_start), end = Date.parse(row.planned_end);
      if (row.tenant_id !== tenant || row.status !== "NO_SHOW" || !uuid(row.id) || !safeCode(row.code) ||
          !Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
          start >= Date.parse(until) || end <= Date.parse(from) || seen.has(row.id)) {
        partial = true;
        continue;
      }
      seen.add(row.id);
      const local = calendarParts(new Date(start), TIMEZONE);
      rows.push({ id: row.id, reference: row.code, detail: local.date + " " + local.time, href: "/dashboard/muelles", appointmentPriority: dockPriorityLabel(row.priority) });
    }
    return { state: partial ? "partial" : "ok", rows };
  } catch {
    return unavailable();
  }
}

// Normal authenticated access only; no extra queries in review or demo mode.
export async function loadControlTowerIncidents(now = new Date()): Promise<ControlTowerIncidents | null> {
  const auth = await getAuthenticatedContext();
  if (!auth || auth.isReview) return null;
  try {
    const dockDate = calendarParts(now, TIMEZONE).date;
    const from = zonedInstant(dockDate, "00:00", TIMEZONE);
    const until = zonedInstant(shiftDate(dockDate, 1), "00:00", TIMEZONE);
    const [transport, docks] = await Promise.all([
      transportIncidents(auth.tenantId), dockIncidents(auth.tenantId, from, until),
    ]);
    return { transport, docks, dockDate };
  } catch {
    return { transport: await transportIncidents(auth.tenantId), docks: unavailable(), dockDate: null };
  }
}
