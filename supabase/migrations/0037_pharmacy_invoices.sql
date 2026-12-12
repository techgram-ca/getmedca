-- Admin-side invoicing: one honest total per pharmacy per month, and a place
-- to record that it was paid.

-- An invoice is still derived from order_charges rather than stored — the
-- charges are the truth and a stored copy would drift from them. What is
-- stored here is the only thing the charges cannot say: whether somebody
-- paid, and when they were last asked to.
--
-- Aggregated in the database rather than in the app because a month's worth
-- of charges across every pharmacy runs past PostgREST's row cap, and the
-- failure mode of that is silent: a total that is quietly too small. One row
-- per pharmacy per month cannot hit the cap.
create or replace view public.pharmacy_invoice_months
-- The caller's own privileges, as every view here does. Without it the view
-- would run as its owner and hand any signed-in user every pharmacy's
-- revenue; with it, order_charges' own policies still decide who sees what.
with (security_invoker = true)
as
select
  c.pharmacy_id,
  -- UTC to match monthBounds() in the app. date_trunc would use the session
  -- time zone, which would move a late-evening delivery into the next month
  -- on the admin's screen and not on the pharmacy's.
  to_char(c.created_at at time zone 'UTC', 'YYYY-MM') as period,
  count(*) filter (where c.kind = 'delivery')::int as delivered_count,
  count(*) filter (where c.kind = 'failed_delivery')::int as failed_count,
  count(*)::int as line_count,
  round(sum(c.amount), 2) as total,
  min(c.created_at) as first_charge_at,
  max(c.created_at) as last_charge_at
from public.order_charges c
group by c.pharmacy_id, to_char(c.created_at at time zone 'UTC', 'YYYY-MM');

comment on view public.pharmacy_invoice_months is
  'One row per pharmacy per billing month, aggregated from order_charges. Matches buildInvoice() in @getmed/core/invoices.';

-- Payment and chasing state. Rows appear only when an admin does something:
-- a month nobody has marked or chased has no row, which is the common case.
create table if not exists public.pharmacy_invoices (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid not null references public.pharmacies(id) on delete cascade,
  period text not null,
  paid_at timestamptz,
  paid_by uuid references auth.users(id) on delete set null,
  /* Free text: 'e-transfer', 'cheque 1041', 'waived — our error'. */
  payment_note text,
  /* What was owed at the moment it was marked paid. Kept because the charges
     can still move afterwards — a late failed-attempt charge lands in a month
     already settled — and then "paid" needs to say paid how much. */
  amount_paid numeric(10, 2),
  reminder_count integer not null default 0,
  reminder_last_sent_at timestamptz,
  reminder_last_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pharmacy_invoices_period_format check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  constraint pharmacy_invoices_paid_by_needs_paid check (paid_by is null or paid_at is not null),
  constraint pharmacy_invoices_unique_period unique (pharmacy_id, period)
);

create index if not exists pharmacy_invoices_period_idx on public.pharmacy_invoices (period);

alter table public.pharmacy_invoices enable row level security;

-- A pharmacy may read its own settlement state and nothing else. No write
-- policy at all: marking an invoice paid is an admin act, done through the
-- service role, and a pharmacy that could write this row could clear its own
-- balance.
drop policy if exists "pharmacy reads own invoice state" on public.pharmacy_invoices;
create policy "pharmacy reads own invoice state" on public.pharmacy_invoices
  for select using (
    exists (
      select 1 from public.pharmacies p
      where p.id = pharmacy_invoices.pharmacy_id
        and p.owner_user_id = auth.uid()
    )
  );

drop trigger if exists pharmacy_invoices_set_updated_at on public.pharmacy_invoices;
create trigger pharmacy_invoices_set_updated_at
  before update on public.pharmacy_invoices
  for each row execute function public.set_updated_at();

-- Just the months, for the admin screen's month picker.
--
-- Its own view because selecting periods out of pharmacy_invoice_months
-- reads one row per pharmacy per month, and enough pharmacies push that past
-- PostgREST's row cap — which would drop the OLDEST months off the picker
-- without saying so. This is bounded by the number of months that have ever
-- been billed.
create or replace view public.pharmacy_invoice_periods
with (security_invoker = true)
as
select
  period,
  count(*)::int as pharmacies,
  round(sum(total), 2) as billed
from public.pharmacy_invoice_months
group by period;

comment on view public.pharmacy_invoice_periods is
  'One row per billing month that has any charges, for the admin month picker.';
