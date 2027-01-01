-- ---------------------------------------------------------------------
-- 0072 · Put back whatever 0065 did not leave behind
--
-- Production reached `deliver_order_atomic`'s collections insert and was
-- told `column "held_by" of relation "collections" does not exist`, so
-- 0065 is not fully applied there even though the migrations after it are.
--
-- 0065 cannot simply be run again: its indexes, its trigger and its tables
-- are created unguarded, so on a database that got part of the way through
-- it stops at the first object that already exists and leaves the rest
-- undone. That is the state this repairs, and it is why every statement
-- below is written to be safe whether the object is there or not. Running
-- this on a database where 0065 completed changes nothing.
--
-- `driver_id` is history and never moves; `held_by` is where the money is
-- now. 0065 says why at length, and that reasoning is unchanged.
-- ---------------------------------------------------------------------

-- 0056's enum, which 0065's handover table needs. Present wherever 0056
-- ran, but this migration assumes nothing about what ran.
do $$
begin
  if not exists (select 1 from pg_type where typname = 'handover_status') then
    create type public.handover_status as enum ('pending', 'accepted', 'rejected', 'cancelled');
  end if;
end $$;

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
-- collected it. 0064 built the first on driver_id; it belongs on held_by.
drop index if exists public.collections_outstanding_idx;
create index if not exists collections_outstanding_idx on public.collections (held_by)
  where collected and return_id is null and received_at is null;
create index if not exists collections_held_by_idx on public.collections (held_by, collected_at desc);

create table if not exists public.collection_handovers (
  id uuid primary key default gen_random_uuid(),
  from_driver_id uuid not null references public.drivers (id) on delete cascade,
  to_driver_id uuid not null references public.drivers (id) on delete cascade,
  status public.handover_status not null default 'pending',
  reason text,
  created_at timestamptz not null default now(),
  constraint collection_handovers_two_drivers check (from_driver_id <> to_driver_id)
);

-- Added separately: a database that already has the table from a partial
-- 0065 run would ignore the column list above entirely.
alter table public.collection_handovers
  add column if not exists responded_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'collection_handovers_responded_when_settled'
       and conrelid = 'public.collection_handovers'::regclass
  ) then
    alter table public.collection_handovers
      add constraint collection_handovers_responded_when_settled check (
        (status = 'pending' and responded_at is null) or (status <> 'pending' and responded_at is not null)
      );
  end if;
end $$;

comment on table public.collection_handovers is
  'One driver offering another the cash and prescriptions in their car. Pending until the other answers; '
  'until then every one of them is still the first driver''s to return.';

create index if not exists collection_handovers_to_idx on public.collection_handovers (to_driver_id, status, created_at desc);
create index if not exists collection_handovers_from_idx on public.collection_handovers (from_driver_id, status, created_at desc);

create table if not exists public.collection_handover_items (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.collection_handovers (id) on delete cascade,
  collection_id uuid not null references public.collections (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (handover_id, collection_id)
);

create index if not exists collection_handover_items_collection_idx on public.collection_handover_items (collection_id);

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

drop trigger if exists collection_handover_items_one_pending on public.collection_handover_items;
create trigger collection_handover_items_one_pending
  before insert on public.collection_handover_items
  for each row execute function public.assert_one_pending_collection_handover();

alter table public.collection_handovers enable row level security;
alter table public.collection_handover_items enable row level security;
