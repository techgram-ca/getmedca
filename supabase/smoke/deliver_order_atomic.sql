-- Every shape a real delivery takes, against the schema the migrations
-- actually build. A delivery is always billed, so the charges branch runs
-- every time — which is how a bad cast in it broke all of them at once.
begin;

insert into public.pharmacies (id, name, email, phone, address_line, city, province, postal_code, status)
values ('11111111-1111-1111-1111-111111111111','Smoke Pharmacy','s@x.ca','6470000000','1 King St','Vaughan','ON','L4H 1N5','approved');
insert into public.drivers (id, name, email, phone, active)
values ('22222222-2222-2222-2222-222222222222','Smoke Driver','d@x.ca','6471111111',true);

create temp table cases (id uuid, label text, cash numeric, script boolean, zone public.delivery_zone,
                         collections jsonb, charges jsonb);
insert into cases values
 ('33333333-0000-0000-0000-000000000001','plain delivery', null, false, 'zone1',
  '[]', '[{"kind":"delivery","amount":4.5,"delivery_type":"zone1","attempt":1}]'),
 ('33333333-0000-0000-0000-000000000002','cash collected', 25.00, false, 'zone1',
  '[{"kind":"cash","amount":25,"collected":true,"note":null}]',
  '[{"kind":"delivery","amount":4.5,"delivery_type":"zone1","attempt":1}]'),
 ('33333333-0000-0000-0000-000000000003','cash refused at the door', 0.03, false, 'zone1',
  '[{"kind":"cash","amount":0.03,"collected":false,"note":"Typo"}]',
  '[{"kind":"delivery","amount":4.5,"delivery_type":"zone1","attempt":1}]'),
 ('33333333-0000-0000-0000-000000000004','cash, script and cold chain', 40.00, true, 'zone1',
  '[{"kind":"cash","amount":40,"collected":true,"note":null},{"kind":"prescription","amount":null,"collected":true,"note":null}]',
  '[{"kind":"delivery","amount":4.5,"delivery_type":"zone1","attempt":1},{"kind":"refrigeration","amount":2,"delivery_type":"zone1","attempt":1}]'),
 ('33333333-0000-0000-0000-000000000005','order with no zone on it', null, false, null,
  '[]', '[{"kind":"delivery","amount":4.5,"delivery_type":null,"attempt":1}]'),
 ('33333333-0000-0000-0000-000000000006','prescription only', null, true, 'zone5',
  '[{"kind":"prescription","amount":null,"collected":true,"note":"handed over"}]',
  '[{"kind":"delivery","amount":4.5,"delivery_type":"zone5","attempt":1}]');

insert into public.orders (id, pharmacy_id, patient_name, patient_phone, delivery_address_line, delivery_city,
  delivery_postal_code, status, assigned_driver_id, delivery_fee_charged, delivery_type, order_type,
  cash_to_collect, collect_prescription, consent_given_at)
select id, '11111111-1111-1111-1111-111111111111', label, '6472222222', '86 Water Garden Lane', 'Vaughan',
       'L4H 1N5', 'out_for_delivery', '22222222-2222-2222-2222-222222222222', 4.50, zone, 'new',
       cash, script, now()
  from cases;

do $$
declare c record;
begin
  for c in select * from cases loop
    perform public.deliver_order_atomic(c.id, 'out_for_delivery', '22222222-2222-2222-2222-222222222222',
      now(), 'Smoke Driver', 'proofs/a.jpg', 'proofs/a-sig.png', null,
      null, null, null, null, c.collections, c.charges);
  end loop;
end $$;

do $$
declare n int;
begin
  select count(*) into n from public.orders o join cases c on c.id = o.id where o.status <> 'delivered';
  if n > 0 then raise exception 'deliver_order_atomic left % order(s) undelivered', n; end if;
  select count(*) into n from cases c where not exists (
    select 1 from public.order_charges g where g.order_id = c.id and g.kind = 'delivery');
  if n > 0 then raise exception '% delivery/deliveries went unbilled', n; end if;
  select count(*) into n from cases c where not exists (
    select 1 from public.proof_of_delivery p where p.order_id = c.id);
  if n > 0 then raise exception '% delivery/deliveries recorded no proof', n; end if;
end $$;

-- A second tap must be refused, and must change nothing.
do $$
begin
  begin
    perform public.deliver_order_atomic('33333333-0000-0000-0000-000000000001','out_for_delivery',
      '22222222-2222-2222-2222-222222222222', now(), 'Smoke Driver','proofs/a.jpg','proofs/a-sig.png',
      null, null, null, null, null, '[]'::jsonb,
      '[{"kind":"delivery","amount":4.5,"delivery_type":"zone1","attempt":1}]'::jsonb);
    raise exception 'a second delivery of the same order was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%is no longer%' then raise; end if;
  end;
end $$;

rollback;
