-- ---------------------------------------------------------------------
-- 0056 · One driver hands parcels to another, and the other has to agree
--
-- Until now a driver could move a delivery to someone else and it was
-- simply theirs: one tap, no acknowledgement, and a parcel whose record
-- said one thing while the bag sat in another car. This makes it a request
-- with two ends — raised, then accepted or rejected — and until it is
-- accepted the parcel is still the first driver's in every sense the
-- system has.
--
-- Deliberately NOT a new order status. A handover does not move the parcel
-- one inch toward the patient, which is the only question `order_status`
-- answers; a pharmacy reading "handover pending" learns nothing it can act
-- on. Everything that asks "where is this" — the pharmacy dashboard, the
-- patient's tracking, the invoice query, every dispatch view — keeps the
-- answer it has. The order stays `picked_up` and stays with its driver
-- until the moment the other one accepts it, and the request's own life
-- lives here instead.
--
-- It is also a batch: a driver hands over the four bags in their boot, and
-- the other driver takes all four or none. A status column could not have
-- said that.
-- ---------------------------------------------------------------------

create type public.handover_status as enum ('pending', 'accepted', 'rejected', 'cancelled');

create table if not exists public.handovers (
  id uuid primary key default gen_random_uuid(),
  from_driver_id uuid not null references public.drivers (id) on delete cascade,
  to_driver_id uuid not null references public.drivers (id) on delete cascade,
  status public.handover_status not null default 'pending',

  -- Why it was refused. Asked for at the moment of refusing, because a
  -- rejected handover sends the first driver back to a boot full of parcels
  -- they thought were gone, and "no" on its own does not tell dispatch
  -- whether to find another driver or ring somebody.
  reason text,

  -- Who ended it, when a person other than the two drivers did. A manager
  -- may cancel a request or force it through; the order history says which.
  resolved_by uuid,
  resolved_role text check (resolved_role in ('driver', 'manager', 'admin')),

  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint handovers_two_drivers check (from_driver_id <> to_driver_id),
  -- A settled request has a time on it, and a pending one does not.
  constraint handovers_responded_when_settled check (
    (status = 'pending' and responded_at is null) or (status <> 'pending' and responded_at is not null)
  )
);

comment on table public.handovers is
  'A driver offering parcels in their car to another driver. Pending until the other accepts or rejects; '
  'the orders stay with the first driver, at their current status, for as long as it is pending.';

create index handovers_to_driver_idx on public.handovers (to_driver_id, status, created_at desc);
create index handovers_from_driver_idx on public.handovers (from_driver_id, status, created_at desc);

create table if not exists public.handover_items (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.handovers (id) on delete cascade,
  order_id uuid not null references public.orders (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (handover_id, order_id)
);

create index handover_items_order_idx on public.handover_items (order_id);

-- One pending offer per parcel. A driver who could offer the same bag to
-- two people would have two people expecting it, and whichever answered
-- second would be told the parcel is not theirs with no idea why.
--
-- A trigger rather than a partial unique index, because the predicate has
-- to read the parent row's status and an index predicate cannot contain a
-- subquery.
create or replace function public.assert_one_pending_handover()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1
    from public.handover_items i
    join public.handovers h on h.id = i.handover_id
    where i.order_id = new.order_id
      and i.handover_id <> new.handover_id
      and h.status = 'pending'
  ) then
    raise exception 'This delivery is already offered to another driver'
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

create trigger handover_items_one_pending
  before insert on public.handover_items
  for each row execute function public.assert_one_pending_handover();

alter table public.handovers enable row level security;
alter table public.handover_items enable row level security;

-- ---------------------------------------------------------------------
-- Who did it, by name
--
-- `order_events.actor_id` is a uuid that points at a different table
-- depending on the role beside it — `drivers.id` for a driver,
-- `profiles.id` for a manager or an admin, `pharmacies.id` for a pharmacy
-- — so the history could only ever render the role: "assign driver · by
-- manager". The names are written here instead of joined at read time,
-- because an audit record has to keep reading correctly after a driver is
-- renamed or deactivated, and because a timeline otherwise costs one
-- lookup per line.
--
-- `subject_name` is who the event was done TO, where that is a person:
-- the driver being assigned, the driver being handed parcels.
-- ---------------------------------------------------------------------
alter table public.order_events
  add column if not exists actor_name text,
  add column if not exists subject_name text;

comment on column public.order_events.actor_name is
  'The person who did it, named at the time it happened. Null on rows written before this column existed.';
comment on column public.order_events.subject_name is
  'The person it was done to, where there is one: the driver assigned, the driver offered a handover.';
