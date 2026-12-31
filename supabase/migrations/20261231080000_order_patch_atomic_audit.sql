-- P0 Partidas: one transaction for the existing PATCH write and audit.
-- Scope is PATCH only; no POST, direct table privilege or role change.
begin;
create or replace function public.fornexa_patch_order_with_audit(
  p_tenant uuid, p_actor uuid, p_id uuid, p_expected_status text,
  p_values jsonb, p_user_agent text, p_ip text
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  old_row public.orders;
  new_row public.orders;
  patched public.orders;
  response jsonb;
  audit_action text;
  changed text[];
begin
  -- Same authorization contract as getAuthenticatedContext: one active membership.
  if not exists (select 1 from public.tenant_members
    where tenant_id = p_tenant and user_id = p_actor and status = 'ACTIVE')
    or (select count(*) from public.tenant_members
        where user_id = p_actor and status = 'ACTIVE') <> 1 then
    raise exception 'ORDER_PATCH_FORBIDDEN';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object'
    or not (p_values ? 'updated_at')
    or exists (select 1 from jsonb_object_keys(p_values) as k(key)
      where k.key not in ('updated_at', 'status', 'service_id', 'metadata', 'customer_reference', 'packages', 'gross_weight', 'volume', 'linear_meters', 'goods_description', 'requested_pickup_start')) then
    raise exception 'ORDER_PATCH_INVALID';
  end if;

  select * into old_row from public.orders
    where id = p_id and tenant_id = p_tenant for update;
  if not found then return null; end if;
  if p_values ? 'status' and old_row.status is distinct from p_expected_status then
    return null;
  end if;

  patched := jsonb_populate_record(old_row, p_values);
  if p_values ? 'service_id' and patched.service_id is not null
    and not exists (select 1 from public.service_catalog
      where id = patched.service_id and tenant_id = p_tenant) then
    raise exception 'ORDER_PATCH_SERVICE';
  end if;
  -- Same transition matrix as lib/order-status.ts. The service-only RPC
  -- also rejects illegal transitions if invoked outside this API.
  if patched.status is distinct from old_row.status and not coalesce(
    case old_row.status
      when 'DRAFT' then patched.status in ('READY','CANCELLED')
      when 'READY' then patched.status in ('DRAFT','PARTIALLY_PLANNED','PLANNED','CANCELLED')
      when 'PARTIALLY_PLANNED' then patched.status in ('READY','PLANNED','CANCELLED')
      when 'PLANNED' then patched.status in ('READY','PARTIALLY_PLANNED','IN_TRANSIT','CANCELLED')
      when 'IN_TRANSIT' then patched.status in ('COMPLETED','CANCELLED')
      else false
    end, false) then
    raise exception 'ORDER_PATCH_STATE';
  end if;
  update public.orders set
    updated_at = patched.updated_at,
    status = patched.status,
    service_id = patched.service_id,
    metadata = patched.metadata,
    customer_reference = patched.customer_reference,
    packages = patched.packages,
    gross_weight = patched.gross_weight,
    volume = patched.volume,
    linear_meters = patched.linear_meters,
    goods_description = patched.goods_description,
    requested_pickup_start = patched.requested_pickup_start
    where id = p_id and tenant_id = p_tenant returning * into new_row;
  if not found then return null; end if;

  audit_action := case when new_row.status is distinct from old_row.status
    then case when new_row.status = 'READY' then 'RELAUNCH' else 'STATUS_CHANGE' end
    else 'UPDATE' end;
  select array_agg(key order by key) into changed from jsonb_object_keys(p_values) as k(key);
  response := jsonb_build_object(
    'id', new_row.id,
    'code', new_row.code,
    'customer_reference', new_row.customer_reference,
    'packages', new_row.packages,
    'gross_weight', new_row.gross_weight,
    'volume', new_row.volume,
    'linear_meters', new_row.linear_meters,
    'goods_description', new_row.goods_description,
    'adr', new_row.adr,
    'status', new_row.status,
    'created_at', new_row.created_at,
    'updated_at', new_row.updated_at,
    'requested_pickup_start', new_row.requested_pickup_start,
    'metadata', new_row.metadata,
    'service_id', new_row.service_id,
    'service', (select jsonb_build_object('code', s.code, 'name', s.name)
      from public.service_catalog s where s.id = new_row.service_id and s.tenant_id = p_tenant)
  );

  insert into public.audit_events(tenant_id, entity_type, entity_id, business_id,
    action, actor_user_id, source_channel, user_agent, ip_address,
    changed_fields, before_data, after_data)
  values(p_tenant, 'ORDER', new_row.id, new_row.business_id,
    audit_action, p_actor, 'FORNEXA_WEB', p_user_agent, p_ip::inet,
    changed, jsonb_build_object(
      'id', old_row.id,
      'code', old_row.code,
      'status', old_row.status,
      'customer_reference', old_row.customer_reference,
      'service_id', old_row.service_id,
      'packages', old_row.packages,
      'gross_weight', old_row.gross_weight,
      'volume', old_row.volume,
      'linear_meters', old_row.linear_meters,
      'goods_description', old_row.goods_description,
      'metadata', old_row.metadata,
      'requested_pickup_start', old_row.requested_pickup_start,
      'updated_at', old_row.updated_at
    ), response);
  return response;
end;
$$;
revoke all on function public.fornexa_patch_order_with_audit(uuid,uuid,uuid,text,jsonb,text,text)
  from public, anon, authenticated;
grant execute on function public.fornexa_patch_order_with_audit(uuid,uuid,uuid,text,jsonb,text,text)
  to service_role;
commit;
