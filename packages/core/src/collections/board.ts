import type { ServiceClient } from "@getmed/db/service";
import { createServiceClient } from "@getmed/db/service";
import type { CollectionKind } from "@getmed/db/types";
import { owesCash } from "../orders/collection";
import { autoAcceptsAt, collectionState, daysToAnswer, type CollectionState } from "./state";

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
export type BoardStatus =
  /** The pharmacy asked. Nobody has been to the door yet. */
  | "requested"
  /** Delivered, but the driver never answered the question. */
  | "no_answer"
  /** The driver went and could not collect it. The reason is the whole story. */
  | "not_collected"
  | "with_driver"
  | "waiting"
  | "disputed"
  | "settled";

/**
 * What a card says, from whether anyone has answered and what they said.
 *
 * Split out and pure because the difference between "nobody has been yet"
 * and "somebody went and never answered" is the whole value of the board
 * to a dispatcher, and it is decided by two nullable fields that are easy
 * to get the wrong way round.
 */
export function boardStatus(
  outcome: CollectionState | null,
  deliveredAt: string | null,
): BoardStatus {
  if (!outcome) return deliveredAt ? "no_answer" : "requested";
  if (outcome === "not_collected") return "not_collected";
  if (outcome === "accepted" || outcome === "resolved") return "settled";
  return outcome;
}

/**
 * When a collection stopped being anyone's problem.
 *
 * Three different things end one, and only two of them leave a timestamp.
 * A pharmacy confirming writes received_at; an admin settling a query
 * writes resolved_at; and an item nobody objected to for three days is
 * accepted by the clock alone, which writes nothing at all — so its date
 * has to be worked out the same way the status is.
 *
 * Null while the thing is still open, which is what the Open tab keys on.
 */
export function settledAt(
  r: { resolvedAt: string | null; receivedAt: string | null; returnSubmittedAt: string | null },
  now: Date = new Date(),
): string | null {
  if (r.resolvedAt) return r.resolvedAt;
  if (r.receivedAt) return r.receivedAt;
  if (r.returnSubmittedAt) {
    const auto = autoAcceptsAt(r.returnSubmittedAt);
    if (now.getTime() >= auto.getTime()) return auto.toISOString();
  }
  return null;
}

export type HandoverStep = { from: string | null; to: string | null; at: string };

export type BoardItem = {
  /** One order can owe cash and a prescription; each is its own card. */
  id: string;
  orderId: string;
  reference: string;
  kind: CollectionKind;
  amount: number | null;
  status: BoardStatus;
  pharmacyId: string;
  pharmacyName: string;
  patientName: string;
  address: string;
  /** When the pharmacy asked, which is the order being raised. */
  requestedAt: string;
  deliveredAt: string | null;
  /** Who is carrying it now, or who is due to. */
  driverId: string | null;
  driverName: string | null;
  /** Who took it at the door, when that is somebody else. Never moves. */
  collectedById: string | null;
  collectedByName: string | null;
  /** What the driver typed at the door: the reason it was not collected,
   *  or whatever they noted about handing it over. */
  note: string | null;
  disputeNote: string | null;
  /** Days the pharmacy has left to answer. Only meaningful while waiting. */
  daysLeft: number;
  /** When it stopped being open. Null while it still is. */
  settledAt: string | null;
  handovers: HandoverStep[];
};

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
  assigned_driver_id: string | null;
  pharmacies: { name: string } | null;
  drivers: { name: string } | null;
};

const address = (o: OrderRowish) =>
  [o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", ");

/** Orders that never reached a door owe nothing back. */
const DEAD = new Set(["cancelled", "rejected", "timed_out"]);

