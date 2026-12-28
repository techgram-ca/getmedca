-- ---------------------------------------------------------------------
-- 0065 · Cash and prescriptions move between drivers too
--
-- The same shape as 0056, for the things a driver is carrying back to a
-- counter rather than out to a patient. A driver whose shift ends with
-- another pharmacy's money in the car should be able to put it in the
-- hands of whoever is going there, and the money should follow.
--
-- One difference from 0056, and it is the point of this migration:
-- `collections.driver_id` must not move. It says who stood at the door
-- and was handed the notes, which is the only fact a dispute has to work
-- with — the pharmacy says the envelope was light, and the answer turns
-- on who filled it. So the carrier is a second column. `driver_id` is
-- history and never changes; `held_by` is where it is now.
--
-- Deliberately not routed past dispatch, unlike a delivery handover. A
-- parcel changing cars changes what a patient is promised, so dispatch
-- has a say. This changes who walks into a pharmacy with an envelope,
-- which is the two drivers' business and the pharmacy's to confirm —
-- and the pharmacy already confirms it, with three days to object.
-- ---------------------------------------------------------------------

alter table public.collections
  add column if not exists held_by uuid references public.drivers (id);

-- Everything collected so far is still with whoever collected it.
update public.collections set held_by = driver_id where held_by is null;

alter table public.collections alter column held_by set not null;

comment on column public.collections.driver_id is
  'The driver who was handed this at the door. Never changes: a dispute about what was in the envelope is about this person.';
comment on column public.collections.held_by is
  'The driver carrying it now. Starts as driver_id and moves when one driver hands it to another.';

-- The outstanding-float indexes are about who is carrying it, not who
-- collected it, so they move to the new column.
drop index if exists public.collections_outstanding_idx;
create index collections_outstanding_idx on public.collections (held_by)
  where collected and return_id is null and received_at is null;
create index collections_held_by_idx on public.collections (held_by, collected_at desc);

create table if not exists public.collection_handovers (
  id uuid primary key default gen_random_uuid(),
  from_driver_id uuid not null references public.drivers (id) on delete cascade,
  to_driver_id uuid not null references public.drivers (id) on delete cascade,
  status public.handover_status not null default 'pending',
  reason text,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint collection_handovers_two_drivers check (from_driver_id <> to_driver_id),
  constraint collection_handovers_responded_when_settled check (
    (status = 'pending' and responded_at is null) or (status <> 'pending' and responded_at is not null)
  )
);

comment on table public.collection_handovers is
  'One driver offering another the cash and prescriptions in their car. Pending until the other answers; '
  'until then every one of them is still the first driver''s to return.';

create index collection_handovers_to_idx on public.collection_handovers (to_driver_id, status, created_at desc);
create index collection_handovers_from_idx on public.collection_handovers (from_driver_id, status, created_at desc);

create table if not exists public.collection_handover_items (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.collection_handovers (id) on delete cascade,
  collection_id uuid not null references public.collections (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (handover_id, collection_id)
);

create index collection_handover_items_collection_idx on public.collection_handover_items (collection_id);

-- One pending offer per item, for the reason 0056 gives: two people
-- expecting the same envelope is worse than neither.
create or replace function public.assert_one_pending_collection_handover()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1
    from public.collection_handover_items i
    join public.collection_handovers h on h.id = i.handover_id
    where i.collection_id = new.collection_id
      and i.handover_id <> new.handover_id
      and h.status = 'pending'
  ) then
    raise exception 'That is already offered to another driver'
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

create trigger collection_handover_items_one_pending
  before insert on public.collection_handover_items
  for each row execute function public.assert_one_pending_collection_handover();

alter table public.collection_handovers enable row level security;
alter table public.collection_handover_items enable row level security;
