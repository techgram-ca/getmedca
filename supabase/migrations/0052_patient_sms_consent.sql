-- When a patient agreed to be texted about their deliveries.
--
-- The consent was collected on every order and then thrown away — the
-- pharmacist confirmed it, the order carried consent_given_at, and the next
-- order for the same person asked again from scratch. Keeping it on the
-- patient means a repeat order starts from what they already said, and that
-- somebody at the counter can see whether they ever said it.
--
-- A timestamp, not a flag. "Has consented" is not the question anyone asks
-- when it matters; "when, and is that still current" is. Null means they
-- have not — or that nobody has recorded it, which for this purpose is the
-- same answer and must be treated as such.
alter table public.patients
  add column if not exists sms_consent_at timestamptz;

comment on column public.patients.sms_consent_at is
  'When this patient agreed to SMS delivery updates. Null means no consent on file; the order still records its own.';
