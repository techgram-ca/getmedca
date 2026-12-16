-- ---------------------------------------------------------------------
-- 0050 · What was sent to a phone, and what became of it
--
-- Every push already works out precisely why nothing arrived — no keys,
-- keys rejected, nobody opted in, the push service refused — and writes it
-- to a server log nobody can reach. So "the driver never gets notified"
-- had no answer except reading someone's deployment logs, and the two
-- failures that look identical from outside (the code never ran, versus it
-- ran and found no device) could not be told apart at all.
--
-- One row per attempt, pruned to a fortnight. This is an operational
-- breadcrumb trail, not a record of anything: it holds the event, who it
-- was aimed at and what happened, and never the message itself.
-- ---------------------------------------------------------------------
create table if not exists public.push_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- What prompted it: "order.created", "driver.assigned", "test", and so on.
  event text not null,
  -- Who it was aimed at as a group, for reading at a glance.
  audience text not null,
  -- The order it was about, where there was one. Not a foreign key: the log
  -- outlives nothing and must never block a delete.
  order_id uuid,
  /** How many accounts it resolved to, and how many devices those had. */
  recipients integer not null default 0,
  devices integer not null default 0,
  delivered integer not null default 0,
  /** Null when something arrived. Otherwise the reason nothing did. */
  failure text,
  detail text
);

create index if not exists push_log_recent_idx on public.push_log (created_at desc);

alter table public.push_log enable row level security;

-- Admin reads it; the service key writes it. Nobody else sees it at all:
-- it names which accounts a notification was aimed at.
drop policy if exists "push_log: admin read" on public.push_log;
create policy "push_log: admin read" on public.push_log
  for select to authenticated
  using (public.is_admin());

comment on table public.push_log is
  'One row per push attempt and its outcome, for answering "why did nothing arrive". Pruned to 14 days; never holds the message.';

/**
 * Keeps the log short.
 *
 * Called from the write path rather than scheduled, so there is nothing to
 * set up and nothing to forget. One in roughly fifty writes pays for it.
 */
create or replace function public.prune_push_log()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.push_log where created_at < now() - interval '14 days';
$$;

revoke all on function public.prune_push_log() from public, anon, authenticated;
grant execute on function public.prune_push_log() to service_role;
