-- Run ONLY against a fresh disposable PG17 database named fornexa_cmr_fixture_*,
-- with the actual base migrations and candidate migration already applied.
\set ON_ERROR_STOP on
begin;
do $guard$ begin
  if current_database() !~ '^fornexa_cmr_fixture_[a-z0-9_]+$' or current_setting('server_version_num')::integer / 10000 <> 17 then
    raise exception 'Disposable CMR database required';
  end if;
end $guard$;

insert into auth.users(id) values ('aaaaaaaa-1111-4111-8111-111111111111');
insert into public.tenants(id,code,name,status) values ('bbbbbbbb-1111-4111-8111-111111111111','CMR-FIXTURE','Fictitious','ACTIVE');
insert into public.tenant_members(tenant_id,user_id,role,status)
values ('bbbbbbbb-1111-4111-8111-111111111111','aaaaaaaa-1111-4111-8111-111111111111','OPERATOR','ACTIVE');
insert into public.parties(id,tenant_id,code,legal_name,is_customer,status,tax_id)
values ('cccccccc-1111-4111-8111-111111111111','bbbbbbbb-1111-4111-8111-111111111111','FICT','Fictitious',true,'ACTIVE','FICT-CMR');
insert into public.expeditions(id,tenant_id,code)
values ('dddddddd-1111-4111-8111-111111111111','bbbbbbbb-1111-4111-8111-111111111111','EX-FICT'),
('dddddddd-2222-4222-8222-222222222222','bbbbbbbb-1111-4111-8111-111111111111','EX-FICT-2');
insert into public.trips(id,tenant_id,code,status)
values ('eeeeeeee-1111-4111-8111-111111111111','bbbbbbbb-1111-4111-8111-111111111111','TR-FICT','READY');
insert into public.trip_expeditions(tenant_id,trip_id,expedition_id,sequence)
values ('bbbbbbbb-1111-4111-8111-111111111111','eeeeeeee-1111-4111-8111-111111111111','dddddddd-1111-4111-8111-111111111111',1),
('bbbbbbbb-1111-4111-8111-111111111111','eeeeeeee-1111-4111-8111-111111111111','dddddddd-2222-4222-8222-222222222222',2);
insert into public.trip_stops(id,tenant_id,trip_id,sequence,stop_type,company_name,full_address,metadata)
values
('ffffffff-1111-4111-8111-111111111111','bbbbbbbb-1111-4111-8111-111111111111','eeeeeeee-1111-4111-8111-111111111111',1,'PICKUP','S','A','{"expeditionId":"dddddddd-1111-4111-8111-111111111111"}'),
('ffffffff-2222-4222-8222-222222222222','bbbbbbbb-1111-4111-8111-111111111111','eeeeeeee-1111-4111-8111-111111111111',3,'DELIVERY','D','B','{"expeditionId":"dddddddd-1111-4111-8111-111111111111"}'),
('ffffffff-3333-4333-8333-333333333333','bbbbbbbb-1111-4111-8111-111111111111','eeeeeeee-1111-4111-8111-111111111111',2,'PICKUP','S2','A2','{"expeditionId":"dddddddd-2222-4222-8222-222222222222"}'),
('ffffffff-4444-4444-8444-444444444444','bbbbbbbb-1111-4111-8111-111111111111','eeeeeeee-1111-4111-8111-111111111111',4,'DELIVERY','D2','B2','{"expeditionId":"dddddddd-2222-4222-8222-222222222222"}');

create function public.cmr_fixture_fail_stage() returns trigger language plpgsql as $$
begin
  if current_setting('fixture.cmr_fail', true) = tg_table_name then
    raise notice 'INJECTED_STAGE %',tg_table_name;
    raise exception 'fixture stage failure';
  end if;
  return new;
end $$;

do $fixture$
declare t text;
begin
  foreach t in array array['cmr_documents','cmr_parties','cmr_goods_lines','cmr_attachments','cmr_clauses','cmr_expeditions','transport_stops','transport_events'] loop
    execute format('create trigger cmr_fixture_fail before insert on public.%I for each row execute function public.cmr_fixture_fail_stage()',t);
  end loop;
end $fixture$;

