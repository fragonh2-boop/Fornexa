import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readTicketDetailCompat } from "../lib/ticket-detail-compat.ts";
import {
  isTicketLockedForComments,
  isTicketLockedForFieldEdits,
  resolveTicketView,
  ticketAutoCloseHours,
  ticketClosedStatus,
  ticketConflictMessage,
  ticketFilterStatuses,
  ticketOperationalStatuses,
  ticketResolvedStatus,
  ticketStatuses,
} from "../lib/user-tickets.ts";

const tenantA = "10000000-0000-0000-0000-000000000011";
const tenantB = "10000000-0000-0000-0000-000000000012";
const reporterA = "20000000-0000-0000-0000-000000000011";
const peerA = "20000000-0000-0000-0000-000000000012";
const managerA = "20000000-0000-0000-0000-000000000013";
const reporterB = "20000000-0000-0000-0000-000000000014";
const managerB = "20000000-0000-0000-0000-000000000015";

async function setupBaseDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    create table public.tenants (id uuid primary key);
    create table public.tenant_members (tenant_id uuid, user_id uuid, role text, status text);
    create table public.fornexa_schema_migrations (version text primary key, description text);
  `);

  for (const migration of [
    "20260819092059_harden_tenant_access_function",
    "20261125124739_user_tickets",
    "20261126100427_user_ticket_attachments",
  ]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}.sql`, import.meta.url), "utf8"));
  }

  await db.query("insert into public.tenants values ($1), ($2)", [tenantA, tenantB]);
  for (const [org, user, role] of [
    [tenantA, reporterA, "OPERATOR"],
    [tenantA, peerA, "OPERATOR"],
    [tenantA, managerA, "ADMIN"],
    [tenantB, reporterB, "OPERATOR"],
    [tenantB, managerB, "OWNER"],
  ]) {
    await db.query("insert into public.tenant_members values ($1, $2, $3, 'ACTIVE')", [org, user, role]);
  }
  return db;
}

async function signIn(db: PGlite, user: string) {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
}

async function resetToAdmin(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
}

test("auto-close migration is re-runnable and backfills pre-existing resolved tickets without closing them immediately", async (t) => {
  const db = await setupBaseDatabase();
  t.after(() => db.close());

  const autoCloseSql = await readFile(
    new URL("../supabase/migrations/20261201090000_user_tickets_auto_close.sql", import.meta.url),
    "utf8",
  );

  // Create and resolve a ticket BEFORE applying the new migration, with an old updated_at.
  await signIn(db, reporterA);
  const { rows: [ticket] } = await db.query<{ id: string }>(
    `insert into public.user_tickets (tenant_id, category, area, title, description)
     values ($1, 'Incidencia', 'TMS web', 'Resuelto legado', 'Ya resuelto antes de desplegar')
     returning id`,
    [tenantA],
  );
  await signIn(db, managerA);
  await db.query("update public.user_tickets set status = 'Resuelto' where id = $1", [ticket.id]);

  await resetToAdmin(db);
  await db.query(
    "update public.user_tickets set updated_at = now() - interval '72 hours' where id = $1",
    [ticket.id],
  );

  // Apply migration once and verify backfill does not trigger immediate closure.
  await db.exec(autoCloseSql);
  const { rows: [afterFirst] } = await db.query<{ status: string; resolved_at: string | null }>(
    "select status, resolved_at::text as resolved_at from public.user_tickets where id = $1",
    [ticket.id],
  );
  assert.equal(afterFirst.status, "Resuelto");
  assert.ok(afterFirst.resolved_at, "existing resolved ticket must receive a backfilled resolved_at");

  const { rows: [immediateRun] } = await db.query<{ closed: number }>(
    "select private.fornexa_close_resolved_tickets(now()) as closed",
  );
  assert.equal(immediateRun.closed, 0, "first run after deployment must not abruptly close backfilled tickets");

  // Re-run migration to prove full idempotency.
  await db.exec(autoCloseSql);
  const { rows: [afterSecond] } = await db.query<{ status: string; resolved_at: string | null }>(
    "select status, resolved_at::text as resolved_at from public.user_tickets where id = $1",
    [ticket.id],
  );
  assert.equal(afterSecond.status, "Resuelto");
  assert.equal(afterSecond.resolved_at, afterFirst.resolved_at, "re-running migration must preserve backfilled resolved_at");

  // Null p_now is rejected fail-closed.
  await assert.rejects(
    db.query("select private.fornexa_close_resolved_tickets(null)"),
    { code: "22004" },
  );

  // Verify security metadata on private.fornexa_close_resolved_tickets.
  const { rows: [fnMeta] } = await db.query<{
    prosecdef: boolean;
    proconfig: string[] | null;
    pub_exec: boolean;
    anon_exec: boolean;
    auth_exec: boolean;
  }>(`
    select
      p.prosecdef,
      p.proconfig,
      has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname = 'fornexa_close_resolved_tickets'
  `);
  assert.equal(fnMeta.prosecdef, true);
  assert.ok(
    fnMeta.proconfig?.some((entry) => entry === 'search_path=""' || entry === "search_path="),
    `search_path must be empty, got: ${JSON.stringify(fnMeta.proconfig)}`,
  );
  assert.equal(fnMeta.pub_exec, false);
  assert.equal(fnMeta.anon_exec, false);
  assert.equal(fnMeta.auth_exec, false);

  // Verify SHOULD (b): explicit named check constraints on user_ticket_activity exist without dropping unrelated checks.
  const { rows: activityChecks } = await db.query<{ conname: string }>(`
    select conname
    from pg_constraint
    where conrelid = 'public.user_ticket_activity'::regclass
      and contype = 'c'
    order by conname
  `);
  const checkNames = activityChecks.map((row) => row.conname);
  assert.ok(checkNames.includes("user_ticket_activity_kind_check"));
  assert.ok(checkNames.includes("user_ticket_activity_author_kind_check"));
  assert.ok(checkNames.includes("user_ticket_activity_body_check"), "unrelated check constraints must stay intact");
});

