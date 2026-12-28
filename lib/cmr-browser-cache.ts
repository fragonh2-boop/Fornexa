/** The local copy is optional; the server still decides whether access is authorized. */
export function resolveCmrBrowserAccessKey(cmr: string, sharedKey: string, read: () => string | null): string {
  if (sharedKey) return sharedKey;
  try {
    const records: unknown = JSON.parse(read() || "[]");
    if (!Array.isArray(records)) return "";
    const document = records.find((item: unknown) => {
      if (!item || typeof item !== "object") return false;
      const record = item as Record<string, unknown>;
      return record.id === cmr || record.cmrNumber === cmr;
    }) as Record<string, unknown> | undefined;
    return typeof document?.cmrKey === "string" ? document.cmrKey : "";
  } catch {
    return "";
  }
}

/** A browser cache failure must not turn a successful server issuance into an error. */
export function tryCacheIssuedCmr(
  read: () => string | null,
  write: (value: string) => void,
  issued: Record<string, unknown>,
): boolean {
  try {
    const current: unknown = JSON.parse(read() || "[]");
    // Do not overwrite an unexpected/corrupted cache shape with a new array.
    if (!Array.isArray(current)) return false;
    write(JSON.stringify([issued, ...current]));
    return true;
  } catch {
    return false;
  }
}
