-- When the driver actually set off, as opposed to when they took the bag off
-- the counter. Null for every order that finished before this split existed,
-- and for every one still sitting in a car.
alter table public.orders
  add column if not exists out_for_delivery_at timestamptz;

comment on column public.orders.out_for_delivery_at is
  'When the driver started this delivery. picked_up_at is when they collected it; the two are minutes to hours apart.';

-- The patient's text now names the pharmacy, because "your order" means
-- nothing to someone who ordered from two of them this week. Only rewritten
-- where the template is still the one we shipped: an admin who has reworded
-- it keeps their wording, and adds {pharmacyName} themselves if they want it.
update public.notification_templates
set template_text = 'GetMed: Your order {orderId} from {pharmacyName} is out for delivery with {driverName}. Estimated arrival: {estimatedTime}.'
where event_type = 'order.out_for_delivery'
  and channel = 'sms'
  and template_text = 'GetMed: Your order {orderId} is out for delivery with {driverName}. Estimated arrival: {estimatedTime}.';

update public.notification_templates
set template_text = 'Your order {orderId} from {pharmacyName} is out for delivery with {driverName}. Estimated arrival: {estimatedTime}.'
where event_type = 'order.out_for_delivery'
  and channel = 'email'
  and template_text = 'Your order {orderId} is out for delivery with {driverName}. Estimated arrival: {estimatedTime}.';

-- Restated whole with the new column last; everything above is 0045.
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
  o.out_for_delivery_at
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id;

-- Restated whole with the new column last; everything above is 0045.
create or replace view public.orders_dispatch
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
  o.out_for_delivery_at
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id
left join public.drivers d on d.id = o.assigned_driver_id;

-- Restated whole with the new column last; everything above is 0045.
create or replace view public.orders_admin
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
  out_for_delivery_at
from public.orders;