test("auto-close enforces 24h threshold, immutability in Resuelto, reopening, idempotency, activity constraints, and tenant isolation", async (t) => {
  const db = await setupBaseDatabase();
  t.after(() => db.close());

  const autoCloseSql = await readFile(
    new URL("../supabase/migrations/20261201090000_user_tickets_auto_close.sql", import.meta.url),
    "utf8",
  );
  await db.exec(autoCloseSql);

  // Create two tickets in tenant A and one ticket in tenant B.
  await signIn(db, reporterA);
  const { rows: [ticketCloseA] } = await db.query<{ id: string }>(
    `insert into public.user_tickets (tenant_id, category, area, title, description)
     values ($1, 'Incidencia', 'TMS web', 'Ticket A cierre', 'Debe cerrarse a las 24h')
     returning id`,
    [tenantA],
  );
  const { rows: [ticketReopenA] } = await db.query<{ id: string }>(
    `insert into public.user_tickets (tenant_id, category, area, title, description)
     values ($1, 'Consulta', 'Documentos', 'Ticket A reapertura', 'Se reabre antes de 24h')
     returning id`,
    [tenantA],
  );

  await signIn(db, reporterB);
  const { rows: [ticketFreshB] } = await db.query<{ id: string }>(
    `insert into public.user_tickets (tenant_id, category, area, title, description)
     values ($1, 'Mejora', 'Android', 'Ticket B reciente', 'Aun no cumple 24h')
     returning id`,
    [tenantB],
  );

  // Move all three into Resuelto via their respective tenant managers.
  await signIn(db, managerA);
  await db.query("update public.user_tickets set status = 'Resuelto' where id = $1", [ticketCloseA.id]);
  await db.query("update public.user_tickets set status = 'Resuelto' where id = $1", [ticketReopenA.id]);

  // Verify resolved_at is populated by trigger on entering Resuelto.
  const { rows: [resolvedA] } = await db.query<{ resolved_at: string | null }>(
    "select resolved_at from public.user_tickets where id = $1",
    [ticketCloseA.id],
  );
  assert.ok(resolvedA.resolved_at, "entering Resuelto must populate resolved_at");

  // Verify immutability while in Resuelto: no comments and no priority/assignee edits.
  await assert.rejects(
    db.query("insert into public.user_ticket_activity (ticket_id, body) values ($1, 'Comentario de soporte en resuelto')", [ticketReopenA.id]),
    { code: "42501" },
  );
  await assert.rejects(
    db.query("update public.user_tickets set priority = 'Urgente' where id = $1", [ticketReopenA.id]),
    { code: "42501" },
  );
  await assert.rejects(
    db.query("update public.user_tickets set assignee_id = $2 where id = $1", [ticketReopenA.id, managerA]),
    { code: "42501" },
  );
  await assert.rejects(
    db.query("update public.user_tickets set status = 'En curso', priority = 'Urgente' where id = $1", [ticketReopenA.id]),
    { code: "42501" },
  );

  await signIn(db, reporterA);
  await assert.rejects(
    db.query("insert into public.user_ticket_activity (ticket_id, body) values ($1, 'Comentario de solicitante en resuelto')", [ticketReopenA.id]),
    { code: "42501" },
  );

  // Authenticated and anon roles cannot call private.fornexa_close_resolved_tickets.
  await assert.rejects(
    db.query("select private.fornexa_close_resolved_tickets(now())"),
    { code: "42501" },
  );
  await db.exec("reset role; set role anon");
  await assert.rejects(
    db.query("select private.fornexa_close_resolved_tickets(now())"),
    { code: "42501" },
  );

  // Reopen ticketReopenA first (status change alone), verify resolved_at clears, and edits/comments work again.
  await signIn(db, managerA);
  await db.query("update public.user_tickets set status = 'En curso' where id = $1", [ticketReopenA.id]);
  const { rows: [reopened] } = await db.query<{ status: string; resolved_at: string | null }>(
    "select status, resolved_at from public.user_tickets where id = $1",
    [ticketReopenA.id],
  );
  assert.equal(reopened.status, "En curso");
  assert.equal(reopened.resolved_at, null, "leaving Resuelto must clear resolved_at");

  await db.query("update public.user_tickets set priority = 'Alta' where id = $1", [ticketReopenA.id]);
  await signIn(db, reporterA);
  await db.query("insert into public.user_ticket_activity (ticket_id, body) values ($1, 'Gracias por reabrir')", [ticketReopenA.id]);

  // Resolve tenant B ticket.
  await signIn(db, managerB);
  await db.query("update public.user_tickets set status = 'Resuelto' where id = $1", [ticketFreshB.id]);

  // Inject deterministic timestamps as superuser:
  // - ticketCloseA: resolved at 2026-12-01T10:00:00Z, updated_at artificially 4 days earlier to prove updated_at is ignored
  // - ticketFreshB: resolved at 2026-12-01T10:02:00Z (still 23h59m old at 2026-12-02T10:01:00Z)
  await resetToAdmin(db);
  await db.query(
    "update public.user_tickets set resolved_at = '2026-12-01T10:00:00Z', updated_at = '2026-11-27T10:00:00Z' where id = $1",
    [ticketCloseA.id],
  );
  await db.query(
    "update public.user_tickets set resolved_at = '2026-12-01T10:02:00Z', updated_at = '2026-11-27T10:00:00Z' where id = $1",
    [ticketFreshB.id],
  );

  // At 23h 59m (2026-12-02T09:59:00Z): nothing closes.
  const { rows: [beforeCutoff] } = await db.query<{ closed: number }>(
    "select private.fornexa_close_resolved_tickets('2026-12-02T09:59:00Z'::timestamptz) as closed",
  );
  assert.equal(beforeCutoff.closed, 0, "resolved 23h59m ago must not close");

  // At 24h 01m for ticketCloseA (2026-12-02T10:01:00Z), ticketFreshB is at 23h 59m: only ticketCloseA closes.
  const closeInstant = "2026-12-02T10:01:00.000Z";
  const { rows: [afterCutoff] } = await db.query<{ closed: number }>(
    "select private.fornexa_close_resolved_tickets($1::timestamptz) as closed",
    [closeInstant],
  );
  assert.equal(afterCutoff.closed, 1, "only ticket past 24h must close");

  // Idempotency: re-running at the same instant closes 0 and writes no second activity row.
  const { rows: [secondRun] } = await db.query<{ closed: number }>(
    "select private.fornexa_close_resolved_tickets($1::timestamptz) as closed",
    [closeInstant],
  );
  assert.equal(secondRun.closed, 0, "second execution at same instant must be idempotent");

  // Verify database state across tenants via join with user_tickets.
  const { rows: [closedStateA] } = await db.query<{ status: string; resolved_at: string | null }>(
    "select status, resolved_at from public.user_tickets where id = $1",
    [ticketCloseA.id],
  );
  assert.equal(closedStateA.status, "Cerrado");
  assert.equal(closedStateA.resolved_at, null);

  const { rows: [stillResolvedB] } = await db.query<{ status: string; resolved_at: string | null }>(
    "select status, resolved_at from public.user_tickets where id = $1",
    [ticketFreshB.id],
  );
  assert.equal(stillResolvedB.status, "Resuelto");
  assert.ok(stillResolvedB.resolved_at);

  const { rows: systemRows } = await db.query<{ ticket_id: string; tenant_id: string; author_id: string | null; kind: string; body: string }>(`
    select a.ticket_id, t.tenant_id, a.author_id, a.kind, a.body
    from public.user_ticket_activity a
    join public.user_tickets t on t.id = a.ticket_id
    where a.kind = 'system'
  `);
  assert.equal(systemRows.length, 1, "history must receive exactly one system row per closure");
  assert.equal(systemRows[0].ticket_id, ticketCloseA.id);
  assert.equal(systemRows[0].tenant_id, tenantA);
  assert.equal(systemRows[0].author_id, null);
  assert.equal(systemRows[0].kind, "system");

  // Verify human activity rows still require non-null author_id, and system rows require null author_id.
  await assert.rejects(
    db.query(
      "insert into public.user_ticket_activity (ticket_id, author_id, kind, body) values ($1, null, 'comment', 'Sin autor')",
      [ticketReopenA.id],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "insert into public.user_ticket_activity (ticket_id, author_id, kind, body) values ($1, null, 'management', 'Sin autor')",
      [ticketReopenA.id],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "insert into public.user_ticket_activity (ticket_id, author_id, kind, body) values ($1, $2, 'system', 'Autor invalido')",
      [ticketReopenA.id, managerA],
    ),
    { code: "23514" },
  );

  // Verify tenant isolation and visibility under RLS.
  await signIn(db, managerB);
  assert.equal(
    (await db.query("select id from public.user_tickets where id = $1", [ticketCloseA.id])).rows.length,
    0,
    "other tenant manager must not see closed ticket",
  );
  assert.equal(
    (await db.query("select id from public.user_ticket_activity where ticket_id = $1", [ticketCloseA.id])).rows.length,
    0,
    "other tenant manager must not see closed ticket activity",
  );
  assert.equal(
    (await db.query("update public.user_tickets set status = 'En curso' where id = $1 returning id", [ticketCloseA.id])).rows.length,
    0,
    "other tenant manager must not reopen closed ticket",
  );

  await signIn(db, peerA);
  assert.equal(
    (await db.query("select id from public.user_tickets where id = $1", [ticketCloseA.id])).rows.length,
    0,
    "non-manager peer must not see another reporter's closed ticket",
  );

  // Reporter A sees their closed ticket in traceability/direct link, cannot comment or reopen it, and operational query excludes it.
  await signIn(db, reporterA);
  const { rows: opMine } = await db.query<{ id: string }>(
    "select id from public.user_tickets where tenant_id = $1 and reporter_id = $2 and status <> $3",
    [tenantA, reporterA, ticketClosedStatus],
  );
  assert.deepEqual(opMine.map((row) => row.id), [ticketReopenA.id]);

  const { rows: traceMine } = await db.query<{ id: string; status: string }>(
    "select id, status from public.user_tickets where tenant_id = $1 and reporter_id = $2 order by status",
    [tenantA, reporterA],
  );
  assert.equal(traceMine.length, 2);
  assert.ok(traceMine.some((row) => row.id === ticketCloseA.id && row.status === "Cerrado"));

  const { rows: activitySeenByReporter } = await db.query<{ kind: string; author_id: string | null }>(
    "select kind, author_id from public.user_ticket_activity where ticket_id = $1 and kind = 'system'",
    [ticketCloseA.id],
  );
  assert.deepEqual(activitySeenByReporter, [{ kind: "system", author_id: null }]);

  await assert.rejects(
    db.query("insert into public.user_ticket_activity (ticket_id, body) values ($1, 'Intento en cerrado')", [ticketCloseA.id]),
    { code: "42501" },
  );
  assert.equal(
    (await db.query("update public.user_tickets set status = 'En curso' where id = $1 returning id", [ticketCloseA.id])).rows.length,
    0,
    "reporter must not reopen closed ticket",
  );

  // Back-office manager A sees closed ticket in traceability, cannot edit while keeping Cerrado, cannot spoof auto-close flag, and CAN reopen it.
  await signIn(db, managerA);
  const { rows: opInbox } = await db.query<{ id: string }>(
    "select id from public.user_tickets where tenant_id = $1 and status <> $2",
    [tenantA, ticketClosedStatus],
  );
  assert.deepEqual(opInbox.map((row) => row.id), [ticketReopenA.id]);

  await assert.rejects(
    db.query("update public.user_tickets set priority = 'Urgente' where id = $1", [ticketCloseA.id]),
    { code: "42501" },
  );

  // Spoofing the internal GUC as authenticated must still write a human 'management' activity row.
  await db.query("select set_config('fornexa.auto_close_active', 'on', false)");
  const { rows: reopenedByManager } = await db.query<{ id: string; status: string }>(
    "update public.user_tickets set status = 'En curso' where id = $1 returning id, status",
    [ticketCloseA.id],
  );
  assert.deepEqual(reopenedByManager, [{ id: ticketCloseA.id, status: "En curso" }]);
  const { rows: reopenAudit } = await db.query<{ kind: string; author_id: string | null; body: string }>(
    "select kind, author_id, body from public.user_ticket_activity where ticket_id = $1 and body like '%Cerrado → En curso%'",
    [ticketCloseA.id],
  );
  assert.equal(reopenAudit.length, 1);
  assert.equal(reopenAudit[0].kind, "management");
  assert.equal(reopenAudit[0].author_id, managerA);
});

