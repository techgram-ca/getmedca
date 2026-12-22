-- A driver's route becomes a round rather than a day.
--
-- It was keyed `unique (driver_id, day)` and started afresh every calendar
-- day. A driver still out at half past midnight on a winter round was handed
-- tomorrow's empty route, and the stops they had left belonged to a day that
-- was over. A round is not a day: it ends when everything in it has been
-- delivered, or when the driver clears it and plans another. Those are now
-- the only two ways it ends.

begin;

-- Yesterdays. The round is a planning aid, not a record of work — the orders
-- and their history carry that — so there is nothing here worth keeping.
delete from public.driver_routes r
 using public.driver_routes newer
 where r.driver_id = newer.driver_id
   and (newer.created_at, newer.id) > (r.created_at, r.id);

alter table public.driver_routes drop constraint if exists driver_routes_driver_id_day_key;
alter table public.driver_routes add constraint driver_routes_one_per_driver unique (driver_id);

comment on column public.driver_routes.day is
  'The day the round was started. Kept for reading back; no longer part of its identity.';

-- Exclusion loses its reasons.
--
-- 'deferred' and 'handover' were a guess at WHY a stop was out of the round,
-- and the guess drove behaviour: a stop marked handover offered a link that
-- assumed the parcel had not been set off with, which dead-ended whenever it
-- had. A driver takes a stop out of a round for reasons the app has no
-- business modelling — doing it after lunch, giving it to someone, going
-- back for it tomorrow. It records that the stop is out, and nothing more.
alter table public.driver_route_stops
  add column if not exists excluded boolean not null default false;

update public.driver_route_stops set excluded = true where excluded_reason is not null;

alter table public.driver_route_stops
  drop constraint if exists driver_route_stops_excluded_has_no_seq;
alter table public.driver_route_stops drop column if exists excluded_reason;
alter table public.driver_route_stops
  add constraint driver_route_stops_excluded_has_no_seq
  check (seq is null or excluded = false);

comment on column public.driver_route_stops.excluded is
  'Out of this round, still the driver''s. Shown under the route for information.';

commit;
