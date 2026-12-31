import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const readRepoFile = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = readRepoFile("supabase/migrations/20260903002354_t1_append_only_events.sql");

const transportEventProducers = [
  "app/api/cmr/route.ts",
  "app/api/cmr/[cmr]/email/route.ts",
  "app/api/mobile/cmr/[key]/finish/route.ts",
  "app/api/mobile/evidence/route.ts",
  "app/api/mobile/stops/[id]/events/route.ts",
];

const operationalEventProducers = ["app/api/storage/migrate-local/route.ts"];

for (const table of ["transport_events", "operational_events"]) {
  test(`${table} keeps authenticated access read-only`, () => {
    assert.match(migration, new RegExp(`create policy ${table}_tenant_select[\\s\\S]*for select[\\s\\S]*to authenticated`, "i"));
    assert.doesNotMatch(migration, new RegExp(`create policy ${table}[^;]*(?:for update|for delete|for insert|for all)`, "i"));
  });

  test(`${table} grants service_role append-only access`, () => {
    assert.match(migration, new RegExp(`revoke all privileges on table public\\.${table} from anon, authenticated, service_role`, "i"));
    assert.match(migration, new RegExp(`grant select, insert on table public\\.${table} to service_role`, "i"));
    assert.doesNotMatch(migration, new RegExp(`grant[^;]*(?:update|delete|truncate)[^;]*${table}`, "i"));
  });

  test(`${table} has a mutation guard`, () => {
    assert.match(migration, new RegExp(`before update or delete on public\\.${table}`, "i"));
  });
}

test("browser roles cannot append event history directly", () => {
  assert.doesNotMatch(migration, /grant[^;]*insert[^;]*to\s+(?:anon|authenticated)/i);
});

test("truncate remains privilege-protected instead of relying on a row trigger", () => {
  assert.match(migration, /revoke all privileges on table public\.transport_events from anon, authenticated, service_role/i);
  assert.match(migration, /revoke all privileges on table public\.operational_events from anon, authenticated, service_role/i);
  assert.doesNotMatch(migration, /before\s+truncate/i);
});

test("verified transport event producers remain server-side service-role routes", () => {
  assert.equal(transportEventProducers.length, 5);
  for (const path of transportEventProducers) {
    const source = readRepoFile(path);
    assert.match(source, /createSupabaseAdmin/);
    if (path === "app/api/cmr/route.ts") {
      const rpcSql = readRepoFile("supabase/migrations/20261231072000_cmr_atomic_issuance.sql");
      assert.match(source, /const supabase = createSupabaseAdmin\(\);[\s\S]*await supabase\.rpc\("fornexa_issue_cmr_atomic",\s*\{/);
      assert.match(source, /await getAuthenticatedContext\(\)/);
      assert.match(source, /p_event:\s*\{\s*\.\.\.eventPayload,\s*cmrNumber\s*\}/);
      assert.doesNotMatch(source, /from\(["'](?:transport_events|cmr_documents)["']\)[\s\S]{0,80}\.delete\(/);
      assert.match(rpcSql, /^begin;[\s\S]*create or replace function public\.fornexa_issue_cmr_atomic\([\s\S]*language plpgsql\s+security invoker\s+set search_path = ''\s+as \$\$[\s\S]*\$\$;[\s\S]*commit;\s*$/i);
      const functionBody = rpcSql.match(/as \$\$([\s\S]*?)\$\$;/i)?.[1];
      assert.ok(functionBody);
      assert.match(functionBody, /insert into public\.transport_events\s*\(tenant_id,actor_user_id,cmr_id,event_type,payload\)\s*values\s*\(p_tenant_id,p_actor_id,v_document_id,'cmr_issued',p_event\);/i);
      assert.match(rpcSql, /revoke all on function public\.fornexa_issue_cmr_atomic\(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb\) from public, anon, authenticated;/i);
      assert.match(rpcSql, /grant execute on function public\.fornexa_issue_cmr_atomic\(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb\) to service_role;/i);
      assert.doesNotMatch(functionBody, /delete\s+from\s+public\.(?:transport_events|cmr_documents)\b/i);
    } else {
      assert.match(source, /from\(["']transport_events["']\)/);
    }
    assert.match(migration, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("verified operational event producer remains server-side service-role route", () => {
  for (const path of operationalEventProducers) {
    const source = readRepoFile(path);
    assert.match(source, /createSupabaseAdmin/);
    assert.match(source, /from\(["']operational_events["']\)/);
    assert.match(migration, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("CMR history deletion policy is explicit", () => {
  assert.match(migration, /Physical deletion of a CMR\/stop that already owns immutable event history is intentionally/i);
  assert.match(migration, /compensating events, not history erasure/i);
});
