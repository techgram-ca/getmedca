-- ---------------------------------------------------------------------
-- 0055 · The bag number, on the driver's own view
--
-- The number is written on the parcel and is what a driver hunts for in the
-- back of a van: it is on the dispatch view, on the route and on the map
-- popups already, and missing from the one place they open while standing at
-- a door. orders_driver carries the delivery without the clinical record;
-- which bag it is in belongs on that side of the line.
--
-- Restated whole with the new column last — a replaced view can only grow at
-- the end — so everything above o.bag_number is 0047 unchanged.
-- ---------------------------------------------------------------------
create or replace view public.orders_driver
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
  o.bag_number
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id;
