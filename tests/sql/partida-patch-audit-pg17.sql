\set ON_ERROR_STOP on
-- Run ONLY against a freshly initialized local PG17, database fornexa_patch_audit_test.
-- Setup and migration are committed in this disposable database; test data rolls back.
-- Destroy the disposable cluster after use; never run on an existing project.
-- psql -X -v ON_ERROR_STOP=1 -d fornexa_patch_audit_test -f tests/sql/partida-patch-audit-pg17.sql
begin;
do $$ begin
  if current_database() <> 'fornexa_patch_audit_test'
    or current_setting('server_version_num')::integer not between 170000 and 179999
    or (inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet))
    or to_regnamespace('auth') is not null
    or to_regclass('public.orders') is not null
    or to_regclass('public.audit_events') is not null
    or exists(select 1 from pg_roles where rolname in ('anon','authenticated','service_role')) then
    raise exception 'DISPOSABLE_PG17_ONLY';
  end if;
end $$;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create table public.tenants(id uuid primary key);
create table public.tenant_members(tenant_id uuid not null references public.tenants(id),user_id uuid not null references auth.users(id),status text not null check (status in ('INVITED','ACTIVE','SUSPENDED')), role text not null check (role in ('OWNER','ADMIN','PLANNER','OPERATOR','DRIVER','VIEWER')),unique(tenant_id,user_id));
create table public.service_catalog(id uuid primary key,tenant_id uuid not null references public.tenants(id),code text not null,name text not null,unique(tenant_id,code));
create table public.orders(
  id uuid primary key, tenant_id uuid not null references public.tenants(id), business_id uuid not null default gen_random_uuid(), code text not null,
  status text not null check (status in ('DRAFT','READY','PARTIALLY_PLANNED','PLANNED','IN_TRANSIT','COMPLETED','CANCELLED')), service_id uuid references public.service_catalog(id) on delete set null, metadata jsonb not null default '{}',
  customer_reference text, packages integer check (packages is null or packages >= 0), gross_weight numeric(14,3) check (gross_weight is null or gross_weight >= 0), volume numeric(14,3) check (volume is null or volume >= 0),
  linear_meters numeric(14,3) check (linear_meters is null or linear_meters >= 0), goods_description text, requested_pickup_start timestamptz,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),adr jsonb not null default '{}',unique(tenant_id,code));
create table public.audit_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  entity_type text not null,
  entity_id uuid,
  business_id uuid,
  revision_id uuid,
  action text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  source_channel text not null default 'FORNEXA_WEB',
  device_id text,
  session_id text,
  ip_address inet,
  user_agent text,
  changed_fields text[] not null default '{}',
  before_data jsonb,
  after_data jsonb,
  reason text,
  correlation_id uuid not null default gen_random_uuid(),
  occurred_at timestamptz not null default now()
);
-- Mirrors the current exact unconditional orders_updated_at trigger.
create or replace function public.fornexa_set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
create trigger orders_set_updated_at before update on public.orders
for each row execute function public.fornexa_set_updated_at();
alter table public.tenant_members enable row level security;
alter table public.service_catalog enable row level security;
alter table public.orders enable row level security;
alter table public.audit_events enable row level security;

grant select on public.tenant_members,public.service_catalog to service_role;
grant select,update on public.orders to service_role;
grant select,insert on public.audit_events to service_role;
grant usage,select on sequence public.audit_events_id_seq to service_role;
commit;
\ir ../../supabase/migrations/20261231080000_order_patch_atomic_audit.sql
begin;
set local plpgsql.check_asserts = on;
insert into public.tenants values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000099');
insert into auth.users values ('00000000-0000-0000-0000-000000000002');
insert into public.tenant_members values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','ACTIVE','VIEWER');
insert into public.orders(id,tenant_id,business_id,code,status,customer_reference,requested_pickup_start)
values ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000004','FICT','READY','base','2026-12-30 14:37:00+00');
create function public.reject_fixture_audit() returns trigger language plpgsql as $$
begin
  if new.after_data->>'customer_reference' = 'fail' then raise exception 'FIXTURE_AUDIT_FAILURE'; end if;
  return new;
