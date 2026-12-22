-- The line on the map becomes the roads.
--
-- It was drawn straight from stop to stop, which in a city understates the
-- driving by about a third and, worse, reads as a route when it is only an
-- order. The real geometry comes back from the same Directions call that
-- already measures the legs, so it costs nothing extra to keep.
alter table public.driver_routes
  add column if not exists path jsonb;

comment on column public.driver_routes.path is
  'The driven line as [lng,lat] pairs, from the Directions call that measured the legs. Null when it could not be measured.';

-- Stops a driver added by hand are gone.
--
-- Meeting another driver is a time and a place agreed on the phone, and
-- nothing the planner knew could make the two sides arrive together — it
-- could only order the stop and look as though it had. Drivers coordinate
-- it between themselves; the route stays a list of pickups and drops.
delete from public.driver_route_stops where kind = 'waypoint';
