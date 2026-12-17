-- ---------------------------------------------------------------------
-- Empty every pharmacy's patient list and start again.
--
-- For undoing backfill-patients.sql. The lists it built were derived from
-- old orders, which carry whatever was typed at the time — names in four
-- spellings, addresses that have since changed, people who ordered once two
-- years ago. A pharmacy building its own list as it places orders ends up
-- with a better one than any derivation of the past.
--
--   psql "$DATABASE_URL" -f supabase/prod/clear-patients.sql
--
-- THIS DELETES EVERY PATIENT RECORD, not only the derived ones: there is no
-- mark on a row saying where it came from, and guessing from the timestamps
-- would take the hand-typed ones with it anyway. Orders are untouched —
-- every one keeps the name, phone and address it was placed with, because
-- those are columns on the order itself and always were. Only the link
-- between an order and a patient record is cleared, and that link is a
-- convenience, not a record of anything.
--
-- Nothing here is reversible. Run it when the lists are ones nobody wants.
-- ---------------------------------------------------------------------
begin;

-- What is about to go, so it is on screen before it does.
select
  (select count(*) from public.patients)                            as patients_to_delete,
  (select count(*) from public.orders where patient_id is not null) as order_links_to_clear;

-- The link first. The column is ON DELETE SET NULL, so this is what would
-- happen anyway — done explicitly so the count above and the count below
-- describe the same operation rather than two.
update public.orders set patient_id = null where patient_id is not null;

delete from public.patients;

select
  (select count(*) from public.patients)                            as patients_now,
  (select count(*) from public.orders where patient_id is not null) as order_links_now,
  (select count(*) from public.orders)                              as orders_untouched;

commit;
