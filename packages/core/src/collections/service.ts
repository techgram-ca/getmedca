import { createServiceClient, type ServiceClient } from "@getmed/db/service";
import type { CollectionKind, CollectionRow, OrderRow } from "@getmed/db/types";
import { AppError, ForbiddenError } from "../errors";
import { owesCash, type CollectionRecord } from "../orders/collection";
import { collectionState, daysToAnswer, isOutstanding, type CollectionState } from "./state";
import { dropFromPendingCollectionHandovers } from "./handover";

type Ctx = { db?: ServiceClient };
const dbOf = (ctx: Ctx) => ctx.db ?? createServiceClient();

/** One collected thing, with its state already worked out. */
export type CollectionView = {
  id: string;
  orderId: string;
  reference: string;
  pharmacyId: string;
  pharmacyName: string;
  /** Who was handed it at the door. Never moves: a dispute turns on this. */
  driverId: string;
  driverName: string | null;
  driverPhone: string | null;
  /** Who is carrying it now. Differs once a driver hands it to another. */
  heldBy: string;
  heldByName: string | null;
  patientName: string;
  kind: CollectionKind;
  amount: number | null;
  /** What the driver answered at the door. False is a claim, not a closed matter. */
  collected: boolean;
  note: string | null;
  collectedAt: string;
  returnSubmittedAt: string | null;
  disputeNote: string | null;
  resolution: string | null;
  state: CollectionState;
  /** Days the pharmacy has left to answer. Only meaningful while waiting. */
  daysLeft: number;
};

const NOTE_MAX = 300;
const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t ? t.slice(0, NOTE_MAX) : null;
};

/**
 * Writes down what the driver came away with, at the moment they say so.
 *
 * Called from the delivery, where the answer is already being collected
 * and written onto the proof. The row is a copy rather than a view over
 * that answer because the amount has to be frozen: repricing an order
 * weeks later must not change what a driver is recorded as having been
 * handed at a door.
 *
 * Cash and the prescription are written as separate rows. They were
 * carried in the same car and will be handed over in the same breath, but
 * from here they settle on their own.
 */
/** One row per thing the driver came away with, as the database stores them. */
export type CollectionRowInput = {
  kind: CollectionKind;
  amount: number | null;
  collected: boolean;
  note: string | null;
};

/**
 * What this delivery owes the counter, worked out and nothing written.
 *
 * Split out from the write so the delivery can hand these to the one
 * statement that commits the whole delivery at once. Zero is not a
 * collection: owesCash has always said so, and an order carrying a zero
 * used to build a row here that asked a driver to account for money
 * nobody was owed.
 */
export function collectionRowsFor(
  order: Pick<OrderRow, "cash_to_collect" | "collect_prescription">,
  answered: CollectionRecord,
): CollectionRowInput[] {
  const rows: CollectionRowInput[] = [];
  // Null is "never asked", which is not a no: an order that owed nothing
  // leaves nothing to track, and must not show up as a missed collection.
  if (owesCash({ cash: order.cash_to_collect }) && answered.collected_cash != null) {
    rows.push({
      kind: "cash",
      amount: order.cash_to_collect,
      collected: answered.collected_cash,
      note: clean(answered.collected_cash_note),
    });
  }
  if (order.collect_prescription && answered.collected_prescription != null) {
    rows.push({
      kind: "prescription",
      amount: null,
      collected: answered.collected_prescription,
      note: clean(answered.collected_prescription_note),
    });
  }
  return rows;
}

export async function recordCollections(
  db: ServiceClient,
  order: Pick<OrderRow, "id" | "pharmacy_id" | "cash_to_collect" | "collect_prescription">,
  driverId: string,
  answered: CollectionRecord,
): Promise<void> {
  const rows = collectionRowsFor(order, answered).map((r) => ({
    order_id: order.id,
    pharmacy_id: order.pharmacy_id,
    driver_id: driverId,
    held_by: driverId,
    ...r,
  }));
  if (rows.length === 0) return;

  // A redelivery can run this twice; the second must not make a duplicate
  // nor wipe a hand-back that has already happened on the first.
  const { error } = await db.from("collections").upsert(rows, { onConflict: "order_id,kind", ignoreDuplicates: true });
  if (error) throw error;
}

type Joined = CollectionRow & {
  orders: { patient_name: string } | null;
  pharmacies: { name: string } | null;
  drivers: { name: string; phone: string | null } | null;
  holder: { name: string } | null;
  collection_returns: { submitted_at: string } | null;
};

const SELECT =
  "*, orders(patient_name), pharmacies(name), drivers!collections_driver_id_fkey(name, phone), holder:drivers!collections_held_by_fkey(name), collection_returns(submitted_at)";

