-- ---------------------------------------------------------------------
-- 0034 · A driver's day as an ordered round
--
-- Until now a driver saw a flat list of orders. They actually drive a
-- round: collect from several pharmacies, drop around a city, start and
-- finish somewhere of their own. The order of that round is a decision, not
-- something derivable from the orders, so it is stored.
--
-- Three things here. Where a driver starts and ends. The round itself, one
-- per driver per day. And the number written on the parcel, which is not
-- the same as its position in the round — see below, because getting those
-- two confused is how a bag ends up labelled with somebody else's number.
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- Where the round begins and ends
--
-- Their own address, so the default needs no typing each morning. It is an
-- employee's home: it earns the same treatment as any personal data, and it
-- is only ever read to put a point on a map for its owner.
-- ---------------------------------------------------------------------
-- Plain numbers rather than geography. Everywhere else coordinates are
-- geography because something queries them spatially — pharmacies_near
-- measures with them. Nothing measures with these: distances come from the
-- routing service. Geography here would buy nothing and cost a view or an
-- RPC on every read, because PostgREST cannot serialise the type.
alter table public.drivers
  add column if not exists home_address_line text,
  add column if not exists home_lat double precision,
  add column if not exists home_lng double precision;

-- ---------------------------------------------------------------------
-- The number on the bag
--
-- Deliberately not the stop number. A driver writes this on the parcel as
-- they collect it, and re-optimizing the round moves stop 3 to stop 7 —
-- so if the two were one number, every re-optimize would relabel parcels
-- already in the car. This one is assigned at pickup, counts 1..N per
-- driver per day, and never changes afterwards.
-- ---------------------------------------------------------------------
alter table public.orders
  add column if not exists bag_number int
    constraint orders_bag_number_positive check (bag_number is null or bag_number > 0);

comment on column public.orders.bag_number is
  'What is written on the parcel: 1..N per driver per day, assigned at pickup, never renumbered. Not the stop number.';

-- ---------------------------------------------------------------------
-- The round
-- ---------------------------------------------------------------------
create table if not exists public.driver_routes (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (id) on delete cascade,
  -- The driver's own calendar day. One round per day; tomorrow is a new
  -- row, which is also what makes "leave it until tomorrow" need no undoing.
  day date not null,

  start_label text,
  start_lat double precision,
  start_lng double precision,
  end_label text,
  end_lat double precision,
  end_lng double precision,

  -- Both pairs, because both were asked for and neither is derivable from
  -- the other: the whole round including the commute at each end, and the
  -- working span from first pickup to last delivery.
  total_distance_m int,
  total_duration_s int,
  working_distance_m int,
  working_duration_s int,

  -- Whether the ordering was decided on real road distances or on straight
  -- lines, which a very long round falls back to. Stored so a figure is
  -- never read as more exact than it is.
  ordered_by text not null default 'road' check (ordered_by in ('road', 'straight-line')),
  optimized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (driver_id, day)
);

drop trigger if exists driver_routes_updated_at on public.driver_routes;
create trigger driver_routes_updated_at before update on public.driver_routes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- The stops on it
--
-- `seq` null means "in the driver's hands today but not in the route": left
-- until tomorrow, or waiting to be handed to another driver. Null rather
-- than a separate table because it is the same stop either way, and because
-- Postgres treats nulls as distinct in a unique index, so the ordering
-- constraint below still holds over the stops that have one.
--
-- Completion is not stored. A pickup is done when its orders are picked up
-- and a delivery when its order is delivered, and those live on the order
-- already; a second copy here would be a second answer to the same
-- question. A waypoint has nothing else to read, so it keeps its own.
-- ---------------------------------------------------------------------
create table if not exists public.driver_route_stops (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.driver_routes (id) on delete cascade,
  seq int constraint driver_route_stops_seq_positive check (seq is null or seq > 0),
  kind text not null check (kind in ('pickup', 'delivery', 'waypoint')),

  -- A pickup names its pharmacy, a delivery its order, a waypoint neither.
  pharmacy_id uuid references public.pharmacies (id) on delete cascade,
  order_id uuid references public.orders (id) on delete cascade,

  -- Shown on screen. For a waypoint it is all there is.
  label text,
  address_line text,
  lat double precision,
  lng double precision,

  -- Only a waypoint needs this; see above.
  completed_at timestamptz,
  -- Why it is out of the route, when it is.
  excluded_reason text check (excluded_reason in ('deferred', 'handover')),

  created_at timestamptz not null default now(),
  constraint driver_route_stops_shape check (
    (kind = 'pickup' and pharmacy_id is not null and order_id is null)
    or (kind = 'delivery' and order_id is not null)
    or (kind = 'waypoint' and pharmacy_id is null and order_id is null)
  ),
  constraint driver_route_stops_excluded_has_no_seq check (
    (seq is null) or (excluded_reason is null)
  )
);

create unique index if not exists driver_route_stops_seq_idx
  on public.driver_route_stops (route_id, seq);
create index if not exists driver_route_stops_route_idx
  on public.driver_route_stops (route_id);
create index if not exists driver_route_stops_order_idx
  on public.driver_route_stops (order_id);

alter table public.driver_routes enable row level security;
alter table public.driver_route_stops enable row level security;

-- A driver sees their own round. Admins and dispatch read every round
-- through the service key, which is not subject to this.
drop policy if exists "driver routes: own" on public.driver_routes;
create policy "driver routes: own" on public.driver_routes
  for all to authenticated
  using (driver_id in (select id from public.drivers where user_id = auth.uid()))
  with check (driver_id in (select id from public.drivers where user_id = auth.uid()));

drop policy if exists "driver route stops: own" on public.driver_route_stops;
create policy "driver route stops: own" on public.driver_route_stops
  for all to authenticated
  using (route_id in (
    select r.id from public.driver_routes r
    join public.drivers d on d.id = r.driver_id
    where d.user_id = auth.uid()
  ))
  with check (route_id in (
    select r.id from public.driver_routes r
    join public.drivers d on d.id = r.driver_id
    where d.user_id = auth.uid()
  ));

comment on table public.driver_routes is
  'One ordered round per driver per day. The order is a decision, so it is stored rather than recomputed.';
comment on column public.driver_route_stops.seq is
  'Position in the round. Null means it is the driver''s today but not routed — deferred to tomorrow, or waiting to be handed over.';
