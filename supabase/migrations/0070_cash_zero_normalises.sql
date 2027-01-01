-- ---------------------------------------------------------------------
-- 0070 · Typing zero is allowed, and means nothing is owed
--
-- 0068 refused a zero outright. That was the wrong instrument: a pharmacy
-- typing 0 in a cash box has said something perfectly sensible — there is
-- nothing to collect — and should not be shown a database error for it.
-- The rule was only ever "zero is not a collection", and that is a thing
-- to normalise, not to reject.
--
-- A trigger rather than a constraint, so it holds for every writer and
-- not just the one that remembers. It also closes the gap 0068 opened:
-- with the constraint in place, code that still writes a zero fails, so
-- the migration had to be sequenced around a deploy. This one does not —
-- old code and new both end up storing null, and nothing errors either
-- way.
-- ---------------------------------------------------------------------
alter table public.orders
  drop constraint if exists orders_cash_to_collect_positive;

create or replace function public.normalize_cash_to_collect()
returns trigger
language plpgsql
as $$
begin
  -- Negative has never meant anything here either, and is swept up with it.
  if new.cash_to_collect is not null and new.cash_to_collect <= 0 then
    new.cash_to_collect := null;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_normalize_cash_to_collect on public.orders;
create trigger orders_normalize_cash_to_collect
  before insert or update of cash_to_collect on public.orders
  for each row execute function public.normalize_cash_to_collect();

comment on function public.normalize_cash_to_collect is
  'A cash collection of zero is no collection: stored as null so that every `is not null` test downstream agrees with owesCash.';

-- Anything stored before this, including while 0068 was in force.
update public.orders set cash_to_collect = null
 where cash_to_collect is not null and cash_to_collect <= 0;
