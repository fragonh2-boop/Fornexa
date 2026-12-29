type StorageProbeResult = {
  error: unknown;
  count: number | null;
  status: number;
};

// This is a Data API readiness probe, not proof of missing physical tables.
// The pinned SDK can normalize a bodyless HEAD 404 to 204/null error.
export function storageProbeFailure({ error, count, status }: StorageProbeResult) {
  if (error === null && status >= 200 && status < 300) {
    // The SDK exposes a parsed count, not the original Content-Range header.
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      return "COUNT_UNVERIFIED";
    }
    return status === 200 || status === 206 ? null : "UNEXPECTED_SUCCESS_STATUS";
  }

  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "42P01") return "RELATION_UNAVAILABLE";
  if (code === "PGRST205") return "TABLE_NOT_IN_SCHEMA_CACHE";
  if (code === "PGRST106") return "SCHEMA_NOT_EXPOSED";
  if (code === "42501" || status === 401 || status === 403) return "ACCESS_DENIED";
  if (code === "57014") return "QUERY_CANCELLED";
  if (status === 0) return "TRANSPORT_OR_CLIENT_FAILURE";
  if (status === 404) return "NOT_FOUND_OR_UNAVAILABLE";
  return "PROBE_FAILED";
}
