-- ---------------------------------------------------------------------
-- What the driver carries back to the pharmacy
-- ---------------------------------------------------------------------
-- A pharmacy can ask the driver to bring two things back from the door:
-- money, and the original paper prescription. The delivery screen has
-- always asked the driver whether they got each one, and written the
-- answer onto proof_of_delivery — but nothing read it, and nothing
-- tracked what happened next. The pharmacy had no way to see what was
-- coming back to them, and no record of ever receiving it.
--
-- Cash and the prescription are separate rows even for one order. They
-- travel together but they are not one thing: the money can be handed
-- back and acknowledged while the script is still in the driver's folder,
-- and a pharmacy can be sure of one and not the other. One state between
-- them could only ever be a lie about one of them.
-- ---------------------------------------------------------------------
create type public.collection_kind as enum ('cash', 'prescription');

-- One walk into one pharmacy with everything the driver is carrying for
-- them. The batch exists so the pharmacy acknowledges in one tap rather
-- than once per parcel; the truth is still kept per item, because a
-- pharmacy can receive one thing and not another.
create table public.collection_returns (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (id),
  pharmacy_id uuid not null references public.pharmacies (id),
  submitted_at timestamptz not null default now()
);
create index collection_returns_pharmacy_idx on public.collection_returns (pharmacy_id, submitted_at desc);
create index collection_returns_driver_idx on public.collection_returns (driver_id, submitted_at desc);

create table public.collections (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  -- Denormalised from the order: every screen that reads these is scoped
  -- to one pharmacy or one driver, and neither should need the join.
  pharmacy_id uuid not null references public.pharmacies (id),
  driver_id uuid not null references public.drivers (id),
  kind public.collection_kind not null,

  -- What was owed at the door, in dollars, for cash. Copied at delivery
  -- rather than joined, so that repricing an order later cannot silently
  -- change what a driver is recorded as holding.
  amount numeric(10, 2),

  -- What the driver said at the door. False is a real answer with a
  -- reason beside it, and it is the pharmacy's to chase, not ours.
  collected boolean not null,
  note text,
  collected_at timestamptz not null default now(),

  -- The walk back into the pharmacy, once there has been one.
  return_id uuid references public.collection_returns (id) on delete set null,

  -- The pharmacy saying they have it. Set either by accepting a return or
  -- by marking it received before the driver ever submitted one, which
  -- short-circuits the whole dance and is allowed on purpose.
  received_at timestamptz,
  received_by uuid,

  -- The pharmacy saying they do not. Goes to an admin to settle; dispatch
  -- can see it but it is not theirs to close.
  disputed_at timestamptz,
  dispute_note text,
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text,

  created_at timestamptz not null default now(),

  -- One row per thing per order: an order owes at most one payment and at
  -- most one script.
  constraint collections_one_per_kind unique (order_id, kind),
  constraint collections_cash_has_amount check (kind <> 'cash' or amount is not null),
  -- Nothing the driver never took can be handed back, received or argued
  -- over. The reason it was not collected is the whole of its story.
  constraint collections_uncollected_goes_no_further check (
    collected or (return_id is null and received_at is null and disputed_at is null)
  ),
  -- Received and disputed are opposite answers to the same question.
  constraint collections_not_both_answers check (received_at is null or disputed_at is null)
);

create index collections_pharmacy_idx on public.collections (pharmacy_id, collected_at desc);
create index collections_driver_idx on public.collections (driver_id, collected_at desc);
create index collections_return_idx on public.collections (return_id);
-- The two queues that are read most often and are nearly always small:
-- what a driver is still holding, and what is waiting on an answer.
create index collections_outstanding_idx on public.collections (driver_id)
  where collected and return_id is null and received_at is null;
create index collections_open_idx on public.collections (pharmacy_id)
  where disputed_at is not null and resolved_at is null;

comment on table public.collections is
  'One thing a driver was asked to bring back from a door: money or the original prescription. '
  'Cash and prescription are separate rows for the same order and settle independently.';
comment on column public.collections.amount is
  'Dollars owed at the door, copied at delivery. Null for a prescription.';
comment on column public.collections.collected is
  'What the driver answered at the door. False carries its reason in note and never moves further.';
comment on column public.collections.received_at is
  'When the pharmacy said they have it, by accepting a return or by marking it received outright.';

alter table public.collection_returns enable row level security;
alter table public.collections enable row level security;
