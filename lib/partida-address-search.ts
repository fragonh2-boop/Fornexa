// UI-only filtering of the addresses already assigned to the selected customer/use.
type SearchableAddress = { id: string; code: string; name: string; address: string; postalCode: string; city: string; countryCode: string };

function normalizeAddressSearch(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

export function filterPartidaAddressOptions<T extends SearchableAddress>(assigned: readonly T[], query: string, selectedId: string) {
  const tokens = normalizeAddressSearch(query).split(/\s+/).filter(Boolean);
  const matches = !tokens.length ? [...assigned] : assigned.filter(address => {
    const text = normalizeAddressSearch([address.code, address.name, address.address, address.postalCode, address.city, address.countryCode].join(" "));
    return tokens.every(token => text.includes(token));
  });
  const retainedSelection = !!selectedId && assigned.some(address => address.id === selectedId) && !matches.some(address => address.id === selectedId);
  // Keep the currently selected master option visible without choosing or changing it.
  // Never synthesize an option that was not assigned for this customer/use.
  const matched = new Set(matches);
  const options = retainedSelection ? assigned.filter(address => address.id === selectedId || matched.has(address)) : matches;
  return { options, matchingCount: matches.length, retainedSelection };
}
