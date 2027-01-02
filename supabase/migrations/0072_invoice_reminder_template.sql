-- ---------------------------------------------------------------------
-- 0072 · The invoice chaser becomes something an admin can edit
--
-- The reminder was written in TypeScript, so changing a word in it meant a
-- deploy. One template, not many: there is a single chaser and every
-- pharmacy gets the same one, so it lives on the settings row rather than
-- in a table of its own with the CRUD that would imply.
--
-- Seeded with the wording that was hardcoded, placeholders in place of the
-- values it interpolated, so nothing about what goes out changes until
-- somebody deliberately edits it.
--
-- Carried as a column default rather than filled in by an update, because
-- an update has to find a row. The settings row is created by seed.sql,
-- which runs after the migrations on a fresh database and not at all on
-- the migration harness — an `update ... where id = 1` is a no-op on both,
-- and the first thing it would have seeded is an empty chaser. A default
-- backfills the row that production already has in the same statement, and
-- supplies the text to any row made later, in whichever order.
--
-- Nullable, not `not null`: a column added nullable is correct against the
-- code running before this lands as well as the code after it. The app
-- treats a null or blank template as "use the shipped wording", which is
-- the same text this default holds.
--
-- Plain text on purpose. This is a transactional notice about money owed,
-- and the styled version of it is the one that lands in Promotions.
-- ---------------------------------------------------------------------

alter table public.platform_settings
  add column if not exists invoice_reminder_subject text
    default 'GetMed delivery invoice — [bill-month] [bill-year]',
  add column if not exists invoice_reminder_body text
    default 'Hello [pharmacy-name],

Your GetMed delivery invoice for [bill-month] [bill-year] is ready.

Amount due: [amount-due]
Deliveries: [total-deliveries]

The full breakdown, every order on it, and a PDF are here:
[invoice-link]

If you have already paid, or something on the invoice does not look right, just reply to this email.

Thank you,
GetMed';

comment on column public.platform_settings.invoice_reminder_subject is
  'Subject of the invoice chaser. Placeholders in [square-brackets] are filled per pharmacy.';
comment on column public.platform_settings.invoice_reminder_body is
  'Body of the invoice chaser, plain text. Editing this changes what goes out without a deploy.';
