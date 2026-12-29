import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { acceptsCustomerWarningSnapshot, customerWarningSnapshot } from "../lib/customer-warning-snapshot.ts";

const warning = (id: string, reason: string, behavior = "WARNING", blocked_at = "2026-12-01T10:00:00Z") =>
  ({ id, blocked_at, block_type: "BILLING", behavior, reason });
const a = warning("a", "Inicial"), b = warning("b", "Otro");
const snapshot = customerWarningSnapshot("tenant", "customer", "ACTIVE", [a, b]);
const digest = (rows: typeof a[], status = "ACTIVE", tenant = "tenant", customer = "customer") =>
  customerWarningSnapshot(tenant, customer, status, rows);

test("warning acknowledgement is order-independent but sensitive to changed identity, reason, behavior and multiplicity", () => {
  assert.match(snapshot, /^[a-f0-9]{64}$/);
  assert.equal(digest([b, a]), snapshot);
  for (const changed of [[a], [a, b, a], [a, b, warning("c", "Nuevo")], [warning("new-a", a.reason), b],
    [{ ...a, reason: "Modificado" }, b], [{ ...a, behavior: "HARD" }, b],
    [{ ...a, blocked_at: "2026-12-02T10:00:00Z" }, b], [{ ...a, block_type: "RISK" }, b]]) {
    assert.notEqual(digest(changed), snapshot);
  }
  assert.notEqual(digest([a,b], "BLOCKED"), snapshot);
  assert.notEqual(digest([a,b], "ACTIVE", "other"), snapshot);
  assert.notEqual(digest([a,b], "ACTIVE", "tenant", "other"), snapshot);
});

test("warning acknowledgement needs an explicit boolean and the current snapshot", () => {
  assert.equal(acceptsCustomerWarningSnapshot(true, snapshot, snapshot), true);
  for (const [ack, supplied] of [[true, undefined], [true, {}], [true, "x".repeat(64)], [false, snapshot], ["true", snapshot], [true, digest([a])]]) {
    assert.equal(acceptsCustomerWarningSnapshot(ack, supplied, snapshot), false);
  }
});

test("order guard rechecks actual warning set before subsequent validation; HARD takes precedence", () => {
  const route = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");
  const start = route.indexOf("  const customerWarnings = ["), end = route.indexOf("  async function resolveAddress");
  assert.ok(start >= 0 && end > start);
  const evaluate = new Function("tenantId", "customerId", "customer", "activeBlocks", "body", "NextResponse", "customerWarningSnapshot", "acceptsCustomerWarningSnapshot",
    route.slice(start, end) + "\nreturn { status: 200 };");
  const call = (blocks: typeof a[], body: Record<string, unknown> = {}, status = "ACTIVE") =>
    evaluate("tenant", "customer", { status }, blocks, body, { json: (body: unknown, options: { status: number }) => ({ body, status: options.status }) },
      customerWarningSnapshot, acceptsCustomerWarningSnapshot);
  const first = call([a, b]);
  assert.equal(first.status, 409);
  assert.equal(first.body.customerWarningSnapshot, snapshot);
  assert.deepEqual(first.body.customerWarnings, [a,b].map(({ block_type, behavior, reason }) => ({ block_type, behavior, reason })));
  const ack = { acknowledgedCustomerWarnings: true, customerWarningSnapshot: snapshot };
  assert.equal(call([b,a], ack).status, 200);
  assert.equal(call([a], ack).status, 409);
  assert.equal(call([a, b, warning("c", "Nuevo")], ack).status, 409);
  assert.equal(call([{ ...a, reason: "Cambio" }, b], ack).status, 409);
  assert.equal(call([a, { ...b, behavior: "HARD" }], ack).status, 423);
  assert.equal(call([a,b], { acknowledgedCustomerWarnings: true }).status, 409);
  assert.equal(call([], ack).status, 200);
  assert.equal(call([], ack, "BLOCKED").status, 409);
});

test("Partida only retries once with a validated snapshot and preserves the form on stale confirmation", () => {
  const form = readFileSync(new URL("../app/dashboard/nuevo/partida/PartidaForm.tsx", import.meta.url), "utf8");
  const start = form.search(/if \(response\.status === 409 && result(?:\?\.|\.)confirmationRequired/);
  const end = form.indexOf("      if (!response.ok)", start);
  assert.ok(start >= 0 && end > start, "warning retry block must exist before the error guard");
  const retry = form.slice(start, end);
  assert.match(retry, /window\.confirm/);
  assert.match(retry, /body\.customerWarningSnapshot = result\.customerWarningSnapshot/);
  assert.match(retry, /Las advertencias del cliente han cambiado/);
  assert.equal((retry.match(/fetch\("\/api\/orders"/g) ?? []).length, 1);
  assert.doesNotMatch(retry, /resetForm|router\.push/);
});
