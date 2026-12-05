-- ---------------------------------------------------------------------
-- 0029 · Where a push subscription lives
--
-- Web Push was built for drivers and kept on `drivers.push_subscription`,
-- one JSONB column holding one subscription. A subscription is per browser
-- on per device, not per person: a driver who opens the app on a second
-- phone overwrites the first, and the notification then goes to whichever
-- device happened to subscribe last. Nobody can tell that has happened —
-- the send succeeds, it just arrives somewhere nobody is looking.
--
-- Admins are about to need the same thing, and an admin is the likeliest
-- person of all to be signed in on a phone and a laptop at once. So this
-- moves to a row per device, keyed on the endpoint the browser gives us,
-- which is the only identifier a subscription really has.
--
-- Keyed on the user rather than on the driver, so one table serves both
-- apps and anything after them; which app a subscription came from does not
-- matter, because the endpoint already names the browser that will receive
-- it.
-- ---------------------------------------------------------------------

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The push service's URL for this browser. Unique because it *is* the
  -- device: re-subscribing the same browser must update the row, not add a
  -- second one that doubles every notification.
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  -- Only so a person can recognise their own devices in a list later.
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

-- A person manages their own devices and sees nobody else's. Sending is done
-- with the service key, which is not subject to this.
drop policy if exists "push subscriptions: own devices" on public.push_subscriptions;
create policy "push subscriptions: own devices" on public.push_subscriptions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Carry the drivers who had already opted in, so nobody has to notice their
-- notifications stopped and turn them on again. A driver row with no user
-- has nobody to notify, and a half-written subscription cannot be sent to.
--
-- Guarded on the column still being there, because the next statement drops
-- it: without this, running the file a second time fails on a backfill whose
-- source no longer exists.
do $migrate$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'drivers' and column_name = 'push_subscription'
  ) then
    execute $sql$
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, created_at)
      select
        d.user_id,
        d.push_subscription ->> 'endpoint',
        d.push_subscription -> 'keys' ->> 'p256dh',
        d.push_subscription -> 'keys' ->> 'auth',
        d.created_at
      from public.drivers d
      where d.user_id is not null
        and nullif(d.push_subscription ->> 'endpoint', '') is not null
        and nullif(d.push_subscription -> 'keys' ->> 'p256dh', '') is not null
        and nullif(d.push_subscription -> 'keys' ->> 'auth', '') is not null
      on conflict (endpoint) do nothing;
    $sql$;
  end if;
end
$migrate$;

alter table public.drivers drop column if exists push_subscription;

comment on table public.push_subscriptions is
  'One row per browser that has agreed to receive Web Push, for any role. Deleted when the push service reports the endpoint gone (404/410).';
