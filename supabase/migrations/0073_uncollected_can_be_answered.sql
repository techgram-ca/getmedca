-- ---------------------------------------------------------------------
-- 0073 · A pharmacy may answer a collection the driver never made
--
-- 0064 wrote the rule that "nothing the driver never took can be handed
-- back, received or argued over", and it was too wide by two thirds. The
-- driver saying they could not collect is a claim about what happened at
-- the door, not a closed matter — and a constraint saying so meant a
-- pharmacy whose patient insisted they had paid had nowhere to say it.
--
-- What survives is the part that was always true: nothing the driver
-- never took can be handed back, because there is nothing in the car to
-- hand. Received and disputed are now open to it, and they mean on such a
-- row what they mean everywhere else — the pharmacy answered, one way or
-- the other.
--
-- Correct against the code on both sides of the deploy: this only widens
-- what may be written, so code that never wrote those columns on an
-- uncollected row carries on not writing them.
-- ---------------------------------------------------------------------

alter table public.collections
  drop constraint if exists collections_uncollected_goes_no_further;

alter table public.collections
  add constraint collections_uncollected_stays_out_of_returns
  check (collected or return_id is null);

comment on constraint collections_uncollected_stays_out_of_returns on public.collections is
  'Nothing the driver never took can be handed back. Answering it — received or disputed — is open to the pharmacy.';
