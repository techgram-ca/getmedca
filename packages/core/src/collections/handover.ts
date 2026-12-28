import { createServiceClient, type ServiceClient } from "@getmed/db/service";
import type { CollectionHandoverRow } from "@getmed/db/types";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import { pushToDriver } from "../notifications/push";

type Ctx = { db?: ServiceClient };
const dbOf = (ctx: Ctx) => ctx.db ?? createServiceClient();

const driverOf = async (db: ServiceClient, id: string) =>
  (await db.from("drivers").select("id, name, active").eq("id", id).maybeSingle()).data;

export type CollectionHandoverSummary = {
  id: string;
  fromDriverId: string;
  fromDriverName: string | null;
  toDriverId: string;
  toDriverName: string | null;
  status: "pending" | "accepted" | "rejected" | "cancelled";
  reason: string | null;
  createdAt: string;
  respondedAt: string | null;
  /** What is in it, so a driver can see what they are being asked to take. */
  items: {
    id: string;
    kind: "cash" | "prescription";
    amount: number | null;
    pharmacyId: string;
    pharmacyName: string;
    patientName: string;
  }[];
  cash: number;
  scripts: number;
};

type ItemJoin = {
  collection_id: string;
  collections: {
    id: string;
    kind: "cash" | "prescription";
    amount: number | null;
    pharmacy_id: string;
    pharmacies: { name: string } | null;
    orders: { patient_name: string } | null;
  } | null;
};

async function hydrate(db: ServiceClient, rows: CollectionHandoverRow[]): Promise<CollectionHandoverSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const driverIds = [...new Set(rows.flatMap((r) => [r.from_driver_id, r.to_driver_id]))];
  const [{ data: items }, { data: drivers }] = await Promise.all([
    db
      .from("collection_handover_items")
      .select("handover_id, collection_id, collections(id, kind, amount, pharmacy_id, pharmacies(name), orders(patient_name))")
      .in("handover_id", ids),
    db.from("drivers").select("id, name").in("id", driverIds),
  ]);
  const names = new Map((drivers ?? []).map((d) => [d.id, d.name]));
  const byHandover = new Map<string, ItemJoin[]>();
  for (const row of (items ?? []) as unknown as (ItemJoin & { handover_id: string })[]) {
    byHandover.set(row.handover_id, [...(byHandover.get(row.handover_id) ?? []), row]);
  }
  return rows.map((r) => {
    const mine = (byHandover.get(r.id) ?? []).flatMap((i) =>
      i.collections
        ? [
            {
              id: i.collections.id,
              kind: i.collections.kind,
              amount: i.collections.amount == null ? null : Number(i.collections.amount),
              pharmacyId: i.collections.pharmacy_id,
              pharmacyName: i.collections.pharmacies?.name ?? "Pharmacy",
              patientName: i.collections.orders?.patient_name ?? "Patient",
            },
          ]
        : [],
    );
    return {
      id: r.id,
      fromDriverId: r.from_driver_id,
      fromDriverName: names.get(r.from_driver_id) ?? null,
      toDriverId: r.to_driver_id,
      toDriverName: names.get(r.to_driver_id) ?? null,
      status: r.status,
      reason: r.reason,
      createdAt: r.created_at,
      respondedAt: r.responded_at,
      items: mine,
      cash: mine.filter((m) => m.kind === "cash").reduce((t, m) => t + (m.amount ?? 0), 0),
      scripts: mine.filter((m) => m.kind === "prescription").length,
    };
  });
}

const describe = (cash: number, scripts: number): string =>
  [cash > 0 ? `$${cash.toFixed(2)}` : null, scripts > 0 ? `${scripts} prescription${scripts === 1 ? "" : "s"}` : null]
    .filter(Boolean)
    .join(" and ") || "nothing";

/**
 * One driver offers another what they are carrying back to a counter.
 *
 * Guarded on every item still being the offering driver's and still
 * unreturned, so a driver cannot offer away money a pharmacy has already
 * taken off their hands, or money that is not theirs to offer.
 *
 * Dispatch is not told and cannot intervene. A delivery handover changes
 * what a patient was promised; this changes who walks through a pharmacy
 * door with an envelope, and the pharmacy confirms that itself.
 */
