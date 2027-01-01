-- ---------------------------------------------------------------------
-- 0071 · The delivery charge names a type that does not exist
--
-- 0069 cast the charge's zone to `public.delivery_type`. There is no such
-- type: the column is `public.delivery_zone`. plpgsql does not resolve
-- types inside a statement when the function is created, only when that
-- statement first runs, so the migration applied without complaint and
-- every delivery failed afterwards — the charges branch runs on all of
-- them, because every delivery is billed.
--
-- It got that far because the function was checked against a schema
-- written by hand to stand in for this one, and that stand-in had the
-- type the function expected rather than the type the database has. The
-- whole migration chain applies to an empty database in seconds; there
-- was no reason to test against anything else, and this is what the
-- shortcut cost.
-- ---------------------------------------------------------------------
create or replace function public.deliver_order_atomic(
  p_order_id          uuid,
  p_expected_status   public.order_status,
  p_driver_id         uuid,
  p_delivered_at      timestamptz,
  p_actor_name        text,
  p_photo_path        text,
  p_signature_path    text,
  p_note              text,
  -- The four collection answers, as proof_of_delivery stores them.
  p_collected_cash              boolean,
  p_collected_cash_note         text,
  p_collected_prescription      boolean,
  p_collected_prescription_note text,
  -- Rows for collections and order_charges, built by the app.
  p_collections       jsonb,
  p_charges           jsonb
) returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
begin
  -- Compare-and-set: only the caller that finds the order in the status it
  -- expected gets to deliver it. A second tap finds nothing and is told so.
  update public.orders
     set status = 'delivered', delivered_at = p_delivered_at
   where id = p_order_id
     and status = p_expected_status
  returning * into v_order;

  if not found then
    raise exception 'order % is no longer %', p_order_id, p_expected_status
      using errcode = 'P0001';
  end if;

  insert into public.order_events (order_id, from_status, to_status, action, actor_role, actor_id, actor_name, note)
  values (p_order_id, p_expected_status, 'delivered', 'deliver', 'driver', p_driver_id, p_actor_name, p_note);

  insert into public.proof_of_delivery (
    order_id, photo_path, signature_path, driver_id, note,
    collected_cash, collected_cash_note, collected_prescription, collected_prescription_note
  )
  values (
    p_order_id, p_photo_path, p_signature_path, p_driver_id, p_note,
    p_collected_cash, p_collected_cash_note, p_collected_prescription, p_collected_prescription_note
  )
  on conflict (order_id) do update set
    photo_path                   = excluded.photo_path,
    signature_path               = excluded.signature_path,
    driver_id                    = excluded.driver_id,
    note                         = excluded.note,
    collected_cash               = excluded.collected_cash,
    collected_cash_note          = excluded.collected_cash_note,
    collected_prescription       = excluded.collected_prescription,
    collected_prescription_note  = excluded.collected_prescription_note;

  -- A redelivery runs this again; the first attempt's rows stand, including
  -- a hand-back that has already happened against them.
  if p_collections is not null and jsonb_array_length(p_collections) > 0 then
    insert into public.collections (order_id, pharmacy_id, driver_id, held_by, kind, amount, collected, note)
    select p_order_id,
           v_order.pharmacy_id,
           p_driver_id,
           p_driver_id,
           (r->>'kind')::public.collection_kind,
           nullif(r->>'amount','')::numeric,
           (r->>'collected')::boolean,
           nullif(r->>'note','')
      from jsonb_array_elements(p_collections) r
    on conflict (order_id, kind) do nothing;
  end if;

  if p_charges is not null and jsonb_array_length(p_charges) > 0 then
    insert into public.order_charges (order_id, pharmacy_id, kind, amount, delivery_type, attempt)
    select p_order_id,
           v_order.pharmacy_id,
           (r->>'kind')::public.order_charge_kind,
           (r->>'amount')::numeric,
           nullif(r->>'delivery_type','')::public.delivery_zone,
           (r->>'attempt')::int
      from jsonb_array_elements(p_charges) r
    on conflict (order_id, kind, attempt) do update
      set amount = excluded.amount, delivery_type = excluded.delivery_type;
  end if;

  return v_order;
end;
$$;

revoke all on function public.deliver_order_atomic from public, anon, authenticated;
grant execute on function public.deliver_order_atomic to service_role;

comment on function public.deliver_order_atomic is
  'Commits a delivery: status, event, proof, collections and charges in one transaction. Validation and pricing stay in @getmed/core — this only writes.';