-- Observe actual row counts after each caught SQL rejection. Every table is empty
-- for this synthetic issuance before the call; no unrelated table is truncated.
create function public.cmr_fixture_issue(p_number text,p_key text) returns uuid language sql as $$
 select id from public.fornexa_issue_cmr_atomic(
 'bbbbbbbb-1111-4111-8111-111111111111','aaaaaaaa-1111-4111-8111-111111111111',
 jsonb_build_object('tenant_id','bbbbbbbb-1111-4111-8111-111111111111','access_key',p_key,'cmr_number',p_number,'status','Emitido','source','expedicion','expedition_id','EX-FICT','expedition_record_id','dddddddd-1111-4111-8111-111111111111','trip_id','TR-FICT','trip_record_id','eeeeeeee-1111-4111-8111-111111111111','customer_ids',array['FICT'],'sender','S','recipient','D','pickup_location','A','delivery_location','B','carrier','C','goods_description','G','adr','{}'::jsonb,'metadata','{"actorUserId":"aaaaaaaa-1111-4111-8111-111111111111"}'::jsonb,'carriage_charges','{}'::jsonb,'cash_on_delivery','{}'::jsonb),
 '[{"role":"sender","sequence":1,"legal_name":"S","metadata":{}},{"role":"consignee","sequence":1,"legal_name":"D","metadata":{}},{"role":"carrier","sequence":1,"legal_name":"C","metadata":{}},{"role":"successive_carrier","sequence":1,"legal_name":"C2","metadata":{}}]',
 '[{"sequence":1,"goods_description":"G","adr_declared":false,"metadata":{}},{"sequence":2,"goods_description":"G2","adr_declared":false,"metadata":{}}]',
 '[{"sequence":1,"document_type":"document","title":"Fict","metadata":{}}]',
 '[{"sequence":1,"clause_type":"sender_instruction","text_value":"Fict","metadata":{}},{"sequence":1,"clause_type":"carrier_reservation","text_value":"Fict","metadata":{}},{"sequence":1,"clause_type":"particular_term","text_value":"Fict","metadata":{}}]',
 '[{"sequence":1,"expedition_id":"dddddddd-1111-4111-8111-111111111111","metadata":{"code":"EX-FICT"}},{"sequence":2,"expedition_id":"dddddddd-2222-4222-8222-222222222222","metadata":{"code":"EX-FICT-2"}}]',
 '[{"sequence":1,"trip_stop_id":"ffffffff-1111-4111-8111-111111111111","stop_type":"Recogida","company":"S","address":"A"},{"sequence":2,"trip_stop_id":"ffffffff-2222-4222-8222-222222222222","stop_type":"Entrega","company":"D","address":"B"},{"sequence":3,"trip_stop_id":"ffffffff-3333-4333-8333-333333333333","stop_type":"Recogida","company":"S2","address":"A2"},{"sequence":4,"trip_stop_id":"ffffffff-4444-4444-8444-444444444444","stop_type":"Entrega","company":"D2","address":"B2"}]',
 '{"canonical":true}')
$$;

revoke all on function public.cmr_fixture_issue(text,text) from public, anon, authenticated;
grant execute on function public.cmr_fixture_issue(text,text) to service_role;
revoke all on function public.cmr_fixture_fail_stage() from public, anon, authenticated;

-- Prove a non-superuser cannot invoke the new RPC even with arbitrary parameters.
set local role authenticated;
do $denied$
begin
  begin
    perform public.fornexa_issue_cmr_atomic(null,null,null,null,null,null,null,null,null,null);
    raise exception 'Unexpected execution allowed';
  exception when insufficient_privilege then
    raise notice 'PASS authenticated execute denied';
  end;
end $denied$;
reset role;

