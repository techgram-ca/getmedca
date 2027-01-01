#!/usr/bin/env bash
# Apply every migration, in order, to an empty Postgres, then exercise the
# functions they define.
#
# Written after a function shipped casting to a type that does not exist.
# plpgsql resolves types inside a statement when that statement first runs,
# not when the function is created, so the migration applied without a
# word and every delivery failed afterwards. It had been checked against a
# schema written by hand to stand in for this one, and the stand-in had
# the type the function expected rather than the type the database has.
#
# The whole chain applies to an empty database in seconds. There is no
# reason to check a function against anything else.
#
# Usage: PGHOST=... PGPORT=... PGUSER=... supabase/check-migrations.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# Cascade notices from the schema drop below are not news.
export PGOPTIONS=${PGOPTIONS:+$PGOPTIONS }--client_min_messages=warning

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp supabase/migrations/*.sql "$WORK/"

# PostGIS will not load everywhere, and nothing it provides is needed to
# tell whether a function's types resolve. Swapped for text so the real
# table DDL still applies verbatim.
sed -i -E 's/geography\(Point, *4326\)/text/g; s/::geography/::text/g; s/::geometry/::text/g' "$WORK"/*.sql

psql -q -c 'drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;'
psql -q <<'SQL'
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;
do $$ begin create role service_role;  exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon;          exception when duplicate_object then null; end $$;
create or replace function public.st_distance(a text, b text) returns double precision language sql immutable as $$ select 0::double precision $$;
create or replace function public.st_dwithin(a text, b text, c double precision) returns boolean language sql immutable as $$ select true $$;
create or replace function public.st_setsrid(a text, b int) returns text language sql immutable as $$ select a $$;
create or replace function public.st_makepoint(a double precision, b double precision) returns text language sql immutable as $$ select ''::text $$;
create or replace function public.st_x(a text) returns double precision language sql immutable as $$ select 0::double precision $$;
create or replace function public.st_y(a text) returns double precision language sql immutable as $$ select 0::double precision $$;
SQL

fail=0
for f in "$WORK"/*.sql; do
  errs=$(psql -q -f "$f" 2>&1 | grep "^ERROR" || true)
  if [ -n "$errs" ]; then echo "FAIL $(basename "$f")"; echo "$errs" | sed 's/^/    /'; fail=1; fi
done
[ "$fail" = 0 ] && echo "All migrations applied cleanly."

# Applying is not enough: a function body's types are only resolved when a
# statement in it runs. Every function the apps call belongs here.
echo "Exercising the functions the apps call..."
psql -q -v ON_ERROR_STOP=1 -f supabase/smoke/deliver_order_atomic.sql
echo "Functions OK."

# A database can also drift by having a migration missing rather than wrong:
# production once reached a function's third statement before anything
# noticed that 0065 had never landed there. The database just built is the
# answer to "what should be there", so write the comparison out while we
# have it. Run the result against production; every row it returns is
# something missing.
if [ "$fail" = 0 ]; then
  supabase/emit-drift-check.sh > supabase/schema-drift.sql
  echo "Wrote supabase/schema-drift.sql — run it against production."
fi
exit $fail
