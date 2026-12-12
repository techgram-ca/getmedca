-- ---------------------------------------------------------------------
-- 0031 · Dispatch staff
--
-- A manager is a hired dispatcher: they assign drivers through the day and
-- enter orders for pharmacies that phone one in. They work in their own app
-- at manager.getmed.ca, and an admin creates their account by hand the same
-- way drivers are created.
--
-- Modelled on `drivers` rather than on `profiles` alone, for the reason
-- drivers are: the role on the profile says what someone may do, and the row
-- here says they are still employed to do it. Deactivating is then one
-- boolean rather than deleting a login that order history points at.
-- ---------------------------------------------------------------------

create table if not exists public.managers (
  id uuid primary key default gen_random_uuid(),
  -- Null once a login is deleted, so the orders they touched keep their
  -- actor rather than losing the row they referred to.
  user_id uuid unique references auth.users (id) on delete set null,
  name text not null,
  phone text not null,
  email text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists managers_user_idx on public.managers (user_id);

drop trigger if exists managers_updated_at on public.managers;
create trigger managers_updated_at before update on public.managers
  for each row execute function public.set_updated_at();

alter table public.managers enable row level security;

-- Admins manage the roster; a manager may read their own row and nothing
-- else. The apps run on the service key, so this is the second line.
drop policy if exists "managers: admin all" on public.managers;
create policy "managers: admin all" on public.managers
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "managers: self read" on public.managers;
create policy "managers: self read" on public.managers
  for select using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- A role nobody may give themselves
--
-- The signup trigger takes the role out of the new user's own metadata and
-- refused only 'admin'. Adding 'manager' to the enum without this would mean
-- anyone could sign up asking for it and arrive able to assign drivers and
-- raise charges against a pharmacy.
--
-- Requiring a `managers` row would stop them being *useful*, the way it does
-- for a self-assigned driver, but a role nobody granted should not exist on
-- a profile at all — several things read the role on its own.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role := 'pharmacy';
begin
  if new.raw_user_meta_data ? 'role' then
    begin
      v_role := (new.raw_user_meta_data ->> 'role')::public.user_role;
    exception when others then
      v_role := 'pharmacy';
    end;
  end if;
  -- Privileged roles are granted by an admin, never asked for at signup.
  -- An admin provisioning one sets the profile row itself, straight after.
  if v_role in ('admin', 'manager') then
    v_role := 'pharmacy';
  end if;
  insert into public.profiles (id, role, full_name)
  values (new.id, v_role, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

comment on table public.managers is
  'Dispatch staff: assigns drivers and enters orders for pharmacies. Deactivated rather than deleted, so order history keeps its actor.';