function toView(r: Joined, now: Date): CollectionView {
  const submitted = r.collection_returns?.submitted_at ?? null;
  return {
    id: r.id,
    orderId: r.order_id,
    reference: r.order_id.slice(0, 8),
    pharmacyId: r.pharmacy_id,
    pharmacyName: r.pharmacies?.name ?? "Pharmacy",
    driverId: r.driver_id,
    driverName: r.drivers?.name ?? null,
    driverPhone: r.drivers?.phone ?? null,
    heldBy: r.held_by,
    heldByName: r.holder?.name ?? null,
    patientName: r.orders?.patient_name ?? "Patient",
    kind: r.kind,
    amount: r.amount == null ? null : Number(r.amount),
    collected: r.collected,
    note: r.note,
    collectedAt: r.collected_at,
    returnSubmittedAt: submitted,
    disputeNote: r.dispute_note,
    resolution: r.resolution,
    state: collectionState(
      {
        collected: r.collected,
        collectedAt: r.collected_at,
        returnSubmittedAt: submitted,
        receivedAt: r.received_at,
        disputedAt: r.disputed_at,
        resolvedAt: r.resolved_at,
      },
      now,
    ),
    daysLeft: submitted ? daysToAnswer(submitted, now) : 0,
  };
}

/**
 * What this driver is carrying or has carried, newest first.
 *
 * Keyed on who holds it, not who collected it: once a driver hands money
 * to another, it leaves the first one's screen and lands on the second's,
 * which is the whole point of handing it over.
 */
export async function collectionsForDriver(driverId: string, ctx: Ctx = {}): Promise<CollectionView[]> {
  const db = dbOf(ctx);
  const { data } = await db
    .from("collections")
    .select(SELECT)
    .eq("held_by", driverId)
    .order("collected_at", { ascending: false })
    .limit(500);
  const now = new Date();
  return ((data ?? []) as unknown as Joined[]).map((r) => toView(r, now));
}


/**
 * The driver walks into the pharmacy and hands over what they are carrying.
 *
 * Guarded on the items still being theirs and still unreturned, so two taps
 * on a slow connection make one return rather than two, and an item the
 * pharmacy has already marked received is quietly left out instead of
 * failing the whole walk.
 */
export async function handBack(
  driverId: string,
  pharmacyId: string,
  collectionIds: string[],
  ctx: Ctx = {},
): Promise<{ returnId: string; moved: number }> {
  const db = dbOf(ctx);
  if (collectionIds.length === 0) throw new AppError("Nothing to hand back", 400);

  const { data: ret, error } = await db
    .from("collection_returns")
    .insert({ driver_id: driverId, pharmacy_id: pharmacyId })
    .select("id")
    .single();
  if (error || !ret) throw error ?? new AppError("Could not record that hand-back", 500);

  const { data: moved } = await db
    .from("collections")
    .update({ return_id: ret.id })
    .in("id", collectionIds)
    .eq("held_by", driverId)
    .eq("pharmacy_id", pharmacyId)
    .eq("collected", true)
    .is("return_id", null)
    .is("received_at", null)
    .select("id");

  const ids = (moved ?? []).map((m) => m.id);
  await dropFromPendingCollectionHandovers(db, ids, { by: "driver" });
  const count = ids.length;
  // An empty walk leaves no trace: every item was already settled by the
  // time this landed, and a return with nothing in it would show on the
  // pharmacy's screen as a thing to acknowledge.
  if (count === 0) {
    await db.from("collection_returns").delete().eq("id", ret.id);
    throw new AppError("Those were already handed back", 409);
  }
  return { returnId: ret.id, moved: count };
}

/**
 * The pharmacy's yes: they have it, or they accept that nobody could
 * collect it.
 *
 * Works whether or not a driver ever submitted a return: a pharmacy who
 * has the money in their hand should not have to wait for the driver's
 * paperwork to catch up. Guarded on nothing having been settled already.
 *
 * It no longer insists the driver collected something. A row where they
 * could not is still a claim the pharmacy is owed a say on, and refusing
 * to record their answer was why that card sat on their screen with
 * nothing to press. What `received_at` means on such a row is "the
 * pharmacy answered", not "the money arrived" — the money never existed,
 * and every figure that counts money already reads `collected` first.
 */
