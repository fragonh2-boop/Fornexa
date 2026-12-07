-- Empty-database bootstrap (post-core): attaches the foreign-key constraints declared in
-- 20260812_fornexa_operational_core.sql onto customs_cases, customs_messages and customs_events
-- once public.tenants and auth.users exist, and verifies NOT NULL + RLS parity fail-closed.

begin;

alter table public.customs_cases
  alter column tenant_id set default '00000000-0000-4000-8000-000000000001';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'customs_cases_tenant_id_fkey') then
    alter table public.customs_cases
      add constraint customs_cases_tenant_id_fkey
      foreign key (tenant_id) references public.tenants(id) on delete restrict;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'customs_messages_tenant_id_fkey') then
    alter table public.customs_messages
      add constraint customs_messages_tenant_id_fkey
      foreign key (tenant_id) references public.tenants(id) on delete restrict;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'customs_events_tenant_id_fkey') then
    alter table public.customs_events
      add constraint customs_events_tenant_id_fkey
      foreign key (tenant_id) references public.tenants(id) on delete restrict;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'customs_events_actor_id_fkey') then
    alter table public.customs_events
      add constraint customs_events_actor_id_fkey
      foreign key (actor_id) references auth.users(id) on delete set null;
  end if;
end $$;

do $$
declare
  tbl text;
begin
  foreach tbl in array array['customs_cases', 'customs_messages', 'customs_events'] loop
    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = tbl
        and column_name = 'tenant_id'
        and data_type = 'uuid'
        and is_nullable = 'NO'
    ) then
      raise exception 'BOOT_FAIL: %.tenant_id uuid NOT NULL missing after bootstrap', tbl;
    end if;

    if not exists (
      select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = tbl and c.relrowsecurity
    ) then
      raise exception 'BOOT_FAIL: RLS disabled on public.%', tbl;
    end if;
  end loop;
end $$;

commit;