-- All successful and fault-injected writes below execute with the actual RPC caller
-- role, not postgres. Require platform role semantics and inherited grants.
set local role service_role;
do $cases$
declare t text; rejected boolean; before_rows bigint; after_rows bigint; tbl text; baseline jsonb := '{}'::jsonb; doc uuid;
begin
  if current_user <> 'service_role' or not exists(select 1 from pg_catalog.pg_roles where rolname=current_user and rolbypassrls and not rolsuper) then
    raise exception 'Fixture requires actual non-superuser service_role BYPASSRLS';
  end if;
  if has_function_privilege('anon','public.fornexa_issue_cmr_atomic(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)','EXECUTE') or
     has_function_privilege('authenticated','public.fornexa_issue_cmr_atomic(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)','EXECUTE') or
     not has_function_privilege('service_role','public.fornexa_issue_cmr_atomic(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)','EXECUTE') then
    raise exception 'RPC privilege mismatch';
  end if;
  foreach t in array array['cmr_documents','cmr_parties','cmr_goods_lines','cmr_attachments','cmr_clauses','cmr_expeditions','transport_stops','transport_events'] loop
    execute format('select count(*) from public.%I',t) into before_rows;
    baseline := baseline || jsonb_build_object(t,before_rows);
  end loop;
  foreach t in array array['cmr_documents','cmr_parties','cmr_goods_lines','cmr_attachments','cmr_clauses','cmr_expeditions','transport_stops','transport_events'] loop
    perform set_config('fixture.cmr_fail',t,true); rejected := false;
    begin
      perform public.cmr_fixture_issue('CMR-FICT-FAIL','KEY-FICT-FAIL');
    exception when raise_exception then
      if sqlerrm <> 'CMR_TRANSACTION_REJECTED' then raise; end if;
      rejected := true;
    end;
    if not rejected then raise exception 'Expected stage rejection: %',t; end if;
    foreach tbl in array array['cmr_documents','cmr_parties','cmr_goods_lines','cmr_attachments','cmr_clauses','cmr_expeditions','transport_stops','transport_events'] loop
      execute format('select count(*) from public.%I',tbl) into after_rows;
      if after_rows <> (baseline->>tbl)::bigint then raise exception 'Partial row after % in %',t,tbl; end if;
    end loop;
    raise notice 'PASS rollback stage %',t;
  end loop;
  perform set_config('fixture.cmr_fail','',true);
  doc := public.cmr_fixture_issue('CMR-FICT-OK','KEY-FICT-OK');
  if doc is null or (select count(*) from public.cmr_documents where id=doc and status='Emitido')<>1
    or (select count(*) from public.cmr_parties where cmr_id=doc)<>4
    or (select count(*) from public.cmr_goods_lines where cmr_id=doc)<>2
    or (select count(*) from public.cmr_attachments where cmr_id=doc)<>1
    or (select count(*) from public.cmr_clauses where cmr_id=doc)<>3
    or (select count(*) from public.cmr_expeditions where cmr_id=doc)<>2
    or (select count(*) from public.transport_stops where cmr_id=doc)<>4
    or (select count(*) from public.transport_events where cmr_id=doc and event_type='cmr_issued')<>1 then
    raise exception 'Nominal issuance incomplete';
  end if;
  raise notice 'PASS nominal issuance';
  -- Distinct capabilities isolate the document-number constraint. A different
  -- number with repeated access key must NOT be classified as retryable.
  begin
    perform public.cmr_fixture_issue('CMR-FICT-OK','KEY-FICT-OTHER');
    raise exception 'Expected number collision';
  exception when raise_exception then
    if sqlerrm <> 'CMR_NUMBER_COLLISION' then raise; end if;
  end;
  begin
    perform public.cmr_fixture_issue('CMR-FICT-OTHER','KEY-FICT-OK');
    raise exception 'Expected access-key collision';
  exception when raise_exception then
    if sqlerrm <> 'CMR_TRANSACTION_REJECTED' then raise; end if;
  end;
  if (select count(*) from public.cmr_documents where cmr_number in ('CMR-FICT-OK','CMR-FICT-OTHER')) <> 1 then
    raise exception 'Collision left partial document';
  end if;
  update public.trips set status='COMPLETED' where id='eeeeeeee-1111-4111-8111-111111111111';
  begin
    perform public.cmr_fixture_issue('CMR-FICT-STALE','KEY-FICT-STALE');
    raise exception 'Expected stale scope rejection';
  exception when raise_exception then
    if sqlerrm <> 'CMR_SCOPE_CHANGED' then raise; end if;
  end;
  if exists(select 1 from public.cmr_documents where cmr_number='CMR-FICT-STALE') then raise exception 'Stale scope mutated'; end if;
  raise notice 'PASS number vs key collision and stale trip rejection';
end $cases$;
reset role;
rollback;
