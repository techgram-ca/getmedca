-- ---------------------------------------------------------------------
-- 0068 · A cash collection of zero is not a collection
--
-- A pharmacy that ticks "collect cash" and types 0 means nothing is owed.
-- Stored as 0 it passed every `is not null` test downstream: drivers saw
-- "Collect $0.00" on the card, and the delivery asked them to account for
-- money nobody owed. One such order was delivered and never billed,
-- because the collection it did not really have sent the billing down
-- with it.
--
-- The app no longer writes a zero. This clears the ones already stored.
--
-- RUN THIS AFTER THE CODE IS DEPLOYED, not before. The constraint at the
-- bottom refuses a zero, and the old code still writes one when a
-- pharmacy types 0 — run it early and that pharmacy cannot place an
-- order at all. 0069 is the opposite: it must be run BEFORE the code,
-- because the new deliverOrder calls the function it creates.
-- ---------------------------------------------------------------------
update public.orders
   set cash_to_collect = null
 where cash_to_collect is not null
   and cash_to_collect <= 0;

-- Nothing may write one again. A negative was never meaningful either.
alter table public.orders
  drop constraint if exists orders_cash_to_collect_positive;
alter table public.orders
  add constraint orders_cash_to_collect_positive
  check (cash_to_collect is null or cash_to_collect > 0);

-- The collection rows that were written for those orders are about money
-- that was never owed. Only ever true of an uncollected zero: a row that
-- was actually collected, handed back or queried is left alone, so this
-- cannot erase a real settlement.
delete from public.collections c
 using public.orders o
 where c.order_id = o.id
   and c.kind = 'cash'
   and coalesce(c.amount, 0) <= 0
   and c.collected = false
   and c.return_id is null
   and c.received_at is null
   and c.disputed_at is null;
