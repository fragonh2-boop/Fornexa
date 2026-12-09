-- ============================================================================
-- MIGRATION: 20261208120000_wms_e2_replenishment_atomic.sql
-- DESCRIPTION: Single atomic E2 installation cut consolidating:
--              - DB rollout flag (OFF by default) and write-blocking triggers
--              - Replenishment core schema, indexes, constraints and RLS/grants
--              - Guarded E2 RPCs + guarded fornexa_wms_action dispatcher
--              - Strict E2 vs legacy E1/C3 task & idempotency separation
-- ATOMICITY CONTRACT:
--   - No outer BEGIN;/COMMIT; so Supabase CLI migration up (DDL + ledger in
--     one transaction), psql -1, node-postgres simple query, and single-owner
--     BEGIN...COMMIT runners all commit or roll back atomically.
--   - Statements 1+2 enforce pg_temp._e2_atomic_tx_guard (ON COMMIT DROP) so
--     non-transactional runners abort before creating any database object.
--   - Superseded unpublished E2 files are archived only in local artifacts.
-- ============================================================================

create temp table _e2_atomic_tx_guard (ok boolean) on commit drop;

do $e2_tx_guard$
begin
  if to_regclass('pg_temp._e2_atomic_tx_guard') is null then
    raise exception 'WMS_E2_SINGLE_TRANSACTION_REQUIRED';
  end if;
end
$e2_tx_guard$;

create temp table _e2_atomic_pre_stock (
  table_name text primary key,
  row_count bigint not null,
  sum_primary numeric not null,
  sum_secondary numeric not null,
  invariant_sha256 text not null
) on commit drop;

do $e2_atomic_precheck$
declare
  v_cnt bigint;
  v_s1 numeric;
  v_s2 numeric;
  v_sha text;
