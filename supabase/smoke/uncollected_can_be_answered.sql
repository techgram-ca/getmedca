-- A driver could not collect. The pharmacy must be able to answer that,
-- and must still not be able to have it handed back.
begin;

insert into public.pharmacies (id, name, email, phone, address_line, city, province, postal_code, status)
values ('aaaaaaaa-0000-4000-8000-00000000f001','Smoke Pharmacy','s@x.ca','4165550000','1 Main St','Toronto','ON','M5V1A1','approved');
insert into public.drivers (id, name, phone, email)
values ('bbbbbbbb-0000-4000-8000-00000000f001','Smoke Driver','4165550111','d@x.ca');

insert into public.orders (id, pharmacy_id, order_type, patient_name, patient_phone,
  delivery_address_line, consent_given_at, status, assigned_driver_id, cash_to_collect, delivery_type)
values ('cccccccc-0000-4000-8000-00000000f001','aaaaaaaa-0000-4000-8000-00000000f001','new','Patient','4165550222',
  '1 Main St', now(), 'out_for_delivery','bbbbbbbb-0000-4000-8000-00000000f001', 42.50, 'zone1');

-- Through the function the driver's app actually calls, so the row under
-- test is the one a real "no" at the door leaves behind.
do $$
begin
  perform public.deliver_order_atomic(
    'cccccccc-0000-4000-8000-00000000f001'::uuid, 'out_for_delivery'::public.order_status,
    'bbbbbbbb-0000-4000-8000-00000000f001'::uuid, now(), 'Smoke Driver', 'p.jpg', 'sig.png', null,
    false, 'Patient had no cash.', null, null,
    '[{"kind":"cash","amount":42.50,"collected":false,"note":"Patient had no cash."}]'::jsonb,
    '[{"kind":"delivery","amount":5,"delivery_type":"zone1","attempt":1}]'::jsonb
  );
end $$;

do $$
declare
  v_id uuid;
  v_ok boolean;
begin
  select id into v_id from public.collections
   where order_id = 'cccccccc-0000-4000-8000-00000000f001' and kind = 'cash';
  if v_id is null then
    raise exception 'the driver''s "could not collect" left no row to answer';
  end if;

  -- 1. The pharmacy queries it. This is what a patient saying "I paid"
  --    has to be able to turn into.
  update public.collections
     set disputed_at = now(), dispute_note = 'Patient says they paid in cash.'
   where id = v_id;
  if not exists (select 1 from public.collections where id = v_id and disputed_at is not null) then
    raise exception 'a query on an uncollected row did not stick';
  end if;

  -- 2. An admin resolves it.
  update public.collections
     set resolved_at = now(), resolution = 'Driver was right.'
   where id = v_id;

  -- 3. The other answer: the pharmacy agrees with the driver. Cleared
  --    back to an unanswered row first, since the two are exclusive.
  update public.collections set disputed_at = null, dispute_note = null,
         resolved_at = null, resolution = null where id = v_id;
  update public.collections
     set received_at = now(), received_by = 'aaaaaaaa-0000-4000-8000-00000000f001'
   where id = v_id;
  if not exists (select 1 from public.collections where id = v_id and received_at is not null) then
    raise exception 'the pharmacy agreeing with the driver did not stick';
  end if;

  -- 4. Still refused: there is nothing in the car to hand back.
  begin
    update public.collections set return_id = gen_random_uuid() where id = v_id;
    v_ok := false;
  exception when check_violation then
    v_ok := true;
  end;
  if not v_ok then
    raise exception 'something never collected was allowed into a hand-back';
  end if;

  -- 5. And the two answers are still opposites.
  begin
    update public.collections set disputed_at = now() where id = v_id;
    v_ok := false;
  exception when check_violation then
    v_ok := true;
  end;
  if not v_ok then
    raise exception 'a row was allowed to be both received and disputed';
  end if;
end $$;

rollback;
