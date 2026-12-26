export const DECA_PUBLIC_POST_COMPLETION_DAYS = 7;
export const DECA_PUBLIC_POST_COMPLETION_MS =
  DECA_PUBLIC_POST_COMPLETION_DAYS * 24 * 60 * 60 * 1000;

export type DeCAPublicAccessWindow = {
  valid_from: string;
  service_completed_at: string | null;
  public_until: string | null;
  deactivated_at: string | null;
};

// Request timestamps must carry an explicit timezone. Date.parse alone
// accepts locale-dependent strings and normalizes impossible calendar dates.
export function parseRegulatoryInstant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match || match[0] !== value || match[1].startsWith("0000-")) return null;
  const calendar = Date.parse(`${match[1]}T00:00:00.000Z`);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0, 10) !== match[1]) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const normalized = new Date(ms).toISOString();
  // Keep the UTC representation in the same four-digit, nonzero year domain.
  return /^\d{4}-/.test(normalized) && !normalized.startsWith("0000-") ? normalized : null;
}

export function decaMinimumPublicUntilMs(serviceCompletedAt: string) {
  const completedAt = Date.parse(serviceCompletedAt);
  if (!Number.isFinite(completedAt)) return null;
  return completedAt + DECA_PUBLIC_POST_COMPLETION_MS;
}

export function decaPublicAccessWindowIsUsable(row: DeCAPublicAccessWindow, now = Date.now()) {
  if (row.deactivated_at || !row.public_until) return false;

  const validFrom = Date.parse(row.valid_from);
  const publicUntil = Date.parse(row.public_until);
  if (!Number.isFinite(validFrom) || !Number.isFinite(publicUntil)) return false;
  if (validFrom > now || publicUntil < now) return false;

  if (row.service_completed_at) {
    const minimumPublicUntil = decaMinimumPublicUntilMs(row.service_completed_at);
    if (minimumPublicUntil == null || publicUntil < minimumPublicUntil) return false;
  }

  return true;
}
