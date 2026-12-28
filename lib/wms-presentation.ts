import type { WmsDockAppointmentSummary } from "./wms.ts";
import { initialWmsStockTab } from "./wms-stock-grid.ts";

// Display-only helpers. Do not influence appointment selection or write payloads.
const directionLabels: Readonly<Record<string, string>> = {
  INBOUND: "Entrada", OUTBOUND: "Salida", INTERNAL: "Interna", RETURN: "Devolución", TRANSFER: "Traslado",
};
const statusLabels: Readonly<Record<string, string>> = {
  DRAFT: "Borrador", CONFIRMED: "Confirmada", CHECKED_IN: "Registrada", AT_DOCK: "En muelle",
  OPERATION_ENDED: "Operación finalizada", COMPLETED: "Completada", CANCELLED: "Cancelada", NO_SHOW: "No presentada",
};
const appointmentTime = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid", dateStyle: "short", timeStyle: "short",
});
const instant = (value: string) => {
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
};
function formatted(value: string) {
  const ms = instant(value);
  return Number.isFinite(ms) ? appointmentTime.format(ms) : "Fecha no verificada";
}
export function chronologicalAppointments<T extends Pick<WmsDockAppointmentSummary, "planned_start" | "id">>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const x = instant(a.planned_start), y = instant(b.planned_start);
    return x === y ? a.id.localeCompare(b.id) : x < y ? -1 : 1;
  });
}
export function appointmentPresentation(row: Pick<WmsDockAppointmentSummary, "direction" | "status" | "planned_start" | "planned_end">) {
  return {
    direction: Object.hasOwn(directionLabels, row.direction) ? directionLabels[row.direction] : row.direction,
    status: Object.hasOwn(statusLabels, row.status) ? statusLabels[row.status] : row.status,
    start: formatted(row.planned_start), end: formatted(row.planned_end),
  };
}

// These are only presentation destinations. Replenishment cannot be opened
// through a query value; it retains its existing server-provided E2 gate.
export type WmsPresentationTab = "Mapa y Ubicaciones" | "Stock" | "Recepción y Playa" | "Ubicación Dirigida" | "Picking y Tareas" | "Carga y Expedición";
export function initialWmsWorkspaceTab(tab: string | string[] | undefined): WmsPresentationTab {
  switch (tab) {
    case "recepcion": return "Recepción y Playa";
    case "ubicacion": return "Ubicación Dirigida";
    case "picking": return "Picking y Tareas";
    case "carga": return "Carga y Expedición";
    default: return initialWmsStockTab(tab);
  }
}
