-- How long a stop takes, beyond driving to it.
--
-- The route planner has always added four minutes to every stop for parking,
-- walking and handing over, because driving time alone is not delivery time
-- and across a round of twenty the difference is an hour. Four minutes was a
-- constant in the driver app, so the only way to change it was a deploy, and
-- the only way to find it was to read the source.
--
-- Two numbers rather than one: a counter where the driver queues, checks six
-- bags off and writes numbers on them is a different job from handing one
-- parcel to somebody at a door, and they are not the same length.
alter table public.platform_settings
  add column if not exists route_pickup_minutes integer not null default 4,
  add column if not exists route_delivery_minutes integer not null default 4;

-- Both default to the four minutes the planner already used, so applying this
-- changes no estimate until somebody chooses to.
alter table public.platform_settings
  drop constraint if exists platform_settings_route_minutes_sane;
alter table public.platform_settings
  add constraint platform_settings_route_minutes_sane check (
    route_pickup_minutes between 0 and 60 and route_delivery_minutes between 0 and 60
  );

comment on column public.platform_settings.route_pickup_minutes is
  'Minutes added to a pickup stop on top of driving time. Admin → Settings.';
comment on column public.platform_settings.route_delivery_minutes is
  'Minutes added to a delivery stop on top of driving time. Admin → Settings.';
