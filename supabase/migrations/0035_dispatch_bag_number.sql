-- ---------------------------------------------------------------------
-- 0035 · The bag number on the dispatch view
--
-- 0034 put the number a driver writes on a parcel onto the order. The
-- driver's round is built from `orders_dispatch`, which was written before
-- that column existed, so it could not see it.
--
-- Replaced rather than altered: a view's columns can only be added to at
-- the end, so the whole definition is restated with the one new column
-- last. Everything above it is 0032 unchanged.
-- ---------------------------------------------------------------------

create or replace view public.orders_dispatch
with (security_invoker = true)
as
select
  o.id,
  o.status,
  o.source,
  o.created_at,
  o.ready_at,
  o.assigned_at,
  o.picked_up_at,
  o.delivered_at,
  o.failed_at,
  -- When the delivery stopped being the dispatcher's problem, either way.
  -- One column so "finished today" is one comparison rather than an OR
  -- across two nullable timestamps.
  coalesce(o.delivered_at, o.failed_at) as finished_at,

  o.pharmacy_id,
  p.name as pharmacy_name,
  p.address_line as pharmacy_address,
  p.city as pharmacy_city,
  p.phone as pharmacy_phone,
  st_y(p.location::geometry) as pharmacy_lat,
  st_x(p.location::geometry) as pharmacy_lng,

  o.patient_name,
  o.patient_phone,
  o.delivery_address_line,
  o.delivery_city,
  o.delivery_postal_code,
  o.delivery_notes,
  st_y(o.delivery_location::geometry) as delivery_lat,
  st_x(o.delivery_location::geometry) as delivery_lng,

  o.delivery_type,
  o.delivery_fee_charged,
  o.delivery_attempt,
  o.requires_refrigeration,
  o.has_narcotics,
  o.cash_to_collect,

  o.assigned_driver_id,
  d.name as driver_name,
  d.phone as driver_phone,
  -- What is written on the parcel. The driver's round reads it from here
  -- rather than joining orders a second time for one integer.
  o.bag_number
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id
left join public.drivers d on d.id = o.assigned_driver_id;

comment on view public.orders_dispatch is
  'One row per delivery with its pickup and driver already joined, for the manager app''s board and map. Narrower than orders: no prescription file, insurance, health card, DOB or allergies.';
