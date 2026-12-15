-- Which day a delivery belongs to, decided where the time zone is known.
--
-- The board worked its day boundaries out in JavaScript, on a server that
-- runs in UTC. A delivery completed at eight on a Sunday evening in Toronto
-- is one in the morning on Monday in UTC, so the board filed it under the
-- wrong day while the admin portal — which formats in Toronto — showed the
-- right one. The same figure, two answers.
--
-- The bucketing moves into the view. Postgres has the zone database, knows
-- when the clocks changed, and the board asks for a date instead of
-- computing an instant.

-- One business time zone, named once. report_zone() keeps its name because
-- that is what the report rollups call, and now delegates here.
create or replace function public.local_zone()
returns text
language sql
immutable
parallel safe
as $$ select 'America/Toronto'::text $$;

comment on function public.local_zone() is
  'The zone this business operates in. Every day boundary on every screen comes from here.';

create or replace function public.report_zone()
returns text
language sql
immutable
parallel safe
as $$ select public.local_zone() $$;

-- A pharmacy holding a prescription for Thursday should be able to say so,
-- rather than entering it on Thursday morning or having it sit on the board
-- for three days looking late.
alter table public.orders
  add column if not exists scheduled_for date;

comment on column public.orders.scheduled_for is
  'The day the pharmacy wants this delivered. Null means as soon as possible, which is the day it was raised.';

-- Restated whole, with the two new columns last: a view''s columns can only
-- be added to at the end. Everything above them is 0035 unchanged.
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
  o.bag_number,

  o.scheduled_for,
  -- The day this delivery sits on the board: the day it was asked for, or
  -- the day it was raised. It does NOT move when the delivery runs late —
  -- a prescription raised on Tuesday and still undelivered on Thursday is
  -- Tuesday's work, and showing it as Thursday's hides how late it is.
  coalesce(o.scheduled_for, (o.created_at at time zone public.local_zone())::date) as dispatch_day,
  -- The day it stopped being dispatch's problem, which is a different day
  -- and deliberately so.
  (coalesce(o.delivered_at, o.failed_at) at time zone public.local_zone())::date as finished_day
from public.orders o
join public.pharmacies p on p.id = o.pharmacy_id
left join public.drivers d on d.id = o.assigned_driver_id;

comment on view public.orders_dispatch is
  'One row per delivery with its pickup and driver already joined, for the manager app''s board and map. Narrower than orders: no prescription file, insurance, health card, DOB or allergies.';
