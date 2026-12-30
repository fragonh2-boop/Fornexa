/** Orders POST represents the civil pickup date at midnight UTC. Never use the browser's local day.
 * A non-midnight stored timestamp is only displayed by its UTC day; unchanged edits must omit it.
 * Null is a known absence; a missing or unrecognised value is not an editable empty date. */
export function projectRequestedPickupDate(value: unknown): { requestedDate: string; requestedDateUnavailable: boolean } {
  if (value === null) return { requestedDate: "", requestedDateUnavailable: false };
  const unavailable = { requestedDate: "", requestedDateUnavailable: true };
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return unavailable;
  const day = value.slice(0, 10);
  const dayMs = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(dayMs) || new Date(dayMs).toISOString().slice(0, 10) !== day) return unavailable;
  const timestampMs = Date.parse(value);
  if (!Number.isFinite(timestampMs)) return unavailable;
  const requestedDate = new Date(timestampMs).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
    ? { requestedDate, requestedDateUnavailable: false }
    : unavailable;
}
