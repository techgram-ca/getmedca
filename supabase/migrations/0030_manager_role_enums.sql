-- ---------------------------------------------------------------------
-- 0030 · Two new enum values, and nothing else
--
-- Alone in their own file on purpose. Postgres will add a value to an enum
-- inside a transaction, but will not let that value be *used* until the
-- transaction commits — so a policy, check or default naming 'manager' in
-- the same migration fails on a fresh database while working perfectly on
-- one where the value already exists. Everything that uses them is in 0031.
--
-- `manager`: dispatch staff. Assigns drivers, and enters orders on a
-- pharmacy's behalf. Not an admin: no pricing, no settings, no approvals.
--
-- `staff`: an order GetMed entered rather than the pharmacy or the patient.
-- Kept apart from 'manual', which means the pharmacy typed it in, because
-- the invoice has to say which of the two it was.
-- ---------------------------------------------------------------------

alter type public.user_role add value if not exists 'manager';
alter type public.order_source add value if not exists 'staff';
