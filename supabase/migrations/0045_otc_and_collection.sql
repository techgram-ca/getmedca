-- What an over-the-counter order carries, and what the driver brings back.

-- There is no prescription to upload, so the patient names what they want
-- and the pharmacy phones them. Free text on purpose: "the blue inhaler I
-- had last time" is a real request, and a product picker would refuse it.
alter table public.orders
  add column if not exists otc_items text;

comment on column public.orders.otc_items is
  'What the patient asked for, in their own words. Over-the-counter orders only.';

-- A prescription can arrive at the pharmacy without passing through this
-- form: faxed by the prescriber, dropped in, sent from another pharmacy.
-- Saying so is what makes the upload optional without weakening the rule
-- for everyone who has not.
alter table public.orders
  add column if not exists prescription_already_sent boolean not null default false;

comment on column public.orders.prescription_already_sent is
  'The patient says the pharmacy already has the prescription, so the upload was not required of them.';

-- A fourth thing a driver may have to do at the door, alongside keeping it
-- cold, checking ID and taking payment: come back with the paper.
alter table public.orders
  add column if not exists collect_prescription boolean not null default false;

comment on column public.orders.collect_prescription is
  'The driver must bring the original prescription back from the patient.';

-- What actually happened at the door. Nullable because the question is only
-- asked when the order carries the obligation, and "not answered" is not the
-- same as "no".
alter table public.proof_of_delivery
  add column if not exists collected_cash boolean,
  add column if not exists collected_cash_note text,
  add column if not exists collected_prescription boolean,
  add column if not exists collected_prescription_note text;

comment on column public.proof_of_delivery.collected_cash is
  'Whether the driver came away with the money. Null when nothing was owed.';
comment on column public.proof_of_delivery.collected_prescription is
  'Whether the driver came away with the paper prescription. Null when none was due.';

-- Restated whole with the new columns last; everything above is 0043.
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
  o.otc_items
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id
left join public.drivers d on d.id = o.assigned_driver_id;

comment on view public.orders_dispatch is
  'One row per delivery with its pickup and driver already joined, for the manager app''s board and map. Narrower than orders: no prescription file, insurance, health card, DOB or allergies.';

-- The driver is the one asked at the door, so the view they read has to
-- carry the obligation. Restated whole with the new column last; everything
-- above is 0013.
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
  o.collect_prescription
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id;

-- Admin sees every order, so it sees the new obligation and, for an
-- over-the-counter order, the only description of what was asked for.
-- Restated whole with the new columns last; everything above is 0013.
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
  prescription_already_sent
from public.orders;