end $$;
create trigger fixture_audit_error before insert on public.audit_events for each row execute function public.reject_fixture_audit();
do $$ begin
  assert not has_function_privilege('anon','public.fornexa_patch_order_with_audit(uuid,uuid,uuid,text,jsonb,text,text)','execute');
  assert not has_function_privilege('authenticated','public.fornexa_patch_order_with_audit(uuid,uuid,uuid,text,jsonb,text,text)','execute');
  assert has_function_privilege('service_role','public.fornexa_patch_order_with_audit(uuid,uuid,uuid,text,jsonb,text,text)','execute');
end $$;
set local role service_role;
do $$
declare t uuid := '00000000-0000-0000-0000-000000000001'; a uuid := '00000000-0000-0000-0000-000000000002';
  o uuid := '00000000-0000-0000-0000-000000000003'; r jsonb; old jsonb; cnt bigint;
begin
  select to_jsonb(x) into old from public.orders x where id=o;
  begin
    perform public.fornexa_patch_order_with_audit(t,a,o,'READY','{"updated_at":"2026-12-31T10:00:00Z","customer_reference":"fail","status":"PLANNED","requested_pickup_start":null}',null,null);
    raise exception 'EXPECTED_FAILURE_NOT_RAISED';
  exception when others then
    if sqlerrm <> 'FIXTURE_AUDIT_FAILURE' then raise; end if;
  end;
  assert (select to_jsonb(x) from public.orders x where id=o) = old, 'failed audit must rollback all order fields';
  assert (select count(*) from public.audit_events)=0;
  r := public.fornexa_patch_order_with_audit(t,a,o,'READY','{"updated_at":"2026-12-31T10:00:00Z","customer_reference":"ok"}',null,null);
  assert r->>'customer_reference'='ok';
  assert (select requested_pickup_start from public.orders where id=o)='2026-12-30 14:37:00+00'::timestamptz;
  assert (select count(*) from public.audit_events)=1;
  assert (select before_data->>'customer_reference' from public.audit_events)='base';
  assert (select after_data->>'customer_reference' from public.audit_events)='ok';
  assert (r->>'updated_at')::timestamptz=(select updated_at from public.orders where id=o);
  assert (select (after_data->>'updated_at')::timestamptz from public.audit_events)=(select updated_at from public.orders where id=o);
  r := public.fornexa_patch_order_with_audit(t,a,o,'DRAFT','{"updated_at":"2026-12-31T11:00:00Z","status":"PLANNED"}',null,null);
  assert r is null and (select count(*) from public.audit_events)=1, 'stale CAS';
  r := public.fornexa_patch_order_with_audit(t,a,o,'READY','{"updated_at":"2026-12-31T12:00:00Z","status":"PLANNED","requested_pickup_start":null,"metadata":{"selected_services":["A"]}}',null,null);
  assert r->>'status'='PLANNED' and r->'requested_pickup_start'='null'::jsonb;
  assert (select count(*) from public.audit_events)=2;
  assert exists(select 1 from public.audit_events where action='STATUS_CHANGE' and
    before_data->>'requested_pickup_start' is not null and after_data->'requested_pickup_start'='null'::jsonb
    and after_data->'metadata'='{"selected_services":["A"]}'::jsonb);
  begin
    perform public.fornexa_patch_order_with_audit('00000000-0000-0000-0000-000000000099',a,o,'PLANNED','{"updated_at":"2026-12-31T13:00:00Z"}',null,null);
    raise exception 'EXPECTED_FORBIDDEN_NOT_RAISED';
  exception when others then if sqlerrm <> 'ORDER_PATCH_FORBIDDEN' then raise; end if; end;
  assert (select count(*) from public.audit_events)=2;
  -- Invalid optional IP is deliberately an audit failure: rollback, no silent save.
  select to_jsonb(x) into old from public.orders x where id=o;
  begin
    perform public.fornexa_patch_order_with_audit(t,a,o,'PLANNED','{"updated_at":"2026-12-31T14:00:00Z","customer_reference":"bad-ip"}',null,'not_an_ip');
    raise exception 'EXPECTED_IP_FAILURE_NOT_RAISED';
  exception when invalid_text_representation then null;
  end;
  assert (select to_jsonb(x) from public.orders x where id=o)=old;
  assert (select count(*) from public.audit_events)=2;
end $$;
rollback;