test("ticket view, filter status, lock, and optimistic conflict helpers match operational and traceability rules", () => {
  assert.equal(ticketAutoCloseHours, 24);
  assert.deepEqual(ticketStatuses, ["Nuevo", "En curso", "Pendiente del usuario", "Resuelto", "Cerrado"]);
  assert.deepEqual(ticketOperationalStatuses, ["Nuevo", "En curso", "Pendiente del usuario", "Resuelto"]);

  assert.equal(resolveTicketView("", false), "mine");
  assert.equal(resolveTicketView("all", false), "mine");
  assert.equal(resolveTicketView("all", true), "all");
  assert.equal(resolveTicketView("trace", false), "trace");
  assert.equal(resolveTicketView("trace", true), "trace");

  assert.equal(ticketFilterStatuses("mine").includes(ticketClosedStatus), false);
  assert.equal(ticketFilterStatuses("all").includes(ticketClosedStatus), false);
  assert.equal(ticketFilterStatuses("trace").includes(ticketClosedStatus), true);

  assert.equal(isTicketLockedForComments(ticketResolvedStatus), true);
  assert.equal(isTicketLockedForComments(ticketClosedStatus), true);
  assert.equal(isTicketLockedForComments("En curso"), false);
  assert.equal(isTicketLockedForFieldEdits(ticketResolvedStatus), true);
  assert.equal(isTicketLockedForFieldEdits(ticketClosedStatus), true);
  assert.equal(isTicketLockedForFieldEdits("Nuevo"), false);

  const autoCloseConflict = ticketConflictMessage(ticketClosedStatus, "system");
  assert.match(autoCloseConflict, /cerró automáticamente/i);
  assert.match(autoCloseConflict, /24 horas/);

  const manualCloseConflict = ticketConflictMessage(ticketClosedStatus, "management");
  assert.match(manualCloseConflict, /se cerró mientras lo editabas/i);

  const genericConflict = ticketConflictMessage("En curso", "management");
  assert.match(genericConflict, /ha cambiado/i);
});

