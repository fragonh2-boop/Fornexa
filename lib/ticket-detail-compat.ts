type TicketReadError = { code: string; message: string };
type TicketReadResult<T> = { data: T | null; error: TicketReadError | null };

// Vercel can serve the new page while the Supabase migration is still pending.
export async function readTicketDetailCompat<Current, Legacy extends object>(
  readCurrent: () => PromiseLike<TicketReadResult<Current>>,
  readLegacy: () => PromiseLike<TicketReadResult<Legacy>>,
): Promise<TicketReadResult<Current | (Legacy & { resolved_at: null })>> {
  const result = await readCurrent();
  if (result.error?.code !== "42703" ||
      !/^column (?:"?user_tickets"?\.)?"?resolved_at"? does not exist$/i.test(result.error.message)) {
    return result;
  }

  const legacy = await readLegacy();
  return { error: legacy.error, data: legacy.data ? { ...legacy.data, resolved_at: null } : null };
}
