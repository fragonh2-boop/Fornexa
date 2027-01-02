"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { EMPTY_DOCK_DATA, type DockData } from "./docks";
function hasDockDataShape(value: unknown): value is DockData {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  const arrays = ["warehouses", "zones", "docks", "rules", "appointments", "events", "audits", "policies", "profiles", "stops", "trips", "carriers", "vehicles", "drivers", "orders", "expeditions"];
  if (!arrays.every((key) => {
    const rows = data[key];
    return Array.isArray(rows) && rows.every((row) => row !== null && typeof row === "object" && !Array.isArray(row));
  })) return false;
  if (data.actorNames === null || typeof data.actorNames !== "object" || Array.isArray(data.actorNames)) return false;
  return Object.values(data.actorNames).every((name) => typeof name === "string") &&
    typeof data.canEdit === "boolean" && typeof data.canConfigure === "boolean" && typeof data.truncated === "boolean";
}
export function useDockData(from: string, until: string, enabled = true) {
  const [data, setData] = useState<DockData>(EMPTY_DOCK_DATA),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(enabled),
    [successfulRange, setSuccessfulRange] = useState<{ from: string; until: string } | null>(null),
    [queryFailed, setQueryFailed] = useState(false);
  const requestId = useRef(0);
  const load = useCallback(async () => {
    if (!enabled) return;
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError("");
    setQueryFailed(false);
    try {
      const res = await fetch(
        `/api/docks?from=${encodeURIComponent(from)}&until=${encodeURIComponent(until)}`,
        { cache: "no-store" },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "No se pudo cargar Muelles.");
      if (!hasDockDataShape(body)) throw new Error("Respuesta de Muelles no válida.");
      if (currentRequest === requestId.current) {
        setData(body);
        setSuccessfulRange({ from, until });
      }
    } catch (e) {
      if (currentRequest === requestId.current) {
        setError(e instanceof Error ? e.message : "No se pudo cargar Muelles.");
        setQueryFailed(true);
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [from, until, enabled]);
  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);
  const queryReady = enabled && !loading && !queryFailed && successfulRange?.from === from && successfulRange?.until === until;
  return { data, error, loading, load, setError, queryReady };
}
export async function dockMutation(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "No se pudo guardar.");
  return result;
}
