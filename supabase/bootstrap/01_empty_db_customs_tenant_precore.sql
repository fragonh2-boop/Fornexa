-- Empty-database bootstrap (pre-core): ensures customs_messages and customs_events
-- include tenant_id before 20260807_customs_core.sql and 20260812_fornexa_operational_core.sql
-- replay on an empty database, without modifying 20260812 (preserving its 83 statements and audit digests).
-- Foreign keys to public.tenants and auth.users are added in 02_empty_db_customs_postcore_fks.sql after 20260812.

begin;

create table if not exists public.customs_cases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default '00000000-0000-4000-8000-000000000001',
  reference text not null,
  country_code char(2) not null default 'ES',
  direction text not null check (direction in ('import','export','transit')),
  system text not null,
  status text not null default 'draft',
  mrn text,
  declarant_eori text,
  representative_eori text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, reference)
);

create table if not exists public.customs_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default '00000000-0000-4000-8000-000000000001',
  case_id uuid not null references public.customs_cases(id) on delete cascade,
  correlation_id uuid not null default gen_random_uuid(),
  direction text not null check (direction in ('outbound','inbound')),
  system text not null,
  message_type text not null,
  environment text not null,
  status text not null default 'queued',
  xml_payload text not null,
  http_status integer,
  error_codes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists public.customs_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null default '00000000-0000-4000-8000-000000000001',
  case_id uuid not null references public.customs_cases(id) on delete cascade,
  event_type text not null,
  actor_id uuid,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Also safe if 20260807_customs_core.sql already ran ahead of bootstrap.
alter table public.customs_cases
  alter column tenant_id set default '00000000-0000-4000-8000-000000000001';

alter table public.customs_messages
  add column if not exists tenant_id uuid not null default '00000000-0000-4000-8000-000000000001';

alter table public.customs_events
  add column if not exists tenant_id uuid not null default '00000000-0000-4000-8000-000000000001';

commit;
