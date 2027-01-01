-- Which of the recent migrations actually landed in THIS database?
--
-- Checks the schema itself rather than any ledger, because a migration run
-- by pasting it into the SQL editor leaves no ledger entry, and one that
-- failed part way can leave an entry without the objects. The objects are
-- the only truth. Reads catalogues only; changes nothing.
--
-- Run on staging and on production and compare.
with checks(ord, migration, thing, present) as (values
  (1, '0064 collections',       'collections (table)',
      to_regclass('public.collections') is not null),
  (2, '0065 handovers',         'collections.held_by (column)',
      exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'collections'
                 and column_name = 'held_by')),
  (3, '0065 handovers',         'collection_handovers (table)',
      to_regclass('public.collection_handovers') is not null),
  (4, '0065 handovers',         'collection_handover_items (table)',
      to_regclass('public.collection_handover_items') is not null),
  (5, '0065 handovers',         'assert_one_pending_collection_handover (function)',
      exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public'
                 and p.proname = 'assert_one_pending_collection_handover')),
  (6, '0069 atomic delivery',   'deliver_order_atomic (function)',
      exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = 'deliver_order_atomic')),
  (7, '0070 zero cash',         'orders_normalize_cash_to_collect (trigger)',
      exists (select 1 from pg_trigger
               where tgname = 'orders_normalize_cash_to_collect' and not tgisinternal)),
  (8, '0071 zone cast fix',     'deliver_order_atomic casts to delivery_zone',
      exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = 'deliver_order_atomic'
                 and pg_get_functiondef(p.oid) like '%delivery_zone%'))
)
select migration,
       thing,
       case when present then 'present' else '>>> MISSING' end as state
  from checks
 order by ord;
