import type { ServiceClient } from "@getmed/db/service";
import { createServiceClient } from "@getmed/db/service";
import type { CollectionKind } from "@getmed/db/types";
import { owesCash } from "../orders/collection";
export * from "./card";
import { deriveCard, type BoardItem, type DoorAnswer, type HandoverStep } from "./card";

type Ctx = { db?: ServiceClient };
const dbOf = (ctx: Ctx) => ctx.db ?? createServiceClient();

/**
 * Where a collection has got to, from the pharmacy asking to the counter
 * having it back.
 *
 * Wider than the collections table on purpose. That table only gets a row
 * when a driver answers at the door, so reading it alone answers "what did
 * a driver come away with" — while the question dispatch is actually asked
 * is "the pharmacy wanted a prescription back, where is it", and that one
 * starts before anyone has delivered anything. So the order is the source
 * of what was asked, and the collections row, when there is one, is the
 * outcome.
 */
type OrderRowish = {
  id: string;
  pharmacy_id: string;
  patient_name: string;
  delivery_address_line: string;
  delivery_city: string | null;
  delivery_postal_code: string | null;
  cash_to_collect: number | null;
  collect_prescription: boolean;
  status: string;
  created_at: string;
  delivered_at: string | null;
  failed_at: string | null;
  assigned_driver_id: string | null;
  pharmacies: { name: string } | null;
  drivers: { name: string } | null;
  proof_of_delivery: {
    collected_cash: boolean | null;
    collected_cash_note: string | null;
    collected_prescription: boolean | null;
    collected_prescription_note: string | null;
  } | null;
};

const address = (o: OrderRowish) =>
  [o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", ");

/** Orders that never reached a door owe nothing back. */
const DEAD = new Set(["cancelled", "rejected", "timed_out"]);

/**
 * The cards, and the instant they were worked out against.
 *
 * The countdowns come back as deadlines rather than as remaining time, so
 * a page has to say what "now" was to turn one into "2d 3h". Reporting it
 * here keeps that instant the one the statuses were decided at, and keeps
 * the clock out of the components, which must not read it while rendering.
 */
export type Board = { items: BoardItem[]; readAt: string };

