-- Collecting a parcel and setting off with it are two different moments, and
-- only the second one is worth texting a patient about. The enum value has to
-- land in its own migration: Postgres refuses to USE a new enum value in the
-- transaction that added it, and 0047 uses this one.
alter type public.order_status add value if not exists 'out_for_delivery' after 'picked_up';
