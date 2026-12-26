import { NextResponse } from "next/server.js";
import { getAuthenticatedContext } from "../../../../lib/auth-context.ts";
import { loadWmsStock } from "../../../../lib/wms-loader.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const auth = await getAuthenticatedContext();
  if (!auth) return Response.json({ error: "No autorizado.", code: "WMS_FORBIDDEN" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const warehouseId = new URL(request.url).searchParams.get("warehouse_id");
  if (!warehouseId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(warehouseId)) {
    return response({ error: "Selecciona un almacén válido." }, 400);
  }
  try {
    const stock = await loadWmsStock(auth.tenantId, warehouseId.toLowerCase());
    if (!stock) return response({ error: "Almacén no disponible." }, 404);
    return response(stock);
  } catch {
    return response({ error: "No se pudo cargar el stock del almacén." }, 503);
  }
}
