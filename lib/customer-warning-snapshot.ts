import { createHash } from "node:crypto";

type ActiveCustomerWarning = {
  id: string;
  blocked_at: string;
  block_type: string;
  behavior: string;
  reason: string;
};

// This fingerprint checks whether the set shown to the user still matches.
// It is not a permission, authentication token, or proof of human consent.
export function customerWarningSnapshot(
  tenantId: string,
  customerId: string,
  status: string,
  warnings: readonly ActiveCustomerWarning[],
) {
  const tuples = warnings.map(warning => JSON.stringify([
    warning.id, warning.blocked_at, warning.block_type, warning.behavior, warning.reason,
  ])).sort();
  return createHash("sha256")
    .update(JSON.stringify([tenantId, customerId, status, tuples]))
    .digest("hex");
}

export function acceptsCustomerWarningSnapshot(acknowledged: unknown, supplied: unknown, current: string) {
  return acknowledged === true && typeof supplied === "string" && supplied.length === 64 && supplied === current;
}
