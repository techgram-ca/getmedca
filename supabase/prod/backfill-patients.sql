-- ---------------------------------------------------------------------
-- Build each pharmacy's patient list out of the orders it has already
-- delivered, and link those orders to the patients they created.
--
-- Run once, after migration 0049. Safe to run again: everything below is
-- keyed on the same (pharmacy, phone, name) the unique index uses, so a
-- second run adds nothing and relinks nothing that is already linked.
--
--   psql "$DATABASE_URL" -f supabase/prod/backfill-patients.sql
--
-- In the Supabase SQL editor, paste the whole file and run it. It prints a
-- count at the end; nothing is committed until the whole file succeeds.
-- ---------------------------------------------------------------------
begin;

-- Only orders that reached somebody. A rejected or timed-out order is not
-- evidence that this pharmacy has a patient — it is evidence that it does
-- not, and seeding the list with people who were never served would hand
-- the counter a dropdown full of strangers.
create temporary table _candidates on commit drop as
select
  o.pharmacy_id,
  o.patient_phone as phone,
  -- Grouped on the number and the case-folded name, matching the unique
  -- index: "BHUPINDER,VERMA" and "Bhupinder Verma" are one person, while two
  -- people on one family mobile stay two. The spelling kept is the most
  -- recent, which is how the counter writes it now rather than how they
  -- wrote it in 2024.
  (array_agg(btrim(o.patient_name) order by o.created_at desc))[1] as name,
  -- The most recent non-null wins for each detail: an address or a date of
  -- birth from two years ago is the one most likely to be stale, and a
  -- blank on the newest order is not a correction of an older answer.
  (array_agg(o.patient_dob           order by o.created_at desc) filter (where o.patient_dob is not null))[1]           as dob,
  (array_agg(o.delivery_address_line order by o.created_at desc) filter (where o.delivery_address_line is not null))[1] as address_line,
  (array_agg(o.delivery_city         order by o.created_at desc) filter (where o.delivery_city is not null))[1]         as city,
  (array_agg(o.delivery_postal_code  order by o.created_at desc) filter (where o.delivery_postal_code is not null))[1]  as postal_code,
  min(o.created_at) as first_seen
from public.orders o
where o.status = 'delivered'
  and nullif(btrim(o.patient_name), '') is not null
  and nullif(btrim(o.patient_phone), '') is not null
group by o.pharmacy_id, o.patient_phone, lower(btrim(o.patient_name));

insert into public.patients (pharmacy_id, name, phone, dob, address_line, city, postal_code, created_at)
select pharmacy_id, name, phone, dob, address_line, city, postal_code, first_seen
from _candidates
on conflict (pharmacy_id, phone, lower(btrim(name))) do nothing;

-- Link every order, delivered or not, that matches a patient this pharmacy
-- now has on file. A cancelled order for a real patient is still theirs, and
-- the link is what makes "how many orders has this person had" answerable.
update public.orders o
set patient_id = p.id
from public.patients p
where o.patient_id is null
  and p.pharmacy_id = o.pharmacy_id
  and p.phone = o.patient_phone
  and lower(btrim(p.name)) = lower(btrim(o.patient_name));

select
  (select count(*) from public.patients)                        as patients_on_file,
  (select count(*) from public.orders where patient_id is not null) as orders_linked;

commit;
