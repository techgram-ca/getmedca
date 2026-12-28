-- ---------------------------------------------------------------------
-- 0066 · How much each driver has actually delivered
--
-- The drivers panel could say what a driver is carrying right now and
-- what they finished today, and nothing else. A dispatcher deciding who
-- to give the next run to, or answering "how are they doing", had no
-- number to go on that outlived the day.
--
-- A view rather than counting in the app, because the app would have to
-- ask once per driver: PostgREST has no group-by, and a page that fires
-- two round trips per driver gets slower every time someone is hired.
--
-- Credited to `assigned_driver_id`, which is whoever held the parcel at
-- the end. A handover moves it, so the driver who stood at the patient's
-- door is the one counted, not the one who collected it from the shop.
--
-- The month is the business month, worked out in the local zone the same
-- way `dispatch_day` is: a delivery at eight in the evening on the 31st
-- belongs to that month, not to the next one in UTC.
-- ---------------------------------------------------------------------

-- Invoker rights, like every other internal view here. Left unset, Postgres
-- defaults to the view owner's rights, which reads `orders` straight past
-- its row-level security — the behaviour reserved for the three deliberately
-- public views. Dispatch reads this with the service role either way.
create view public.driver_delivery_totals
with (security_invoker = true)
as
select
  o.assigned_driver_id as driver_id,
  count(*) filter (where o.status = 'delivered') as delivered_all_time,
  count(*) filter (
    where o.status = 'delivered'
      and date_trunc('month', o.delivered_at at time zone public.local_zone())
        = date_trunc('month', now() at time zone public.local_zone())
  ) as delivered_this_month
from public.orders o
where o.assigned_driver_id is not null
group by o.assigned_driver_id;

comment on view public.driver_delivery_totals is
  'Per-driver delivered counts, all time and in the current business month. Credited to whoever held the parcel at the end.';
