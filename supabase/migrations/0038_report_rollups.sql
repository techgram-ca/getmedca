-- Reports, aggregated in the database.
--
-- The admin Reports page read ninety days of raw orders, charges and
-- consultations and added them up in JavaScript. PostgREST caps a response
-- at a thousand rows and says nothing when it truncates, so every figure on
-- that page — revenue first among them — quietly stopped growing once a
-- quarter's trading passed the cap. A revenue number that is too small and
-- looks fine is worse than one that errors.
--
-- These return one row per day, per pharmacy or per delivery type instead:
-- counts that cannot reach the cap however much is traded underneath them.
--
-- All three are `security definer` because they read orders and charges
-- across every pharmacy, with a pinned search_path so the body cannot be
-- redirected by a caller's path, and EXECUTE is revoked from everyone but
-- the service role — the same shape as email_signup_state. Postgres grants
-- EXECUTE to PUBLIC on a new function, which would otherwise turn each of
-- these into "tell me the platform's revenue" for anyone with a login.

-- Days are UTC, matching what the page did before (`created_at.slice(0, 10)`)
-- and the UTC months the invoices are billed on.
create or replace function public.report_daily_metrics(p_since timestamptz)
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
  with days as (
    select generate_series(
      (p_since at time zone 'UTC')::date,
      (now() at time zone 'UTC')::date,
      interval '1 day'
    )::date as day
  ),
  created as (
    select (o.created_at at time zone 'UTC')::date as day,
           count(*)::int as n,
           count(*) filter (where o.source = 'manual')::int as manual
    from public.orders o
    where o.created_at >= p_since
    group by 1
  ),
  -- Deliveries are counted among orders RAISED in the window, which is what
  -- the page has always done. An order raised before the window and
  -- delivered inside it is not counted here either.
  delivered as (
    select (o.delivered_at at time zone 'UTC')::date as day, count(*)::int as n
    from public.orders o
    where o.created_at >= p_since and o.delivered_at >= p_since
    group by 1
  ),
  charged as (
    select (c.created_at at time zone 'UTC')::date as day, sum(c.amount) as revenue
    from public.order_charges c
    where c.created_at >= p_since
    group by 1
  ),
  consulted as (
    select (r.created_at at time zone 'UTC')::date as day, count(*)::int as n
    from public.consultation_requests r
    where r.created_at >= p_since and r.phone_verified_at is not null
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

comment on function public.report_daily_metrics(timestamptz) is
  'One row per UTC day for the admin Reports page. Aggregated here so a quarter of orders and charges cannot be truncated by the PostgREST row cap.';

-- One row per pharmacy that raised anything in the window.
create or replace function public.report_pharmacy_quality(p_since timestamptz)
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
  where o.created_at >= p_since
  group by o.pharmacy_id, p.name
  order by count(*) desc, p.name;
$$;

comment on function public.report_pharmacy_quality(timestamptz) is
  'Order outcomes per pharmacy for a window, for the admin Reports page.';

-- At most one row per delivery zone, plus uncategorised and failed attempts.
create or replace function public.report_revenue_by_type(p_since timestamptz)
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
  where c.created_at >= p_since
  group by 1;
$$;

comment on function public.report_revenue_by_type(timestamptz) is
  'Charge counts and revenue per delivery type for a window, for the admin Reports page.';

revoke all on function public.report_daily_metrics(timestamptz) from public;
revoke all on function public.report_daily_metrics(timestamptz) from anon, authenticated;
grant execute on function public.report_daily_metrics(timestamptz) to service_role;

revoke all on function public.report_pharmacy_quality(timestamptz) from public;
revoke all on function public.report_pharmacy_quality(timestamptz) from anon, authenticated;
grant execute on function public.report_pharmacy_quality(timestamptz) to service_role;

revoke all on function public.report_revenue_by_type(timestamptz) from public;
revoke all on function public.report_revenue_by_type(timestamptz) from anon, authenticated;
grant execute on function public.report_revenue_by_type(timestamptz) to service_role;

-- Pharmacies approved per month, for the growth chart. A view rather than a
-- function because it takes no window: the chart is cumulative from the
-- first approval, and one row per month cannot reach the cap.
create or replace view public.pharmacy_approval_months
with (security_invoker = true)
as
select
  to_char(approved_at at time zone 'UTC', 'YYYY-MM') as month,
  count(*)::int as approved
from public.pharmacies
where approved_at is not null and submitted_at is not null
group by 1;

comment on view public.pharmacy_approval_months is
  'Pharmacies approved per UTC month, for the admin growth chart.';
