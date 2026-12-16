-- ---------------------------------------------------------------------
-- 0052 · One way to write a phone number, and merge what two ways split
--
-- The Patients tab stored a phone exactly as it was typed while an order
-- normalised it to +1XXXXXXXXXX. The same person entered both ways was two
-- records, and picking one on an order quietly created the other — so this
-- normalises what is on file and merges the pairs that then collide.
--
-- Safe to re-run: after the first pass nothing is left to normalise and
-- nothing is left to merge.
-- ---------------------------------------------------------------------
-- The shape every stored number should have, as one definition the database
-- can also use. Matches normalizePhone() in @getmed/core/format: ten digits,
-- or eleven starting with 1, becomes +1XXXXXXXXXX. Anything else is returned
-- untouched — it is not a Canadian mobile, and guessing at it would be worse
-- than leaving it alone.
create or replace function public.e164(p text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) = 10
      then '+1' || regexp_replace(p, '\D', '', 'g')
    when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) = 11
         and regexp_replace(coalesce(p, ''), '\D', '', 'g') like '1%'
      then '+' || regexp_replace(p, '\D', '', 'g')
    else p
  end;
$$;

comment on function public.e164(text) is
  'A Canadian mobile as +1XXXXXXXXXX, or the input unchanged when it is not one.';

begin;

-- 1. Who is the same person once the numbers are read the same way.
--
--    Worked out BEFORE anything is rewritten. Normalising first walks
--    straight into the unique index the normalising was meant to satisfy:
--    the moment one row of a pair is rewritten it collides with the other,
--    and the index is an index, so it cannot be deferred to the commit.
create temporary table _merges on commit drop as
select
  (array_agg(id order by created_at))[1] as keep_id,
  array_remove(array_agg(id order by created_at), (array_agg(id order by created_at))[1]) as drop_ids
from public.patients
group by pharmacy_id, public.e164(phone), lower(btrim(name))
having count(*) > 1;

-- 2. Fill the survivor's blanks from the duplicates before they go. A record
--    typed at the counter often has the date of birth the other one lacks.
update public.patients k
set
  dob          = coalesce(k.dob, d.dob),
  address_line = coalesce(k.address_line, d.address_line),
  city         = coalesce(k.city, d.city),
  postal_code  = coalesce(k.postal_code, d.postal_code),
  -- The point only travels with the address it belongs to.
  lat          = case when k.address_line is null and d.address_line is not null then d.lat else k.lat end,
  lng          = case when k.address_line is null and d.address_line is not null then d.lng else k.lng end,
  notes        = coalesce(k.notes, d.notes)
from _merges m
join lateral (
  select * from public.patients x
  where x.id = any(m.drop_ids)
  order by x.updated_at desc
  limit 1
) d on true
where k.id = m.keep_id;

-- 3. Orders follow the survivor, then the duplicates go.
update public.orders o
set patient_id = m.keep_id
from _merges m
where o.patient_id = any(m.drop_ids);

delete from public.patients
where id in (select unnest(drop_ids) from _merges);

-- 4. Now nothing can collide, so rewrite the numbers.
update public.patients set phone = public.e164(phone) where phone <> public.e164(phone);

select
  (select count(*) from public.patients)                            as patients_now,
  (select coalesce(sum(array_length(drop_ids, 1)), 0) from _merges) as duplicates_merged,
  (select count(*) from public.patients where phone !~ '^\+1\d{10}$') as phones_left_alone;

commit;
