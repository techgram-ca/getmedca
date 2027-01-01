# Working on GetMed

## A database function is not tested until it has run

This rule exists because a function shipped casting to `public.delivery_type`,
a type this database does not have. plpgsql resolves the types inside a
statement the first time that statement runs, not when the function is
created, so the migration applied in production without a word of complaint
and every delivery failed afterwards — the failure waited for the first
driver to tap Mark as Delivered. It had been checked against a schema written
by hand to stand in for this one, and the stand-in had the type the function
expected rather than the type the database has. Ten scenarios passed against
a fiction.

So:

1. **Never write a schema by hand to test against.** The whole chain applies
   to an empty Postgres in seconds — seventy migrations, no errors. There is
   no reason to check anything against a paraphrase of it. If PostGIS or
   some other extension will not load, shim that one thing (see
   `supabase/check-migrations.sh`) and keep every `create table` verbatim.

2. **Applying the migrations proves nothing about a function.** A function
   body is only checked when its statements run. Every function an app calls
   needs a case in `supabase/smoke/` that exercises each branch, and a branch
   that runs on every request — billing a delivery, say — needs it most,
   because that is the one that takes the whole feature down at once.

3. **Run `supabase/check-migrations.sh` before pushing a migration** that
   creates or replaces a function. It applies all of `supabase/migrations/`
   in order to an empty database and then runs `supabase/smoke/`. Point it
   at any throwaway Postgres:

   ```bash
   PGHOST=... PGPORT=... PGUSER=... supabase/check-migrations.sh
   ```

4. **Confirm the harness fails without your fix.** Remove the migration,
   run it again, and watch it go red. A check you have not seen fail is not
   yet a check.

## Migrations

`migrations/0001_init.sql` and `seed.sql` are frozen — see
`supabase/README.md`, which also documents what each migration is for.
Changes go in a new numbered migration; regenerate types with `pnpm db:types`.

A migration that needs code deployed alongside it is a migration that can
break production in the window between the two. Prefer one that is correct
against both the old and the new code: a trigger that normalises a value
rather than a constraint that rejects it, a column added nullable rather
than required.
