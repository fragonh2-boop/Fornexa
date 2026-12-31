begin;

-- Candidate: issue the complete CMR and its event in one database transaction.
create or replace function public.fornexa_issue_cmr_atomic(
  p_tenant_id uuid, p_actor_id uuid, p_document jsonb,
  p_parties jsonb, p_goods jsonb, p_attachments jsonb, p_clauses jsonb,
  p_expeditions jsonb, p_stops jsonb, p_event jsonb
)
returns table (id uuid, status text, issued_at timestamptz, stops jsonb)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.cmr_documents%rowtype;
  v_document_id uuid;
  v_status text;
  v_issued_at timestamptz;
  v_stops jsonb;
  v_ids uuid[];
  v_ordered_ids uuid[];
  v_constraint text;
  v_table text;
  v_schema text;
begin
  d := pg_catalog.jsonb_populate_record(null::public.cmr_documents, p_document);
  if p_tenant_id is null or p_actor_id is null
    or d.tenant_id is distinct from p_tenant_id
    or d.status is distinct from 'Emitido'
    or d.metadata->>'actorUserId' is distinct from p_actor_id::text then
    raise exception 'CMR_SCOPE_CHANGED';
  end if;

  -- Revalidate existing session contract; do not introduce a new role allowlist.
  perform 1 from public.tenant_members m where m.user_id = p_actor_id order by m.id for update;
  if (select count(*) from public.tenant_members m where m.user_id = p_actor_id and m.status = 'ACTIVE') <> 1
    or not exists(select 1 from public.tenant_members m where m.user_id = p_actor_id and m.tenant_id = p_tenant_id
      and m.status = 'ACTIVE' and m.role <> '') then
    raise exception 'CMR_SCOPE_CHANGED';
  end if;

  perform 1 from public.parties p where p.tenant_id = p_tenant_id and p.code = any(d.customer_ids)
    order by p.id for share;
  if coalesce(cardinality(d.customer_ids), 0) = 0 or
     (select count(*) from public.parties p where p.tenant_id = p_tenant_id and p.code = any(d.customer_ids)
       and p.is_customer and p.status = 'ACTIVE') <> cardinality(d.customer_ids) then
    raise exception 'CMR_SCOPE_CHANGED';
  end if;

  select coalesce(array_agg(x.expedition_id order by x.sequence), '{}'::uuid[]) into v_ids
    from pg_catalog.jsonb_populate_recordset(null::public.cmr_expeditions, p_expeditions) x;
  perform 1 from public.expeditions e where e.tenant_id = p_tenant_id and e.id = any(v_ids) order by e.id for share;
  if (select count(*) from public.expeditions e where e.tenant_id = p_tenant_id and e.id = any(v_ids)) <> cardinality(v_ids)
    or d.expedition_record_id is distinct from v_ids[1]
    or exists (
      select 1 from pg_catalog.jsonb_populate_recordset(null::public.cmr_expeditions, p_expeditions) x
      join public.expeditions e on e.id = x.expedition_id where e.code is distinct from x.metadata->>'code'
    ) then
    raise exception 'CMR_SCOPE_CHANGED';
  end if;

  if d.trip_record_id is not null then
    -- FOR UPDATE on the parent conflicts with FK key-share required for new child rows.
    perform 1 from public.trips t where t.id = d.trip_record_id and t.tenant_id = p_tenant_id for update;
    if not exists(select 1 from public.trips t where t.id = d.trip_record_id and t.tenant_id = p_tenant_id
      and t.code = d.trip_id and t.status not in ('COMPLETED','CANCELLED')) or cardinality(v_ids) = 0 then
      raise exception 'CMR_SCOPE_CHANGED';
    end if;
    perform 1 from public.trip_expeditions l where l.trip_id = d.trip_record_id order by l.id for update;
    perform 1 from public.trip_stops s where s.trip_id = d.trip_record_id order by s.id for update;
    select coalesce(array_agg(l.expedition_id order by l.sequence nulls last, array_position(v_ids,l.expedition_id)), '{}'::uuid[])
      into v_ordered_ids from public.trip_expeditions l where l.trip_id = d.trip_record_id
      and l.tenant_id = p_tenant_id and l.expedition_id = any(v_ids);
    if v_ordered_ids is distinct from v_ids or exists (
      select 1 from unnest(v_ids) e(id)
      where (select count(*) from public.trip_stops s where s.trip_id = d.trip_record_id and s.tenant_id = p_tenant_id
        and s.metadata->>'expeditionId' = e.id::text and s.stop_type = 'PICKUP') <> 1
      or (select count(*) from public.trip_stops s where s.trip_id = d.trip_record_id and s.tenant_id = p_tenant_id
        and s.metadata->>'expeditionId' = e.id::text and s.stop_type = 'DELIVERY') <> 1
    ) or jsonb_array_length(p_stops) <> cardinality(v_ids)*2 then
      raise exception 'CMR_SCOPE_CHANGED';
    end if;
    -- Match the complete typed projection and its order, including all stops of each selected expedition.
    if exists (
      with actual as (
        select s.id as trip_stop_id,
          row_number() over(order by e.ordinality, s.sequence)::integer as sequence,
          case s.stop_type when 'PICKUP' then 'Recogida' when 'DELIVERY' then 'Entrega' end as stop_type,
          s.company_name as company, s.full_address as address, s.window_start, s.window_end,
          s.contact_name, s.contact_phone, s.operational_reference
        from unnest(v_ids) with ordinality e(id, ordinality)
        join public.trip_stops s on s.metadata->>'expeditionId' = e.id::text
          and s.trip_id = d.trip_record_id and s.tenant_id = p_tenant_id
      ), expected as (
        select x.trip_stop_id,x.sequence,x.stop_type,x.company,x.address,x.window_start,x.window_end,x.contact_name,x.contact_phone,x.operational_reference
        from pg_catalog.jsonb_populate_recordset(null::public.transport_stops, p_stops) x
      )
      (select * from actual except all select * from expected)
      union all
      (select * from expected except all select * from actual)
    ) then raise exception 'CMR_SCOPE_CHANGED'; end if;
  elsif jsonb_array_length(p_stops) <> 2 or exists (
    select 1 from pg_catalog.jsonb_populate_recordset(null::public.transport_stops,p_stops) x
    where x.trip_stop_id is not null
  ) then raise exception 'CMR_SCOPE_CHANGED'; end if;

  -- Only parent-number collision is allowed to be retried by the application.
  begin
    insert into public.cmr_documents (tenant_id, access_key, status, source, expedition_id, trip_id, expedition_record_id, trip_record_id, customer_ids, sender, recipient, pickup_location, delivery_location, carrier, vehicle_registration, trailer_registration, goods_description, packages, packaging, gross_weight, volume, instructions, adr, sender_instructions, carrier_reservations, particular_terms, carriage_charges, cash_on_delivery, established_at, established_on, metadata, cmr_number)
      values (d.tenant_id, d.access_key, d.status, d.source, d.expedition_id, d.trip_id, d.expedition_record_id, d.trip_record_id, d.customer_ids, d.sender, d.recipient, d.pickup_location, d.delivery_location, d.carrier, d.vehicle_registration, d.trailer_registration, d.goods_description, d.packages, d.packaging, d.gross_weight, d.volume, d.instructions, d.adr, d.sender_instructions, d.carrier_reservations, d.particular_terms, d.carriage_charges, d.cash_on_delivery, d.established_at, d.established_on, d.metadata, d.cmr_number)
      returning cmr_documents.id, cmr_documents.status, cmr_documents.issued_at into v_document_id,v_status,v_issued_at;
  exception when unique_violation then
    get stacked diagnostics v_constraint = CONSTRAINT_NAME, v_table = TABLE_NAME, v_schema = SCHEMA_NAME;
    if v_schema = 'public' and v_table = 'cmr_documents' and v_constraint = 'cmr_documents_cmr_number_key' then
      raise exception 'CMR_NUMBER_COLLISION';
    end if;
    raise;
  end;

  insert into public.cmr_parties (cmr_id, role, sequence, customer_id, legal_name, address, metadata, tax_id, country_code)
    select v_document_id, x.role, x.sequence, x.customer_id, x.legal_name, x.address, x.metadata, x.tax_id, x.country_code from pg_catalog.jsonb_populate_recordset(null::public.cmr_parties, p_parties) x;

  insert into public.cmr_goods_lines (cmr_id, sequence, marks_numbers, packages, packaging_description, goods_description, statistical_number, gross_weight, volume, adr_declared, un_number, adr_class, labels, packing_group, tunnel_code, adr_description, metadata)
    select v_document_id, x.sequence, x.marks_numbers, x.packages, x.packaging_description, x.goods_description, x.statistical_number, x.gross_weight, x.volume, x.adr_declared, x.un_number, x.adr_class, x.labels, x.packing_group, x.tunnel_code, x.adr_description, x.metadata from pg_catalog.jsonb_populate_recordset(null::public.cmr_goods_lines, p_goods) x;

  insert into public.cmr_attachments (cmr_id, sequence, document_type, title, external_reference, metadata)
    select v_document_id, x.sequence, x.document_type, x.title, x.external_reference, x.metadata from pg_catalog.jsonb_populate_recordset(null::public.cmr_attachments, p_attachments) x;

  insert into public.cmr_clauses (cmr_id, clause_type, sequence, text_value, source, metadata)
    select v_document_id, x.clause_type, x.sequence, x.text_value, x.source, x.metadata from pg_catalog.jsonb_populate_recordset(null::public.cmr_clauses, p_clauses) x;

  insert into public.cmr_expeditions (cmr_id, expedition_id, sequence, metadata)
    select v_document_id, x.expedition_id, x.sequence, x.metadata from pg_catalog.jsonb_populate_recordset(null::public.cmr_expeditions, p_expeditions) x;

  insert into public.transport_stops (cmr_id, tenant_id, trip_stop_id, sequence, stop_type, company, address, window_start, window_end, contact_name, contact_phone, operational_reference)
    select v_document_id, p_tenant_id, x.trip_stop_id, x.sequence, x.stop_type, x.company, x.address, x.window_start, x.window_end, x.contact_name, x.contact_phone, x.operational_reference from pg_catalog.jsonb_populate_recordset(null::public.transport_stops, p_stops) x;

  insert into public.transport_events (tenant_id,actor_user_id,cmr_id,event_type,payload)
    values (p_tenant_id,p_actor_id,v_document_id,'cmr_issued',p_event);

  select jsonb_agg(to_jsonb(s) order by s.sequence) into v_stops
    from public.transport_stops s where s.cmr_id = v_document_id and s.tenant_id = p_tenant_id;
  return query select v_document_id,v_status,v_issued_at,v_stops;
exception when others then
  if sqlstate = 'P0001' and sqlerrm in ('CMR_SCOPE_CHANGED','CMR_NUMBER_COLLISION') then raise; end if;
  raise exception 'CMR_TRANSACTION_REJECTED';
end;
$$;

revoke all on function public.fornexa_issue_cmr_atomic(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.fornexa_issue_cmr_atomic(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb) to service_role;
comment on function public.fornexa_issue_cmr_atomic(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb) is 'Atomic CMR issuance; service_role only, no automatic retry except definite document-number collision.';

commit;
