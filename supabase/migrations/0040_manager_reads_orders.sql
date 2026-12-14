-- Lets a dispatcher's browser watch the orders it already dispatches.
--
-- The manager app reads through the service-role key on the server, which
-- bypasses RLS entirely, so nothing here changes what a dispatcher can be
-- shown. What it changes is that their *browser* can now hold a live query
-- on the table, which Supabase Realtime evaluates under RLS: with no policy
-- the subscription is silently empty, and the board sits there looking
-- current while the morning moves on.
--
-- Scoped to the roster rather than the role, matching requireManager(): a
-- dispatcher switched off in the admin app loses this at their next request
-- rather than at their next sign-in.
create or replace function public.is_active_manager()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.managers m
    where m.user_id = auth.uid() and m.active
  );
$$;

comment on function public.is_active_manager() is
  'True for a signed-in manager who is still on the roster. Mirrors requireManager().';

revoke all on function public.is_active_manager() from public;
grant execute on function public.is_active_manager() to anon, authenticated, service_role;

drop policy if exists "orders: manager read" on public.orders;
create policy "orders: manager read" on public.orders
  for select using (public.is_active_manager());

-- Read only, deliberately. Every write a dispatcher makes goes through the
-- order service, which checks the state machine and writes the history; a
-- policy that let the browser update orders directly would route around
-- both.
