-- ---------------------------------------------------------------------
-- Count a visit on the day it happened here.
--
-- `human_days` is the headline the outreach list leads with: a scanner
-- hits once, a person comes back. It counted distinct UTC dates, where
-- six in the evening and eight the same evening are two different days —
-- so a single sitting at a desk in Ontario read as "came back", which is
-- the one thing the number exists to tell apart.
--
-- Everything else that buckets a timestamp into a day already goes
-- through local_zone(). This was the last one that did not.
-- ---------------------------------------------------------------------
create or replace view public.outreach_visit_counts
with (security_invoker = true)
as
select
  contact_id,
  count(*) filter (where not likely_bot)::int as human_visits,
  count(*) filter (where likely_bot)::int as bot_visits,
  count(distinct ((created_at at time zone public.local_zone())::date))
    filter (where not likely_bot)::int as human_days,
  min(created_at) filter (where not likely_bot) as first_human,
  max(created_at) filter (where not likely_bot) as last_human
from public.outreach_visits
group by contact_id;

comment on view public.outreach_visit_counts is
  'Visit totals per outreach contact. Counted here so a list of contacts cannot be truncated by the PostgREST row cap. Days are distinct local dates, matching summariseVisits().';