test("service_role executes auto-close with one system activity row and timestamp-matched conflict detection avoids UUID tie-breaking", async (t) => {
  const db = await setupBaseDatabase();
  t.after(() => db.close());

  const autoCloseSql = await readFile(
    new URL("../supabase/migrations/20261201090000_user_tickets_auto_close.sql", import.meta.url),
    "utf8",
  );
  await db.exec(autoCloseSql);

  await signIn(db, reporterA);
  const { rows: [ticket] } = await db.query<{ id: string }>(
    `insert into public.user_tickets (tenant_id, category, area, title, description)
     values ($1, 'Incidencia', 'TMS web', 'Ticket service_role', 'Prueba de cierre con service_role')
     returning id`,
    [tenantA],
  );

  await signIn(db, managerA);
  await db.query("update public.user_tickets set status = 'Resuelto' where id = $1", [ticket.id]);

  await resetToAdmin(db);
  await db.query(
    "update public.user_tickets set resolved_at = '2026-12-01T10:00:00Z' where id = $1",
    [ticket.id],
  );

  // Execute as service_role with empty JWT sub (real cron/worker execution context).
  await db.exec("reset role; set role service_role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  const { rows: [run] } = await db.query<{ closed: number }>(
    "select private.fornexa_close_resolved_tickets('2026-12-02T10:01:00Z'::timestamptz) as closed",
  );
  assert.equal(run.closed, 1);

  await resetToAdmin(db);
  const { rows: [closedRow] } = await db.query<{ status: string; updated_at: string }>(
    "select status, updated_at::text as updated_at from public.user_tickets where id = $1",
    [ticket.id],
  );
  assert.equal(closedRow.status, "Cerrado");

  const { rows: closureActivities } = await db.query<{ kind: string; author_id: string | null; created_at: string }>(
    `select kind, author_id, created_at::text as created_at
     from public.user_ticket_activity
     where ticket_id = $1 and (kind = 'system' or body like '%→ Cerrado%')`,
    [ticket.id],
  );
  assert.equal(closureActivities.length, 1, "service_role closure must write exactly 1 system row and 0 management rows");
  assert.equal(closureActivities[0].kind, "system");
  assert.equal(closureActivities[0].author_id, null);
  assert.equal(closureActivities[0].created_at, closedRow.updated_at);

  // Timestamp-matched conflict detection (SHOULD d): matches auto-close by (kind='system', created_at=updated_at).
  const { rows: autoMatch } = await db.query<{ kind: string }>(
    `select kind from public.user_ticket_activity
     where ticket_id = $1 and kind = 'system' and created_at = $2::timestamptz
     limit 1`,
    [ticket.id, closedRow.updated_at],
  );
  assert.equal(autoMatch.length, 1);

  // Reopen and close manually as managerA: updated_at advances to manual close timestamp, so timestamp-matched lookup returns 0.
  await signIn(db, managerA);
  await db.query("update public.user_tickets set status = 'En curso' where id = $1", [ticket.id]);
  await db.query("update public.user_tickets set status = 'Cerrado' where id = $1", [ticket.id]);

  await resetToAdmin(db);
  const { rows: [manualClosed] } = await db.query<{ updated_at: string }>(
    "select updated_at::text as updated_at from public.user_tickets where id = $1",
    [ticket.id],
  );
  const { rows: manualMatch } = await db.query<{ kind: string }>(
    `select kind from public.user_ticket_activity
     where ticket_id = $1 and kind = 'system' and created_at = $2::timestamptz
     limit 1`,
    [ticket.id, manualClosed.updated_at],
  );
  assert.equal(manualMatch.length, 0, "manual closure must not be misattributed as automatic closure");
});