export async function collectionBoard(ctx: Ctx = {}, pharmacyId: string | null = null): Promise<Board> {
  const db = dbOf(ctx);
  const readAt = new Date();

  // What was asked for. A zero is not a collection — the same rule owesCash
  // has always applied — so an order where a pharmacy typed 0 makes no card.
  let q = db
    .from("orders")
    .select(
      "id, pharmacy_id, patient_name, delivery_address_line, delivery_city, delivery_postal_code," +
        " cash_to_collect, collect_prescription, status, created_at, delivered_at, failed_at, assigned_driver_id," +
        " pharmacies(name), drivers!orders_assigned_driver_id_fkey(name)," +
        // The driver's answers are written here in the same breath as the
        // collections row. Reading both means a card can still say what
        // happened at the door when the row is missing, which is how every
        // delivery from before the write became atomic looks.
        " proof_of_delivery(collected_cash, collected_cash_note, collected_prescription, collected_prescription_note)",
    )
    .or("cash_to_collect.gt.0,collect_prescription.is.true")
    .order("created_at", { ascending: false })
    .limit(1000);
  // Narrowed in the query, not afterwards: filtering a thousand rows from
  // every pharmacy down to one pharmacy's own would drop theirs entirely
  // once the network is busy enough to fill that limit without them.
  if (pharmacyId) q = q.eq("pharmacy_id", pharmacyId);
  const { data: orders, error } = await q;
  if (error) throw error;

  const live = ((orders ?? []) as unknown as OrderRowish[]).filter((o) => !DEAD.has(o.status));
  if (live.length === 0) return { items: [], readAt: readAt.toISOString() };

  // The outcome, where a driver has answered. Every row, not only the
  // collected ones: "went and could not get it" is a result dispatch needs.
  const { data: rows } = await db
    .from("collections")
    .select(
      "id, order_id, kind, amount, collected, note, collected_at, driver_id, held_by," +
        " received_at, disputed_at, resolved_at, dispute_note, resolution," +
        " taker:drivers!collections_driver_id_fkey(name), holder:drivers!collections_held_by_fkey(name)," +
        " collection_returns(submitted_at)",
    )
    .in("order_id", live.map((o) => o.id))
    .limit(2000);

  type Joined = {
    id: string; order_id: string; kind: CollectionKind; amount: number | null; collected: boolean;
    note: string | null; collected_at: string; driver_id: string; held_by: string;
    received_at: string | null; disputed_at: string | null; resolved_at: string | null;
    dispute_note: string | null; resolution: string | null;
    taker: { name: string } | null; holder: { name: string } | null;
    collection_returns: { submitted_at: string } | null;
  };
  const outcome = new Map<string, Joined>();
  for (const r of (rows ?? []) as unknown as Joined[]) outcome.set(`${r.order_id}:${r.kind}`, r);

  const handovers = await handoverHistory(db, [...outcome.values()].map((r) => r.id));

  const items: BoardItem[] = [];
  for (const o of live) {
    const outcomeOf = o.status === "failed" ? "failed" : o.status === "delivered" ? "delivered" : null;
    for (const kind of ["cash", "prescription"] as const) {
      const wanted = kind === "cash" ? owesCash({ cash: o.cash_to_collect }) : o.collect_prescription;
      if (!wanted) continue;
      const r = outcome.get(`${o.id}:${kind}`);

      // What the driver said, from the collections row where there is one
      // and from the proof of delivery where there is not.
      const proof = o.proof_of_delivery;
      const said = kind === "cash" ? proof?.collected_cash : proof?.collected_prescription;
      const saidNote = kind === "cash" ? proof?.collected_cash_note : proof?.collected_prescription_note;
      const answer: DoorAnswer | null = r
        ? {
            collected: r.collected,
            returnSubmittedAt: r.collection_returns?.submitted_at ?? null,
            receivedAt: r.received_at,
            disputedAt: r.disputed_at,
            resolvedAt: r.resolved_at,
          }
        : said == null
          ? null
          : { collected: said, returnSubmittedAt: null, receivedAt: null, disputedAt: null, resolvedAt: null };

      const phase = deriveCard(
        { status: o.status, deliveredAt: o.delivered_at, failedAt: o.failed_at },
        answer,
        readAt,
      );

      items.push({
        id: r?.id ?? `${o.id}:${kind}`,
        orderId: o.id,
        reference: o.id.slice(0, 8),
        kind,
        // The amount the driver was handed is frozen on the row; the order's
        // own figure can be repriced afterwards and must not rewrite history.
        amount: kind === "cash" ? (r?.amount ?? o.cash_to_collect) : null,
        status: phase.status,
        orderStatus: o.status,
        pharmacyId: o.pharmacy_id,
        pharmacyName: o.pharmacies?.name ?? "—",
        patientName: o.patient_name,
        address: address(o),
        requestedAt: o.created_at,
        deliveryAt: o.delivered_at ?? o.failed_at,
        deliveryOutcome: outcomeOf,
        driverId: r?.held_by ?? o.assigned_driver_id,
        driverName: r?.holder?.name ?? o.drivers?.name ?? null,
        collectedById: r?.driver_id ?? null,
        collectedByName: r?.taker?.name ?? null,
        note: r?.note ?? saidNote ?? null,
        disputeNote: r?.dispute_note ?? null,
        resolution: r?.resolution ?? null,
        openUntil: phase.openUntil,
        settledAt: phase.settledAt,
        handovers: r ? (handovers.get(r.id) ?? []) : [],
      });
    }
  }
  return { items, readAt: readAt.toISOString() };
}

/** The same board, narrowed to one pharmacy's own collections. */
export async function collectionBoardForPharmacy(pharmacyId: string, ctx: Ctx = {}): Promise<Board> {
  return collectionBoard(ctx, pharmacyId);
}

/**
 * How many collections are still open, for the badge on the nav.
 *
 * Its own query rather than a count of collectionBoard(), because the nav
 * is on every page and the board pulls names, addresses and handover
 * history that a number does not need. Same rules though — it calls the
 * same deriveCard — so the badge can never disagree with the tab it
 * points at.
 */
