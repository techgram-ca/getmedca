-- ---------------------------------------------------------------------
-- 0032 · One row per delivery, as a dispatcher needs it
--
-- The manager app draws a board of pickups and the deliveries that leave
-- from them, and a map of both. Neither can be built from `orders_admin`:
-- it carries no coordinates, and the pharmacy's name and location live on
-- another table entirely. Fetching those per order is the shape of query
-- that quietly exceeds the PostgREST row cap once the list is a day's work
-- across a dozen pharmacies — the mistake 0026 and 0027 were written to
-- undo — so the join happens here, once, in one row per delivery.
--
-- Geography is read through st_y/st_x, the same way `pharmacy_point` and
-- `pharmacies_near` already do: PostgREST cannot serialise a geography
-- column, and a map needs numbers.
--
-- Deliberately narrower than the orders table. A dispatcher routes
-- deliveries; they have no business with a prescription file, insurance,
-- health card, date of birth or allergies, and those are not here to be
-- selected by accident. The patient's phone is, because a dispatcher
-- rerouting a failed delivery is on the phone to them.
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
  d.phone as driver_phone
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id
left join public.drivers d on d.id = o.assigned_driver_id;

comment on view public.orders_dispatch is
  'One row per delivery with its pickup and driver already joined, for the manager app''s board and map. Narrower than orders: no prescription file, insurance, health card, DOB or allergies.';
