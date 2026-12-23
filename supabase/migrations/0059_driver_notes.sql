-- What the pharmacy wants the driver to know, on a column of its own.
--
-- It used to share `allergies` with the patient's "Allergies or notes" from
-- the public order form — allergies, other medications, preferred brands.
-- One column meaning two things is a trap: the delivery slip goes in the
-- parcel and into a driver's hands, and anything printed from a shared
-- column is one careless read away from being a patient's health
-- information on paper.
--
-- Nothing is moved. Until 15 December the pharmacy's own box was labelled
-- "Allergies / notes for driver", so orders raised before then may hold
-- either, and guessing which is exactly the mistake this column exists to
-- prevent. They keep what they have in `allergies`, where the pharmacy can
-- see it; `driver_notes` starts empty and fills from here on.
alter table public.orders add column if not exists driver_notes text;

comment on column public.orders.driver_notes is
  'What the pharmacy wants the driver to know at the door. Printed on the delivery slip. Never patient health information — that is allergies, which is never printed.';