export async function markReceived(
  pharmacyId: string,
  collectionIds: string[],
  receivedBy: string,
  ctx: Ctx = {},
): Promise<number> {
  const db = dbOf(ctx);
  const { data, error } = await db
    .from("collections")
    .update({ received_at: new Date().toISOString(), received_by: receivedBy })
    .in("id", collectionIds)
    .eq("pharmacy_id", pharmacyId)
    .is("received_at", null)
    .is("disputed_at", null)
    .select("id");
  // A refused write used to be indistinguishable from a write that matched
  // nothing, and the caller reports the latter as "already settled". That
  // is what a database constraint rejecting this looked like from the
  // outside: a confident, wrong answer about rows that were in fact fine.
  if (error) throw new AppError(error.message, 500);
  const ids = (data ?? []).map((d) => d.id);
  await dropFromPendingCollectionHandovers(db, ids, { by: "pharmacy" });
  return ids.length;
}

/**
 * The pharmacy says the driver's account is wrong. Goes to an admin.
 *
 * Raised against a row where the driver could not collect as readily as
 * against money gone astray: "the patient says they paid" is exactly the
 * thing a pharmacy needs to be able to say, and until this dropped the
 * collected-only guard there was no way for them to say it.
 */
export async function disputeCollection(
  pharmacyId: string,
  collectionId: string,
  note: string,
  ctx: Ctx = {},
): Promise<CollectionRow> {
  const db = dbOf(ctx);
  const { data, error } = await db
    .from("collections")
    .update({ disputed_at: new Date().toISOString(), dispute_note: clean(note) })
    .eq("id", collectionId)
    .eq("pharmacy_id", pharmacyId)
    .is("received_at", null)
    .is("disputed_at", null)
    .select("*")
    .maybeSingle();
  // Same reason as markReceived: a rejected write is not a settled row,
  // and saying so sent whoever hit it looking in the wrong place.
  if (error) throw new AppError(error.message, 500);
  if (!data) throw new AppError("That has already been settled", 409);
  return data;
}

/** An admin closes a dispute. Dispatch can see these; only admin ends one. */
export async function resolveDispute(
  collectionId: string,
  resolvedBy: string,
  resolution: string,
  ctx: Ctx = {},
): Promise<CollectionRow> {
  const db = dbOf(ctx);
  const text = clean(resolution);
  if (!text) throw new AppError("Say how it was settled", 400);
  const { data } = await db
    .from("collections")
    .update({ resolved_at: new Date().toISOString(), resolved_by: resolvedBy, resolution: text })
    .eq("id", collectionId)
    .not("disputed_at", "is", null)
    .is("resolved_at", null)
    .select("*")
    .maybeSingle();
  if (!data) throw new AppError("That dispute is already closed", 409);
  return data;
}

export type DriverFloat = {
  driverId: string;
  driverName: string | null;
  /** Dollars collected and not yet in the pharmacy's hands. */
  cash: number;
  /** Prescriptions in the same position. */
  scripts: number;
  /** The oldest of them, so a week-old float is obvious at a glance. */
  oldestAt: string | null;
  /** Whole days since that oldest one, worked out here so a screen that
   * shows it does not have to read a clock while it renders. */
  ageDays: number;
  disputes: number;
};

/**
 * What every driver is still holding.
 *
 * The number nobody asked for and the one that matters most: a pharmacy
 * acknowledging a hand-back is a receipt, but money sitting in a car for a
 * week is the thing that goes wrong, and until this existed nobody saw it
 * until somebody complained.
 */
export async function outstandingByDriver(ctx: Ctx = {}): Promise<DriverFloat[]> {
  const db = dbOf(ctx);
  const { data } = await db
    .from("collections")
    .select("held_by, kind, amount, collected_at, received_at, disputed_at, resolved_at, holder:drivers!collections_held_by_fkey(name), collection_returns(submitted_at)")
    .eq("collected", true)
    .is("resolved_at", null)
    .limit(2000);

  const now = new Date();
  const byDriver = new Map<string, DriverFloat>();
  for (const r of (data ?? []) as unknown as Joined[]) {
    const state = collectionState(
      {
        collected: true,
        // Filtered to collected rows above, so the door clock never runs
        // here; the float is money in a car, and a "no" put none there.
        collectedAt: null,
        returnSubmittedAt: r.collection_returns?.submitted_at ?? null,
        receivedAt: r.received_at,
        disputedAt: r.disputed_at,
        resolvedAt: r.resolved_at,
      },
      now,
    );
    if (!isOutstanding(state)) continue;
    const seen = byDriver.get(r.held_by) ?? {
      driverId: r.held_by,
      driverName: r.holder?.name ?? null,
      cash: 0,
      scripts: 0,
      oldestAt: null,
      ageDays: 0,
      disputes: 0,
    };
    if (r.kind === "cash") seen.cash += Number(r.amount ?? 0);
    else seen.scripts += 1;
    if (state === "disputed") seen.disputes += 1;
    if (!seen.oldestAt || r.collected_at < seen.oldestAt) seen.oldestAt = r.collected_at;
    byDriver.set(r.held_by, seen);
  }
  for (const f of byDriver.values()) {
    f.ageDays = f.oldestAt ? Math.floor((now.getTime() - new Date(f.oldestAt).getTime()) / 86_400_000) : 0;
  }
  return [...byDriver.values()].sort((a, b) => b.cash - a.cash || b.scripts - a.scripts);
}

