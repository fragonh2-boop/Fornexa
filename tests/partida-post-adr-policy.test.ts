import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { evaluateAdrWarnings, shouldBlockForPolicy } from "../lib/adr.ts";
import { acceptsCustomerWarningSnapshot, customerWarningSnapshot } from "../lib/customer-warning-snapshot.ts";
import { normalizeAdHocAddress } from "../lib/ad-hoc-address.ts";

const source = readFileSync(new URL("../app/api/orders/route.ts", import.meta.url), "utf8");
const helperSource = source.slice(source.indexOf("const LEGACY_SERVICE_CODES"), source.indexOf("export async function GET"))
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*"@\/lib\/order-status";/, "const STATUS_LABELS={READY:'Preparada'};");
const postSource = source.slice(source.indexOf("export async function POST"), source.indexOf("export async function PATCH"));
const handlerSource = stripTypeScriptTypes(helperSource + postSource).replace("export async function POST", "async function POST");

type Warning = { id: string; blocked_at: string; block_type: string; behavior: string; reason: string };
type Fixture = {
  profile?: { frequency: string; validation_policy: string } | null;
  profileError?: boolean;
  entries?: Array<Record<string, unknown>>;
  blocks?: Warning[];
};

function fixture(opts: Fixture = {}) {
  const events: Array<{ table: string; operation: string; value?: unknown }> = [];
  function query(table: string) {
    let operation = "select";
    let value: unknown;
    let executed = false;
    let result: { data: unknown; error: { message: string } | null };
    const q = {
      select() { return q; }, eq() { return q; }, is() { return q; }, in() { return q; },
      lte() { return q; }, or() { return q; }, order() { return q; }, limit() { return q; },
      single() { return q; }, maybeSingle() { return q; },
      insert(v: unknown) { operation = "insert"; value = v; return q; },
      update(v: unknown) { operation = "update"; value = v; return q; },
      delete() { operation = "delete"; return q; },
      then(resolve: (result: typeof result) => unknown, reject: (error: unknown) => unknown) {
        if (!executed) {
          executed = true;
          events.push({ table, operation, value });
          const error = table === "party_adr_profiles" && opts.profileError ? { message: "Synthetic profile query fault" } : null;
          const reads: Record<string, unknown> = {
            parties: { id: "customer", code: "C", adr_control: false, status: "ACTIVE" },
            customer_blocks: opts.blocks ?? [],
            tariff_assignments: [],
            party_adr_profiles: opts.profile === undefined ? { frequency: "SOMETIMES", validation_policy: "BLOCKING" } : opts.profile,
            hazmat_entries: opts.entries ?? [],
          };
          const inserts: Record<string, unknown> = {
            orders: { id: "order-uuid", code: "ORDER-1", status: "READY", created_at: "2026-12-29T10:00:00Z", business_id: "business-1", revision_number: 1 },
            order_lines: { id: "line" },
            entity_revisions: { id: "revision" },
          };
          result = { data: error ? null : operation === "select" ? reads[table] ?? null : inserts[table] ?? null, error };
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return q;
  }
  const getAuthenticatedContext = async () => ({ tenantId: "tenant", userId: "actor" });
  const createSupabaseAdmin = () => ({ from: query });
  const NextResponse = { json: (body: unknown, options: { status: number }) => ({ body, ...options }) };
  const make = new Function(
    "getAuthenticatedContext", "createSupabaseAdmin", "NextResponse", "normalizeAdHocAddress",
    "evaluateAdrWarnings", "shouldBlockForPolicy", "acceptsCustomerWarningSnapshot", "customerWarningSnapshot",
    handlerSource + "\nreturn POST;"
  );
  const post = make(getAuthenticatedContext, createSupabaseAdmin, NextResponse, normalizeAdHocAddress,
    evaluateAdrWarnings, shouldBlockForPolicy, acceptsCustomerWarningSnapshot, customerWarningSnapshot);
  return {
    events,
    writes: () => events.filter(event => event.operation !== "select"),
    run: (body: Record<string, unknown> = {}) => post({ json: async () => ({ customerCode: "C", packages: 1, grossWeight: "10", adrDeclaration: "NO", ...body }), headers: { get: () => null } }),
  };
}

const hazardous = { hazardStatus: "HAZMAT", hazmatEntryId: "entry", netQuantity: 1, quantityUom: "kg", packageCount: 1, packagingTypeId: "P" };
const activeEntry = { id: "entry", edition_id: "edition", technical_name_required: true, un_number: "SYNTHETIC", edition: { code: "SYNTHETIC", status: "ACTIVE" } };

test("POST Partidas: error al leer política ADR no equivale a perfil ausente y no escribe", async () => {
  const failed = fixture({ profileError: true });
  const result = await failed.run({ adrDeclaration: "YES" });
  assert.equal(result.status, 500);
  assert.match(result.body.error, /política ADR del cliente/);
  assert.deepEqual(failed.writes(), []);
  const absent = fixture({ profile: null });
  const allowed = await absent.run();
  assert.equal(allowed.status, 201);
  assert.equal(allowed.body.item.id, "ORDER-1");
});

test("POST Partidas: BLOCKING aplica también al aviso tardío de entrada fuera de edición activa", async () => {
  const f = fixture();
  const result = await f.run({ adrDeclaration: "YES", lines: [hazardous] });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /edición ADR activa/);
  assert.deepEqual(f.writes(), []);
  assert.ok(f.events.some(event => event.table === "hazmat_entries"));
});

test("POST Partidas: BLOCKING aplica también al nombre técnico exigido por el maestro", async () => {
  const f = fixture({ entries: [activeEntry] });
  const result = await f.run({ adrDeclaration: "YES", lines: [hazardous] });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /nombre técnico/);
  assert.deepEqual(f.writes(), []);
  const corrected = fixture({ entries: [activeEntry] });
  const success = await corrected.run({ adrDeclaration: "YES", lines: [{ ...hazardous, technicalName: "Sintético" }] });
  assert.equal(success.status, 201);
  assert.equal(success.body.item.adrWarnings, 0);
});

test("POST Partidas: política WARNING sigue registrando avisos, sin endurecerla", async () => {
  for (const entries of [[], [activeEntry]]) {
    const f = fixture({ entries, profile: { frequency: "SOMETIMES", validation_policy: "WARNING" } });
    const result = await f.run({ adrDeclaration: "YES", lines: [hazardous] });
    assert.equal(result.status, 201);
    assert.equal(result.body.item.adrWarnings, 1);
    assert.ok(f.writes().some(event => event.table === "audit_events"));
  }
});

test("POST Partidas: bloqueo temprano vigente y confirmación de avisos del cliente no cambian", async () => {
  const blocked = fixture();
  const early = await blocked.run({ adrDeclaration: "UNANSWERED" });
  assert.equal(early.status, 400);
  assert.deepEqual(blocked.writes(), []);
  const blocks = [{ id: "b", blocked_at: "2026-12-29T00:00:00Z", block_type: "RISK", behavior: "WARNING", reason: "Synthetic warning" }];
  const first = fixture({ blocks });
  const warning = await first.run();
  assert.equal(warning.status, 409);
  assert.deepEqual(first.writes(), []);
  const confirmed = fixture({ blocks });
  const saved = await confirmed.run({ acknowledgedCustomerWarnings: true, customerWarningSnapshot: warning.body.customerWarningSnapshot });
  assert.equal(saved.status, 201);
  const stale = fixture({ blocks: [{ ...blocks[0], reason: "Changed warning" }] });
  assert.equal((await stale.run({ acknowledgedCustomerWarnings: true, customerWarningSnapshot: warning.body.customerWarningSnapshot })).status, 409);
  assert.deepEqual(stale.writes(), []);
  const hard = fixture({ blocks: [{ ...blocks[0], behavior: "HARD" }] });
  assert.equal((await hard.run({ acknowledgedCustomerWarnings: true, customerWarningSnapshot: warning.body.customerWarningSnapshot })).status, 423);
  assert.deepEqual(hard.writes(), []);
});
