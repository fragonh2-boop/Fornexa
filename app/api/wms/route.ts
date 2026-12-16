import { isWmsE2Enabled, isWmsE2Action } from "../../../lib/wms-e2-rollout.ts";
import { NextResponse } from "next/server.js";
import { getAuthenticatedContext } from "../../../lib/auth-context.ts";
import { createSupabaseAdmin } from "../../../lib/supabase-admin.ts";
import { loadWmsData } from "../../../lib/wms-loader.ts";
import { isPositiveWmsReceiptQuantity, WMS_RECEIPT_QUANTITY_RULE, validateWmsActionPayloadSecurity, wmsRpcFailure, type WmsAction } from "../../../lib/wms.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EDIT_ROLES = new Set(["OWNER", "ADMIN", "PLANNER", "OPERATOR"]);
const CONFIG_ROLES = new Set(["OWNER", "ADMIN", "PLANNER"]);

function response(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const auth = await getAuthenticatedContext();
  if (!auth) {
    return response({ error: "No autorizado.", code: "WMS_FORBIDDEN" }, 401);
  }
  try {
    const url = new URL(request.url);
    const warehouseId = url.searchParams.get("warehouse_id") || undefined;
    const data = await loadWmsData(auth.tenantId, warehouseId, { includeE2: isWmsE2Enabled() });
    return response({
      ...data,
      e2Enabled: isWmsE2Enabled(),
      canEdit: EDIT_ROLES.has(auth.role),
      canConfigure: CONFIG_ROLES.has(auth.role),
    });
  } catch {
    return response(
      { error: "No se pudieron cargar los datos de almacenes." },
      503,
    );
  }
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedContext();
  if (!auth) {
    return response({ error: "No autorizado.", code: "WMS_FORBIDDEN" }, 401);
  }
  if (!EDIT_ROLES.has(auth.role)) {
    return response(
      {
        error: "WMS_FORBIDDEN: No tienes permisos operativos en este almacén.",
        code: "WMS_FORBIDDEN",
      },
      403,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return response({ error: "Solicitud de almacén no válida." }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return response({ error: "JSON no válido." }, 400);
  }

  try {
    const rawAction = String(body.action ?? "");
    const securityViolation = validateWmsActionPayloadSecurity(rawAction, body.payload);
    if (securityViolation) {
      return response(
        {
          error: securityViolation.error,
          code: securityViolation.code,
        },
        securityViolation.status,
      );
    }
    const action = rawAction as WmsAction;
    const isConfigOrPlanning =
      action === "UPSERT_POLICY" ||
      action === "UPSERT_RESOURCE" ||
      action === "EVALUATE_REPLENISHMENT" ||
      action === "APPROVE_PROPOSAL" ||
      action === "REJECT_PROPOSAL" ||
      action === "CANCEL_PROPOSAL";
    if (isConfigOrPlanning && !CONFIG_ROLES.has(auth.role)) {
      return response(
        {
          error: "WMS_FORBIDDEN: Se requiere rol de planificación o administración.",
          code: "WMS_FORBIDDEN",
        },
        403,
      );
    }

    const EXEC_ROLES = new Set(["OWNER", "ADMIN", "OPERATOR"]);
    if (action === "REPLENISH" && "proposal_id" in (body.payload as Record<string, unknown>) && !EXEC_ROLES.has(auth.role)) {
      return response(
        {
          error: "WMS_FORBIDDEN: Se requiere rol de operario o administración.",
          code: "WMS_FORBIDDEN",
        },
        403,
      );
    }

    // Shape and authority fields have already passed the shared validator.
    const payload = body.payload as Record<string, unknown>;

    if (!isWmsE2Enabled() && isWmsE2Action(action, payload)) {
      return response({ error: "La reposición automática todavía no está disponible.", code: "WMS_E2_DISABLED" }, 409);
    }

    if (action === "RECEIVE_CHECK" && "quantity" in payload && !isPositiveWmsReceiptQuantity(payload.quantity)) {
      return response({ error: WMS_RECEIPT_QUANTITY_RULE, code: "WMS_INVALID_RECEIPT_QUANTITY" }, 422);
    }

    const idempotencyKey =
      typeof body.idempotency_key === "string" && body.idempotency_key.trim().length > 0
        ? body.idempotency_key.trim()
        : null;

    const db = createSupabaseAdmin();
    const result = await db.rpc("fornexa_wms_action", {
      p_tenant: auth.tenantId,
      p_actor: auth.userId,
      p_action: action,
      p_payload: payload,
      p_idempotency_key: idempotencyKey,
    });

    if (result.error) {
      const failure = wmsRpcFailure(result.error);
      return response(
        { error: failure.error, code: failure.code },
        failure.status,
      );
    }

    if (result.data && typeof result.data === "object" && (result.data as any).ok === false) {
      const errCode = (result.data as any).error ?? "WMS_REPLENISHMENT_FAILED";
      const failure = wmsRpcFailure({ message: errCode, code: errCode });
      return response(
        { error: failure.error, code: failure.code, details: result.data },
        failure.status >= 400 ? failure.status : 409,
      );
    }

    return response({ result: result.data });
  } catch {
    return response(
      { error: "No se pudo completar la operación de almacén.", code: "WMS_UNEXPECTED_ERROR" },
      503,
    );
  }
}
