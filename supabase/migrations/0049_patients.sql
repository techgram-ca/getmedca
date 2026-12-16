-- ---------------------------------------------------------------------
-- 0049 · The people a pharmacy delivers to, kept once
--
-- Every manual order has been typed from scratch: name, date of birth,
-- phone, address, for somebody the pharmacy has delivered to eleven times.
-- That is slow, and worse, it is how "BHUPINDER,VERMA" and "Bhupinder
-- Verma" end up being two patients who are one person, with two phone
-- numbers between them and one of them wrong.
--
-- Per pharmacy on purpose. A patient is not a platform-wide identity: two
-- pharmacies serving the same person hold their own record of them, and one
-- pharmacy must never be able to read the other's list. There is no merging
-- across pharmacies and there should not be.
-- ---------------------------------------------------------------------
create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid not null references public.pharmacies (id) on delete cascade,
  name text not null,
  phone text not null,
  dob date,
  -- Where they were last delivered to, so a repeat order starts filled in.
  -- Not authoritative: the order carries the address it was actually sent to.
  address_line text,
  city text,
  postal_code text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists patients_pharmacy_idx on public.patients (pharmacy_id);
-- Name search is by prefix and by substring, and a pharmacy's list is small
-- enough that lower(name) covers both without a trigram index.
create index if not exists patients_name_idx on public.patients (pharmacy_id, lower(name));
create index if not exists patients_phone_idx on public.patients (pharmacy_id, phone);

-- One record per person per pharmacy: the phone AND the name, not the phone
-- alone.
--
-- A family on one mobile is the commonest delivery there is — an elderly
-- parent and the adult child who orders for them. Keyed on the number alone
-- they would be one record carrying one date of birth, and the date of birth
-- is how a counter confirms it handed the right prescription to the right
-- person. The cost of this way round is a duplicate when somebody's name is
-- typed differently enough to slip past the case-folding, which a pharmacy
-- can delete; the cost of the other way round is two people being one.
create unique index if not exists patients_unique_person
  on public.patients (pharmacy_id, phone, lower(btrim(name)));

comment on table public.patients is
  'People a pharmacy delivers to, for filling in a manual order. Scoped to one pharmacy; never shared between them.';

-- Which saved patient an order was for, where it was placed from one. Null
-- for every order that predates this and for orders placed through the
-- patient site, which has no pharmacy-side record to match against.
alter table public.orders
  add column if not exists patient_id uuid references public.patients (id) on delete set null;

create index if not exists orders_patient_idx on public.orders (patient_id);

comment on column public.orders.patient_id is
  'The pharmacy''s saved patient this order was placed for. Null when it was typed fresh or came from the website.';

alter table public.patients enable row level security;

-- A pharmacy owns its own list outright.
drop policy if exists "patients: pharmacy owns" on public.patients;
create policy "patients: pharmacy owns" on public.patients
  for all to authenticated
  using (public.owns_pharmacy(pharmacy_id))
  with check (public.owns_pharmacy(pharmacy_id));

-- Admin reads, and only reads. Support answers "which pharmacy has this
-- person on file" and nothing more: a patient record belongs to the
-- pharmacy that built it, and an admin editing one behind their back is a
-- correction nobody at the counter would know had happened.
drop policy if exists "patients: admin read" on public.patients;
create policy "patients: admin read" on public.patients
  for select to authenticated
  using (public.is_admin());

create or replace function public.touch_patient_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists patients_touch_updated_at on public.patients;
create trigger patients_touch_updated_at
  before update on public.patients
  for each row execute function public.touch_patient_updated_at();
