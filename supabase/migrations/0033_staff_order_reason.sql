-- ---------------------------------------------------------------------
-- 0033 · Why GetMed entered an order itself
--
-- A manager can now raise an order on a pharmacy's behalf — most often a
-- delivery that failed and is going somewhere else at a price the distance
-- engine cannot work out, because the trip no longer starts at the counter.
--
-- `consent_given_at` is not null on every order, and on these the
-- attestation behind it is GetMed's rather than the pharmacy's. The pharmacy
-- is billed for a trip it never quoted on, so the row has to carry why in
-- its own right: `created_by` says who typed it and this says what they were
-- told. Without it the only answer to a disputed charge months later is
-- somebody's memory.
-- ---------------------------------------------------------------------

alter table public.orders
  add column if not exists created_reason text;

comment on column public.orders.created_reason is
  'Why GetMed raised this order on a pharmacy''s behalf. Required for source = staff; null otherwise.';
