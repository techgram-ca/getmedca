-- Report days are Ontario days, not UTC days.
--
-- A UTC day starts at 7pm the previous evening in Toronto, so every
-- delivery made after dinner was counted on tomorrow's column, and a
-- Monday's revenue silently included five hours of Sunday. For a business
-- that operates in one province that is simply the wrong day.
--
-- The window is worked out in Postgres rather than passed in, because
-- "midnight, ninety days ago, in Toronto" is not ninety times
-- twenty-four hours: two of those boundaries move with daylight saving.
-- Postgres has the zone database; the browser's clock is not involved.

create or replace function public.report_zone()
returns text
language sql
immutable
parallel safe
as $$ select 'America/Toronto'::text $$;

comment on function public.report_zone() is
  'The zone every admin report is bucketed in. One place, so moving it moves all of them together.';

create or replace function public.report_window_start(p_days integer)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select ((now() at time zone public.report_zone())::date - (greatest(p_days, 1) - 1))::timestamp
         at time zone public.report_zone();
$$;

comment on function public.report_window_start(integer) is
  'Local midnight p_days ago, as an instant. Daylight saving handled by the zone database rather than by arithmetic.';

-- The window is now derived, not supplied, so the old signatures go rather
-- than linger as overloads PostgREST could pick either of.
drop function if exists public.report_daily_metrics(timestamptz);
drop function if exists public.report_pharmacy_quality(timestamptz);
drop function if exists public.report_revenue_by_type(timestamptz);

create or replace function public.report_daily_metrics(p_days integer)
returns table (
  day date,
  orders_created integer,
  orders_manual integer,
  orders_delivered integer,
  revenue numeric,
  consultations integer
)
language sql
stable
security definer
set search_path = public
as $$
  with w as (select public.report_window_start(p_days) as since, public.report_zone() as tz),
  days as (
    select generate_series(
      (select (since at time zone tz)::date from w),
      (select (now() at time zone tz)::date from w),
      interval '1 day'
    )::date as day
  ),
  created as (
    select (o.created_at at time zone (select tz from w))::date as day,
           count(*)::int as n,
           count(*) filter (where o.source = 'manual')::int as manual
    from public.orders o
    where o.created_at >= (select since from w)
    group by 1
  ),
  -- Deliveries are counted among orders RAISED in the window, which is what
  -- the page has always done. An order raised before the window and
  -- delivered inside it is not counted here either.
  delivered as (
    select (o.delivered_at at time zone (select tz from w))::date as day, count(*)::int as n
    from public.orders o
    where o.created_at >= (select since from w) and o.delivered_at >= (select since from w)
    group by 1
  ),
  charged as (
    select (c.created_at at time zone (select tz from w))::date as day, sum(c.amount) as revenue
    from public.order_charges c
    where c.created_at >= (select since from w)
    group by 1
  ),
  consulted as (
    select (r.created_at at time zone (select tz from w))::date as day, count(*)::int as n
    from public.consultation_requests r
    where r.created_at >= (select since from w) and r.phone_verified_at is not null
    group by 1
  )
  select
    d.day,
    coalesce(created.n, 0),
    coalesce(created.manual, 0),
    coalesce(delivered.n, 0),
    round(coalesce(charged.revenue, 0), 2),
    coalesce(consulted.n, 0)
  from days d
  left join created   on created.day = d.day
  left join delivered on delivered.day = d.day
  left join charged   on charged.day = d.day
  left join consulted on consulted.day = d.day
  order by d.day;
$$;

comment on function public.report_daily_metrics(integer) is
  'One row per Toronto day for the admin Reports page. Aggregated here so a quarter of orders and charges cannot be truncated by the PostgREST row cap.';

create or replace function public.report_pharmacy_quality(p_days integer)
returns table (
  pharmacy_id uuid,
  pharmacy_name text,
  total integer,
  delivered integer,
  rejected integer,
  timed_out integer,
  cancelled integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    o.pharmacy_id,
    p.name,
    count(*)::int,
    count(*) filter (where o.status = 'delivered')::int,
    count(*) filter (where o.status = 'rejected')::int,
    count(*) filter (where o.status = 'timed_out')::int,
    count(*) filter (where o.status = 'cancelled')::int
  from public.orders o
  left join public.pharmacies p on p.id = o.pharmacy_id
  where o.created_at >= public.report_window_start(p_days)
  group by o.pharmacy_id, p.name
  order by count(*) desc, p.name;
$$;

comment on function public.report_pharmacy_quality(integer) is
  'Order outcomes per pharmacy over the last p_days Toronto days, for the admin Reports page.';

create or replace function public.report_revenue_by_type(p_days integer)
returns table (bucket text, deliveries integer, revenue numeric)
language sql
stable
security definer
set search_path = public
as $$
  select
    -- Failed attempts bill at their own rate, so they are their own bucket
    -- rather than dragging down a delivery tier's average.
    case when c.kind = 'failed_delivery' then 'failed'
         else coalesce(c.delivery_type::text, 'uncategorised') end,
    count(*)::int,
    round(sum(c.amount), 2)
  from public.order_charges c
  where c.created_at >= public.report_window_start(p_days)
  group by 1;
$$;

comment on function public.report_revenue_by_type(integer) is
  'Charge counts and revenue per delivery type over the last p_days Toronto days.';

-- Postgres grants EXECUTE to PUBLIC on a new function, which would make each
-- of these an endpoint for asking the platform's revenue from any browser
-- holding a login. Only the server, with the secret key, may ask.
revoke all on function public.report_daily_metrics(integer) from public;
revoke all on function public.report_daily_metrics(integer) from anon, authenticated;
grant execute on function public.report_daily_metrics(integer) to service_role;

revoke all on function public.report_pharmacy_quality(integer) from public;
revoke all on function public.report_pharmacy_quality(integer) from anon, authenticated;
grant execute on function public.report_pharmacy_quality(integer) to service_role;

revoke all on function public.report_revenue_by_type(integer) from public;
revoke all on function public.report_revenue_by_type(integer) from anon, authenticated;
grant execute on function public.report_revenue_by_type(integer) to service_role;

-- Only ever called from inside the definer functions above, which run as the
-- owner, so nobody else needs to reach it as an endpoint.
revoke all on function public.report_window_start(integer) from public;
revoke all on function public.report_window_start(integer) from anon, authenticated;
grant execute on function public.report_window_start(integer) to service_role;

-- report_zone() stays callable: the growth view below is security_invoker and
-- reads it as the caller. It returns a zone name and nothing else.

-- The growth chart buckets by the same clock as everything beside it.
create or replace view public.pharmacy_approval_months
with (security_invoker = true)
as
select
  to_char(approved_at at time zone public.report_zone(), 'YYYY-MM') as month,
  count(*)::int as approved
from public.pharmacies
where approved_at is not null and submitted_at is not null
group by 1;

comment on view public.pharmacy_approval_months is
  'Pharmacies approved per month in the reporting zone, for the admin growth chart.';
