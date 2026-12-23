-- Let the driver read the note the pharmacy wrote for them.
--
-- `driver_notes` landed on `orders` in 0059, but the driver app, the
-- dispatcher's board and the admin portal all read these three views, and a
-- view does not pick up a new column on its own. So the note existed and
-- reached nobody but the printer.
--
-- Dropped and recreated rather than replaced. `create or replace view`
-- matches the new column list against the old one position by position and
-- refuses anything but an append — so it depends on knowing exactly what
-- the live view looks like, and twice in a row it did not: the column it
-- found in the last position was not the one the migration history said
-- would be there. Dropping first does not care. Nothing selects from these
-- three, they carry no grants of their own, and 0007 and 0008 already
-- dropped and rebuilt orders_admin this way.
--
-- Unlike `allergies`, which these views have always left out on purpose,
-- this one is written for the driver and belongs in front of them.

-- From 0055_driver_bag_number.sql, with driver_notes added.
drop view if exists public.orders_driver;

create view public.orders_driver
with (security_invoker = true)
as
select
  o.id, o.pharmacy_id, o.order_type, o.status, o.patient_name, o.patient_phone,
  o.delivery_address_line, o.delivery_city, o.delivery_postal_code, o.delivery_notes,
  st_y(o.delivery_location::geometry) as delivery_lat,
  st_x(o.delivery_location::geometry) as delivery_lng,
  o.assigned_driver_id, o.failure_reason, o.reassigned_at, o.reassigned_by,
  o.assigned_at, o.picked_up_at, o.delivered_at, o.failed_at, o.created_at, o.updated_at,
  p.name as pharmacy_name, p.phone as pharmacy_phone, p.address_line as pharmacy_address_line,
  p.city as pharmacy_city, p.postal_code as pharmacy_postal_code,
  st_y(p.location::geometry) as pharmacy_lat, st_x(p.location::geometry) as pharmacy_lng,
  o.requires_refrigeration, o.has_narcotics, o.cash_to_collect,
  o.collect_prescription,
  o.out_for_delivery_at,
  o.bag_number,
  o.driver_notes
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id;

-- From 0047_out_for_delivery.sql, with driver_notes added.
drop view if exists public.orders_dispatch;

create view public.orders_dispatch
with (security_invoker = true)
as
select
  o.id, o.status, o.source, o.created_at, o.ready_at, o.assigned_at,
  o.picked_up_at, o.delivered_at, o.failed_at,
  coalesce(o.delivered_at, o.failed_at) as finished_at,
  o.pharmacy_id,
  p.name as pharmacy_name, p.address_line as pharmacy_address, p.city as pharmacy_city, p.phone as pharmacy_phone,
  st_y(p.location::geometry) as pharmacy_lat, st_x(p.location::geometry) as pharmacy_lng,
  o.patient_name, o.patient_phone,
  o.delivery_address_line, o.delivery_city, o.delivery_postal_code, o.delivery_notes,
  st_y(o.delivery_location::geometry) as delivery_lat, st_x(o.delivery_location::geometry) as delivery_lng,
  o.delivery_type, o.delivery_fee_charged, o.delivery_attempt,
  o.requires_refrigeration, o.has_narcotics, o.cash_to_collect,
  o.assigned_driver_id, d.name as driver_name, d.phone as driver_phone,
  o.bag_number,
  o.scheduled_for,
  coalesce(o.scheduled_for, (o.created_at at time zone public.local_zone())::date) as dispatch_day,
  (coalesce(o.delivered_at, o.failed_at) at time zone public.local_zone())::date as finished_day,
  o.order_type,
  o.collect_prescription,
  o.otc_items,
  o.out_for_delivery_at,
  o.driver_notes
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id
left join public.drivers d on d.id = o.assigned_driver_id;

comment on view public.orders_dispatch is
  'One row per delivery with its pickup and driver already joined, for the manager app''s board and map. Narrower than orders: no prescription file, insurance, health card, DOB or allergies.';

-- From 0047_out_for_delivery.sql, with driver_notes added.
drop view if exists public.orders_admin;

create view public.orders_admin
with (security_invoker = true)
as
select
  id, pharmacy_id, order_type, status, source, patient_name, patient_phone,
  delivery_city, delivery_postal_code,
  assigned_driver_id, rejection_reason, cancellation_reason, failure_reason,
  escalated_at, escalation_status, escalation_note, escalation_resolved_at,
  reassigned_at, reassigned_by, delivery_fee_charged,
  accepted_at, ready_at, assigned_at, picked_up_at, delivered_at, failed_at,
  rejected_at, cancelled_at, timed_out_at, created_at, updated_at,
  delivery_type,
  delivery_address_line, delivery_notes,
  delivery_distance_m, delivery_duration_s, delivery_route_avoids_tolls, delivery_route_computed_at,
  delivery_attempt,
  delivery_price_source, delivery_quote_min, delivery_quote_max,
  requires_refrigeration, has_narcotics, cash_to_collect,
  collect_prescription,
  otc_items,
  prescription_already_sent,
  out_for_delivery_at,
  driver_notes
from public.orders;
