-- Where a patient's saved address actually is.
--
-- The address on a patient was three strings. Picking that patient on an
-- order filled the address box and then the order was refused — "choose the
-- address from the list" — because a delivery cannot be priced or routed
-- from text, and nothing had kept the coordinates the address was picked
-- with in the first place. The pharmacist had to re-pick an address the
-- system already knew.
alter table public.patients
  add column if not exists lat double precision,
  add column if not exists lng double precision;

comment on column public.patients.lat is
  'From the address picked on an order or in the patients form. Null means the address is text only and must be re-picked.';

-- Carry what past deliveries already proved. Every delivered order has the
-- point a driver actually drove to, which is a better source than anything
-- that could be re-geocoded now.
update public.patients p
set lat = src.lat, lng = src.lng
from (
  select
    o.patient_id,
    (array_agg(st_y(o.delivery_location::geometry) order by o.created_at desc))[1] as lat,
    (array_agg(st_x(o.delivery_location::geometry) order by o.created_at desc))[1] as lng
  from public.orders o
  where o.patient_id is not null
    and o.delivery_location is not null
  group by o.patient_id
) src
where p.id = src.patient_id
  and p.lat is null
  -- Only where the saved address is still the one that was delivered to.
  -- A patient who has moved must re-pick rather than inherit a point from
  -- the old address.
  and exists (
    select 1 from public.orders o2
    where o2.patient_id = p.id
      and o2.delivery_location is not null
      and lower(btrim(coalesce(o2.delivery_address_line, ''))) = lower(btrim(coalesce(p.address_line, '')))
  );
