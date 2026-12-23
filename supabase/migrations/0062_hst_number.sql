-- The registration number a tax invoice has to carry.
--
-- An invoice that charges HST without showing the number it was collected
-- under is not a tax invoice, and a pharmacy cannot claim the tax back
-- against it. Empty until an admin fills it in, and the invoice simply
-- leaves the line off until then rather than printing a blank label.
alter table public.platform_settings
  add column if not exists hst_number text;

comment on column public.platform_settings.hst_number is
  'GetMed''s GST/HST registration number, printed on every pharmacy invoice. Without it the invoices charge tax the pharmacies cannot reclaim.';
