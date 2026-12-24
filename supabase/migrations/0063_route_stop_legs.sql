-- What the drive to each stop cost, measured when the round was planned.
--
-- The round's distance and time were a single pair of stored numbers for
-- the whole round, so a driver three stops from home still read the figure
-- for the morning they had already driven. Keeping the leg that arrives at
-- each stop lets the screen add up only what is left, without asking the
-- routing service again on every page load.
alter table public.driver_route_stops
  add column if not exists leg_distance_m integer,
  add column if not exists leg_duration_s integer;

comment on column public.driver_route_stops.leg_distance_m is
  'Road metres from the previous point in the planned order to this stop. Null on rounds planned before this was recorded, and on stops out of the round.';
comment on column public.driver_route_stops.leg_duration_s is
  'Driving seconds for that same leg, with no time at the stop itself.';
