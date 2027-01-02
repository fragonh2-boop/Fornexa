"use client";
import { useCallback, useEffect, useState } from "react";
import { EMPTY_WMS_DATA, wmsRpcFailure, type WmsAction, type WmsOverviewData } from "./wms";

export interface WmsClientData extends WmsOverviewData {
  e2Enabled?: boolean;
  canEdit: boolean;
  canConfigure: boolean;
}

export function useWmsData() {
  const [data, setData] = useState<WmsClientData>({
    ...EMPTY_WMS_DATA,
    canEdit: false,
    canConfigure: false,
  });
  const [loading, setLoading] = useState(true);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshRevision(previous => previous + 1);
    setLoading(true);
    try {
      const res = await fetch("/api/wms", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "No se pudieron cargar los datos de almacenes.");
      } else {
        setData(json);
        setError(null);
      }
    } catch {
      setError("Error de conexión al cargar almacenes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, refreshRevision, error, setError, load };
}

const UNCONFIRMED_WMS_RESULT = "No se ha podido confirmar el resultado de la operación. Actualiza y comprueba el estado real antes de volver a intentarlo.";

function isWmsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isExplicitWmsRejection(status: number, body: Record<string, unknown>): boolean {
  if (typeof body.error !== "string" || !body.error.trim() || "result" in body) return false;
  const code = body.code;
  if (code === undefined) {
    return status === 400 && ["Solicitud de almacén no válida.", "JSON no válido."].includes(body.error);
  }
  if (typeof code !== "string") return false;
  if (code === "WMS_FORBIDDEN" && [400, 401, 403].includes(status)) return true;
  if (code === "WMS_INVALID_RECEIPT_QUANTITY" && status === 422) return true;
  const known = wmsRpcFailure({ message: code });
  return known.code === code && known.status === status && status < 500;
}

export async function wmsMutation(
  action: WmsAction,
  payload: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<{ ok: boolean; data?: any; error?: string; code?: string }> {
  const key =
    idempotencyKey ??
    `WMS-${action}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const res = await fetch("/api/wms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        payload,
        idempotency_key: key,
      }),
    });
    const json: unknown = await res.json();
    if (!isWmsRecord(json)) return { ok: false, error: UNCONFIRMED_WMS_RESULT };
    if (!res.ok) {
      if (isExplicitWmsRejection(res.status, json)) {
        return {
          ok: false,
          error: `El servidor ha rechazado la operación: ${json.error} Comprueba el estado antes de volver a intentarlo.`,
          code: typeof json.code === "string" ? json.code : undefined,
        };
      }
      return { ok: false, error: UNCONFIRMED_WMS_RESULT };
    }
    const result = json.result;
    if (res.status !== 200 || "error" in json || !isWmsRecord(result) || result.ok !== true || "error" in result) {
      return { ok: false, error: UNCONFIRMED_WMS_RESULT };
    }
    // The existing evaluator response has proposals/count instead of action.
    const actionConfirmed = action === "EVALUATE_REPLENISHMENT"
      ? !("action" in result) && Array.isArray(result.proposals) && result.count === result.proposals.length
      : result.action === action;
    return actionConfirmed ? { ok: true, data: result } : { ok: false, error: UNCONFIRMED_WMS_RESULT };
  } catch {
    return { ok: false, error: UNCONFIRMED_WMS_RESULT };
  }
}
