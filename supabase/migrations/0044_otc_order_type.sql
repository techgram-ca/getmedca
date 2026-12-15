-- Over-the-counter is a third kind of order, not a prescription without a
-- prescription. Alone in its own migration: Postgres refuses to USE a new
-- enum value in the transaction that adds it, so everything that reads or
-- writes 'otc' waits for the next one.
alter type public.order_type add value if not exists 'otc';
