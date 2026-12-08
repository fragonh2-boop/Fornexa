import assert from "node:assert/strict";
import test from "node:test";
import { readTicketDetailCompat } from "../lib/ticket-detail-compat.ts";

const missing = { code: "42703", message: "column user_tickets.resolved_at does not exist" };
const failIfRead = async () => { throw new Error("unexpected legacy query"); };

test("current schema returns the timestamp without a second query", async () => {
  const current = { data: { id: "ticket-a", resolved_at: "2026-12-07T18:00:00Z" }, error: null };
  assert.deepEqual(await readTicketDetailCompat(async () => current, failIfRead), current);
});

test("old schema retries without the unavailable column and omits the timestamp", async () => {
  const legacy = { data: { id: "ticket-a" }, error: null };
  let reads = 0;
  assert.deepEqual(await readTicketDetailCompat(async () => ({ data: null, error: missing }), async () => {
    reads++;
    return legacy;
  }), { data: { id: "ticket-a", resolved_at: null }, error: null });
  assert.equal(reads, 1);
});

test("missing records and filtered records stay absent on either schema", async () => {
  const absent = { data: null, error: null };
  assert.deepEqual(await readTicketDetailCompat(async () => absent, failIfRead), absent);
  assert.deepEqual(await readTicketDetailCompat(async () => ({ data: null, error: missing }), async () => absent), absent);
});

test("does not swallow unrelated SQL and authorization failures or legacy read failures", async () => {
  for (const error of [
    { code: "42703", message: "column user_tickets.reporter_id does not exist" },
    { code: "42703", message: "column user_ticket_activity.resolved_at does not exist" },
    { code: "42501", message: missing.message },
  ]) {
    const result = { data: null, error };
    assert.deepEqual(await readTicketDetailCompat(async () => result, failIfRead), result);
    assert.deepEqual(await readTicketDetailCompat(async () => ({ data: null, error: missing }), async () => result), result);
  }
});
