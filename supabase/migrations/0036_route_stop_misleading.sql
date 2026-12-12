-- A leg that is far longer by road than it looks on the map.
--
-- Worked out when the round is ordered, and stored, because the driver reads
-- the warning on the stop they are about to drive to — which is usually a
-- page load or three after the optimization that found it.
alter table driver_route_stops
  add column if not exists misleading_leg boolean not null default false;

comment on column driver_route_stops.misleading_leg is
  'Road distance to this stop was far above the straight line to it: water, a rail corridor or a highway with no crossing.';