test("ticket detail stays readable with and without the migration while preserving tenant isolation", async (t) => {
  const db = await setupBaseDatabase();
  t.after(() => db.close());
  await signIn(db, reporterA);
  const { rows: [ticket] } = await db.query<{ id: string }>(
    `insert into public.user_tickets (tenant_id, category, area, title, description)
     values ($1, 'Incidencia', 'TMS web', 'Compatibilidad de despliegue', 'Ticket ficticio') returning id`,
    [tenantA],
  );
  await signIn(db, managerA);
  await db.query("update public.user_tickets set status = 'Resuelto' where id = $1", [ticket.id]);

  let fallbacks = 0;
  const read = async <T extends { id: string }>(columns: "id,resolved_at" | "id", scope: string) => {
    try {
      const result = await db.query<T>(
        `select ${columns} from public.user_tickets where tenant_id = $1 and id = $2`, [scope, ticket.id],
      );
      return { data: result.rows[0] ?? null, error: null };
    } catch (e) {
      const err = e as Error & { code: string };
      return { data: null, error: { code: err.code, message: err.message } };
    }
  };
  const lookup = (scope: string) => readTicketDetailCompat(
    () => read<{ id: string; resolved_at: string }>("id,resolved_at", scope),
    () => { fallbacks++; return read<{ id: string }>("id", scope); },
  );
  assert.deepEqual(await lookup(tenantA), { data: { id: ticket.id, resolved_at: null }, error: null });
  await signIn(db, managerB);
  assert.deepEqual(await lookup(tenantB), { data: null, error: null });
  assert.equal(fallbacks, 2);

  await resetToAdmin(db);
  await db.exec(await readFile(new URL("../supabase/migrations/20261201090000_user_tickets_auto_close.sql", import.meta.url), "utf8"));
  await signIn(db, managerA);
  const after = await lookup(tenantA);
  assert.equal(after.error, null);
  assert.equal(after.data?.id, ticket.id);
  assert.ok(after.data?.resolved_at);
  await signIn(db, managerB);
  assert.deepEqual(await lookup(tenantB), { data: null, error: null });
  assert.equal(fallbacks, 2);
});
