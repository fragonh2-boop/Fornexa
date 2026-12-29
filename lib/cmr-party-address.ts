type CmrPartyRole = "sender" | "consignee";

/** A party address is not interchangeable with a physical transport location. */
export function readCmrPartyAddress(parties: unknown, role: CmrPartyRole): string {
  if (Array.isArray(parties)) {
    const party = parties.find((item): item is Record<string, unknown> =>
      item !== null && typeof item === "object" && !Array.isArray(item) && item.role === role,
    );
    if (typeof party?.address === "string" && party.address.trim()) {
      return party.address.trim();
    }
  }
  return "Dirección no registrada";
}