export async function requestCollectionHandover(
  fromDriverId: string,
  toDriverId: string,
  collectionIds: string[],
  ctx: Ctx = {},
): Promise<CollectionHandoverSummary> {
  const db = dbOf(ctx);
  const ids = [...new Set(collectionIds)];
  if (ids.length === 0) throw new AppError("Choose at least one thing to hand over");
  if (fromDriverId === toDriverId) throw new AppError("Choose a different driver");

  const [from, to] = await Promise.all([driverOf(db, fromDriverId), driverOf(db, toDriverId)]);
  if (!to || !to.active) throw new NotFoundError("Driver not found or inactive");

  const { data: rows } = await db
    .from("collections")
    .select("id, held_by, collected, return_id, received_at, disputed_at")
    .in("id", ids);
  if ((rows ?? []).length !== ids.length) throw new NotFoundError("One of those no longer exists");
  for (const r of rows ?? []) {
    if (r.held_by !== fromDriverId) throw new ForbiddenError("One of those is not yours to hand over");
    if (!r.collected) throw new AppError("One of those was never collected", 409);
    if (r.return_id || r.received_at) throw new AppError("One of those is already back with the pharmacy", 409);
  }

  const { data: handover, error } = await db
    .from("collection_handovers")
    .insert({ from_driver_id: fromDriverId, to_driver_id: toDriverId })
    .select("*")
    .single();
  if (error || !handover) throw error ?? new AppError("That handover could not be raised", 500);

  const { error: itemError } = await db
    .from("collection_handover_items")
    .insert(ids.map((collectionId) => ({ handover_id: handover.id, collection_id: collectionId })));
  if (itemError) {
    // Nothing may be left half-raised: the trigger refuses an item already
    // offered elsewhere, and the request goes with it.
    await db.from("collection_handovers").delete().eq("id", handover.id);
    throw new AppError(
      itemError.message.includes("already offered")
        ? "One of those is already offered to another driver"
        : "That handover could not be raised",
      409,
    );
  }

  const [summary] = await hydrate(db, [handover]);
  const what = describe(summary!.cash, summary!.scripts);
  await pushToDriver(
    db,
    toDriverId,
    {
      title: `${from?.name ?? "A driver"} wants to hand you ${what}`,
      body: "Open Collections to take it, or refuse with a reason.",
      url: "/collections",
      tag: `collection-handover-${handover.id}`,
    },
    { event: "collection_handover.requested", audience: "driver" },
  );
  return summary!;
}

async function settle(
  db: ServiceClient,
  handoverId: string,
  status: "accepted" | "rejected" | "cancelled",
  reason?: string | null,
): Promise<CollectionHandoverRow> {
  // Guarded on still being pending, so two taps settle it once.
  const { data } = await db
    .from("collection_handovers")
    .update({ status, responded_at: new Date().toISOString(), reason: reason ?? null })
    .eq("id", handoverId)
    .eq("status", "pending")
    .select("*")
    .maybeSingle();
  if (!data) throw new AppError("That handover has already been answered", 409);
  return data;
}

/**
 * The receiving driver takes the lot.
 *
 * The only moment anything moves, and it moves `held_by` alone: who
 * collected it at the door is the fact a dispute turns on and stays put.
 * The update is guarded on the items still being the first driver's, so
 * one the pharmacy took back while the offer sat unanswered is left where
 * it is rather than handed to someone who does not have it.
 */
export async function acceptCollectionHandover(
  handoverId: string,
  driverId: string,
  ctx: Ctx = {},
): Promise<{ moved: number }> {
  const db = dbOf(ctx);
  const { data: handover } = await db.from("collection_handovers").select("*").eq("id", handoverId).maybeSingle();
  if (!handover) throw new NotFoundError("That handover no longer exists");
  if (handover.to_driver_id !== driverId) throw new ForbiddenError("That handover was not offered to you");

  const settled = await settle(db, handoverId, "accepted");
  const { data: items } = await db
    .from("collection_handover_items")
    .select("collection_id")
    .eq("handover_id", handoverId);
  const ids = (items ?? []).map((i) => i.collection_id);

  const { data: moved } = await db
    .from("collections")
    .update({ held_by: driverId })
    .in("id", ids)
    .eq("held_by", settled.from_driver_id)
    .is("return_id", null)
    .is("received_at", null)
    .select("id");

  const [summary] = await hydrate(db, [settled]);
  const to = await driverOf(db, driverId);
  await pushToDriver(
    db,
    settled.from_driver_id,
    {
      title: `${to?.name ?? "The other driver"} took it`,
      body: `${describe(summary!.cash, summary!.scripts)} is theirs to return now.`,
      url: "/collections",
      tag: `collection-handover-${handoverId}`,
    },
    { event: "collection_handover.accepted", audience: "driver" },
  );
  return { moved: (moved ?? []).length };
}