export async function openCollectionCount(pharmacyId: string | null = null, ctx: Ctx = {}): Promise<number> {
  const db = dbOf(ctx);
  const readAt = new Date();

  let q = db
    .from("orders")
    .select(
      "id, status, cash_to_collect, collect_prescription, delivered_at, failed_at," +
        " proof_of_delivery(collected_cash, collected_prescription)",
    )
    .or("cash_to_collect.gt.0,collect_prescription.is.true")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (pharmacyId) q = q.eq("pharmacy_id", pharmacyId);
  const { data: orders, error } = await q;
  if (error) throw error;

  type Lean = {
    id: string; status: string; cash_to_collect: number | null; collect_prescription: boolean;
    delivered_at: string | null; failed_at: string | null;
    proof_of_delivery: { collected_cash: boolean | null; collected_prescription: boolean | null } | null;
  };
  const live = ((orders ?? []) as unknown as Lean[]).filter((o) => !DEAD.has(o.status));
  if (live.length === 0) return 0;

  const { data: rows } = await db
    .from("collections")
    .select("order_id, kind, collected, received_at, disputed_at, resolved_at, collection_returns(submitted_at)")
    .in("order_id", live.map((o) => o.id))
    .limit(2000);

  type LeanRow = {
    order_id: string; kind: CollectionKind; collected: boolean;
    received_at: string | null; disputed_at: string | null; resolved_at: string | null;
    collection_returns: { submitted_at: string } | null;
  };
  const outcome = new Map<string, LeanRow>();
  for (const r of (rows ?? []) as unknown as LeanRow[]) outcome.set(`${r.order_id}:${r.kind}`, r);

  let open = 0;
  for (const o of live) {
    for (const kind of ["cash", "prescription"] as const) {
      const wanted = kind === "cash" ? owesCash({ cash: o.cash_to_collect }) : o.collect_prescription;
      if (!wanted) continue;
      const r = outcome.get(`${o.id}:${kind}`);
      const said = kind === "cash"
        ? o.proof_of_delivery?.collected_cash
        : o.proof_of_delivery?.collected_prescription;
      const answer: DoorAnswer | null = r
        ? {
            collected: r.collected,
            returnSubmittedAt: r.collection_returns?.submitted_at ?? null,
            receivedAt: r.received_at,
            disputedAt: r.disputed_at,
            resolvedAt: r.resolved_at,
          }
        : said == null
          ? null
          : { collected: said, returnSubmittedAt: null, receivedAt: null, disputedAt: null, resolvedAt: null };
      const phase = deriveCard(
        { status: o.status, deliveredAt: o.delivered_at, failedAt: o.failed_at },
        answer,
        readAt,
      );
      if (phase.settledAt === null) open += 1;
    }
  }
  return open;
}

/** Who has carried each item, for the cards where that is more than one person. */
async function handoverHistory(db: ServiceClient, ids: string[]): Promise<Map<string, HandoverStep[]>> {
  const out = new Map<string, HandoverStep[]>();
  if (ids.length === 0) return out;
  const { data } = await db
    .from("collection_handover_items")
    .select(
      "collection_id, collection_handovers!inner(status, responded_at, created_at," +
        " from_driver:drivers!collection_handovers_from_driver_id_fkey(name)," +
        " to_driver:drivers!collection_handovers_to_driver_id_fkey(name))",
    )
    .in("collection_id", ids)
    .eq("collection_handovers.status", "accepted")
    .limit(2000);

  type Row = {
    collection_id: string;
    collection_handovers: {
      responded_at: string | null; created_at: string;
      from_driver: { name: string } | null; to_driver: { name: string } | null;
    } | null;
  };
  for (const r of (data ?? []) as unknown as Row[]) {
    const h = r.collection_handovers;
    if (!h) continue;
    const list = out.get(r.collection_id) ?? [];
    list.push({ from: h.from_driver?.name ?? null, to: h.to_driver?.name ?? null, at: h.responded_at ?? h.created_at });
    out.set(r.collection_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.at.localeCompare(b.at));
  return out;
}
