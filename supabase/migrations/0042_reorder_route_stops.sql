-- Renumbering a route in one go.
--
-- The positions are unique per route, which is right: two stops numbered 4
-- is a round nobody can drive. But the index enforcing it was not
-- deferrable, so it rejected the *transit* as well as the destination —
-- moving stop 4 to position 2 means something holds 2 twice for an instant,
-- and that was refused however sound the final order was. One statement
-- fares no better: Postgres checks a plain unique index row by row as the
-- update walks the table.
--
-- So the constraint becomes deferrable and the renumber happens inside a
-- function, where it can be checked once at the end. The unique guarantee is
-- unchanged; only the moment it is tested moves.
drop index if exists public.driver_route_stops_seq_idx;

alter table public.driver_route_stops
  drop constraint if exists driver_route_stops_seq_unique;
alter table public.driver_route_stops
  add constraint driver_route_stops_seq_unique unique (route_id, seq) deferrable initially immediate;

/*
 * Writes the order a driver dragged their stops into.
 *
 * The whole round at once, and every check inside the same transaction as
 * the write: a list that is missing a stop, names one twice, or names one
 * that belongs to another round would otherwise half-apply and leave the
 * positions in a state nobody chose.
 */
create or replace function public.reorder_route_stops(p_route_id uuid, p_stop_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  given integer := coalesce(array_length(p_stop_ids, 1), 0);
  routed integer;
  matched integer;
begin
  if given = 0 then
    raise exception 'A route needs at least one stop' using errcode = '22023';
  end if;

  if (select count(distinct id) from unnest(p_stop_ids) as id) <> given then
    raise exception 'A stop was listed twice' using errcode = '22023';
  end if;

  select count(*) into routed
  from public.driver_route_stops
  where route_id = p_route_id and seq is not null;

  if routed <> given then
    raise exception 'The round changed while you were moving it' using errcode = '22023';
  end if;

  select count(*) into matched
  from public.driver_route_stops s
  where s.route_id = p_route_id and s.seq is not null and s.id = any(p_stop_ids);

  if matched <> given then
    raise exception 'A stop in that order is not in this round' using errcode = '22023';
  end if;

  -- Checked once, at commit, instead of after every row.
  set constraints public.driver_route_stops_seq_unique deferred;

  update public.driver_route_stops s
  set seq = n.ord
  from (
    select id, ordinality::integer as ord
    from unnest(p_stop_ids) with ordinality as t(id, ordinality)
  ) as n
  where s.id = n.id and s.route_id = p_route_id;

  return given;
end;
$$;

comment on function public.reorder_route_stops(uuid, uuid[]) is
  'Renumbers one route''s stops into the given order, atomically. Positions swap in transit, which is why the uniqueness is deferred.';

-- Only the server. A driver reorders their own round through the app, which
-- checks the round is theirs before it gets here.
revoke all on function public.reorder_route_stops(uuid, uuid[]) from public;
revoke all on function public.reorder_route_stops(uuid, uuid[]) from anon, authenticated;
grant execute on function public.reorder_route_stops(uuid, uuid[]) to service_role;