/** The receiving driver says no. Everything stays where it was. */
export async function rejectCollectionHandover(
  handoverId: string,
  driverId: string,
  reason: string,
  ctx: Ctx = {},
): Promise<void> {
  const db = dbOf(ctx);
  const { data: handover } = await db.from("collection_handovers").select("*").eq("id", handoverId).maybeSingle();
  if (!handover) throw new NotFoundError("That handover no longer exists");
  if (handover.to_driver_id !== driverId) throw new ForbiddenError("That handover was not offered to you");

  const settled = await settle(db, handoverId, "rejected", reason.trim().slice(0, 300) || null);
  const to = await driverOf(db, driverId);
  await pushToDriver(
    db,
    settled.from_driver_id,
    {
      title: `${to?.name ?? "The other driver"} cannot take it`,
      // The reason travels, because "no" on its own sends a driver back to
      // a car full of someone else's money with nothing to act on.
      body: settled.reason ?? "No reason given.",
      url: "/collections",
      tag: `collection-handover-${handoverId}`,
    },
    { event: "collection_handover.rejected", audience: "driver" },
  );
}

/** The offering driver takes it back before it is answered. */
export async function cancelCollectionHandover(
  handoverId: string,
  driverId: string,
  ctx: Ctx = {},
): Promise<void> {
  const db = dbOf(ctx);
  const { data: handover } = await db.from("collection_handovers").select("*").eq("id", handoverId).maybeSingle();
  if (!handover) throw new NotFoundError("That handover no longer exists");
  if (handover.from_driver_id !== driverId) throw new ForbiddenError("That handover is not yours to cancel");

  const settled = await settle(db, handoverId, "cancelled");
  const from = await driverOf(db, driverId);
  await pushToDriver(
    db,
    settled.to_driver_id,
    {
      title: "That handover was taken back",
      body: `${from?.name ?? "The other driver"} is keeping it after all.`,
      url: "/collections",
      tag: `collection-handover-${handoverId}`,
    },
    { event: "collection_handover.cancelled", audience: "driver" },
  );
}

/**
 * Closes offers for things that have since gone back to the counter.
 *
 * A pharmacy marking "I have this", or the holding driver walking in and
 * handing it over, leaves any pending offer of it meaningless: the other
 * driver is still being asked to take an envelope that is no longer in
 * anyone's car. Best-effort — the hand-back itself has already happened
 * and must not be undone by a failure to tidy up after it.
 */
export async function dropFromPendingCollectionHandovers(
  db: ServiceClient,
  collectionIds: string[],
  ctx: { by: "pharmacy" | "driver" } = { by: "pharmacy" },
): Promise<void> {
  if (collectionIds.length === 0) return;
  try {
    const { data: rows } = await db
      .from("collection_handover_items")
      .select("handover_id, collection_handovers!inner(status)")
      .in("collection_id", collectionIds)
      .eq("collection_handovers.status", "pending");
    const ids = [...new Set((rows ?? []).map((r) => r.handover_id))];

    for (const handoverId of ids) {
      await db.from("collection_handover_items").delete().eq("handover_id", handoverId).in("collection_id", collectionIds);
      const { data: left } = await db
        .from("collection_handover_items")
        .select("collection_id")
        .eq("handover_id", handoverId);
      const remaining = (left ?? []).length;
      const { data: handover } = await db
        .from("collection_handovers")
        .select("*")
        .eq("id", handoverId)
        .maybeSingle();
      if (!handover) continue;

      const who = ctx.by === "pharmacy" ? "The pharmacy has it now" : "It went back to the pharmacy";
      if (remaining === 0) {
        await db
          .from("collection_handovers")
          .update({ status: "cancelled", responded_at: new Date().toISOString(), reason: who })
          .eq("id", handoverId)
          .eq("status", "pending");
      }
      const what =
        remaining === 0
          ? `${who}. There is nothing left of that handover.`
          : `${who}. ${remaining} ${remaining === 1 ? "thing is" : "things are"} still waiting on an answer.`;
      await Promise.all([
        pushToDriver(
          db,
          handover.to_driver_id,
          { title: "That handover changed", body: what, url: "/collections", tag: `collection-handover-${handoverId}` },
          { event: "collection_handover.cancelled", audience: "driver" },
        ),
        pushToDriver(
          db,
          handover.from_driver_id,
          { title: "That handover changed", body: what, url: "/collections", tag: `collection-handover-${handoverId}` },
          { event: "collection_handover.cancelled", audience: "driver" },
        ),
      ]);
    }
  } catch (err) {
    console.error("[collections] pending handovers not cleared", err instanceof Error ? err.message : err);
  }
}

/** Offers waiting on this driver, and the ones they have out. */
export async function collectionHandoversForDriver(
  driverId: string,
  ctx: Ctx = {},
): Promise<{ incoming: CollectionHandoverSummary[]; outgoing: CollectionHandoverSummary[] }> {
  const db = dbOf(ctx);
  const { data } = await db
    .from("collection_handovers")
    .select("*")
    .or(`to_driver_id.eq.${driverId},from_driver_id.eq.${driverId}`)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(50);
  const all = await hydrate(db, data ?? []);
  return {
    incoming: all.filter((h) => h.toDriverId === driverId),
    outgoing: all.filter((h) => h.fromDriverId === driverId),
  };
}