export async function collectionBoard(ctx: Ctx = {}): Promise<BoardItem[]> {
  const db = dbOf(ctx);

  // What was asked for. A zero is not a collection — the same rule owesCash
  // has always applied — so an order where a pharmacy typed 0 makes no card.
  const { data: orders, error } = await db
    .from("orders")
    .select(
      "id, pharmacy_id, patient_name, delivery_address_line, delivery_city, delivery_postal_code," +
        " cash_to_collect, collect_prescription, status, created_at, delivered_at, assigned_driver_id," +
        " pharmacies(name), drivers!orders_assigned_driver_id_fkey(name)",
    )
    .or("cash_to_collect.gt.0,collect_prescription.is.true")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;

  const live = ((orders ?? []) as unknown as OrderRowish[]).filter((o) => !DEAD.has(o.status));
  if (live.length === 0) return [];

  // The outcome, where a driver has answered. Every row, not only the
  // collected ones: "went and could not get it" is a result dispatch needs.
  const { data: rows } = await db
    .from("collections")
    .select(
      "id, order_id, kind, amount, collected, note, collected_at, driver_id, held_by," +
        " received_at, disputed_at, resolved_at, dispute_note," +
        " taker:drivers!collections_driver_id_fkey(name), holder:drivers!collections_held_by_fkey(name)," +
        " collection_returns(submitted_at)",
    )
    .in("order_id", live.map((o) => o.id))
    .limit(2000);

  type Joined = {
    id: string; order_id: string; kind: CollectionKind; amount: number | null; collected: boolean;
    note: string | null; collected_at: string; driver_id: string; held_by: string;
    received_at: string | null; disputed_at: string | null; resolved_at: string | null;
    dispute_note: string | null;
    taker: { name: string } | null; holder: { name: string } | null;
    collection_returns: { submitted_at: string } | null;
  };
  const outcome = new Map<string, Joined>();
  for (const r of (rows ?? []) as unknown as Joined[]) outcome.set(`${r.order_id}:${r.kind}`, r);

  const handovers = await handoverHistory(db, [...outcome.values()].map((r) => r.id));

  const items: BoardItem[] = [];
  for (const o of live) {
    for (const kind of ["cash", "prescription"] as const) {
      const wanted = kind === "cash" ? owesCash({ cash: o.cash_to_collect }) : o.collect_prescription;
      if (!wanted) continue;
      const r = outcome.get(`${o.id}:${kind}`);
      const base = {
        id: r?.id ?? `${o.id}:${kind}`,
        orderId: o.id,
        reference: o.id.slice(0, 8),
        kind,
        amount: kind === "cash" ? o.cash_to_collect : null,
        pharmacyId: o.pharmacy_id,
        pharmacyName: o.pharmacies?.name ?? "—",
        patientName: o.patient_name,
        address: address(o),
        requestedAt: o.created_at,
        deliveredAt: o.delivered_at,
        disputeNote: r?.dispute_note ?? null,
        settledAt: r
          ? settledAt({
              resolvedAt: r.resolved_at,
              receivedAt: r.received_at,
              returnSubmittedAt: r.collection_returns?.submitted_at ?? null,
            })
          : null,
        handovers: r ? (handovers.get(r.id) ?? []) : [],
      };

      if (!r) {
        // Nobody has answered. Either the round has not got there yet, or it
        // did and the question went unanswered — which is worth saying out
        // loud rather than leaving the card looking merely pending.
        items.push({
          ...base,
          status: boardStatus(null, o.delivered_at),
          driverId: o.assigned_driver_id,
          driverName: o.drivers?.name ?? null,
          collectedById: null,
          collectedByName: null,
          note: null,
          daysLeft: 0,
        });
        continue;
      }

      const state = collectionState({
        collected: r.collected,
        returnSubmittedAt: r.collection_returns?.submitted_at ?? null,
        receivedAt: r.received_at,
        disputedAt: r.disputed_at,
        resolvedAt: r.resolved_at,
      });
      const status = boardStatus(state, o.delivered_at);

      items.push({
        ...base,
        // The amount the driver was handed is frozen on the row; the order's
        // own figure can be repriced afterwards and must not rewrite history.
        amount: kind === "cash" ? (r.amount ?? o.cash_to_collect) : null,
        status,
        driverId: r.held_by,
        driverName: r.holder?.name ?? null,
        collectedById: r.driver_id,
        collectedByName: r.taker?.name ?? null,
        note: r.note,
        daysLeft: r.collection_returns?.submitted_at ? daysToAnswer(r.collection_returns.submitted_at) : 0,
      });
    }
  }
  return items;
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