/** Every open dispute, for the admin queue and dispatch's own view of it. */
export async function openDisputes(ctx: Ctx = {}): Promise<CollectionView[]> {
  const db = dbOf(ctx);
  const { data } = await db
    .from("collections")
    .select(SELECT)
    .not("disputed_at", "is", null)
    .is("resolved_at", null)
    .order("disputed_at", { ascending: true })
    .limit(500);
  const now = new Date();
  return ((data ?? []) as unknown as Joined[]).map((r) => toView(r, now));
}

export function assertPharmacyOwns(row: { pharmacy_id: string }, pharmacyId: string): void {
  if (row.pharmacy_id !== pharmacyId) throw new ForbiddenError("That collection is not yours");
}

export type PharmacyFloat = {
  pharmacyId: string;
  pharmacyName: string;
  cash: number;
  scripts: number;
  /** How many orders it came from, which is what a driver counts at a till. */
  orders: number;
};

/**
 * What one driver is carrying, per counter.
 *
 * For the reminder at pickup: a driver walking into a pharmacy is the one
 * moment they can act on that pharmacy's money, and the only moment the
 * app can know they are standing there.
 */
export async function heldByDriverPerPharmacy(driverId: string, ctx: Ctx = {}): Promise<PharmacyFloat[]> {
  const db = dbOf(ctx);
  const { data } = await db
    .from("collections")
    .select("pharmacy_id, order_id, kind, amount, pharmacies(name)")
    .eq("held_by", driverId)
    .eq("collected", true)
    .is("return_id", null)
    .is("received_at", null)
    .limit(500);

  const byPharmacy = new Map<string, PharmacyFloat & { orderIds: Set<string> }>();
  for (const r of (data ?? []) as unknown as {
    pharmacy_id: string;
    order_id: string;
    kind: CollectionKind;
    amount: number | null;
    pharmacies: { name: string } | null;
  }[]) {
    const seen = byPharmacy.get(r.pharmacy_id) ?? {
      pharmacyId: r.pharmacy_id,
      pharmacyName: r.pharmacies?.name ?? "Pharmacy",
      cash: 0,
      scripts: 0,
      orders: 0,
      orderIds: new Set<string>(),
    };
    if (r.kind === "cash") seen.cash += Number(r.amount ?? 0);
    else seen.scripts += 1;
    seen.orderIds.add(r.order_id);
    byPharmacy.set(r.pharmacy_id, seen);
  }
  return [...byPharmacy.values()].map(({ orderIds, ...f }) => ({ ...f, orders: orderIds.size }));
}

/**
 * How many things this driver still has to see the back of.
 *
 * For the badge on the bottom bar, so a driver who has not opened the tab
 * still knows there is money in the car. Counts what `isOutstanding` calls
 * outstanding, which is the same rule the tab itself splits on — anything
 * a pharmacy saying yes or no to would still change.
 *
 * Its own lean query rather than counting what the screen loaded: the
 * shell renders on every page, and pulling five hundred rows with their
 * joins to label one badge would make every screen wait on it.
 */
export async function openCollectionCountForDriver(driverId: string, ctx: Ctx = {}): Promise<number> {
  const db = dbOf(ctx);
  const { data } = await db
    .from("collections")
    .select("collected, collected_at, received_at, disputed_at, resolved_at, collection_returns(submitted_at)")
    .eq("held_by", driverId)
    .limit(1000);
  const now = new Date();
  type Lean = {
    collected: boolean;
    collected_at: string | null;
    received_at: string | null;
    disputed_at: string | null;
    resolved_at: string | null;
    collection_returns: { submitted_at: string } | null;
  };
  return ((data ?? []) as unknown as Lean[]).filter((r) =>
    isOutstanding(
      collectionState(
        {
          collected: r.collected,
          collectedAt: r.collected_at,
          returnSubmittedAt: r.collection_returns?.submitted_at ?? null,
          receivedAt: r.received_at,
          disputedAt: r.disputed_at,
          resolvedAt: r.resolved_at,
        },
        now,
      ),
    ),
  ).length;
}