begin
  if to_regclass('public.inventory_quants') is not null then
    lock table public.inventory_quants in share row exclusive mode;
    select count(*),
           coalesce(sum(quantity_on_hand), 0),
           coalesce(sum(quantity_reserved), 0),
           encode(sha256(convert_to(coalesce(jsonb_agg((to_jsonb(q) - array['received_at', 'updated_at']) order by q.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.inventory_quants q;
    insert into _e2_atomic_pre_stock values ('inventory_quants', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.inventory_movements') is not null then
    lock table public.inventory_movements in share row exclusive mode;
    select count(*),
           coalesce(sum(quantity), 0),
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) order by m.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.inventory_movements m;
    insert into _e2_atomic_pre_stock values ('inventory_movements', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.stock_reservations') is not null then
    lock table public.stock_reservations in share row exclusive mode;
    select count(*),
           coalesce(sum(quantity), 0),
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg((to_jsonb(r) - array['reference_type', 'reference_id']) order by r.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.stock_reservations r;
    insert into _e2_atomic_pre_stock values ('stock_reservations', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.warehouse_tasks') is not null then
    lock table public.warehouse_tasks in share row exclusive mode;
    select count(*),
           coalesce(sum(coalesce(quantity, 0)), 0),
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg((to_jsonb(t) - array['proposal_id']) order by t.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.warehouse_tasks t;
    insert into _e2_atomic_pre_stock values ('warehouse_tasks', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.handling_units') is not null then
    lock table public.handling_units in share row exclusive mode;
    select count(*),
           0,
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(h) order by h.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.handling_units h;
    insert into _e2_atomic_pre_stock values ('handling_units', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.handling_unit_contents') is not null then
    lock table public.handling_unit_contents in share row exclusive mode;
    select count(*),
           coalesce(sum(quantity), 0),
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(c) order by c.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.handling_unit_contents c;
    insert into _e2_atomic_pre_stock values ('handling_unit_contents', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.warehouse_behavior_policies') is not null then
    lock table public.warehouse_behavior_policies in share row exclusive mode;
    select count(*),
           0,
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(p) order by p.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.warehouse_behavior_policies p;
    insert into _e2_atomic_pre_stock values ('warehouse_behavior_policies', v_cnt, v_s1, v_s2, v_sha);
  end if;

  if to_regclass('public.warehouse_resources') is not null then
    lock table public.warehouse_resources in share row exclusive mode;
    select count(*),
           0,
           0,
           encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(res) order by res.id)::text, '[]'), 'UTF8')), 'hex')
      into v_cnt, v_s1, v_s2, v_sha
      from public.warehouse_resources res;
    insert into _e2_atomic_pre_stock values ('warehouse_resources', v_cnt, v_s1, v_s2, v_sha);
  end if;
end
$e2_atomic_precheck$;

-- ── 1. Migration-owner DB rollout flag (OFF by default, fail-closed) ─────────
create schema if not exists private;

create table if not exists private.wms_rollout_flags (
  flag_key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table private.wms_rollout_flags enable row level security;

revoke all on table private.wms_rollout_flags from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on table private.wms_rollout_flags from service_role';
  end if;
end
$$;

insert into private.wms_rollout_flags (flag_key, enabled)
values ('wms_e2_enabled', false)
on conflict (flag_key) do nothing;

-- ── 2. Direct DML/TRUNCATE guard on E2-owned tables while flag is OFF ─────────
-- Triggers are attached exclusively to public.wms_proposals and
-- public.replenishment_rules so existing E1/C3 tables remain untouched and
-- rollback-wms-e2-core.sql drops them cleanly without leaving broken references.
create or replace function private.fornexa_wms_e2_table_rollout_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(
    (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
    false
  ) then
    raise exception 'WMS_E2_DISABLED';
  end if;
  if tg_level = 'STATEMENT' then
    return null;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function private.fornexa_wms_e2_table_rollout_guard() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function private.fornexa_wms_e2_table_rollout_guard() from service_role';
  end if;
end
$$;

-- A quant is physical stock belonging to one HU (NULL means loose stock).
-- The former key collapsed different pallets of the same lot in one bin.
-- Existing rows satisfy the stronger old key, so widening it loses no rows.
alter table public.inventory_quants
  drop constraint if exists inventory_quants_bin_id_product_id_owner_party_id_batch_num_key;
do $$ begin
  if not exists (select 1 from pg_constraint
    where conrelid = 'public.inventory_quants'::regclass and conname = 'uq_inventory_quant_hu') then
    alter table public.inventory_quants add constraint uq_inventory_quant_hu
      unique nulls not distinct (tenant_id, bin_id, product_id, owner_party_id, batch_number, serial_number, stock_status, hu_id);
  end if;
end $$;

-- ── 1. Replenishment Rules Table ─────────────────────────────────────────────
create table if not exists public.replenishment_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  warehouse_id uuid not null,
  product_id uuid not null,
  destination_bin_id uuid not null,
  min_quantity numeric(12,3) not null default 0,
  max_quantity numeric(12,3) not null,
  reorder_quantity numeric(12,3) not null default 1,
  consolidation text not null default 'YES',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint chk_replenishment_min_qty check (min_quantity >= 0),
  constraint chk_replenishment_max_qty check (max_quantity > min_quantity),
  constraint chk_replenishment_reorder_qty check (reorder_quantity > 0),
  constraint chk_replenishment_consolidation check (consolidation in ('NO', 'YES', 'BY_BATCH')),
  constraint uq_replenishment_tenant_id unique (tenant_id, id),
  constraint uq_replenishment_rule_target unique (tenant_id, warehouse_id, product_id, destination_bin_id),
  constraint fk_replenishment_warehouse foreign key (tenant_id, warehouse_id) references public.warehouses(tenant_id, id) on delete restrict,
  constraint fk_replenishment_product foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete restrict,
  constraint fk_replenishment_dest_bin foreign key (tenant_id, destination_bin_id) references public.warehouse_bins(tenant_id, id) on delete restrict
);

drop trigger if exists trg_00_wms_e2_rollout_guard_rules on public.replenishment_rules;
create trigger trg_00_wms_e2_rollout_guard_rules
  before insert or update or delete on public.replenishment_rules
  for each row execute function private.fornexa_wms_e2_table_rollout_guard();

drop trigger if exists trg_00_wms_e2_rollout_guard_rules_truncate on public.replenishment_rules;
create trigger trg_00_wms_e2_rollout_guard_rules_truncate
  before truncate on public.replenishment_rules
  for each statement execute function private.fornexa_wms_e2_table_rollout_guard();

drop trigger if exists trg_replenishment_rules_updated_at on public.replenishment_rules;
create trigger trg_replenishment_rules_updated_at
  before update on public.replenishment_rules
  for each row execute function public.fornexa_set_updated_at();

-- ── 2. WMS Replenishment Proposals Table ──────────────────────────────────────
create table if not exists public.wms_proposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  warehouse_id uuid not null,
  rule_id uuid,
  order_id uuid,
  proposal_type text not null default 'REPLENISHMENT',
  product_id uuid not null,
  batch_number text,
  source_bin_id uuid not null,
  source_hu_id uuid,
  source_quant_id uuid not null,
  destination_bin_id uuid not null,
  target_hu_id uuid,
  suggested_quantity numeric(12,3) not null,
  uom text not null default 'UN',
  status text not null default 'DRAFT',
  task_id uuid,
  idempotency_key text,
  idempotency_fingerprint text,
  execution_result jsonb,
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  executed_by uuid references auth.users(id) on delete set null,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint chk_proposal_qty check (suggested_quantity > 0),
  constraint chk_proposal_status check (status in ('DRAFT', 'APPROVED', 'REJECTED', 'EXECUTED', 'CANCELLED')),
  constraint chk_proposal_type check (proposal_type in ('REPLENISHMENT', 'RELOCATION', 'CONSOLIDATION')),
  constraint uq_wms_proposals_tenant_id unique (tenant_id, id),
  constraint fk_proposal_warehouse foreign key (tenant_id, warehouse_id) references public.warehouses(tenant_id, id) on delete restrict,
  constraint fk_proposal_product foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete restrict,
  constraint fk_proposal_rule foreign key (tenant_id, rule_id) references public.replenishment_rules(tenant_id, id) on delete restrict,
  constraint fk_proposal_source_hu foreign key (tenant_id, source_hu_id) references public.handling_units(tenant_id, id) on delete restrict,
  constraint fk_proposal_target_hu foreign key (tenant_id, target_hu_id) references public.handling_units(tenant_id, id) on delete restrict,
  constraint fk_proposal_source_quant foreign key (tenant_id, source_quant_id) references public.inventory_quants(tenant_id, id) on delete restrict,
  constraint fk_proposal_task foreign key (tenant_id, task_id) references public.warehouse_tasks(tenant_id, id) on delete restrict,
  constraint fk_proposal_src_bin foreign key (tenant_id, source_bin_id) references public.warehouse_bins(tenant_id, id) on delete restrict,
  constraint fk_proposal_dest_bin foreign key (tenant_id, destination_bin_id) references public.warehouse_bins(tenant_id, id) on delete restrict
);

drop trigger if exists trg_00_wms_e2_rollout_guard_proposals on public.wms_proposals;
create trigger trg_00_wms_e2_rollout_guard_proposals
  before insert or update or delete on public.wms_proposals
  for each row execute function private.fornexa_wms_e2_table_rollout_guard();

drop trigger if exists trg_00_wms_e2_rollout_guard_proposals_truncate on public.wms_proposals;
create trigger trg_00_wms_e2_rollout_guard_proposals_truncate
  before truncate on public.wms_proposals
  for each statement execute function private.fornexa_wms_e2_table_rollout_guard();

drop trigger if exists trg_wms_proposals_updated_at on public.wms_proposals;
create trigger trg_wms_proposals_updated_at
  before update on public.wms_proposals
  for each row execute function public.fornexa_set_updated_at();

-- Partial unique indices:
create unique index if not exists uq_wms_proposals_active_rule
  on public.wms_proposals (tenant_id, warehouse_id, product_id, destination_bin_id)
  where status in ('DRAFT', 'APPROVED') and rule_id is not null and order_id is null;

create unique index if not exists uq_wms_proposals_active_order
  on public.wms_proposals (tenant_id, warehouse_id, product_id, destination_bin_id, order_id)
  where status in ('DRAFT', 'APPROVED') and order_id is not null;

-- ── 3. Proposal Bins Validation Trigger ───────────────────────────────────────
create or replace function public.fornexa_validate_proposal_bins()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src_wh uuid;
  v_dest_wh uuid;
begin
  select warehouse_id into v_src_wh
    from public.warehouse_bins
   where tenant_id = new.tenant_id and id = new.source_bin_id;
  if v_src_wh is distinct from new.warehouse_id then
    raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
  end if;

  select warehouse_id into v_dest_wh
    from public.warehouse_bins
   where tenant_id = new.tenant_id and id = new.destination_bin_id;
  if v_dest_wh is distinct from new.warehouse_id then
    raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
  end if;

  if new.source_bin_id = new.destination_bin_id then
    raise exception 'WMS_SAME_BIN_INVALID';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_proposal_bins on public.wms_proposals;
create trigger trg_validate_proposal_bins
  before insert or update of source_bin_id, destination_bin_id, warehouse_id on public.wms_proposals
  for each row execute function public.fornexa_validate_proposal_bins();
revoke all on function public.fornexa_validate_proposal_bins() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.fornexa_validate_proposal_bins() from service_role';
  end if;
end $$;

-- ── 3b. Cascade Rule Deactivation Trigger ───────────────────────────────────────
create or replace function public.fornexa_wms_cascade_rule_deactivation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.active = true and new.active = false then
    update public.wms_proposals
       set status = 'CANCELLED',
           rejection_reason = 'RULE_DEACTIVATED',
           updated_at = now()
     where tenant_id = new.tenant_id
       and rule_id = new.id
       and status = 'DRAFT';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_cascade_rule_deactivation on public.replenishment_rules;
create trigger trg_cascade_rule_deactivation
  after update of active on public.replenishment_rules
  for each row execute function public.fornexa_wms_cascade_rule_deactivation();
revoke all on function public.fornexa_wms_cascade_rule_deactivation() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.fornexa_wms_cascade_rule_deactivation() from service_role';
  end if;
end $$;

-- ── 4. Extension on inventory_quants: Immutable received_at ──────────────────
alter table public.inventory_quants
  add column if not exists received_at timestamptz;

update public.inventory_quants q
   set received_at = coalesce(
     (select min(coalesce(im.completed_at, im.created_at))
        from public.inventory_movements im
       where im.tenant_id = q.tenant_id
         and im.warehouse_id = q.warehouse_id
         and im.product_id = q.product_id
         and im.destination_bin_id = q.bin_id
         and im.movement_type in ('RECEIPT', 'PUTAWAY')
         and (q.batch_number is null or im.batch_number = q.batch_number)),
     (select min(coalesce(im.completed_at, im.created_at))
        from public.inventory_movements im
       where im.tenant_id = q.tenant_id
         and im.warehouse_id = q.warehouse_id
         and im.product_id = q.product_id
         and im.movement_type in ('RECEIPT', 'PUTAWAY')
         and (q.batch_number is null or im.batch_number = q.batch_number)),
     q.created_at
   )
 where q.received_at is null;

create index if not exists inventory_quants_rotation_idx
  on public.inventory_quants(tenant_id, warehouse_id, product_id, stock_status, flow_state, expiry_date, received_at);

create or replace function public.fornexa_protect_quant_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.received_at is not null and new.received_at > old.received_at then
    raise exception 'WMS_IMMUTABLE_RECEIVED_AT';
  end if;
  if old.received_at is not null and new.received_at is null then
    raise exception 'WMS_IMMUTABLE_RECEIVED_AT';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_inventory_quants_received_at on public.inventory_quants;
create trigger trg_protect_inventory_quants_received_at
  before update on public.inventory_quants
  for each row execute function public.fornexa_protect_quant_received_at();
revoke all on function public.fornexa_protect_quant_received_at() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.fornexa_protect_quant_received_at() from service_role';
  end if;
end $$;

-- ── 5. Extension on stock_reservations: Reference to Proposals ─────────────────
alter table public.stock_reservations
  add column if not exists reference_type text default 'ORDER',
  add column if not exists reference_id uuid;

alter table public.stock_reservations
  drop constraint if exists chk_stock_reservations_reference_type;

alter table public.stock_reservations
  add constraint chk_stock_reservations_reference_type
  check (reference_type in ('ORDER', 'REPLENISHMENT_PROPOSAL', 'MANUAL'));

create index if not exists stock_reservations_ref_idx
  on public.stock_reservations(tenant_id, reference_type, reference_id)
  where reference_id is not null;

-- ── 6. Extension on warehouse_tasks: Proposal Linkage ─────────────────────────
alter table public.warehouse_tasks
  add column if not exists proposal_id uuid;

alter table public.warehouse_tasks
  drop constraint if exists fk_warehouse_tasks_proposal;

alter table public.warehouse_tasks
  add constraint fk_warehouse_tasks_proposal
  foreign key (tenant_id, proposal_id)
  references public.wms_proposals(tenant_id, id)
  on delete restrict;

-- ── 7. Row Level Security & Grants ───────────────────────────────────────────
alter table public.replenishment_rules enable row level security;
alter table public.wms_proposals enable row level security;

drop policy if exists replenishment_rules_tenant_isolation on public.replenishment_rules;
create policy replenishment_rules_tenant_isolation on public.replenishment_rules
  for all using (fornexa_has_tenant_access(tenant_id));

drop policy if exists wms_proposals_tenant_isolation on public.wms_proposals;
create policy wms_proposals_tenant_isolation on public.wms_proposals
  for all using (fornexa_has_tenant_access(tenant_id));

revoke all on public.replenishment_rules from public, anon;
revoke all on public.wms_proposals from public, anon;
revoke insert, update, delete, truncate, references, trigger on public.replenishment_rules from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.wms_proposals from authenticated;
grant select on public.replenishment_rules to authenticated;
grant select on public.wms_proposals to authenticated;

-- ── 1. RPC: fornexa_wms_evaluate_replenishment ──────────────────────────────
create or replace function public.fornexa_wms_evaluate_replenishment(
  p_tenant uuid,
  p_actor uuid,
  p_warehouse_id uuid,
  p_rule_id uuid default null,
  p_product_id uuid default null,
  p_dest_bin_id uuid default null,
  p_order_id uuid default null,
  p_requested_qty numeric default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_r record;
  v_stock_fisico_libre numeric(12,3);
  v_stock_en_transito numeric(12,3);
  v_stock_destino numeric(12,3);
  v_deficit numeric(12,3);
  v_multiplo_inferior numeric(12,3);
  v_suggested_qty numeric(12,3);
  v_policy jsonb;
  v_rotation text;
  v_consolidation text;
  v_dest_bin public.warehouse_bins;
  v_candidate_quant public.inventory_quants;
  v_prod public.products;
  v_status text;
  v_rejection_reason text;
  v_target_hu_id uuid;
  v_incoming_pallets_delta integer;
  v_dest_hu_id uuid;
  v_cur_weight numeric(12,3);
  v_transit_weight numeric(12,3);
  v_incoming_weight numeric(12,3);
  v_cur_vol numeric(12,4);
  v_transit_vol numeric(12,4);
  v_incoming_vol numeric(12,4);
  v_cur_pallets integer;
  v_transit_pallets integer;
  v_has_diff_product boolean;
  v_has_any_stock boolean;
  v_proposal public.wms_proposals;
  v_proposals jsonb := '[]'::jsonb;
begin
  -- Validate actor role
  select tm.role into v_role
    from public.tenant_members tm
   where tm.tenant_id = p_tenant
     and tm.user_id = p_actor
     and tm.status = 'ACTIVE'
     and tm.role in ('OWNER','ADMIN','PLANNER');

  if v_role is null then
    raise exception 'WMS_FORBIDDEN';
  end if;

  if not coalesce(
    (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
    false
  ) then
    raise exception 'WMS_E2_DISABLED';
  end if;

  -- Validate warehouse
  if not exists (select 1 from public.warehouses where tenant_id = p_tenant and id = p_warehouse_id) then
    raise exception 'WMS_FORBIDDEN';
  end if;

  -- Iterate over candidate rules with FOR UPDATE concurrency protection
  for v_r in
    select *
      from public.replenishment_rules
     where tenant_id = p_tenant
       and warehouse_id = p_warehouse_id
       and active = true
       and (p_rule_id is null or id = p_rule_id)
       and (p_product_id is null or product_id = p_product_id)
       and (p_dest_bin_id is null or destination_bin_id = p_dest_bin_id)
     order by created_at asc
     for update
  loop
    -- MUST-SQL-3 Convergence check: skip if active proposal already exists for this rule or order
    if exists (
      select 1
        from public.wms_proposals wp
       where wp.tenant_id = p_tenant
         and wp.warehouse_id = v_r.warehouse_id
         and wp.product_id = v_r.product_id
         and wp.destination_bin_id = v_r.destination_bin_id
         and wp.status in ('DRAFT', 'APPROVED')
         and (
           (p_order_id is null and wp.order_id is null and wp.rule_id = v_r.id)
           or (p_order_id is not null and wp.order_id = p_order_id)
         )
    ) then
      continue;
    end if;

    -- Calculate destination free physical stock
    select coalesce(sum(iq.quantity_on_hand - iq.quantity_reserved), 0)
      into v_stock_fisico_libre
      from public.inventory_quants iq
     where iq.tenant_id = p_tenant
       and iq.bin_id = v_r.destination_bin_id
       and iq.product_id = v_r.product_id
       and iq.stock_status in ('AVAILABLE','RESERVED')
       and (iq.flow_state is null or iq.flow_state in ('STORED','RESERVED'));

    -- Calculate destination in-transit stock
    select coalesce(sum(wp.suggested_quantity), 0)
      into v_stock_en_transito
      from public.wms_proposals wp
     where wp.tenant_id = p_tenant
       and wp.destination_bin_id = v_r.destination_bin_id
       and wp.product_id = v_r.product_id
       and wp.status in ('DRAFT', 'APPROVED');

    v_stock_destino := v_stock_fisico_libre + v_stock_en_transito;

    -- Determine suggested quantity: order-demand driven or min/max triggered
    if p_order_id is not null and p_requested_qty is not null and p_requested_qty > 0 then
      v_suggested_qty := p_requested_qty;
    else
      if v_stock_destino <= v_r.min_quantity then
        v_deficit := v_r.max_quantity - v_stock_destino;
        v_multiplo_inferior := floor(v_deficit / v_r.reorder_quantity) * v_r.reorder_quantity;
        if v_multiplo_inferior > 0 then
          v_suggested_qty := v_multiplo_inferior;
        else
          v_suggested_qty := least(v_r.reorder_quantity, v_deficit);
        end if;
      else
        v_suggested_qty := 0;
      end if;
    end if;

    if v_suggested_qty <= 0 then
      continue;
    end if;

    -- Effective warehouse policy
    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_r.warehouse_id, null, v_r.product_id);
    v_rotation := coalesce(v_policy->>'rotation', 'FEFO');
    v_consolidation := coalesce(v_r.consolidation, v_policy->>'consolidation', 'YES');

    -- Check destination bin with FOR UPDATE concurrency lock
    select * into v_dest_bin
      from public.warehouse_bins
     where tenant_id = p_tenant
       and id = v_r.destination_bin_id
       and is_active = true
       and is_blocked = false
     for update;

    if not found then
      continue;
    end if;

    -- Check destination stock state for consolidation
    select exists (
      select 1 from public.inventory_quants
       where tenant_id = p_tenant
         and bin_id = v_r.destination_bin_id
         and product_id <> v_r.product_id
         and quantity_on_hand > 0
    ) into v_has_diff_product;

    select exists (
      select 1 from public.inventory_quants
       where tenant_id = p_tenant
         and bin_id = v_r.destination_bin_id
         and quantity_on_hand > 0
    ) into v_has_any_stock;

    v_status := 'DRAFT';
    v_rejection_reason := null;

    if v_consolidation = 'NO' and v_has_any_stock then
      v_status := 'REJECTED';
      v_rejection_reason := 'WMS_CONSOLIDATION_CONFLICT';
    elsif v_consolidation = 'YES' and v_has_diff_product then
      v_status := 'REJECTED';
      v_rejection_reason := 'WMS_CONSOLIDATION_CONFLICT';
    end if;

    -- Select candidate source quant according to rotation policy (MUST-SQL-3 & SHOULD-SQL-1)
    select iq.* into v_candidate_quant
      from public.inventory_quants iq
      join public.warehouse_bins wb on wb.tenant_id = iq.tenant_id and wb.id = iq.bin_id
     where iq.tenant_id = p_tenant
       and iq.warehouse_id = v_r.warehouse_id
       and iq.product_id = v_r.product_id
       and iq.stock_status = 'AVAILABLE'
       and (iq.flow_state is null or iq.flow_state in ('STORED', 'RESERVED'))
       and (iq.quantity_on_hand - iq.quantity_reserved) >= v_suggested_qty
       and iq.bin_id <> v_r.destination_bin_id
       and wb.is_active = true
       and wb.is_blocked = false
     order by
       case when v_rotation = 'FIFO' then iq.received_at end asc nulls first,
       case when v_rotation = 'FEFO' then iq.expiry_date end asc nulls last,
       case when v_rotation = 'FEFO' then iq.received_at end asc nulls first,
       case when v_rotation = 'LIFO' then iq.received_at end desc nulls last,
       case when v_rotation = 'LIFO' then iq.id end desc,
       iq.created_at asc,
       iq.id asc
     limit 1;

    if v_candidate_quant.id is null then
      if p_rule_id is not null then
        raise exception 'WMS_NO_SOURCE_STOCK';
      end if;
      continue;
    end if;

    -- Check BY_BATCH consolidation mode against candidate batch
    if v_consolidation = 'BY_BATCH' then
      if exists (
        select 1 from public.inventory_quants
         where tenant_id = p_tenant
           and bin_id = v_r.destination_bin_id
           and product_id = v_r.product_id
           and quantity_on_hand > 0
           and batch_number is distinct from v_candidate_quant.batch_number
      ) then
        v_status := 'REJECTED';
        v_rejection_reason := 'WMS_LOT_MIX_FORBIDDEN';
      end if;
    end if;

    -- Determine target_hu_id and incoming pallet delta (MUST-SQL-2: valid FK or null)
    if v_candidate_quant.hu_id is not null and v_candidate_quant.quantity_on_hand = v_suggested_qty then
      v_target_hu_id := v_candidate_quant.hu_id;
      v_incoming_pallets_delta := case when v_candidate_quant.bin_id <> v_r.destination_bin_id then 1 else 0 end;
    else
      select hu_id into v_dest_hu_id
        from public.inventory_quants
       where tenant_id = p_tenant
         and bin_id = v_r.destination_bin_id
         and hu_id is not null
         and quantity_on_hand > 0
       limit 1;

      if v_dest_hu_id is not null and v_consolidation in ('YES', 'BY_BATCH') then
        v_target_hu_id := v_dest_hu_id;
        v_incoming_pallets_delta := 0;
      else
        v_target_hu_id := null;
        v_incoming_pallets_delta := 0;
      end if;
    end if;

    -- Physical Bin Capacity check (MUST-SQL-2 & N1)
    select * into v_prod
      from public.products
     where tenant_id = p_tenant and id = v_r.product_id;

    -- 1. Weight check
    if v_dest_bin.max_weight_kg is not null then
      if v_candidate_quant.hu_id is not null and v_candidate_quant.quantity_on_hand = v_suggested_qty then
        select gross_weight_kg into v_incoming_weight
          from public.handling_units
         where tenant_id = p_tenant and id = v_candidate_quant.hu_id;
      else
        v_incoming_weight := null;
      end if;

      if v_incoming_weight is null then
        if v_prod.gross_weight_kg is not null then
          v_incoming_weight := v_suggested_qty * v_prod.gross_weight_kg;
        else
          v_status := 'REJECTED';
          v_rejection_reason := 'WMS_BIN_CAPACITY';
        end if;
      end if;

      if v_status <> 'REJECTED' then
        select coalesce(sum(iq.quantity_on_hand * coalesce(p.gross_weight_kg, 0)), 0)
          into v_cur_weight
          from public.inventory_quants iq
          join public.products p on p.tenant_id = iq.tenant_id and p.id = iq.product_id
         where iq.tenant_id = p_tenant
           and iq.bin_id = v_r.destination_bin_id
           and iq.quantity_on_hand > 0;

        select coalesce(sum(wp.suggested_quantity * coalesce(p.gross_weight_kg, 0)), 0)
          into v_transit_weight
          from public.wms_proposals wp
          join public.products p on p.tenant_id = wp.tenant_id and p.id = wp.product_id
         where wp.tenant_id = p_tenant
           and wp.destination_bin_id = v_r.destination_bin_id
           and wp.status in ('DRAFT', 'APPROVED');

        if (v_cur_weight + v_transit_weight + v_incoming_weight) > v_dest_bin.max_weight_kg then
          v_status := 'REJECTED';
          v_rejection_reason := 'WMS_BIN_CAPACITY';
        end if;
      end if;
    end if;

    -- 2. Volume check
    if v_dest_bin.max_volume_m3 is not null then
      if v_candidate_quant.hu_id is not null and v_candidate_quant.quantity_on_hand = v_suggested_qty then
        select volume_m3 into v_incoming_vol
          from public.handling_units
         where tenant_id = p_tenant and id = v_candidate_quant.hu_id;
      else
        v_incoming_vol := null;
      end if;

      if v_incoming_vol is null then
        if v_prod.volume_m3 is not null then
          v_incoming_vol := v_suggested_qty * v_prod.volume_m3;
        else
          v_status := 'REJECTED';
          v_rejection_reason := 'WMS_BIN_CAPACITY';
        end if;
      end if;

      if v_status <> 'REJECTED' then
        select coalesce(sum(iq.quantity_on_hand * coalesce(p.volume_m3, 0)), 0)
          into v_cur_vol
          from public.inventory_quants iq
          join public.products p on p.tenant_id = iq.tenant_id and p.id = iq.product_id
         where iq.tenant_id = p_tenant
           and iq.bin_id = v_r.destination_bin_id
           and iq.quantity_on_hand > 0;

        select coalesce(sum(wp.suggested_quantity * coalesce(p.volume_m3, 0)), 0)
          into v_transit_vol
          from public.wms_proposals wp
          join public.products p on p.tenant_id = wp.tenant_id and p.id = wp.product_id
         where wp.tenant_id = p_tenant
           and wp.destination_bin_id = v_r.destination_bin_id
           and wp.status in ('DRAFT', 'APPROVED');

        if (v_cur_vol + v_transit_vol + v_incoming_vol) > v_dest_bin.max_volume_m3 then
          v_status := 'REJECTED';
          v_rejection_reason := 'WMS_BIN_CAPACITY';
        end if;
      end if;
    end if;

    -- 3. Pallet check
    if v_dest_bin.max_pallets > 0 then
      select count(distinct hu_id)
        into v_cur_pallets
        from public.inventory_quants
       where tenant_id = p_tenant
         and bin_id = v_r.destination_bin_id
         and hu_id is not null
         and quantity_on_hand > 0;

      select count(distinct coalesce(wp.target_hu_id, wp.source_hu_id))
        into v_transit_pallets
        from public.wms_proposals wp
       where wp.tenant_id = p_tenant
         and wp.destination_bin_id = v_r.destination_bin_id
         and wp.status in ('DRAFT', 'APPROVED')
         and coalesce(wp.target_hu_id, wp.source_hu_id) is not null
         and not exists (
           select 1 from public.inventory_quants iq
            where iq.tenant_id = p_tenant
              and iq.bin_id = v_r.destination_bin_id
              and iq.hu_id = coalesce(wp.target_hu_id, wp.source_hu_id)
              and iq.quantity_on_hand > 0
         );

      if (v_cur_pallets + v_transit_pallets + v_incoming_pallets_delta) > v_dest_bin.max_pallets then
        v_status := 'REJECTED';
        v_rejection_reason := 'WMS_BIN_CAPACITY';
      end if;
    end if;

    -- Insert proposal
    insert into public.wms_proposals (
      tenant_id, warehouse_id, rule_id, order_id, product_id,
      batch_number, source_bin_id, source_hu_id, source_quant_id,
      destination_bin_id, target_hu_id, suggested_quantity, uom,
      status, rejection_reason, created_by
    ) values (
      p_tenant, v_r.warehouse_id, v_r.id, p_order_id, v_r.product_id,
      v_candidate_quant.batch_number, v_candidate_quant.bin_id, v_candidate_quant.hu_id, v_candidate_quant.id,
      v_r.destination_bin_id, v_target_hu_id, v_suggested_qty, v_candidate_quant.uom,
      v_status, v_rejection_reason, p_actor
    ) returning * into v_proposal;

    -- Audit event
    insert into public.audit_events (
      tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data
    ) values (
      p_tenant, 'WMS_PROPOSAL', v_proposal.id, 'CREATE_PROPOSAL', p_actor, 'FORNEXA_WMS',
      null, to_jsonb(v_proposal)
    );

    v_proposals := v_proposals || jsonb_build_array(to_jsonb(v_proposal));
  end loop;

  return jsonb_build_object(
    'ok', true,
    'proposals', v_proposals,
    'count', jsonb_array_length(v_proposals)
  );
end;
$$;

revoke all on function public.fornexa_wms_evaluate_replenishment(uuid, uuid, uuid, uuid, uuid, uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.fornexa_wms_evaluate_replenishment(uuid, uuid, uuid, uuid, uuid, uuid, uuid, numeric) to service_role;

-- ── 2. RPC: fornexa_wms_approve_proposal ────────────────────────────────────
create or replace function public.fornexa_wms_approve_proposal(
  p_tenant uuid,
  p_actor uuid,
  p_proposal_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_proposal public.wms_proposals;
  v_quant public.inventory_quants;
  v_res public.stock_reservations;
  v_task public.warehouse_tasks;
begin
  -- Validate actor role
  select tm.role into v_role
    from public.tenant_members tm
   where tm.tenant_id = p_tenant
     and tm.user_id = p_actor
     and tm.status = 'ACTIVE'
     and tm.role in ('OWNER','ADMIN','PLANNER');

  if v_role is null then
    raise exception 'WMS_FORBIDDEN';
  end if;

  if not coalesce(
    (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
    false
  ) then
    raise exception 'WMS_E2_DISABLED';
  end if;

  -- Lock proposal
  select * into v_proposal
    from public.wms_proposals
   where tenant_id = p_tenant
     and id = p_proposal_id
     for update;

  if not found then
    raise exception 'WMS_NOT_FOUND';
  end if;

  if v_proposal.status <> 'DRAFT' then
    raise exception 'WMS_INVALID_STATE';
  end if;

  -- Lock source quant
  select * into v_quant
    from public.inventory_quants
   where tenant_id = p_tenant
     and id = v_proposal.source_quant_id
     for update;

  if not found or v_quant.stock_status not in ('AVAILABLE', 'RESERVED')
     or (v_quant.flow_state is not null and v_quant.flow_state not in ('STORED', 'RESERVED')) then
    raise exception 'WMS_NO_SOURCE_STOCK';
  end if;

  if (v_quant.quantity_on_hand - v_quant.quantity_reserved) < v_proposal.suggested_quantity then
    raise exception 'WMS_NO_SOURCE_STOCK';
  end if;

  -- Update source quant reserved quantity
  update public.inventory_quants
     set quantity_reserved = quantity_reserved + v_proposal.suggested_quantity,
         flow_state = case when flow_state = 'STORED' then 'RESERVED' else flow_state end,
         updated_at = now()
   where id = v_quant.id;

  -- Create HELD reservation (MUST-SQL-1: strictly real columns)
  insert into public.stock_reservations (
    tenant_id, quant_id, hu_id, order_id, batch_number, serial_number, quantity, uom,
    status, reference_type, reference_id, created_by
  ) values (
    p_tenant, v_proposal.source_quant_id, v_proposal.source_hu_id, v_proposal.order_id,
    v_proposal.batch_number, v_quant.serial_number, v_proposal.suggested_quantity, v_proposal.uom,
    'HELD', 'REPLENISHMENT_PROPOSAL', v_proposal.id, p_actor
  ) returning * into v_res;

  -- Create warehouse task (MUST-SQL-1: strictly real columns)
  insert into public.warehouse_tasks (
    tenant_id, warehouse_id, task_type, state, priority,
    source_bin_id, destination_bin_id, hu_id, product_id,
    quantity, uom, proposal_id
  ) values (
    p_tenant, v_proposal.warehouse_id, 'REPLENISH', 'READY', 10,
    v_proposal.source_bin_id, v_proposal.destination_bin_id,
    coalesce(v_proposal.target_hu_id, v_proposal.source_hu_id),
    v_proposal.product_id, v_proposal.suggested_quantity, v_proposal.uom,
    v_proposal.id
  ) returning * into v_task;

  -- Update proposal status
  update public.wms_proposals
     set status = 'APPROVED',
         approved_by = p_actor,
         task_id = v_task.id,
         updated_at = now()
   where id = v_proposal.id;

  -- Audit event
  insert into public.audit_events (
    tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data
  ) values (
    p_tenant, 'WMS_PROPOSAL', v_proposal.id, 'APPROVE_PROPOSAL', p_actor, 'FORNEXA_WMS',
    to_jsonb(v_proposal),
    jsonb_build_object('status', 'APPROVED', 'task_id', v_task.id, 'reservation_id', v_res.id)
  );

  return jsonb_build_object(
    'ok', true,
    'action', 'APPROVE_PROPOSAL',
    'proposal_id', v_proposal.id,
    'task_id', v_task.id,
    'reservation_id', v_res.id,
    'status', 'APPROVED'
  );
end;
$$;

revoke all on function public.fornexa_wms_approve_proposal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.fornexa_wms_approve_proposal(uuid, uuid, uuid) to service_role;

-- ── 3. RPC: fornexa_wms_reject_proposal ─────────────────────────────────────
create or replace function public.fornexa_wms_reject_proposal(
  p_tenant uuid,
  p_actor uuid,
  p_proposal_id uuid,
  p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_proposal public.wms_proposals;
begin
  -- Validate actor role
  select tm.role into v_role
    from public.tenant_members tm
   where tm.tenant_id = p_tenant
     and tm.user_id = p_actor
     and tm.status = 'ACTIVE'
     and tm.role in ('OWNER','ADMIN','PLANNER');

  if v_role is null then
    raise exception 'WMS_FORBIDDEN';
  end if;

  if not coalesce(
    (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
    false
  ) then
    raise exception 'WMS_E2_DISABLED';
  end if;

  -- Lock proposal
  select * into v_proposal
    from public.wms_proposals
   where tenant_id = p_tenant
     and id = p_proposal_id
     for update;

  if not found then
    raise exception 'WMS_NOT_FOUND';
  end if;

  if v_proposal.status <> 'DRAFT' then
    raise exception 'WMS_INVALID_STATE';
  end if;

  update public.wms_proposals
     set status = 'REJECTED',
         rejection_reason = coalesce(p_reason, 'MANUALLY_REJECTED'),
         updated_at = now()
   where id = v_proposal.id;

  insert into public.audit_events (
    tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data
  ) values (
    p_tenant, 'WMS_PROPOSAL', v_proposal.id, 'REJECT_PROPOSAL', p_actor, 'FORNEXA_WMS',
    to_jsonb(v_proposal),
    jsonb_build_object('status', 'REJECTED', 'reason', coalesce(p_reason, 'MANUALLY_REJECTED'))
  );

  return jsonb_build_object(
    'ok', true,
    'action', 'REJECT_PROPOSAL',
    'proposal_id', v_proposal.id,
    'status', 'REJECTED'
  );
end;
$$;

revoke all on function public.fornexa_wms_reject_proposal(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fornexa_wms_reject_proposal(uuid, uuid, uuid, text) to service_role;

-- ── 4. RPC: fornexa_wms_cancel_proposal ─────────────────────────────────────
create or replace function public.fornexa_wms_cancel_proposal(
  p_tenant uuid,
  p_actor uuid,
  p_proposal_id uuid,
  p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_proposal public.wms_proposals;
  v_res public.stock_reservations;
begin
  -- Validate actor role
  select tm.role into v_role
    from public.tenant_members tm
   where tm.tenant_id = p_tenant
     and tm.user_id = p_actor
     and tm.status = 'ACTIVE'
     and tm.role in ('OWNER','ADMIN','PLANNER');

  if v_role is null then
    raise exception 'WMS_FORBIDDEN';
  end if;

  if not coalesce(
    (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
    false
  ) then
    raise exception 'WMS_E2_DISABLED';
  end if;

  -- Lock proposal
  select * into v_proposal
    from public.wms_proposals
   where tenant_id = p_tenant
     and id = p_proposal_id
     for update;

  if not found then
    raise exception 'WMS_NOT_FOUND';
  end if;

  if v_proposal.status not in ('DRAFT', 'APPROVED') then
    raise exception 'WMS_INVALID_STATE';
  end if;

  -- If was APPROVED, release reservation, restore quant flow_state and cancel task
  if v_proposal.status = 'APPROVED' then
    select * into v_res
      from public.stock_reservations
     where tenant_id = p_tenant
       and reference_id = v_proposal.id
       and reference_type = 'REPLENISHMENT_PROPOSAL'
       and status = 'HELD'
       for update;

    if found then
      update public.stock_reservations
         set status = 'CANCELLED',
             released_at = now()
       where id = v_res.id;

      update public.inventory_quants
         set quantity_reserved = greatest(0, quantity_reserved - v_res.quantity),
             flow_state = case when greatest(0, quantity_reserved - v_res.quantity) = 0 and flow_state = 'RESERVED' then 'STORED' else flow_state end,
             updated_at = now()
       where id = v_proposal.source_quant_id;
    end if;

    if v_proposal.task_id is not null then
      update public.warehouse_tasks
         set state = 'CANCELLED',
             completed_at = now()
       where id = v_proposal.task_id;
    end if;
  end if;

  update public.wms_proposals
     set status = 'CANCELLED',
         rejection_reason = coalesce(p_reason, 'MANUALLY_CANCELLED'),
         updated_at = now()
   where id = v_proposal.id;

  insert into public.audit_events (
    tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data
  ) values (
    p_tenant, 'WMS_PROPOSAL', v_proposal.id, 'CANCEL_PROPOSAL', p_actor, 'FORNEXA_WMS',
    to_jsonb(v_proposal),
    jsonb_build_object('status', 'CANCELLED', 'reason', coalesce(p_reason, 'MANUALLY_CANCELLED'))
  );

  return jsonb_build_object(
    'ok', true,
    'action', 'CANCEL_PROPOSAL',
    'proposal_id', v_proposal.id,
    'status', 'CANCELLED'
  );
end;
$$;

revoke all on function public.fornexa_wms_cancel_proposal(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fornexa_wms_cancel_proposal(uuid, uuid, uuid, text) to service_role;

-- ── 5. RPC: fornexa_wms_replenish ───────────────────────────────────────────
create or replace function public.fornexa_wms_replenish(
  p_tenant uuid,
  p_actor uuid,
  p_proposal_id uuid,
  p_idempotency_key text default null,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_fingerprint text;
  v_proposal public.wms_proposals;
  v_quant public.inventory_quants;
  v_dest_quant public.inventory_quants;
  v_res public.stock_reservations;
  v_failure_code text;
  v_result jsonb;
begin
  if p_payload is null then
    p_payload := '{}'::jsonb;
  end if;

  -- Validate actor role
  select tm.role into v_role
    from public.tenant_members tm
   where tm.tenant_id = p_tenant
     and tm.user_id = p_actor
     and tm.status = 'ACTIVE'
     and tm.role in ('OWNER','ADMIN','OPERATOR');

  if v_role is null then
    raise exception 'WMS_FORBIDDEN';
  end if;

  if not coalesce(
    (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
    false
  ) then
    raise exception 'WMS_E2_DISABLED';
  end if;

  -- Compute deterministic payload fingerprint (MUST-3)
  v_fingerprint := md5(
    coalesce(p_tenant::text, '') || ':' ||
    'REPLENISH' || ':' ||
    coalesce(p_idempotency_key, '') || ':' ||
    coalesce(p_payload::text, '')
  );

  -- 1. Early idempotency check
  if p_idempotency_key is not null then
    select * into v_proposal
      from public.wms_proposals
     where tenant_id = p_tenant
       and id = p_proposal_id
       for update;

    if found and v_proposal.idempotency_key = p_idempotency_key then
      if v_proposal.idempotency_fingerprint is distinct from v_fingerprint then
        raise exception 'WMS_DUPLICATE_KEY_PAYLOAD_MISMATCH';
      end if;
      if v_proposal.status = 'EXECUTED' and v_proposal.execution_result is not null then
        return v_proposal.execution_result || jsonb_build_object('idempotent_replay', true);
      end if;
    end if;
  else
    select * into v_proposal
      from public.wms_proposals
     where tenant_id = p_tenant
       and id = p_proposal_id
       for update;
  end if;

  if v_proposal.id is null then
    raise exception 'WMS_NOT_FOUND';
  end if;

  -- 2. State validation
  if v_proposal.status = 'EXECUTED' then
    raise exception 'WMS_ALREADY_EXECUTED';
  end if;

  if v_proposal.status <> 'APPROVED' then
    raise exception 'WMS_INVALID_STATE';
  end if;

  -- 3. Lock source quant and reservation
  select * into v_quant
    from public.inventory_quants
   where tenant_id = p_tenant
     and id = v_proposal.source_quant_id
     for update;

  if not found then
    raise exception 'WMS_STOCK_NOT_LOCATED';
  end if;

  select * into v_res
    from public.stock_reservations
   where tenant_id = p_tenant
     and reference_id = v_proposal.id
     and reference_type = 'REPLENISHMENT_PROPOSAL'
     and status = 'HELD'
     for update;

  if not found then
    raise exception 'WMS_RESERVATION_MISSING';
  end if;

  -- 4. Merma / Unavailability check in origin (Scenario E2-146 / MUST-1)
  if v_quant.stock_status not in ('AVAILABLE', 'RESERVED')
     or (v_quant.flow_state is not null and v_quant.flow_state not in ('STORED', 'RESERVED'))
     or coalesce((p_payload->>'report_depleted')::boolean, false) = true
     or coalesce((p_payload->>'merma')::boolean, false) = true then

    v_failure_code := case
      when coalesce((p_payload->>'report_depleted')::boolean, false)
        or coalesce((p_payload->>'merma')::boolean, false) then 'WMS_SOURCE_STOCK_DEPLETED'
      else 'WMS_SOURCE_STOCK_UNAVAILABLE' end;

    update public.wms_proposals
       set status = 'CANCELLED',
           rejection_reason = v_failure_code,
           updated_at = now()
     where id = v_proposal.id;

    if v_proposal.task_id is not null then
      update public.warehouse_tasks
         set state = 'CANCELLED',
             completed_at = now()
       where id = v_proposal.task_id;
    end if;

    update public.stock_reservations
       set status = 'CANCELLED',
           released_at = now()
     where id = v_res.id;

    update public.inventory_quants
       set quantity_reserved = greatest(0, quantity_reserved - v_res.quantity),
           -- Quarantine is a workflow hold, not a merge into another quant's
           -- INSPECTION key. Preserve quant ID, HU, stock_status and other orders.
           flow_state = 'QUARANTINE',
           updated_at = now()
     where id = v_quant.id;

    insert into public.audit_events (
      tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data
    ) values (
      p_tenant, 'WMS_PROPOSAL', v_proposal.id, 'REPLENISH_DEPLETED', p_actor, 'FORNEXA_WMS',
      to_jsonb(v_proposal),
      jsonb_build_object('status', 'CANCELLED', 'error', v_failure_code,
        'source_quant_id', v_quant.id, 'reconciliation_required', true,
        'source_quant_previous_flow_state', v_quant.flow_state,
        'source_quant_previous_stock_status', v_quant.stock_status,
        'reconciliation_scope', 'SOURCE_QUANT_ALL_RESERVATIONS')
    );

    return jsonb_build_object(
      'ok', false,
      'error', v_failure_code,
      'proposal_status', 'CANCELLED'
    );
  end if;

  -- Match evaluator lock order: destination before any destination quant.
  -- Same-bin executions cannot race SELECT-not-found / INSERT.
  perform 1 from public.warehouse_bins
    where tenant_id = p_tenant and id = v_proposal.destination_bin_id for update;

  -- 5. Physical Movement in inventory_movements (MUST-SQL-1: real columns)
  insert into public.inventory_movements (
    tenant_id, warehouse_id, movement_type, source_bin_id, destination_bin_id,
    product_id, owner_party_id, batch_number, serial_number, reference_order_id,
    quantity, uom, operator_id, started_at, completed_at, status, notes
  ) values (
    p_tenant, v_proposal.warehouse_id, 'REPLENISHMENT', v_proposal.source_bin_id, v_proposal.destination_bin_id,
    v_proposal.product_id, v_quant.owner_party_id, v_proposal.batch_number, v_quant.serial_number, v_proposal.order_id,
    v_proposal.suggested_quantity, v_proposal.uom, p_actor::text, now(), now(), 'COMPLETED',
    case when v_proposal.source_hu_id is not null then 'HU: ' || v_proposal.source_hu_id::text else 'Replenishment proposal ' || v_proposal.id::text end
  );

  -- 6. Update quants and preserve immutable received_at (MUST-1 & MUST-SQL-2)
  -- Deduct source
  update public.inventory_quants
     set quantity_on_hand = quantity_on_hand - v_proposal.suggested_quantity,
         quantity_reserved = greatest(0, quantity_reserved - v_proposal.suggested_quantity),
         flow_state = case when greatest(0, quantity_reserved - v_proposal.suggested_quantity) = 0 and flow_state = 'RESERVED' then 'STORED' else flow_state end,
         updated_at = now()
   where id = v_quant.id;

  -- Destination quant: update or insert
  select * into v_dest_quant
    from public.inventory_quants
   where tenant_id = p_tenant
     and bin_id = v_proposal.destination_bin_id
     and product_id = v_proposal.product_id
     and batch_number is not distinct from v_proposal.batch_number
     and owner_party_id is not distinct from v_quant.owner_party_id
     and serial_number is not distinct from v_quant.serial_number
     and hu_id is not distinct from v_proposal.target_hu_id
     and stock_status = 'AVAILABLE'
   for update;

  if found then
    update public.inventory_quants
       set quantity_on_hand = quantity_on_hand + v_proposal.suggested_quantity,
           expiry_date = case when expiry_date is null then v_quant.expiry_date
                              when v_quant.expiry_date is null then expiry_date
                              else least(expiry_date, v_quant.expiry_date) end,
           received_at = least(received_at, v_quant.received_at),
           flow_state = 'STORED',
           updated_at = now()
     where id = v_dest_quant.id;
  else
    insert into public.inventory_quants (
      tenant_id, warehouse_id, bin_id, product_id, owner_party_id,
      batch_number, serial_number, expiry_date,
      quantity_on_hand, quantity_reserved, uom, flow_state, stock_status,
      received_at, hu_id
    ) values (
      p_tenant, v_proposal.warehouse_id, v_proposal.destination_bin_id, v_proposal.product_id, v_quant.owner_party_id,
      v_proposal.batch_number, v_quant.serial_number, v_quant.expiry_date,
      v_proposal.suggested_quantity, 0, v_proposal.uom, 'STORED', 'AVAILABLE',
      v_quant.received_at, v_proposal.target_hu_id
    );
  end if;

  -- Full HU update if applicable (MUST-SQL-2)
  if v_proposal.source_hu_id is not null and v_proposal.target_hu_id is not null and v_proposal.source_hu_id = v_proposal.target_hu_id then
    update public.handling_units
       set current_bin_id = v_proposal.destination_bin_id,
           state = 'STORED',
           updated_at = now()
     where tenant_id = p_tenant and id = v_proposal.source_hu_id;
  end if;

  -- 7. Close reservation and task
  update public.stock_reservations
     set status = 'RELEASED',
         released_at = now()
   where id = v_res.id;

  if v_proposal.task_id is not null then
    update public.warehouse_tasks
       set state = 'DONE',
           completed_at = now()
     where id = v_proposal.task_id;
  end if;

  -- 8. Atomic proposal transition & idempotency persistence
  v_result := jsonb_build_object(
    'ok', true,
    'action', 'REPLENISH',
    'proposal_id', v_proposal.id,
    'task_id', v_proposal.task_id,
    'status', 'EXECUTED'
  );

  update public.wms_proposals
     set status = 'EXECUTED',
         executed_by = p_actor,
         idempotency_key = p_idempotency_key,
         idempotency_fingerprint = v_fingerprint,
         execution_result = v_result,
         updated_at = now()
   where id = v_proposal.id;

  -- 9. Audit event
  insert into public.audit_events (
    tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data
  ) values (
    p_tenant, 'WMS_PROPOSAL', v_proposal.id, 'REPLENISH', p_actor, 'FORNEXA_WMS',
    to_jsonb(v_proposal),
    to_jsonb(v_result)
  );

  return v_result;
end;
$$;

revoke all on function public.fornexa_wms_replenish(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.fornexa_wms_replenish(uuid, uuid, uuid, text, jsonb) to service_role;

-- ── 6. Extension of fornexa_wms_action Dispatcher ───────────────────────────
-- Restores complete production body of fornexa_wms_action (incorporating all C-3 and E1 controls)
-- and injects deterministic dispatch for E2 Replenishment RPCs immediately following role validation.
create or replace function public.fornexa_wms_action(
  p_tenant uuid,
  p_actor uuid,
  p_action text,
  p_payload jsonb,
  p_idempotency_key text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_idem text := nullif(trim(coalesce(p_idempotency_key, case when p_payload is not null then p_payload->>'idempotency_key' else null end, '')), '');
  v_fingerprint text;
  v_existing_task public.warehouse_tasks;
  v_hu public.handling_units;
  v_bin public.warehouse_bins;
  v_zone public.warehouse_zones;
  v_quant public.inventory_quants;
  v_product public.products;
  v_resource public.warehouse_resources;
  v_res public.stock_reservations;
  v_task public.warehouse_tasks;
  v_policy jsonb;
  v_warehouse_id uuid;
  v_product_id uuid;
  v_hu_id uuid;
  v_bin_id uuid;
  v_quant_id uuid;
  v_res_id uuid;
  v_resource_id uuid;
  v_task_id uuid;
  v_batch text;
  v_serial text;
  v_expiry date;
  v_qty numeric(12,3);
  v_uom text;
  v_active_reserved numeric(12,3);
  v_free numeric(12,3);
  v_current_pallets integer;
  v_current_weight numeric(12,3);
  v_current_volume numeric(12,4);
  v_measured_weight numeric(10,3);
  v_measured_volume numeric(10,4);
  v_expected_weight numeric(10,3);
  v_expected_volume numeric(10,4);
  v_computed_weight numeric(10,3);
  v_computed_volume numeric(10,4);
  v_weight_tol numeric(6,2);
  v_vol_tol numeric(6,2);
  v_scanned_code text;
  v_scanned_batch text;
  v_consolidation text;
  v_disposition text;
  v_rej_state text;
  v_control_status text;
  v_req_weight boolean;
  v_req_vol boolean;
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
  v_ts timestamptz := date_trunc('milliseconds', clock_timestamp());
begin
  -- 0) Fail-closed safe default for null payload
  if p_payload is null then
    p_payload := '{}'::jsonb;
  end if;

  -- 1) Explicit tenant mismatch check if payload declares tenant_id
  if (p_payload ? 'tenant_id') and nullif(p_payload->>'tenant_id', '') is not null then
    if (p_payload->>'tenant_id')::uuid is distinct from p_tenant then
      raise exception 'WMS_TENANT_MISMATCH';
    end if;
  end if;

  -- 2) Actor membership and operational role check
  select tm.role into v_role
    from public.tenant_members tm
   where tm.tenant_id = p_tenant
     and tm.user_id = p_actor
     and tm.status = 'ACTIVE'
     and tm.role in ('OWNER','ADMIN','PLANNER','OPERATOR');

  if v_role is null then
    raise exception 'WMS_FORBIDDEN';
  end if;

  -- DB-level E2 rollout gate (fail-closed, non-writable by service_role)
  if p_action in ('EVALUATE_REPLENISHMENT', 'APPROVE_PROPOSAL', 'REJECT_PROPOSAL', 'CANCEL_PROPOSAL')
     or (p_action in ('REPLENISH', 'CONFIRM_TASK') and (p_payload ? 'proposal_id')) then
    if not coalesce(
      (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
      false
    ) then
      raise exception 'WMS_E2_DISABLED';
    end if;
    if p_action = 'CONFIRM_TASK' then
      raise exception 'WMS_FORBIDDEN';
    end if;
  end if;

  -- E2 Replenishment RPC Dispatch Block
  if p_action = 'EVALUATE_REPLENISHMENT' then
    return public.fornexa_wms_evaluate_replenishment(
      p_tenant,
      p_actor,
      (p_payload->>'warehouse_id')::uuid,
      nullif(p_payload->>'rule_id', '')::uuid,
      nullif(p_payload->>'product_id', '')::uuid,
      nullif(p_payload->>'destination_bin_id', '')::uuid,
      nullif(p_payload->>'order_id', '')::uuid,
      nullif(p_payload->>'requested_quantity', '')::numeric(12,3)
    );
  elsif p_action = 'APPROVE_PROPOSAL' then
    return public.fornexa_wms_approve_proposal(
      p_tenant,
      p_actor,
      (p_payload->>'proposal_id')::uuid
    );
  elsif p_action = 'REJECT_PROPOSAL' then
    return public.fornexa_wms_reject_proposal(
      p_tenant,
      p_actor,
      (p_payload->>'proposal_id')::uuid,
      p_payload->>'reason'
    );
  elsif p_action = 'CANCEL_PROPOSAL' then
    return public.fornexa_wms_cancel_proposal(
      p_tenant,
      p_actor,
      (p_payload->>'proposal_id')::uuid,
      p_payload->>'reason'
    );
  elsif p_action = 'REPLENISH' and (p_payload ? 'proposal_id') then
    if nullif(trim(coalesce(p_payload->>'proposal_id', '')), '') is null then
      raise exception 'WMS_FORBIDDEN';
    end if;
    return public.fornexa_wms_replenish(
      p_tenant,
      p_actor,
      (p_payload->>'proposal_id')::uuid,
      v_idem,
      p_payload
    );
  end if;


  -- 3) Idempotency check across warehouse_tasks
  v_fingerprint := coalesce(p_action, '') || ':' ||
                   coalesce(p_payload->>'hu_id', '') || ':' ||
                   coalesce(p_payload->>'quant_id', '') || ':' ||
                   coalesce(p_payload->>'reservation_id', '') || ':' ||
                   coalesce(p_payload->>'destination_bin_id', '') || ':' ||
                   coalesce(p_payload->>'quantity', '') || ':' ||
                   coalesce(upper(trim(p_payload->>'status')), '') || ':' ||
                   coalesce(p_payload->>'reject_code', '') || ':' ||
                   coalesce(p_payload->>'reason', '') || ':' ||
                   coalesce(upper(trim(p_payload->>'disposition')), '') || ':' ||
                   coalesce(p_payload->>'order_id', '') || ':' ||
                   coalesce(p_payload->>'task_id', '') || ':' ||
                   coalesce(p_payload->>'warehouse_id', '') || ':' ||
                   coalesce(p_payload->>'product_id', '') || ':' ||
                   coalesce(p_payload->>'measured_weight_kg', '') || ':' ||
                   coalesce(p_payload->>'measured_volume_m3', '') || ':' ||
                   coalesce(p_payload->>'scanned_code', '');

  if v_idem is not null then
    select * into v_existing_task
      from public.warehouse_tasks wt
     where wt.tenant_id = p_tenant
       and wt.idempotency_key = v_idem
       for update;

    if found then
      if v_existing_task.proposal_id is not null or exists (
        select 1
          from public.wms_proposals wp
         where wp.tenant_id = p_tenant
           and wp.task_id = v_existing_task.id
      ) then
        if not coalesce(
          (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
          false
        ) then
          raise exception 'WMS_E2_DISABLED';
        end if;
        raise exception 'WMS_INVALID_STATE';
      end if;
      if (v_existing_task.state in ('DONE', 'FAILED') or
          (p_action = 'REPLENISH' and v_existing_task.task_type = 'REPLENISH'
           and v_existing_task.state in ('PROPOSED','READY','ASSIGNED','IN_PROGRESS')))
         and v_existing_task.reject_detail = v_fingerprint then
        return jsonb_build_object(
          'ok', true,
          'idempotent_replay', true,
          'action', p_action,
          'task_id', v_existing_task.id,
          'hu_id', v_existing_task.hu_id,
          'destination_bin_id', v_existing_task.destination_bin_id,
          'status', case when v_existing_task.state = 'FAILED' then 'REJECTED' else 'PASSED' end
        );
      else
        raise exception 'WMS_DUPLICATE';
      end if;
    end if;
  end if;

  -- ── ACTION: RECEIVE_CHECK ──────────────────────────────────────────────────
  if p_action = 'RECEIVE_CHECK' then
    v_hu_id := (p_payload->>'hu_id')::uuid;
    select * into v_hu
      from public.handling_units hu
     where hu.tenant_id = p_tenant and hu.id = v_hu_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if (p_payload ? 'warehouse_id') and nullif(p_payload->>'warehouse_id', '') is not null
       and (p_payload->>'warehouse_id')::uuid <> v_hu.warehouse_id then
      raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
    end if;

    if v_hu.state <> 'STAGING_UNCHECKED' then
      raise exception 'WMS_HU_NOT_UNCHECKED';
    end if;

    v_product_id := coalesce(
      nullif(p_payload->>'product_id', '')::uuid,
      (select huc.product_id from public.handling_unit_contents huc where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id limit 1)
    );
    select * into v_product from public.products pr where pr.tenant_id = p_tenant and pr.id = v_product_id;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_hu.warehouse_id, v_hu.owner_party_id, v_product_id);

    v_batch := nullif(trim(coalesce(
      p_payload->>'batch_number',
      (select huc.batch_number from public.handling_unit_contents huc where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id limit 1),
      ''
    )), '');

    v_expiry := coalesce(
      nullif(p_payload->>'expiry_date', '')::date,
      (select huc.expiry_date from public.handling_unit_contents huc where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id limit 1)
    );

    if (public.fornexa_wms_policy_bool(v_policy, 'capture_lot_on_receipt', true) or v_product.is_batch_managed) and v_batch is null then
      raise exception 'WMS_LOT_REQUIRED';
    end if;

    if (public.fornexa_wms_policy_bool(v_policy, 'capture_expiry_on_receipt', true) or v_product.shelf_life_days is not null) and v_expiry is null then
      raise exception 'WMS_EXPIRY_REQUIRED';
    end if;

    v_qty := coalesce(
      nullif(p_payload->>'quantity', '')::numeric(12,3),
      (select huc.quantity from public.handling_unit_contents huc where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id limit 1),
      1
    );
    v_uom := coalesce(nullif(p_payload->>'uom', ''), v_product.uom_base, 'UN');

    v_before := to_jsonb(v_hu);

    update public.handling_units
       set state = 'STAGING_CHECKED',
           gross_weight_kg = coalesce(nullif(p_payload->>'gross_weight_kg', '')::numeric(10,3), gross_weight_kg),
           volume_m3 = coalesce(nullif(p_payload->>'volume_m3', '')::numeric(10,4), volume_m3),
           state_controlled_at = null,
           state_controlled_by = null,
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_hu.id
     returning * into v_hu;

    if exists (select 1 from public.handling_unit_contents where tenant_id = p_tenant and handling_unit_id = v_hu.id) then
      update public.handling_unit_contents
         set batch_number = v_batch,
             expiry_date = v_expiry,
             quantity = v_qty,
             uom = v_uom
       where tenant_id = p_tenant and handling_unit_id = v_hu.id and product_id = v_product_id;
    else
      insert into public.handling_unit_contents (tenant_id, handling_unit_id, product_id, batch_number, expiry_date, quantity, uom)
      values (p_tenant, v_hu.id, v_product_id, v_batch, v_expiry, v_qty, v_uom);
    end if;

    if exists (select 1 from public.inventory_quants where tenant_id = p_tenant and hu_id = v_hu.id) then
      update public.inventory_quants
         set flow_state = 'STAGING_CHECKED',
             batch_number = coalesce(v_batch, batch_number),
             expiry_date = coalesce(v_expiry, expiry_date),
             quantity_on_hand = v_qty,
             updated_at = v_ts
       where tenant_id = p_tenant and hu_id = v_hu.id;
    elsif v_hu.current_bin_id is not null then
      insert into public.inventory_quants (
        tenant_id, warehouse_id, bin_id, product_id, owner_party_id, batch_number, expiry_date,
        quantity_on_hand, quantity_reserved, uom, stock_status, flow_state, hu_id
      ) values (
        p_tenant, v_hu.warehouse_id, v_hu.current_bin_id, v_product_id, v_hu.owner_party_id, v_batch, v_expiry,
        v_qty, 0, v_uom, 'AVAILABLE', 'STAGING_CHECKED', v_hu.id
      );
    end if;

    insert into public.inventory_movements (
      tenant_id, warehouse_id, movement_type, product_id, destination_bin_id,
      quantity, uom, owner_party_id, batch_number, operator_id, started_at, completed_at, status, notes
    ) values (
      p_tenant, v_hu.warehouse_id, 'RECEIPT', v_product_id, v_hu.current_bin_id,
      v_qty, v_uom, v_hu.owner_party_id, v_batch, p_actor::text, v_ts, v_ts, 'COMPLETED', 'RECEIVE_CHECK ' || v_hu.code
    );

    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, hu_id, product_id, destination_bin_id,
      quantity, uom, idempotency_key, reject_detail, started_at, completed_at
    ) values (
      p_tenant, v_hu.warehouse_id, 'RECEIVE_CHECK', 'DONE', v_hu.id, v_product_id, v_hu.current_bin_id,
      v_qty, v_uom, v_idem, v_fingerprint, v_ts, v_ts
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'HANDLING_UNIT', v_hu.id, 'RECEIVE_CHECK', p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_hu));

    return jsonb_build_object('ok', true, 'action', 'RECEIVE_CHECK', 'hu', to_jsonb(v_hu), 'task_id', v_task.id);

  -- ── ACTION: PUTAWAY ────────────────────────────────────────────────────────
  elsif p_action = 'PUTAWAY' then
    v_hu_id := (p_payload->>'hu_id')::uuid;
    v_bin_id := (p_payload->>'destination_bin_id')::uuid;

    select * into v_hu
      from public.handling_units hu
     where hu.tenant_id = p_tenant and hu.id = v_hu_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    select * into v_bin
      from public.warehouse_bins wb
     where wb.tenant_id = p_tenant and wb.id = v_bin_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if v_hu.warehouse_id <> v_bin.warehouse_id then
      raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
    end if;

    if v_hu.state <> 'STAGING_CHECKED' then
      raise exception 'WMS_HU_NOT_CHECKED';
    end if;

    if not v_bin.is_active or v_bin.is_blocked then
      raise exception 'WMS_BIN_BLOCKED';
    end if;

    select huc.product_id, huc.batch_number, huc.serial_number, huc.expiry_date, huc.quantity, huc.uom
      into v_product_id, v_batch, v_serial, v_expiry, v_qty, v_uom
      from public.handling_unit_contents huc
     where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id
     limit 1;

    if v_product_id is null then
      v_product_id := (p_payload->>'product_id')::uuid;
      v_batch := nullif(trim(coalesce(p_payload->>'batch_number', '')), '');
      v_expiry := nullif(p_payload->>'expiry_date', '')::date;
      v_qty := coalesce(nullif(p_payload->>'quantity', '')::numeric(12,3), 1);
      v_uom := coalesce(nullif(p_payload->>'uom', ''), 'UN');
    end if;

    select * into v_product from public.products pr where pr.tenant_id = p_tenant and pr.id = v_product_id;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_hu.warehouse_id, v_hu.owner_party_id, v_product_id);

    -- Check resource compatibility if resource_id provided
    if (p_payload ? 'resource_id') and nullif(p_payload->>'resource_id', '') is not null then
      v_resource_id := (p_payload->>'resource_id')::uuid;
      select * into v_resource
        from public.warehouse_resources wr
       where wr.tenant_id = p_tenant and wr.id = v_resource_id
         for update;
      if not found then
        raise exception 'WMS_FORBIDDEN';
      end if;
      if v_resource.warehouse_id <> v_hu.warehouse_id then
        raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
      end if;
      if not v_resource.is_active or v_resource.status in ('OFFLINE','MAINTENANCE') then
        raise exception 'WMS_RESOURCE_INCOMPATIBLE';
      end if;
      if v_resource.max_weight_kg is not null and coalesce(v_hu.gross_weight_kg, 0) > v_resource.max_weight_kg then
        raise exception 'WMS_RESOURCE_INCOMPATIBLE';
      end if;
      if public.fornexa_wms_policy_bool(v_policy, 'require_resource_certification', true) and v_product.is_hazardous
         and not ('ADR' = any(v_resource.certifications)) then
        raise exception 'WMS_RESOURCE_INCOMPATIBLE';
      end if;
    end if;

    -- Zone temperature & ADR compatibility
    if v_bin.zone_id is not null then
      select * into v_zone from public.warehouse_zones wz where wz.tenant_id = p_tenant and wz.id = v_bin.zone_id;
      if found then
        if v_product.is_temperature_controlled then
          if v_product.temp_max_c is not null and v_product.temp_max_c <= 0 and v_zone.temperature_regime <> 'FROZEN' then
            raise exception 'WMS_TEMP_MISMATCH';
          elsif v_product.temp_max_c is not null and v_product.temp_max_c <= 8 and v_product.temp_max_c > 0
                and v_zone.temperature_regime not in ('CHILLED','CONTROLLED') then
            raise exception 'WMS_TEMP_MISMATCH';
          elsif v_zone.temperature_regime = 'AMBIENT' then
            raise exception 'WMS_TEMP_MISMATCH';
          end if;
        end if;
        if v_product.is_hazardous and v_zone.zone_code like '%NO-ADR%' then
          raise exception 'WMS_ADR_INCOMPATIBLE';
        end if;
      end if;
    end if;

    if v_product.is_hazardous and coalesce(p_payload->>'adr_incompatible', 'false') = 'true' then
      raise exception 'WMS_ADR_INCOMPATIBLE';
    end if;

    -- Bin capacity check (pallets, weight, volume)
    select count(*)::int, coalesce(sum(hu.gross_weight_kg), 0), coalesce(sum(hu.volume_m3), 0)
      into v_current_pallets, v_current_weight, v_current_volume
      from public.handling_units hu
     where hu.tenant_id = p_tenant
       and hu.current_bin_id = v_bin.id
       and hu.state = 'STORED'
       and hu.is_active = true
       and hu.id <> v_hu.id;

    if v_bin.max_pallets > 0 and (v_current_pallets + 1) > v_bin.max_pallets then
      raise exception 'WMS_BIN_CAPACITY';
    end if;
    if v_bin.max_weight_kg is not null and (v_current_weight + coalesce(v_hu.gross_weight_kg, 0)) > v_bin.max_weight_kg then
      raise exception 'WMS_BIN_CAPACITY';
    end if;
    if v_bin.max_volume_m3 is not null and (v_current_volume + coalesce(v_hu.volume_m3, 0)) > v_bin.max_volume_m3 then
      raise exception 'WMS_BIN_CAPACITY';
    end if;

    -- Lot mixing policy check
    if not public.fornexa_wms_policy_bool(v_policy, 'allow_mixed_lots_in_bin', false) then
      if exists (
        select 1 from public.inventory_quants iq
         where iq.tenant_id = p_tenant
           and iq.bin_id = v_bin.id
           and iq.quantity_on_hand > 0
           and iq.batch_number is distinct from v_batch
           and (iq.hu_id is null or iq.hu_id <> v_hu.id)
      ) then
        raise exception 'WMS_LOT_MIX_FORBIDDEN';
      end if;
    end if;

    v_before := to_jsonb(v_hu);

    update public.handling_units
       set state = 'STORED',
           current_bin_id = v_bin.id,
           current_dock_id = null,
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_hu.id
     returning * into v_hu;

    if exists (select 1 from public.inventory_quants where tenant_id = p_tenant and hu_id = v_hu.id) then
      update public.inventory_quants
         set bin_id = v_bin.id,
             flow_state = 'STORED',
             stock_status = 'AVAILABLE',
             batch_number = coalesce(v_batch, batch_number),
             expiry_date = coalesce(v_expiry, expiry_date),
             quantity_on_hand = v_qty,
             updated_at = v_ts
       where tenant_id = p_tenant and hu_id = v_hu.id
       returning * into v_quant;
    else
      insert into public.inventory_quants (
        tenant_id, warehouse_id, bin_id, product_id, owner_party_id, batch_number, serial_number, expiry_date,
        quantity_on_hand, quantity_reserved, uom, stock_status, flow_state, hu_id
      ) values (
        p_tenant, v_hu.warehouse_id, v_bin.id, v_product_id, v_hu.owner_party_id, v_batch, v_serial, v_expiry,
        v_qty, 0, v_uom, 'AVAILABLE', 'STORED', v_hu.id
      ) returning * into v_quant;
    end if;

    insert into public.inventory_movements (
      tenant_id, warehouse_id, movement_type, product_id, source_bin_id, destination_bin_id,
      quantity, uom, owner_party_id, batch_number, serial_number, operator_id, resource_id,
      started_at, completed_at, status, notes
    ) values (
      p_tenant, v_hu.warehouse_id, 'PUTAWAY', v_product_id, (v_before->>'current_bin_id')::uuid, v_bin.id,
      v_qty, v_uom, v_hu.owner_party_id, v_batch, v_serial, p_actor::text, v_resource_id,
      v_ts, v_ts, 'COMPLETED', 'PUTAWAY ' || v_hu.code || ' -> ' || v_bin.bin_code
    );

    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, assigned_resource_id, source_bin_id, destination_bin_id,
      hu_id, product_id, quantity, uom, idempotency_key, reject_detail, started_at, completed_at
    ) values (
      p_tenant, v_hu.warehouse_id, 'PUTAWAY', 'DONE', v_resource_id, (v_before->>'current_bin_id')::uuid, v_bin.id,
      v_hu.id, v_product_id, v_qty, v_uom, v_idem, v_fingerprint, v_ts, v_ts
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'HANDLING_UNIT', v_hu.id, 'PUTAWAY', p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_hu));

    return jsonb_build_object('ok', true, 'action', 'PUTAWAY', 'hu', to_jsonb(v_hu), 'quant', to_jsonb(v_quant), 'task_id', v_task.id);

  -- ── ACTION: RESERVE ────────────────────────────────────────────────────────
  elsif p_action = 'RESERVE' then
    v_quant_id := (p_payload->>'quant_id')::uuid;
    v_qty := (p_payload->>'quantity')::numeric(12,3);

    select * into v_quant
      from public.inventory_quants iq
     where iq.tenant_id = p_tenant and iq.id = v_quant_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if (p_payload ? 'warehouse_id') and nullif(p_payload->>'warehouse_id', '') is not null
       and (p_payload->>'warehouse_id')::uuid <> v_quant.warehouse_id then
      raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
    end if;

    if v_quant.flow_state is null or v_quant.flow_state not in ('STORED', 'RESERVED') then
      raise exception 'WMS_STOCK_NOT_LOCATED';
    end if;

    if v_quant.stock_status not in ('AVAILABLE', 'RESERVED') then
      raise exception 'WMS_STOCK_BLOCKED';
    end if;

    if exists (
      select 1 from public.warehouse_tasks wt
       where wt.tenant_id = p_tenant
         and wt.destination_bin_id = v_quant.bin_id
         and wt.product_id = v_quant.product_id
         and wt.task_type = 'REPLENISH'
         and wt.state in ('PROPOSED','READY','ASSIGNED','IN_PROGRESS')
    ) then
      raise exception 'WMS_REPLENISHMENT_PENDING';
    end if;

    select coalesce(sum(sr.quantity), 0) into v_active_reserved
      from public.stock_reservations sr
     where sr.tenant_id = p_tenant
       and sr.quant_id = v_quant.id
       and sr.status in ('HELD','ALLOCATED');

    v_free := v_quant.quantity_on_hand - greatest(v_quant.quantity_reserved, v_active_reserved);
    if v_qty is null or v_qty <= 0 or v_free < v_qty then
      select wb.* into v_bin from public.warehouse_bins wb where wb.tenant_id = p_tenant and wb.id = v_quant.bin_id;
      select wz.* into v_zone from public.warehouse_zones wz where wz.tenant_id = p_tenant and wz.id = v_bin.zone_id;
      if v_zone.zone_type = 'PICKING' then
        raise exception 'WMS_INSUFFICIENT_PICK_STOCK';
      else
        raise exception 'WMS_INSUFFICIENT_STOCK';
      end if;
    end if;

    if (p_payload ? 'batch_number') and nullif(p_payload->>'batch_number', '') is not null
       and (p_payload->>'batch_number') is distinct from v_quant.batch_number then
      raise exception 'WMS_LOT_MISMATCH';
    end if;

    v_before := to_jsonb(v_quant);

    insert into public.stock_reservations (
      tenant_id, quant_id, hu_id, order_id, order_line_id, trip_id,
      batch_number, serial_number, quantity, uom, status, created_by
    ) values (
      p_tenant,
      v_quant.id,
      coalesce(nullif(p_payload->>'hu_id', '')::uuid, v_quant.hu_id),
      nullif(p_payload->>'order_id', '')::uuid,
      nullif(p_payload->>'order_line_id', '')::uuid,
      nullif(p_payload->>'trip_id', '')::uuid,
      v_quant.batch_number,
      v_quant.serial_number,
      v_qty,
      v_quant.uom,
      'ALLOCATED',
      p_actor
    ) returning * into v_res;

    update public.inventory_quants
       set quantity_reserved = quantity_reserved + v_qty,
           flow_state = 'RESERVED',
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_quant.id
     returning * into v_quant;

    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, source_bin_id, hu_id, product_id,
      quantity, uom, idempotency_key, reject_detail
    ) values (
      p_tenant, v_quant.warehouse_id, 'PICK', 'READY', v_quant.bin_id, v_res.hu_id, v_quant.product_id,
      v_qty, v_quant.uom, v_idem, v_fingerprint
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'STOCK_RESERVATION', v_res.id, 'RESERVE', p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_res));

    return jsonb_build_object('ok', true, 'action', 'RESERVE', 'reservation', to_jsonb(v_res), 'quant', to_jsonb(v_quant), 'task_id', v_task.id);

  -- ── ACTION: PICK ───────────────────────────────────────────────────────────
  elsif p_action = 'PICK' then
    v_res_id := nullif(p_payload->>'reservation_id', '')::uuid;
    if v_res_id is null then
      raise exception 'WMS_NOT_RESERVED';
    end if;

    select * into v_res
      from public.stock_reservations sr
     where sr.tenant_id = p_tenant and sr.id = v_res_id
       for update;
    if not found or v_res.status <> 'ALLOCATED' then
      raise exception 'WMS_NOT_RESERVED';
    end if;

    select * into v_quant
      from public.inventory_quants iq
     where iq.tenant_id = p_tenant and iq.id = v_res.quant_id
       for update;
    if not found then
      raise exception 'WMS_NOT_RESERVED';
    end if;

    if v_quant.flow_state is null or v_quant.flow_state not in ('STORED','RESERVED') then
      raise exception 'WMS_STOCK_NOT_LOCATED';
    end if;
    if v_quant.stock_status not in ('AVAILABLE','RESERVED') then
      raise exception 'WMS_STOCK_BLOCKED';
    end if;

    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_quant.warehouse_id, v_quant.owner_party_id, v_quant.product_id);

    v_scanned_batch := nullif(trim(coalesce(p_payload->>'scanned_batch', p_payload->>'batch_number', '')), '');
    if public.fornexa_wms_policy_bool(v_policy, 'capture_lot_on_pick', true) and v_res.batch_number is not null then
      if v_scanned_batch is distinct from v_res.batch_number then
        raise exception 'WMS_LOT_MISMATCH';
      end if;
    end if;

    if (p_payload ? 'resource_id') and nullif(p_payload->>'resource_id', '') is not null then
      v_resource_id := (p_payload->>'resource_id')::uuid;
      select * into v_resource
        from public.warehouse_resources wr
       where wr.tenant_id = p_tenant and wr.id = v_resource_id
         for update;
      if not found then
        raise exception 'WMS_FORBIDDEN';
      end if;
      if v_resource.warehouse_id <> v_quant.warehouse_id then
        raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
      end if;
      if not v_resource.is_active or v_resource.status in ('OFFLINE','MAINTENANCE') then
        raise exception 'WMS_RESOURCE_INCOMPATIBLE';
      end if;
      if (p_payload ? 'required_height_m') and v_resource.max_lift_height_m is not null
         and (p_payload->>'required_height_m')::numeric > v_resource.max_lift_height_m then
        raise exception 'WMS_RESOURCE_INCOMPATIBLE';
      end if;
    end if;

    v_qty := coalesce(nullif(p_payload->>'quantity', '')::numeric(12,3), v_res.quantity);
    if v_qty <= 0 or v_qty > v_res.quantity then
      raise exception 'WMS_NOT_RESERVED';
    end if;

    v_before := to_jsonb(v_quant);

    update public.stock_reservations
       set status = 'PICKED'
     where tenant_id = p_tenant and id = v_res.id
     returning * into v_res;

    update public.inventory_quants
       set quantity_on_hand = quantity_on_hand - v_qty,
           quantity_reserved = greatest(0, quantity_reserved - v_qty),
           flow_state = case
             when (quantity_on_hand - v_qty) = 0 then 'PICKED_STAGED'
             when (quantity_reserved - v_qty) > 0 then 'RESERVED'
             else 'STORED'
           end,
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_quant.id
     returning * into v_quant;

    if v_res.hu_id is not null and v_quant.quantity_on_hand = 0 then
      update public.handling_units
         set state = 'PICKED_STAGED',
             state_controlled_at = null,
             state_controlled_by = null,
             updated_at = v_ts
       where tenant_id = p_tenant and id = v_res.hu_id;
    end if;

    insert into public.inventory_movements (
      tenant_id, warehouse_id, movement_type, product_id, source_bin_id, destination_bin_id,
      quantity, uom, owner_party_id, batch_number, serial_number, reference_order_id,
      operator_id, resource_id, started_at, completed_at, status, notes
    ) values (
      p_tenant, v_quant.warehouse_id, 'PICKING', v_quant.product_id, v_quant.bin_id, nullif(p_payload->>'destination_bin_id', '')::uuid,
      v_qty, v_quant.uom, v_quant.owner_party_id, v_res.batch_number, v_res.serial_number, v_res.order_id,
      p_actor::text, v_resource_id, v_ts, v_ts, 'COMPLETED', 'PICK reservation ' || v_res.id::text
    );

    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, assigned_resource_id, source_bin_id, destination_bin_id,
      hu_id, product_id, quantity, uom, idempotency_key, reject_detail, started_at, completed_at
    ) values (
      p_tenant, v_quant.warehouse_id, 'PICK', 'DONE', v_resource_id, v_quant.bin_id, nullif(p_payload->>'destination_bin_id', '')::uuid,
      v_res.hu_id, v_quant.product_id, v_qty, v_quant.uom, v_idem, v_fingerprint, v_ts, v_ts
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'STOCK_RESERVATION', v_res.id, 'PICK', p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_quant));

    return jsonb_build_object('ok', true, 'action', 'PICK', 'reservation', to_jsonb(v_res), 'quant', to_jsonb(v_quant), 'task_id', v_task.id);

  -- ── ACTION: REPLENISH / CONFIRM_TASK ───────────────────────────────────────
  elsif p_action in ('REPLENISH', 'CONFIRM_TASK') then
    if (p_payload ? 'task_id') and nullif(p_payload->>'task_id', '') is not null then
      v_task_id := (p_payload->>'task_id')::uuid;
      select * into v_task
        from public.warehouse_tasks wt
       where wt.tenant_id = p_tenant and wt.id = v_task_id
         for update;
      if not found then
        raise exception 'WMS_FORBIDDEN';
      end if;
      -- Separate E2 proposal-linked tasks from pre-existing/manual E1/C3 tasks.
      if v_task.proposal_id is not null or exists (
        select 1
          from public.wms_proposals wp
         where wp.tenant_id = p_tenant
           and wp.task_id = v_task.id
      ) then
        if not coalesce(
          (select f.enabled from private.wms_rollout_flags f where f.flag_key = 'wms_e2_enabled'),
          false
        ) then
          raise exception 'WMS_E2_DISABLED';
        end if;
        raise exception 'WMS_INVALID_STATE';
      end if;
      if v_task.state not in ('READY','ASSIGNED','IN_PROGRESS') then
        raise exception 'WMS_TASK_NOT_READY';
      end if;
      v_before := to_jsonb(v_task);
      update public.warehouse_tasks
         set state = 'DONE',
             completed_at = v_ts
       where tenant_id = p_tenant and id = v_task.id
       returning * into v_task;

      -- MUST-4 & MUST-C: Release reserved quantity from exact source quant upon confirming REPLENISH
      if v_task.task_type = 'REPLENISH' then
        if v_task.source_quant_id is not null then
          update public.inventory_quants
             set quantity_reserved = greatest(0, quantity_reserved - v_task.quantity),
                 updated_at = v_ts
           where id = v_task.source_quant_id and tenant_id = p_tenant;
        elsif v_task.source_bin_id is not null then
          -- Fallback for legacy tasks prior to source_quant_id
          update public.inventory_quants
             set quantity_reserved = greatest(0, quantity_reserved - v_task.quantity),
                 updated_at = v_ts
           where id = (
             select id from public.inventory_quants
              where tenant_id = p_tenant
                and warehouse_id = v_task.warehouse_id
                and bin_id = v_task.source_bin_id
                and product_id = v_task.product_id
                and (v_task.hu_id is null or hu_id = v_task.hu_id)
                and quantity_reserved > 0
              order by quantity_reserved desc, updated_at desc
              limit 1
           );
        end if;
      end if;

      insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
      values (p_tenant, 'WAREHOUSE_TASK', v_task.id, p_action, p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_task));
      return jsonb_build_object('ok', true, 'action', p_action, 'task', to_jsonb(v_task));
    end if;

    if p_action = 'CONFIRM_TASK' then
      raise exception 'WMS_FORBIDDEN';
    end if;

    v_warehouse_id := (p_payload->>'warehouse_id')::uuid;
    v_product_id := (p_payload->>'product_id')::uuid;
    v_bin_id := (p_payload->>'destination_bin_id')::uuid;
    v_qty := coalesce(nullif(p_payload->>'quantity', '')::numeric(12,3), 1);
    if v_qty <= 0 then raise exception 'WMS_FORBIDDEN'; end if;

    -- MUST-5: Lock and validate destination bin to serialize concurrent replenishment planning
    select * into v_bin
      from public.warehouse_bins wb
     where wb.tenant_id = p_tenant
       and wb.warehouse_id = v_warehouse_id
       and wb.id = v_bin_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    -- Distinct preparation orders may replenish the same destination concurrently.
    -- The destination row lock serializes the policy check, not the lifetime of tasks.
    -- MUST-5: Lock quants in destination bin to serialize consolidation evaluation
    perform 1
       from public.inventory_quants iq
      where iq.tenant_id = p_tenant
        and iq.bin_id = v_bin_id
        for update;

    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_warehouse_id, null, v_product_id);

    -- C-3 Policy derivation: consolidation behavior is derived strictly from server policy
    v_consolidation := coalesce(v_policy->>'consolidation', 'YES');

    -- MUST-C: Lock candidate source quants to serialize concurrent replenishment planning across sessions/destinations
    perform 1
       from public.inventory_quants iq
      where iq.tenant_id = p_tenant
        and iq.warehouse_id = v_warehouse_id
        and iq.product_id = v_product_id
        and iq.flow_state in ('STORED', 'RESERVED')
        and iq.stock_status in ('AVAILABLE', 'RESERVED')
      order by iq.expiry_date asc nulls last, iq.created_at asc
        for update;

    -- MUST-3 & MUST-C: Evaluate available balance directly against durable reservation:
    -- (iq.quantity_on_hand - iq.quantity_reserved) >= v_qty without mixing total reservations with task subsets.
    select * into v_quant
      from public.inventory_quants iq
     where iq.tenant_id = p_tenant
       and iq.warehouse_id = v_warehouse_id
       and iq.product_id = v_product_id
       and iq.flow_state in ('STORED', 'RESERVED')
       and iq.stock_status in ('AVAILABLE', 'RESERVED')
       and iq.bin_id <> v_bin_id
       and (nullif(p_payload->>'quant_id', '') is null or iq.id = (p_payload->>'quant_id')::uuid)
       and (iq.quantity_on_hand - iq.quantity_reserved) >= v_qty
     order by iq.expiry_date asc nulls last, iq.created_at asc
     limit 1
     for update;

    if not found then
      raise exception 'WMS_NO_SOURCE_STOCK';
    end if;

    -- Evaluate batch mixing / consolidation conflicts in destination bin against server policy
    if v_consolidation = 'BY_BATCH' then
      if exists (
        select 1 from public.inventory_quants iq
         where iq.tenant_id = p_tenant
           and iq.bin_id = v_bin_id
           and iq.quantity_on_hand > 0
           and iq.product_id = v_product_id
           and iq.batch_number is distinct from v_quant.batch_number
      ) then
        raise exception 'WMS_CONSOLIDATION_CONFLICT';
      end if;
    elsif v_consolidation = 'NO' then
      if exists (
        select 1 from public.inventory_quants iq
         where iq.tenant_id = p_tenant
           and iq.bin_id = v_bin_id
           and iq.quantity_on_hand > 0
      ) then
        raise exception 'WMS_CONSOLIDATION_CONFLICT';
      end if;
    end if;

    -- Pending tasks are incoming stock for consolidation policy, but never imply
    -- blanket destination exclusivity. Compatible orders may share the same bin.
    if v_consolidation = 'BY_BATCH' and exists (
      select 1 from public.warehouse_tasks wt
      join public.inventory_quants sq on sq.tenant_id = wt.tenant_id and sq.id = wt.source_quant_id
       where wt.tenant_id = p_tenant and wt.destination_bin_id = v_bin_id
         and wt.task_type = 'REPLENISH' and wt.state in ('PROPOSED','READY','ASSIGNED','IN_PROGRESS')
         and wt.product_id = v_product_id and sq.batch_number is distinct from v_quant.batch_number
    ) then
      raise exception 'WMS_CONSOLIDATION_CONFLICT';
    elsif v_consolidation = 'NO' and exists (
      select 1 from public.warehouse_tasks wt
       where wt.tenant_id = p_tenant and wt.destination_bin_id = v_bin_id
         and wt.task_type = 'REPLENISH' and wt.state in ('PROPOSED','READY','ASSIGNED','IN_PROGRESS')
    ) then
      raise exception 'WMS_CONSOLIDATION_CONFLICT';
    end if;

    -- MUST-C: Persist stock reservation directly on the source quant to prevent double consumption across sessions
    update public.inventory_quants
       set quantity_reserved = quantity_reserved + v_qty,
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_quant.id
     returning * into v_quant;

    -- MUST-1 & MUST-4: Persist source_quant_id for exact release and v_fingerprint in reject_detail for idempotent replay
    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, source_bin_id, destination_bin_id,
      hu_id, product_id, quantity, uom, idempotency_key, reject_detail, source_quant_id, order_id
    ) values (
      p_tenant, v_warehouse_id, 'REPLENISH', 'READY', v_quant.bin_id, v_bin_id,
      v_quant.hu_id, v_product_id, v_qty, v_quant.uom, v_idem, v_fingerprint, v_quant.id, nullif(p_payload->>'order_id', '')::uuid
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'WAREHOUSE_TASK', v_task.id, 'REPLENISH', p_actor, 'FORNEXA_WMS', null, to_jsonb(v_task));

    return jsonb_build_object('ok', true, 'action', 'REPLENISH', 'task', to_jsonb(v_task));

  -- ── ACTION: CONTROL_STATE ──────────────────────────────────────────────────
  elsif p_action = 'CONTROL_STATE' then
    v_hu_id := (p_payload->>'hu_id')::uuid;
    select * into v_hu
      from public.handling_units hu
     where hu.tenant_id = p_tenant and hu.id = v_hu_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    -- MUST-4: Capture true pre-image before state mutation for exhaustive audit tracking
    v_before := to_jsonb(v_hu);

    if (p_payload ? 'warehouse_id') and nullif(p_payload->>'warehouse_id', '') is not null
       and (p_payload->>'warehouse_id')::uuid <> v_hu.warehouse_id then
      raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
    end if;

    if v_hu.state = 'LOADED' then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if v_hu.state not in ('STAGING_UNCHECKED', 'STAGING_CHECKED', 'PICKED_STAGED') then
      raise exception 'WMS_NOT_READY_TO_LOAD';
    end if;

    -- MUST-3: Explicit status is strictly mandatory. Omission, empty, or unknown status raises WMS_FORBIDDEN fail-closed.
    v_control_status := upper(nullif(trim(p_payload->>'status'), ''));
    if v_control_status is null or v_control_status not in ('PASSED', 'REJECTED') then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if v_control_status = 'REJECTED' then
      -- Ambiguity (a): Atomic REJECTED inspection does NOT throw SQL exception.
      -- Atomically updates HU and linked quants to QUARANTINE or DAMAGED.
      -- SHOULD-B: Variables hoisted to top-level DECLARE.
      -- SHOULD-C: Strict disposition derivation (QUARANTINE default, DAMAGED if explicit) without text sniffing.
      v_disposition := upper(trim(coalesce(p_payload->>'disposition', '')));
      if v_disposition not in ('QUARANTINE', 'DAMAGED') then
        v_disposition := 'QUARANTINE';
      end if;
      v_rej_state := v_disposition;

      update public.handling_units
         set state = v_rej_state,
             state_controlled_at = null,
             state_controlled_by = null,
             updated_at = v_ts
       where tenant_id = p_tenant and id = v_hu.id
       returning * into v_hu;

      update public.inventory_quants
         set flow_state = v_rej_state,
             stock_status = case when v_rej_state = 'DAMAGED' then 'DAMAGED' else 'QUARANTINE' end,
             updated_at = v_ts
       where tenant_id = p_tenant and hu_id = v_hu.id;

      -- MUST-1: reject_detail stores v_fingerprint for server-enforced idempotent replay verification
      insert into public.warehouse_tasks (
        tenant_id, warehouse_id, task_type, state, hu_id, idempotency_key,
        reject_code, reject_detail, started_at, completed_at
      ) values (
        p_tenant, v_hu.warehouse_id, 'CONTROL_STATE', 'FAILED', v_hu.id, v_idem,
        coalesce(nullif(p_payload->>'reject_code', ''), 'PHYSICAL_CHECK_FAILED'),
        v_fingerprint,
        v_ts, v_ts
      ) returning * into v_task;

      insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
      values (p_tenant, 'HANDLING_UNIT', v_hu.id, 'CONTROL_STATE_REJECTED', p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_hu));

      return jsonb_build_object('ok', true, 'action', 'CONTROL_STATE', 'status', 'REJECTED', 'hu', to_jsonb(v_hu), 'task_id', v_task.id);
    elsif v_control_status = 'PASSED' then
      -- PASSED: set marks and leave state intact (allows authorized re-control with full audit trail)
      update public.handling_units
         set state_controlled_at = v_ts,
             state_controlled_by = p_actor,
             updated_at = v_ts
       where tenant_id = p_tenant and id = v_hu.id
       returning * into v_hu;

      -- MUST-1: reject_detail stores v_fingerprint for server-enforced idempotent replay verification
      insert into public.warehouse_tasks (
        tenant_id, warehouse_id, task_type, state, hu_id, idempotency_key,
        reject_detail, started_at, completed_at
      ) values (
        p_tenant, v_hu.warehouse_id, 'CONTROL_STATE', 'DONE', v_hu.id, v_idem,
        v_fingerprint, v_ts, v_ts
      ) returning * into v_task;

      insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
      values (p_tenant, 'HANDLING_UNIT', v_hu.id, 'CONTROL_STATE', p_actor, 'FORNEXA_WMS', v_before, to_jsonb(v_hu));

      return jsonb_build_object('ok', true, 'action', 'CONTROL_STATE', 'status', 'PASSED', 'hu', to_jsonb(v_hu), 'task_id', v_task.id);
    end if;

  -- ── ACTION: LABEL ──────────────────────────────────────────────────────────
  elsif p_action = 'LABEL' then
    v_hu_id := (p_payload->>'hu_id')::uuid;
    select * into v_hu
      from public.handling_units hu
     where hu.tenant_id = p_tenant and hu.id = v_hu_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if (p_payload ? 'warehouse_id') and nullif(p_payload->>'warehouse_id', '') is not null
       and (p_payload->>'warehouse_id')::uuid <> v_hu.warehouse_id then
      raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
    end if;

    if v_hu.state <> 'PICKED_STAGED' then
      raise exception 'WMS_NOT_READY_TO_LOAD';
    end if;

    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_hu.warehouse_id, v_hu.owner_party_id, null);

    -- C-3: Server-side physical state control check
    if public.fornexa_wms_policy_bool(v_policy, 'require_state_control_on_load', true) then
      if v_hu.state_controlled_at is null then
        raise exception 'WMS_CONTROL_PENDING';
      end if;
    end if;

    -- C-3: Server-side expected weight & volume computation from contents + products
    select coalesce(sum(p.gross_weight_kg * huc.quantity), 0),
           coalesce(sum(p.volume_m3 * huc.quantity), 0)
      into v_computed_weight, v_computed_volume
      from public.handling_unit_contents huc
      join public.products p on p.id = huc.product_id and p.tenant_id = p_tenant
     where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id;

    -- MUST-2: Current partida/SGA values take precedence; contents/products are only an estimate when no declaration exists.
    v_expected_weight := coalesce(nullif(v_hu.gross_weight_kg, 0), nullif(v_computed_weight, 0));
    v_expected_volume := coalesce(nullif(v_hu.volume_m3, 0), nullif(v_computed_volume, 0));

    v_measured_weight := nullif(p_payload->>'measured_weight_kg', '')::numeric(10,3);
    v_measured_volume := nullif(p_payload->>'measured_volume_m3', '')::numeric(10,4);
    v_weight_tol := coalesce((v_policy->>'weight_tolerance_pct')::numeric(6,2), 5.0);
    v_vol_tol := coalesce((v_policy->>'volume_tolerance_pct')::numeric(6,2), 10.0);

    -- SHOULD-5: Asimetría deliberada de defaults: require_state_control_on_load es true por defecto (fail-closed de control físico),
    -- mientras que require_weight_measurement y require_volume_measurement son false por defecto (opt-in de pesaje/cubicaje).
    v_req_weight := public.fornexa_wms_policy_bool(v_policy, 'require_weight_measurement', false);
    v_req_vol := public.fornexa_wms_policy_bool(v_policy, 'require_volume_measurement', false);

    -- Fran: the current SGA declaration suffices, even when these flags are true.
    -- Only an explicitly supplied measurement is compared and stamped as measured.
    if v_req_weight and v_measured_weight is null
       and coalesce(nullif(v_hu.gross_weight_kg, 0), v_expected_weight, 0) <= 0 then
      raise exception 'WMS_WEIGHT_TOLERANCE';
    end if;
    if v_measured_weight is not null then
      if v_measured_weight <= 0 then raise exception 'WMS_WEIGHT_TOLERANCE'; end if;
      if v_expected_weight > 0 and
         abs(v_measured_weight - v_expected_weight) / v_expected_weight * 100.0 > v_weight_tol then
        raise exception 'WMS_WEIGHT_TOLERANCE';
      end if;
    end if;
    if v_req_vol and v_measured_volume is null
       and coalesce(nullif(v_hu.volume_m3, 0), v_expected_volume, 0) <= 0 then
      raise exception 'WMS_VOLUME_TOLERANCE';
    end if;
    if v_measured_volume is not null then
      if v_measured_volume <= 0 then raise exception 'WMS_VOLUME_TOLERANCE'; end if;
      if v_expected_volume > 0 and
         abs(v_measured_volume - v_expected_volume) / v_expected_volume * 100.0 > v_vol_tol then
        raise exception 'WMS_VOLUME_TOLERANCE';
      end if;
    end if;

    v_before := to_jsonb(v_hu);

    update public.handling_units
       set label_issued_at = v_ts,
           gross_weight_kg = coalesce(v_measured_weight, gross_weight_kg),
           volume_m3 = coalesce(v_measured_volume, volume_m3),
           measured_at = case when v_measured_weight is not null or v_measured_volume is not null then v_ts else measured_at end,
           measured_by = case when v_measured_weight is not null or v_measured_volume is not null then p_actor else measured_by end,
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_hu.id
     returning * into v_hu;

    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, hu_id, idempotency_key, reject_detail, started_at, completed_at
    ) values (
      p_tenant, v_hu.warehouse_id, 'LABEL', 'DONE', v_hu.id, v_idem, v_fingerprint, v_ts, v_ts
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'HANDLING_UNIT', v_hu.id, 'LABEL', p_actor, 'FORNEXA_WMS', v_before,
      to_jsonb(v_hu) || jsonb_build_object(
        'weight_source', case when v_measured_weight is not null then 'OPERATOR_INPUT' when (v_before->>'gross_weight_kg')::numeric > 0 then 'SGA_DECLARED' else 'CONTENTS_ESTIMATE' end,
        'volume_source', case when v_measured_volume is not null then 'OPERATOR_INPUT' when (v_before->>'volume_m3')::numeric > 0 then 'SGA_DECLARED' else 'CONTENTS_ESTIMATE' end));

    return jsonb_build_object('ok', true, 'action', 'LABEL', 'hu', to_jsonb(v_hu), 'task_id', v_task.id);

  -- ── ACTION: LOAD ───────────────────────────────────────────────────────────
  elsif p_action = 'LOAD' then
    v_hu_id := (p_payload->>'hu_id')::uuid;
    select * into v_hu
      from public.handling_units hu
     where hu.tenant_id = p_tenant and hu.id = v_hu_id
       for update;
    if not found then
      raise exception 'WMS_FORBIDDEN';
    end if;

    if (p_payload ? 'warehouse_id') and nullif(p_payload->>'warehouse_id', '') is not null
       and (p_payload->>'warehouse_id')::uuid <> v_hu.warehouse_id then
      raise exception 'WMS_CROSS_WAREHOUSE_INVALID';
    end if;

    v_policy := public.fornexa_wms_effective_policy(p_tenant, v_hu.warehouse_id, v_hu.owner_party_id, null);

    if v_hu.state <> 'PICKED_STAGED' then
      if public.fornexa_wms_policy_bool(v_policy, 'allow_cross_dock', false) and v_hu.state = 'STAGING_CHECKED' then
        -- authorized cross dock allowed
      else
        raise exception 'WMS_NOT_READY_TO_LOAD';
      end if;
    end if;

    if v_hu.label_issued_at is null then
      raise exception 'WMS_LABEL_MISSING';
    end if;

    v_scanned_code := nullif(trim(coalesce(p_payload->>'scanned_code', p_payload->>'label_code', '')), '');
    if public.fornexa_wms_policy_bool(v_policy, 'require_label_scan_on_load', true) then
      if v_scanned_code is null or v_scanned_code <> v_hu.code then
        raise exception 'WMS_LABEL_MISMATCH';
      end if;
    end if;

    -- C-3: Server-side physical state control check
    if public.fornexa_wms_policy_bool(v_policy, 'require_state_control_on_load', true) then
      if v_hu.state_controlled_at is null then
        raise exception 'WMS_CONTROL_PENDING';
      end if;
    end if;

    -- C-3: Server-side expected weight & volume computation from contents + products
    select coalesce(sum(p.gross_weight_kg * huc.quantity), 0),
           coalesce(sum(p.volume_m3 * huc.quantity), 0)
      into v_computed_weight, v_computed_volume
      from public.handling_unit_contents huc
      join public.products p on p.id = huc.product_id and p.tenant_id = p_tenant
     where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id;

    -- MUST-2: Current partida/SGA values take precedence; contents/products are only an estimate when no declaration exists.
    v_expected_weight := coalesce(nullif(v_hu.gross_weight_kg, 0), nullif(v_computed_weight, 0));
    v_expected_volume := coalesce(nullif(v_hu.volume_m3, 0), nullif(v_computed_volume, 0));

    v_measured_weight := nullif(p_payload->>'measured_weight_kg', '')::numeric(10,3);
    v_measured_volume := nullif(p_payload->>'measured_volume_m3', '')::numeric(10,4);
    v_weight_tol := coalesce((v_policy->>'weight_tolerance_pct')::numeric(6,2), 5.0);
    v_vol_tol := coalesce((v_policy->>'volume_tolerance_pct')::numeric(6,2), 10.0);

    -- SHOULD-5: Asimetría deliberada de defaults: require_state_control_on_load es true por defecto (fail-closed de control físico),
    -- mientras que require_weight_measurement y require_volume_measurement son false por defecto (opt-in de pesaje/cubicaje).
    v_req_weight := public.fornexa_wms_policy_bool(v_policy, 'require_weight_measurement', false);
    v_req_vol := public.fornexa_wms_policy_bool(v_policy, 'require_volume_measurement', false);

    -- Fran: the current SGA declaration suffices, even when these flags are true.
    -- Only an explicitly supplied measurement is compared and stamped as measured.
    if v_req_weight and v_measured_weight is null
       and coalesce(nullif(v_hu.gross_weight_kg, 0), v_expected_weight, 0) <= 0 then
      raise exception 'WMS_WEIGHT_TOLERANCE';
    end if;
    if v_measured_weight is not null then
      if v_measured_weight <= 0 then raise exception 'WMS_WEIGHT_TOLERANCE'; end if;
      if v_expected_weight > 0 and
         abs(v_measured_weight - v_expected_weight) / v_expected_weight * 100.0 > v_weight_tol then
        raise exception 'WMS_WEIGHT_TOLERANCE';
      end if;
    end if;
    if v_req_vol and v_measured_volume is null
       and coalesce(nullif(v_hu.volume_m3, 0), v_expected_volume, 0) <= 0 then
      raise exception 'WMS_VOLUME_TOLERANCE';
    end if;
    if v_measured_volume is not null then
      if v_measured_volume <= 0 then raise exception 'WMS_VOLUME_TOLERANCE'; end if;
      if v_expected_volume > 0 and
         abs(v_measured_volume - v_expected_volume) / v_expected_volume * 100.0 > v_vol_tol then
        raise exception 'WMS_VOLUME_TOLERANCE';
      end if;
    end if;

    v_before := to_jsonb(v_hu);

    update public.handling_units
       set state = 'LOADED',
           current_bin_id = null,
           current_dock_id = coalesce(nullif(p_payload->>'dock_id', '')::uuid, current_dock_id),
           gross_weight_kg = coalesce(v_measured_weight, gross_weight_kg),
           volume_m3 = coalesce(v_measured_volume, volume_m3),
           measured_at = case when v_measured_weight is not null or v_measured_volume is not null then v_ts else measured_at end,
           measured_by = case when v_measured_weight is not null or v_measured_volume is not null then p_actor else measured_by end,
           updated_at = v_ts
     where tenant_id = p_tenant and id = v_hu.id
     returning * into v_hu;

    update public.inventory_quants
       set flow_state = 'LOADED',
           updated_at = v_ts
     where tenant_id = p_tenant and hu_id = v_hu.id;

    select huc.product_id, huc.batch_number, huc.serial_number, huc.quantity, huc.uom
      into v_product_id, v_batch, v_serial, v_qty, v_uom
      from public.handling_unit_contents huc
     where huc.tenant_id = p_tenant and huc.handling_unit_id = v_hu.id
     limit 1;

    if v_product_id is not null then
      insert into public.inventory_movements (
        tenant_id, warehouse_id, movement_type, product_id, source_bin_id,
        quantity, uom, owner_party_id, batch_number, serial_number,
        reference_order_id, operator_id, started_at, completed_at, status, notes
      ) values (
        p_tenant, v_hu.warehouse_id, 'SHIPMENT', v_product_id, (v_before->>'current_bin_id')::uuid,
        v_qty, v_uom, v_hu.owner_party_id, v_batch, v_serial,
        nullif(p_payload->>'order_id', '')::uuid, p_actor::text, v_ts, v_ts, 'COMPLETED', 'LOAD ' || v_hu.code
      );
    end if;

    insert into public.warehouse_tasks (
      tenant_id, warehouse_id, task_type, state, hu_id, product_id, quantity, uom,
      idempotency_key, reject_detail, started_at, completed_at
    ) values (
      p_tenant, v_hu.warehouse_id, 'LOAD', 'DONE', v_hu.id, v_product_id, v_qty, v_uom,
      v_idem, v_fingerprint, v_ts, v_ts
    ) returning * into v_task;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'HANDLING_UNIT', v_hu.id, 'LOAD', p_actor, 'FORNEXA_WMS', v_before,
      to_jsonb(v_hu) || jsonb_build_object(
        'weight_source', case when v_measured_weight is not null then 'OPERATOR_INPUT' when (v_before->>'gross_weight_kg')::numeric > 0 then 'SGA_DECLARED' else 'CONTENTS_ESTIMATE' end,
        'volume_source', case when v_measured_volume is not null then 'OPERATOR_INPUT' when (v_before->>'volume_m3')::numeric > 0 then 'SGA_DECLARED' else 'CONTENTS_ESTIMATE' end));

    return jsonb_build_object('ok', true, 'action', 'LOAD', 'hu', to_jsonb(v_hu), 'task_id', v_task.id);

  -- ── ACTION: UPSERT_POLICY (versioned replacement) ──────────────────────────
  elsif p_action = 'UPSERT_POLICY' then
    if v_role not in ('OWNER','ADMIN','PLANNER') then
      raise exception 'WMS_FORBIDDEN';
    end if;
    v_warehouse_id := (p_payload->>'warehouse_id')::uuid;
    -- MUST-D: Validate warehouse belongs to p_tenant to prevent cross-tenant referencing
    if v_warehouse_id is null or not exists (
      select 1 from public.warehouses where tenant_id = p_tenant and id = v_warehouse_id
    ) then
      raise exception 'WMS_FORBIDDEN';
    end if;
    update public.warehouse_behavior_policies
       set superseded_at = v_ts,
           updated_at = v_ts
     where tenant_id = p_tenant
       and warehouse_id = v_warehouse_id
       and scope = coalesce(p_payload->>'scope', 'WAREHOUSE')
       and coalesce(owner_party_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(nullif(p_payload->>'owner_party_id', '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
       and coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(nullif(p_payload->>'product_id', '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
       and coalesce(category_code, '') = coalesce(nullif(p_payload->>'category_code', ''), '')
       and superseded_at is null
     returning to_jsonb(warehouse_behavior_policies.*) into v_before;

    insert into public.warehouse_behavior_policies (
      tenant_id, warehouse_id, owner_party_id, scope, product_id, category_code,
      policy_version, effective_from, superseded_at, params
    ) values (
      p_tenant, v_warehouse_id, nullif(p_payload->>'owner_party_id', '')::uuid,
      coalesce(p_payload->>'scope', 'WAREHOUSE'), nullif(p_payload->>'product_id', '')::uuid,
      nullif(p_payload->>'category_code', ''),
      coalesce((v_before->>'policy_version')::int + 1, 1),
      v_ts, null, coalesce(p_payload->'params', '{}'::jsonb)
    ) returning to_jsonb(warehouse_behavior_policies.*) into v_after;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'WAREHOUSE_BEHAVIOR_POLICY', (v_after->>'id')::uuid, 'UPSERT_POLICY', p_actor, 'FORNEXA_WMS', v_before, v_after);

    return jsonb_build_object('ok', true, 'action', 'UPSERT_POLICY', 'policy', v_after);

  -- ── ACTION: UPSERT_RESOURCE (Preservada de E1 sin bypass) ──────────────────
  elsif p_action = 'UPSERT_RESOURCE' then
    if v_role not in ('OWNER','ADMIN','PLANNER') then
      raise exception 'WMS_FORBIDDEN';
    end if;
    v_warehouse_id := (p_payload->>'warehouse_id')::uuid;
    -- MUST-D: Validate warehouse belongs to p_tenant to prevent cross-tenant referencing
    if v_warehouse_id is null or not exists (
      select 1 from public.warehouses where tenant_id = p_tenant and id = v_warehouse_id
    ) then
      raise exception 'WMS_FORBIDDEN';
    end if;
    insert into public.warehouse_resources (
      tenant_id, warehouse_id, code, name, resource_type, status,
      max_lift_height_m, max_weight_kg, certifications, shift_code, is_active
    ) values (
      p_tenant,
      v_warehouse_id,
      p_payload->>'code',
      p_payload->>'name',
      p_payload->>'resource_type',
      coalesce(p_payload->>'status', 'AVAILABLE'),
      nullif(p_payload->>'max_lift_height_m', '')::numeric(5,2),
      nullif(p_payload->>'max_weight_kg', '')::numeric(10,2),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'certifications', '[]'::jsonb))), '{}'),
      nullif(p_payload->>'shift_code', ''),
      case when lower(trim(coalesce(p_payload->>'is_active', ''))) in ('false', '0', 'no', 'off') then false else true end
    )
    on conflict (tenant_id, warehouse_id, code) do update set
      name = excluded.name,
      resource_type = excluded.resource_type,
      status = excluded.status,
      max_lift_height_m = excluded.max_lift_height_m,
      max_weight_kg = excluded.max_weight_kg,
      certifications = excluded.certifications,
      shift_code = excluded.shift_code,
      is_active = excluded.is_active,
      updated_at = v_ts
    returning * into v_resource;

    insert into public.audit_events (tenant_id, entity_type, entity_id, action, actor_user_id, source_channel, before_data, after_data)
    values (p_tenant, 'WAREHOUSE_RESOURCE', v_resource.id, 'UPSERT_RESOURCE', p_actor, 'FORNEXA_WMS', null, to_jsonb(v_resource));

    return jsonb_build_object('ok', true, 'action', 'UPSERT_RESOURCE', 'resource', to_jsonb(v_resource));

  else
    raise exception 'WMS_FORBIDDEN';
  end if;
end;
$$;

revoke all on function public.fornexa_wms_action(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.fornexa_wms_action(uuid, uuid, text, jsonb, text) to service_role;

-- ── 7. Atomic Post-Condition Catalog, Permission & Stock Invariance Check ────
do $e2_atomic_postcheck$
declare
  v_enabled boolean;
  v_rls boolean;
  v_cnt bigint;
  v_s1 numeric;
  v_s2 numeric;
  v_sha text;
  v_pre record;
  v_role text;
  v_priv text;
  v_sig text;
  v_trig_name text;
begin
  -- 1. Flag must exist and remain strictly OFF
  select f.enabled into v_enabled
    from private.wms_rollout_flags f
   where f.flag_key = 'wms_e2_enabled';
  if v_enabled is distinct from false then
    raise exception 'E2_POSTCHECK_FLAG_NOT_OFF: enabled=%', v_enabled;
  end if;

  select c.relrowsecurity into v_rls
    from pg_class c
   where c.oid = 'private.wms_rollout_flags'::regclass;
  if v_rls is distinct from true then
    raise exception 'E2_POSTCHECK_FLAG_RLS_DISABLED';
  end if;

  -- Flag table must grant 0 privileges to public/anon/authenticated/service_role
  foreach v_role in array array['public', 'anon', 'authenticated', 'service_role'] loop
    if v_role = 'public' or exists (select 1 from pg_roles where rolname = v_role) then
      foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        if has_table_privilege(v_role, 'private.wms_rollout_flags', v_priv) then
          raise exception 'E2_POSTCHECK_FLAG_PRIVILEGE_LEAK: role=% priv=%', v_role, v_priv;
        end if;
      end loop;
    end if;
  end loop;

  -- 2. Trigger functions must have SECURITY DEFINER, empty search_path, and 0 EXECUTE privileges
  foreach v_sig in array array[
    'private.fornexa_wms_e2_table_rollout_guard()',
    'public.fornexa_validate_proposal_bins()',
    'public.fornexa_wms_cascade_rule_deactivation()',
    'public.fornexa_protect_quant_received_at()'
  ] loop
    if not exists (
      select 1 from pg_proc p
       where p.oid = to_regprocedure(v_sig)
         and p.prosecdef = true
         and p.proconfig = array['search_path=""']
    ) then
      raise exception 'E2_POSTCHECK_TRIGGER_FN_INVALID: %', v_sig;
    end if;
    foreach v_role in array array['public', 'anon', 'authenticated', 'service_role'] loop
      if v_role = 'public' or exists (select 1 from pg_roles where rolname = v_role) then
        if has_function_privilege(v_role, v_sig, 'EXECUTE') then
          raise exception 'E2_POSTCHECK_TRIGGER_FN_EXEC_LEAK: fn=% role=%', v_sig, v_role;
        end if;
      end if;
    end loop;
  end loop;

  -- 3. Zero SQL rollout enable/toggle functions exposed
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.proname ~* '((enable|set|toggle).*rollout|fornexa_(set|enable)_wms_e2)'
  ) then
    raise exception 'E2_POSTCHECK_TOGGLE_RPC_FORBIDDEN';
  end if;

  -- 4. Guard triggers enabled on E2 tables
  foreach v_trig_name in array array[
    'trg_00_wms_e2_rollout_guard_rules',
    'trg_00_wms_e2_rollout_guard_rules_truncate',
    'trg_00_wms_e2_rollout_guard_proposals',
    'trg_00_wms_e2_rollout_guard_proposals_truncate'
  ] loop
    if not exists (
      select 1 from pg_trigger t
       where t.tgrelid in ('public.replenishment_rules'::regclass, 'public.wms_proposals'::regclass)
         and t.tgname = v_trig_name
         and t.tgenabled = 'O'
    ) then
      raise exception 'E2_POSTCHECK_GUARD_TRIGGER_MISSING: %', v_trig_name;
    end if;
  end loop;

  -- 5. E2 tables RLS + strict privilege boundaries
  foreach v_trig_name in array array['public.replenishment_rules', 'public.wms_proposals'] loop
    select c.relrowsecurity into v_rls from pg_class c where c.oid = v_trig_name::regclass;
    if v_rls is distinct from true then
      raise exception 'E2_POSTCHECK_TABLE_RLS_MISSING: %', v_trig_name;
    end if;
    foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege('public', v_trig_name, v_priv) then
        raise exception 'E2_POSTCHECK_PUBLIC_TABLE_LEAK: table=% priv=%', v_trig_name, v_priv;
      end if;
      if exists (select 1 from pg_roles where rolname = 'anon') and has_table_privilege('anon', v_trig_name, v_priv) then
        raise exception 'E2_POSTCHECK_ANON_TABLE_LEAK: table=% priv=%', v_trig_name, v_priv;
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      if not has_table_privilege('authenticated', v_trig_name, 'SELECT') then
        raise exception 'E2_POSTCHECK_AUTHENTICATED_SELECT_MISSING: %', v_trig_name;
      end if;
      foreach v_priv in array array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        if has_table_privilege('authenticated', v_trig_name, v_priv) then
          raise exception 'E2_POSTCHECK_AUTHENTICATED_WRITE_LEAK: table=% priv=%', v_trig_name, v_priv;
        end if;
      end loop;
    end if;
  end loop;

  -- 6. Guarded E2 RPCs + fornexa_wms_action: SECURITY DEFINER, empty search_path, guarded, service_role-only
  foreach v_sig in array array[
    'public.fornexa_wms_evaluate_replenishment(uuid,uuid,uuid,uuid,uuid,uuid,uuid,numeric)',
    'public.fornexa_wms_approve_proposal(uuid,uuid,uuid)',
    'public.fornexa_wms_reject_proposal(uuid,uuid,uuid,text)',
    'public.fornexa_wms_cancel_proposal(uuid,uuid,uuid,text)',
    'public.fornexa_wms_replenish(uuid,uuid,uuid,text,jsonb)',
    'public.fornexa_wms_action(uuid,uuid,text,jsonb,text)'
  ] loop
    if not exists (
      select 1 from pg_proc p
       where p.oid = to_regprocedure(v_sig)
         and p.prosecdef = true
         and p.proconfig = array['search_path=""']
         and p.prosrc like '%wms_rollout_flags%'
         and p.prosrc like '%WMS_E2_DISABLED%'
    ) then
      raise exception 'E2_POSTCHECK_RPC_INVALID: %', v_sig;
    end if;
    foreach v_role in array array['public', 'anon', 'authenticated'] loop
      if v_role = 'public' or exists (select 1 from pg_roles where rolname = v_role) then
        if has_function_privilege(v_role, v_sig, 'EXECUTE') then
          raise exception 'E2_POSTCHECK_RPC_EXEC_LEAK: fn=% role=%', v_sig, v_role;
        end if;
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      if not has_function_privilege('service_role', v_sig, 'EXECUTE') then
        raise exception 'E2_POSTCHECK_RPC_SERVICE_ROLE_MISSING: %', v_sig;
      end if;
    end if;
  end loop;

  -- 7. Physical stock, movements, reservations, tasks, HUs & policies untouched on install
  for v_pre in select * from _e2_atomic_pre_stock order by table_name loop
    if v_pre.table_name = 'inventory_quants' then
      select count(*),
             coalesce(sum(quantity_on_hand), 0),
             coalesce(sum(quantity_reserved), 0),
             encode(sha256(convert_to(coalesce(jsonb_agg((to_jsonb(q) - array['received_at', 'updated_at']) order by q.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.inventory_quants q;
    elsif v_pre.table_name = 'inventory_movements' then
      select count(*), coalesce(sum(quantity), 0), 0,
             encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) order by m.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.inventory_movements m;
    elsif v_pre.table_name = 'stock_reservations' then
      select count(*), coalesce(sum(quantity), 0), 0,
             encode(sha256(convert_to(coalesce(jsonb_agg((to_jsonb(r) - array['reference_type', 'reference_id']) order by r.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.stock_reservations r;
    elsif v_pre.table_name = 'warehouse_tasks' then
      select count(*), coalesce(sum(coalesce(quantity, 0)), 0), 0,
             encode(sha256(convert_to(coalesce(jsonb_agg((to_jsonb(t) - array['proposal_id']) order by t.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.warehouse_tasks t;
    elsif v_pre.table_name = 'handling_units' then
      select count(*), 0, 0,
             encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(h) order by h.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.handling_units h;
    elsif v_pre.table_name = 'handling_unit_contents' then
      select count(*), coalesce(sum(quantity), 0), 0,
             encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(c) order by c.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.handling_unit_contents c;
    elsif v_pre.table_name = 'warehouse_behavior_policies' then
      select count(*), 0, 0,
             encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(p) order by p.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.warehouse_behavior_policies p;
    elsif v_pre.table_name = 'warehouse_resources' then
      select count(*), 0, 0,
             encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(res) order by res.id)::text, '[]'), 'UTF8')), 'hex')
        into v_cnt, v_s1, v_s2, v_sha
        from public.warehouse_resources res;
    end if;

    if v_cnt <> v_pre.row_count or v_s1 <> v_pre.sum_primary or v_s2 <> v_pre.sum_secondary or v_sha <> v_pre.invariant_sha256 then
      raise exception 'E2_POSTCHECK_STOCK_MUTATED: table=% pre=(%,%,%,%) post=(%,%,%,%)',
        v_pre.table_name, v_pre.row_count, v_pre.sum_primary, v_pre.sum_secondary, v_pre.invariant_sha256,
        v_cnt, v_s1, v_s2, v_sha;
    end if;
  end loop;
end
$e2_atomic_postcheck$;
