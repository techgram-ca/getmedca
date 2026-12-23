-- Where each driver was, last time their phone said.
--
-- Kept on the driver rather than in a table of its own, and overwritten
-- rather than appended: the dispatcher's question is "who is nearest this
-- pickup", which only the latest fix answers. A trail would answer where a
-- driver was at two o'clock, which nobody has asked for and which would
-- then have to be retained, secured and accounted for.
--
-- Deliberately approximate. The phone is asked for a low-accuracy fix, off
-- wifi and cell towers rather than the GPS chip, so it costs a fraction of
-- the battery and lands within a few hundred metres — enough to plan a
-- round, not enough to watch somebody.
alter table public.drivers
  add column if not exists last_lat double precision,
  add column if not exists last_lng double precision,
  add column if not exists last_location_at timestamptz,
  add column if not exists last_location_accuracy_m integer;

comment on column public.drivers.last_location_at is
  'When the driver''s phone last reported a position. Only while the driver app is open — a driver who is not using it goes stale, which is the honest answer rather than a pin that lies.';
