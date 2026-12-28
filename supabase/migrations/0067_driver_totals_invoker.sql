-- ---------------------------------------------------------------------
-- 0067 · Make sure the totals view reads with the caller's rights
--
-- 0066 created `driver_delivery_totals` without naming security_invoker,
-- and Postgres defaults that to the view owner's rights — so the view
-- read `orders` past its row-level security. Every other internal view
-- in this schema sets it to true; only the three public-page views are
-- meant to bypass.
--
-- 0066 now sets it at creation. This is for a database that already
-- applied the first version, and is a no-op on one that did not. Nothing
-- about dispatch changes: it reads with the service role regardless.
-- ---------------------------------------------------------------------

alter view public.driver_delivery_totals set (security_invoker = true);
