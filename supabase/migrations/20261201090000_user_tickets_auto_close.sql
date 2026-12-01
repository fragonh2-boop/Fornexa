begin;

-- 1. Dedicated resolution clock on public.user_tickets (never derived from updated_at).
alter table public.user_tickets
  add column if not exists resolved_at timestamptz;

-- Backfill tickets already in 'Resuelto' starting from migration execution time so
-- deploying never closes previously resolved tickets immediately on first run.
update public.user_tickets
set resolved_at = clock_timestamp()
where status = 'Resuelto'
  and resolved_at is null;

update public.user_tickets
set resolved_at = null
where status <> 'Resuelto'
  and resolved_at is not null;

alter table public.user_tickets
  drop constraint if exists user_tickets_resolved_at_consistent;

alter table public.user_tickets
  add constraint user_tickets_resolved_at_consistent
  check (
    (status = 'Resuelto' and resolved_at is not null)
    or (status <> 'Resuelto' and resolved_at is null)
  );

create index if not exists user_tickets_resolved_auto_close_idx
  on public.user_tickets (resolved_at)
  where status = 'Resuelto';

-- 2. Allow NULL author_id on public.user_ticket_activity strictly for the automatic
--    system actor ('system'), preserving mandatory author_id for human entries.
alter table public.user_ticket_activity
  alter column author_id drop not null;

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.user_ticket_activity'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute format(
      'alter table public.user_ticket_activity drop constraint if exists %I',
      v_constraint.conname
    );
  end loop;
end
$$;

alter table public.user_ticket_activity
  add constraint user_ticket_activity_kind_check
    check (kind in ('comment', 'management', 'system')),
  add constraint user_ticket_activity_author_kind_check
    check (
      (kind in ('comment', 'management') and author_id is not null)
      or (kind = 'system' and author_id is null)
    );

-- Disallow human comments while a ticket is 'Resuelto' or 'Cerrado' (must be
-- returned to an active status by support/back-office first).
drop policy if exists user_ticket_activity_comment on public.user_ticket_activity;

create policy user_ticket_activity_comment
  on public.user_ticket_activity
  for insert
  to authenticated
  with check (
    kind = 'comment'
    and exists (
      select 1
      from public.user_tickets
      where id = ticket_id
        and status not in ('Resuelto', 'Cerrado')
    )
  );

-- 3. Maintain resolved_at exclusively via trigger on status entry/exit.
create or replace function private.fornexa_sync_ticket_resolved_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'Resuelto' then
      new.resolved_at := coalesce(new.resolved_at, clock_timestamp());
    else
      new.resolved_at := null;
    end if;
    return new;
  end if;

  if new.status = 'Resuelto' then
    if old.status is distinct from 'Resuelto' or new.resolved_at is null then
      new.resolved_at := clock_timestamp();
    end if;
  else
    new.resolved_at := null;
  end if;
  return new;
end;
$$;

revoke all on function private.fornexa_sync_ticket_resolved_at()
  from public, anon, authenticated;

drop trigger if exists user_tickets_sync_resolved_at on public.user_tickets;

create trigger user_tickets_sync_resolved_at
  before insert or update of status
  on public.user_tickets
  for each row
  execute function private.fornexa_sync_ticket_resolved_at();

-- 4. Update management trigger to:
--    (a) block edits to priority/assignee while a ticket is 'Resuelto' (must leave
--        'Resuelto' first) or while keeping a ticket in 'Cerrado';
--    (b) avoid duplicating human 'management' activity rows during automatic closure
--        invoked by private.fornexa_close_resolved_tickets.
create or replace function private.fornexa_log_ticket_management()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changes text[] := array[]::text[];
  v_is_auto_close boolean;
begin
  v_is_auto_close :=
    current_setting('fornexa.auto_close_active', true) = 'on'
    and coalesce(current_setting('role', true), '') not in ('anon', 'authenticated');

  if v_is_auto_close then
    return new;
  end if;

  if old.status = 'Resuelto'
    and (new.priority is distinct from old.priority or new.assignee_id is distinct from old.assignee_id)
  then
    raise exception 'Un ticket en estado Resuelto no puede editarse; vuelve primero a un estado anterior'
      using errcode = '42501';
  end if;

  if old.status = 'Cerrado'
    and new.status = 'Cerrado'
    and (new.priority is distinct from old.priority or new.assignee_id is distinct from old.assignee_id)
  then
    raise exception 'Un ticket Cerrado no puede editarse sin reabrirlo antes'
      using errcode = '42501';
  end if;

  if new.assignee_id is distinct from old.assignee_id then
    if new.assignee_id is not null and new.assignee_id is distinct from auth.uid() then
      raise exception 'El responsable debe ser quien se asigna el ticket' using errcode = '42501';
    end if;
    changes := array_append(
      changes,
      case when new.assignee_id is null then 'Responsable retirado' else 'Ticket asignado a soporte' end
    );
  end if;

  if new.status is distinct from old.status then
    changes := array_append(changes, 'Estado: ' || old.status || ' → ' || new.status);
  end if;

  if new.priority is distinct from old.priority then
    changes := array_append(changes, 'Prioridad: ' || old.priority || ' → ' || new.priority);
  end if;

  if cardinality(changes) > 0 then
    new.updated_at := clock_timestamp();
    insert into public.user_ticket_activity (ticket_id, kind, body)
      values (new.id, 'management', array_to_string(changes, ' · '));
  end if;

  return new;
end;
$$;

revoke all on function private.fornexa_log_ticket_management()
  from public, anon, authenticated;

-- 5. Single callable function for automatic closure (no extension/scheduler added).
create or replace function private.fornexa_close_resolved_tickets(
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auto_close_after constant interval := interval '24 hours';
  v_auto_close_hours integer := (extract(epoch from v_auto_close_after)::integer / 3600);
  v_closed_count integer := 0;
begin
  if p_now is null then
    raise exception 'p_now must not be null' using errcode = '22004';
  end if;

  perform set_config('fornexa.auto_close_active', 'on', true);

  with closed as (
    update public.user_tickets
    set status = 'Cerrado',
        resolved_at = null,
        updated_at = p_now
    where status = 'Resuelto'
      and resolved_at is not null
      and resolved_at <= p_now - v_auto_close_after
    returning id
  ),
  logged as (
    insert into public.user_ticket_activity (ticket_id, author_id, kind, body, created_at)
    select
      closed.id,
      null,
      'system',
      'Estado: Resuelto → Cerrado (cierre automático tras ' || v_auto_close_hours || ' h en Resuelto)',
      p_now
    from closed
    returning ticket_id
  )
  select count(*)::integer into v_closed_count from logged;

  perform set_config('fornexa.auto_close_active', '', true);

  return v_closed_count;
end;
$$;

revoke all on function private.fornexa_close_resolved_tickets(timestamptz)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function private.fornexa_close_resolved_tickets(timestamptz) to service_role;
  end if;
end
$$;

insert into public.fornexa_schema_migrations (version, description)
values ('20261201090000', 'Auto-close resolved user tickets after 24 hours')
on conflict (version) do nothing;

commit;
