-- ---------------------------------------------------------------------
-- Bill the admin's month and the pharmacy's month on the same clock.
--
-- This view bucketed charges by UTC month, and said so: "UTC to match
-- monthBounds() in the app". monthBounds() now runs on Toronto's calendar,
-- because a month that begins at seven in the evening on the 30th is not
-- the month anybody here worked — so the match this view was keeping is
-- the thing that would now break it.
--
-- Left as it was, a delivery at nine on the last evening of November would
-- sit in the admin's December row while the pharmacy's own invoice, and
-- the PDF either of them downloads, counted it in November. Two totals for
-- one month, each correct by its own clock, is how a billing dispute
-- starts.
--
-- pharmacy_invoice_periods aggregates this view, so the month picker
-- follows without being restated.
-- ---------------------------------------------------------------------
create or replace view public.pharmacy_invoice_months
with (security_invoker = true)
as
select
  c.pharmacy_id,
  to_char(c.created_at at time zone public.local_zone(), 'YYYY-MM') as period,
  count(*) filter (where c.kind = 'delivery')::int as delivered_count,
  count(*) filter (where c.kind = 'failed_delivery')::int as failed_count,
  count(*)::int as line_count,
  round(sum(c.amount), 2) as total,
  min(c.created_at) as first_charge_at,
  max(c.created_at) as last_charge_at
from public.order_charges c
group by c.pharmacy_id, to_char(c.created_at at time zone public.local_zone(), 'YYYY-MM');

comment on view public.pharmacy_invoice_months is
  'One row per pharmacy per billing month, aggregated from order_charges and bucketed in local_zone(). Matches buildInvoice() in @getmed/core/invoices.';
