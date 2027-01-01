export type DashboardBasePath = "/dashboard" | "/demo";

// The same hierarchy is rendered in the authenticated app and the isolated demo.
export const dashboardNavigation = [
  ["Control Tower", ""],
  ["Órdenes", "/partidas"],
  ["Expediciones", "/expediciones"],
  ["Viajes", "/viajes"],
  ["Aduanas", "/aduanas"],
  ["Ofertas y tarifas", "/ofertas-tarifas"],
  ["Clientes", "/clientes"],
  ["Artículos", "/articulos"],
  ["Colaboradores", "/colaboradores"],
  ["Almacenes", "/almacenes"],
  ["Muelles", "/muelles"],
  ["Tracking", "/tracking"],
  ["Trazabilidad", "/trazabilidad"],
  ["Documentos", "/epod-cmr"],
  ["Configuración", "/integraciones"],
  ["Informes", "/informes"],
] as const;

const recordModules: Record<string, string> = {
  partidas: "/partidas",
  expediciones: "/expediciones",
  viajes: "/viajes",
  "ofertas-tarifas": "/ofertas-tarifas",
  clientes: "/clientes",
  colaboradores: "/colaboradores",
  almacenes: "/almacenes",
};

const createRoutes: Record<string, string> = {
  "/partidas": "/nuevo/partida",
  "/expediciones": "/nuevo/expedicion",
  "/viajes": "/nuevo/viaje",
  "/ofertas-tarifas": "/registros/ofertas-tarifas/nuevo",
  "/clientes": "/registros/clientes/nuevo",
  "/colaboradores": "/registros/colaboradores/nuevo",
  "/almacenes": "/registros/almacenes/nuevo",
  "/epod-cmr": "/epod-cmr/nuevo",
};

export function dashboardHref(basePath: DashboardBasePath, suffix = "") {
  return `${basePath}${suffix}`;
}

function relativePath(pathname: string, basePath: DashboardBasePath) {
  return pathname === basePath || pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : "";
}

export function activeDashboardHref(pathname: string, basePath: DashboardBasePath) {
  const path = relativePath(pathname, basePath);
  if (basePath === "/dashboard" && (path === "/tickets" || path.startsWith("/tickets/"))) return dashboardHref(basePath, "/tickets");
  const recordModule = path.match(/^\/registros\/([^/]+)/)?.[1];
  if (recordModule && recordModules[recordModule]) return dashboardHref(basePath, recordModules[recordModule]);
  const newModule = path.match(/^\/nuevo\/([^/]+)/)?.[1];
  if (newModule === "partida") return dashboardHref(basePath, "/partidas");
  if (newModule === "expedicion") return dashboardHref(basePath, "/expediciones");
  if (newModule === "viaje") return dashboardHref(basePath, "/viajes");
  const suffix = dashboardNavigation.slice(1).find(([, route]) => path === route || path.startsWith(`${route}/`))?.[1] ?? "";
  return dashboardHref(basePath, suffix);
}

export function createDashboardHref(pathname: string, currentHref: string, basePath: DashboardBasePath) {
  const path = relativePath(pathname, basePath);
  if (path.startsWith("/nuevo/") || path.endsWith("/nuevo")) return null;
  const suffix = createRoutes[relativePath(currentHref, basePath)];
  return suffix ? dashboardHref(basePath, suffix) : null;
}

export function isPlusShortcut(event: Pick<KeyboardEvent, "code" | "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">) {
  if (event.code === "NumpadAdd") return !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  if (event.key === "+") return !event.altKey && !event.ctrlKey && !event.metaKey;
  return false;
}

function normalizeModuleQuery(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function dashboardModuleMatches(query: string, basePath: DashboardBasePath, showTickets: boolean) {
  if (basePath !== "/dashboard" && basePath !== "/demo") return [];
  const tokens = normalizeModuleQuery(query).split(/\s+/).filter(Boolean);
  const items = showTickets && basePath === "/dashboard" ? [...dashboardNavigation, ["Soporte", "/tickets"]] : dashboardNavigation;
  return items.filter(([label, suffix]) => tokens.every(token =>
    normalizeModuleQuery(label + " " + suffix.replace(/[-/]/g, " ")).includes(token)
  )).map(([label, suffix]) => ({ label, href: dashboardHref(basePath, suffix) }));
}

export function isPaletteShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "isComposing" | "defaultPrevented">) {
  return !event.defaultPrevented && !event.repeat && !event.isComposing && !event.altKey && !event.shiftKey &&
    event.ctrlKey !== event.metaKey && event.key.toLowerCase() === "k";
}
