-- The route a driver ends up driving, beside the one that was planned.
--
-- Optimizing used to be the only way the order could change, so one pair of
-- numbers described it. A driver can now drag stops around, which means
-- there are two routes worth knowing about: the one the solver produced,
-- and the one they are actually driving. Showing both is the only way a
-- driver can see what a change of their own cost them.
--
-- Both pairs measure the same segment — first pickup to last drop — because
-- that is the part of the day that is work. The commute at either end still
-- steers the ordering; it is simply not what gets reported.
alter table driver_routes
  add column if not exists planned_distance_m integer,
  add column if not exists planned_duration_s integer,
  add column if not exists reordered_at timestamptz,
  /* Null until the driver has said where they finish. Asked once a day,
     because yesterday's answer is not evidence about today. */
  add column if not exists end_confirmed_at timestamptz;

comment on column driver_routes.planned_distance_m is
  'First pickup to last drop, as the solver ordered it. Unchanged by manual reordering.';
comment on column driver_routes.working_distance_m is
  'First pickup to last drop, in the order the driver is actually driving.';
comment on column driver_routes.reordered_at is
  'When the driver last dragged a stop. Null while the round is as optimized.';
