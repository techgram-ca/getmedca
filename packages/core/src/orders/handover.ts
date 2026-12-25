import { createServiceClient, type ServiceClient } from "@getmed/db/service";
import type { HandoverRow, OrderRow } from "@getmed/db/types";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import { businessDay, formatCurrency, shortId, startOfBusinessDay } from "../format";
import { pushToAdmins, pushToDriver, pushToManagers } from "../notifications/push";
import { logOrderEvent } from "./events";
import { IN_CAR_STATUSES } from "./state-machine";

/**
 * Parcels moving from one driver's car to another's, with the other
 * driver's agreement.
 *
 * The order's own status never moves while this is happening, and nor does
 * `assigned_driver_id`. A handover does not carry the parcel one inch
 * closer to the patient, which is the only question `order_status` answers,
 * and until the second driver actually has the bags in their hands the
 * first driver is the one who owes them to somebody. That is also what the
 * screens say, in those words.
 *
 * It is a batch on purpose: a driver hands over the four bags in their
 * boot, and the other takes all four or none. Half a handover is two people
 * each believing the other has a parcel.
 */

type Ctx = { db?: ServiceClient };

function dbOf(ctx: Ctx): ServiceClient {
  return ctx.db ?? createServiceClient();
}

export type HandoverParcel = {
  orderId: string;
  reference: string;
  bagNumber: number | null;
  patientName: string;
  city: string | null;
  address: string;
  pharmacyName: string | null;
  handling: {
    requiresRefrigeration: boolean;
    hasNarcotics: boolean;
    cashToCollect: string | null;
    collectPrescription: boolean;
  };
};

export type HandoverSummary = {
  id: string;
  status: HandoverRow["status"];
  fromDriverId: string;
  fromDriverName: string;
  fromDriverPhone: string | null;
  toDriverId: string;
  toDriverName: string;
  toDriverPhone: string | null;
  reason: string | null;
  createdAt: string;
  respondedAt: string | null;
  parcels: HandoverParcel[];
};

async function driverOf(db: ServiceClient, id: string) {
  const { data } = await db.from("drivers").select("id, name, phone, active, user_id").eq("id", id).maybeSingle();
  return data;
}

/** Everything the cards need, for a set of handovers, in two queries rather than 2N. */
async function hydrate(db: ServiceClient, rows: HandoverRow[]): Promise<HandoverSummary[]> {
  if (rows.length === 0) return [];

  const { data: items } = await db
    .from("handover_items")
    .select("handover_id, order_id")
    .in("handover_id", rows.map((r) => r.id));
  const orderIds = [...new Set((items ?? []).map((i) => i.order_id))];

  const { data: orders } = await db
    .from("orders_dispatch")
    // One literal, long as it is: supabase-js types the result from the
    // string itself, and a concatenation types it as nothing.
    .select("id, patient_name, delivery_address_line, delivery_city, delivery_postal_code, bag_number, pharmacy_name, requires_refrigeration, has_narcotics, cash_to_collect, collect_prescription")
    .in("id", orderIds.length ? orderIds : ["00000000-0000-0000-0000-000000000000"]);
  const byOrder = new Map((orders ?? []).map((o) => [o.id, o]));

  const driverIds = [...new Set(rows.flatMap((r) => [r.from_driver_id, r.to_driver_id]))];
  const { data: drivers } = await db.from("drivers").select("id, name, phone").in("id", driverIds);
  const byDriver = new Map((drivers ?? []).map((d) => [d.id, d]));

  return rows.map((r) => {
    const from = byDriver.get(r.from_driver_id);
    const to = byDriver.get(r.to_driver_id);
    const parcels: HandoverParcel[] = (items ?? [])
      .filter((i) => i.handover_id === r.id)
      .map((i) => {
        const o = byOrder.get(i.order_id);
        return {
          orderId: i.order_id,
          reference: shortId(i.order_id),
          bagNumber: o?.bag_number ?? null,
          patientName: o?.patient_name ?? "Parcel",
          city: o?.delivery_city ?? null,
          address: [o?.delivery_address_line, o?.delivery_city, o?.delivery_postal_code].filter(Boolean).join(", "),
          pharmacyName: o?.pharmacy_name ?? null,
          handling: {
            requiresRefrigeration: !!o?.requires_refrigeration,
            hasNarcotics: !!o?.has_narcotics,
            cashToCollect: o?.cash_to_collect != null ? formatCurrency(Number(o.cash_to_collect)) : null,
            collectPrescription: !!o?.collect_prescription,
          },
        };
      })
      .sort((a, b) => (a.bagNumber ?? 1e9) - (b.bagNumber ?? 1e9));
    return {
      id: r.id,
      status: r.status,
      fromDriverId: r.from_driver_id,
      fromDriverName: from?.name ?? "A driver",
      fromDriverPhone: from?.phone ?? null,
      toDriverId: r.to_driver_id,
      toDriverName: to?.name ?? "A driver",
      toDriverPhone: to?.phone ?? null,
      reason: r.reason,
      createdAt: r.created_at,
      respondedAt: r.responded_at,
      parcels,
    };
  });
}

export async function loadHandover(db: ServiceClient, handoverId: string): Promise<HandoverRow> {
  const { data, error } = await db.from("handovers").select("*").eq("id", handoverId).maybeSingle();
  if (error) throw error;
  if (!data) throw new NotFoundError("Handover not found");
  return data;
}

/**
 * What a driver's own screen shows.
 *
 * Three lists, because they are three different things to a driver standing
 * at a kerb: what somebody is offering them, what they have offered and are
 * still carrying, and what came back today — accepted or refused — which is
 * news they have to act on and not a row to hide.
 */
export async function handoversForDriver(
  driverId: string,
  ctx: Ctx = {},
): Promise<{ incoming: HandoverSummary[]; outgoing: HandoverSummary[]; settledToday: HandoverSummary[] }> {
  const db = dbOf(ctx);
  // Today in Toronto, not in UTC: a refusal at 8pm belongs to the shift
  // that is still driving, not to tomorrow's.
  const since = startOfBusinessDay(businessDay(new Date())).toISOString();
  const [{ data: pending }, { data: settled }] = await Promise.all([
    db
      .from("handovers")
      .select("*")
      .eq("status", "pending")
      .or(`from_driver_id.eq.${driverId},to_driver_id.eq.${driverId}`)
      .order("created_at", { ascending: false }),
    // Only the sending driver's own outcomes, and only today's: a refusal
    // is theirs to deal with, and tomorrow it is history.
    db
      .from("handovers")
      .select("*")
      .eq("from_driver_id", driverId)
      .neq("status", "pending")
      .gte("responded_at", since)
      .order("responded_at", { ascending: false }),
  ]);

  const all = await hydrate(db, [...(pending ?? []), ...(settled ?? [])]);
  return {
    incoming: all.filter((h) => h.status === "pending" && h.toDriverId === driverId),
    outgoing: all.filter((h) => h.status === "pending" && h.fromDriverId === driverId),
    settledToday: all.filter((h) => h.status !== "pending"),
  };
}

/** Whatever is still pending on a given set of orders, for the screens that have to grey them out. */
export async function pendingHandoverIdsByOrder(
  db: ServiceClient,
  orderIds: string[],
): Promise<Map<string, string>> {
  if (orderIds.length === 0) return new Map();
  const { data } = await db
    .from("handover_items")
    .select("order_id, handover_id, handovers!inner(status)")
    .in("order_id", orderIds)
    .eq("handovers.status", "pending");
  const out = new Map<string, string>();
  for (const row of (data ?? []) as unknown as { order_id: string; handover_id: string }[]) {
    out.set(row.order_id, row.handover_id);
  }
  return out;
}

/** The pending handover on one order, hydrated, for the manager's order page. */
export async function pendingHandoverForOrder(orderId: string, ctx: Ctx = {}): Promise<HandoverSummary | null> {
  const db = dbOf(ctx);
  const { data } = await db.from("handover_items").select("handover_id").eq("order_id", orderId);
  const ids = (data ?? []).map((r) => r.handover_id);
  if (ids.length === 0) return null;
  const { data: rows } = await db.from("handovers").select("*").in("id", ids).eq("status", "pending");
  const [summary] = await hydrate(db, rows ?? []);
  return summary ?? null;
}

async function ordersOf(db: ServiceClient, orderIds: string[]): Promise<OrderRow[]> {
  const { data, error } = await db.from("orders").select("*").in("id", orderIds);
  if (error) throw error;
  return data ?? [];
}

// ---------------------------------------------------------------------
// Raising one
// ---------------------------------------------------------------------

export async function requestHandover(
  fromDriverId: string,
  toDriverId: string,
  orderIds: string[],
  ctx: Ctx = {},
): Promise<HandoverSummary> {
  const db = dbOf(ctx);
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) throw new AppError("Choose at least one delivery to hand over");
  if (fromDriverId === toDriverId) throw new AppError("Choose a different driver");

  const [from, to] = await Promise.all([driverOf(db, fromDriverId), driverOf(db, toDriverId)]);
  if (!to || !to.active) throw new NotFoundError("Driver not found or inactive");

  const orders = await ordersOf(db, ids);
  if (orders.length !== ids.length) throw new NotFoundError("One of those deliveries no longer exists");
  for (const o of orders) {
    if (o.assigned_driver_id !== fromDriverId) throw new ForbiddenError("One of those deliveries is not yours");
    // Collected but not set off with. Once a patient has been told it is on
    // its way, swapping drivers silently is dispatch's call, not a driver's.
    if (o.status !== "picked_up") {
      throw new AppError("Only deliveries in your car, not yet started, can be handed over", 409);
    }
  }

  const { data: handover, error } = await db
    .from("handovers")
    .insert({ from_driver_id: fromDriverId, to_driver_id: toDriverId })
    .select("*")
    .single();
  if (error) throw error;

  const { error: itemError } = await db
    .from("handover_items")
    .insert(ids.map((orderId) => ({ handover_id: handover.id, order_id: orderId })));
  if (itemError) {
    // The trigger refuses a parcel already offered elsewhere. Nothing may be
    // left half-raised, so the request goes with it.
    await db.from("handovers").delete().eq("id", handover.id);
    throw new AppError(
      itemError.message.includes("already offered")
        ? "One of those deliveries is already offered to another driver"
        : "That handover could not be raised",
      409,
    );
  }

  await Promise.all(
    orders.map((o) =>
      logOrderEvent(db, o, {
        action: "handover_requested",
        actorRole: "driver",
        actorId: fromDriverId,
        actorName: from?.name ?? null,
        subjectName: to.name,
      }),
    ),
  );

  const what = `${ids.length} ${ids.length === 1 ? "delivery" : "deliveries"}`;
  await Promise.all([
    pushToDriver(db, toDriverId, {
      title: `${from?.name ?? "A driver"} wants to hand you ${what}`,
      body: "Open the app to accept them all, or refuse with a reason.",
      url: "/",
      tag: `handover-${handover.id}`,
    }, { event: "handover.requested", audience: "driver", orderId: ids[0] }),
    dispatchNote(db, {
      title: "Handover raised",
      body: `${from?.name ?? "A driver"} → ${to.name} · ${what}`,
      handoverId: handover.id,
      orderId: ids[0]!,
      event: "handover.requested",
    }),
  ]);

  const [summary] = await hydrate(db, [handover]);
  return summary!;
}

// ---------------------------------------------------------------------
// Answering one
// ---------------------------------------------------------------------

/**
 * The receiving driver takes the lot.
 *
 * This is the only moment anything moves: each order's `assigned_driver_id`
 * becomes the new driver, its status stays exactly where it was, and the
 * guard on the update is the pair that matters — still the first driver's,
 * still in a car — so a delivery that dispatch moved while the request sat
 * unanswered cannot be taken twice.
 */
export async function acceptHandover(
  handoverId: string,
  actor: { role: "driver" | "manager" | "admin"; id: string; name?: string | null },
  ctx: Ctx = {},
): Promise<{ moved: number; summary: HandoverSummary }> {
  const db = dbOf(ctx);
  const handover = await loadHandover(db, handoverId);
  if (actor.role === "driver" && handover.to_driver_id !== actor.id) {
    throw new ForbiddenError("That handover was not offered to you");
  }
  const settled = await settle(db, handover, "accepted", { actor });

  const { data: items } = await db.from("handover_items").select("order_id").eq("handover_id", handoverId);
  const ids = (items ?? []).map((i) => i.order_id);
  const [to, actorName] = await Promise.all([
    driverOf(db, handover.to_driver_id),
    actor.name !== undefined ? Promise.resolve(actor.name) : Promise.resolve(null),
  ]);

  const orders = await ordersOf(db, ids);
  let moved = 0;
  for (const o of orders) {
    const { data } = await db
      .from("orders")
      .update({
        assigned_driver_id: handover.to_driver_id,
        reassigned_at: new Date().toISOString(),
        reassigned_by: handover.from_driver_id,
      })
      .eq("id", o.id)
      .eq("assigned_driver_id", handover.from_driver_id)
      .in("status", [...IN_CAR_STATUSES])
      .select("id")
      .maybeSingle();
    if (!data) continue;
    moved += 1;
    await Promise.all([
      logOrderEvent(db, o, {
        action: "handover_accepted",
        actorRole: actor.role,
        actorId: actor.id,
        actorName: actor.role === "driver" ? (to?.name ?? null) : (actorName ?? undefined),
        subjectName: to?.name ?? null,
        note: actor.role === "driver" ? null : "Pushed through by dispatch",
      }),
      db.from("driver_route_stops").delete().eq("order_id", o.id),
    ]);
  }

  const [summary] = await hydrate(db, [settled]);
  const what = `${moved} ${moved === 1 ? "delivery" : "deliveries"}`;
  await Promise.all([
    pushToDriver(db, handover.from_driver_id, {
      title: `${to?.name ?? "The other driver"} accepted the handover`,
      body: `${what} are theirs now. Hand the bags over.`,
      url: "/",
      tag: `handover-${handoverId}`,
    }, { event: "handover.accepted", audience: "driver", orderId: ids[0] }),
    dispatchNote(db, {
      title: "Handover accepted",
      body: `${summary!.fromDriverName} → ${summary!.toDriverName} · ${what}`,
      handoverId,
      orderId: ids[0]!,
      event: "handover.accepted",
    }),
  ]);
  return { moved, summary: summary! };
}

/**
 * The receiving driver refuses, with a reason.
 *
 * Nothing on the orders changes, because nothing ever changed: they are
 * still the first driver's, still in their car. What this does is make sure
 * the first driver finds out — their phone, and a card on their own screen
 * that stays there for the rest of the day.
 */
export async function rejectHandover(
  handoverId: string,
  driverId: string,
  reason: string,
  ctx: Ctx = {},
): Promise<HandoverSummary> {
  const db = dbOf(ctx);
  const handover = await loadHandover(db, handoverId);
  if (handover.to_driver_id !== driverId) throw new ForbiddenError("That handover was not offered to you");
  const trimmed = reason.trim();
  if (!trimmed) throw new AppError("Say why you cannot take these");

  const settled = await settle(db, handover, "rejected", {
    actor: { role: "driver", id: driverId },
    reason: trimmed.slice(0, 300),
  });

  const { data: items } = await db.from("handover_items").select("order_id").eq("handover_id", handoverId);
  const ids = (items ?? []).map((i) => i.order_id);
  const to = await driverOf(db, handover.to_driver_id);
  const orders = await ordersOf(db, ids);
  await Promise.all(
    orders.map((o) =>
      logOrderEvent(db, o, {
        action: "handover_rejected",
        actorRole: "driver",
        actorId: driverId,
        actorName: to?.name ?? null,
        note: trimmed.slice(0, 300),
      }),
    ),
  );

  const [summary] = await hydrate(db, [settled]);
  const what = `${ids.length} ${ids.length === 1 ? "delivery" : "deliveries"}`;
  await Promise.all([
    pushToDriver(db, handover.from_driver_id, {
      title: `${to?.name ?? "The other driver"} cannot take the handover`,
      body: `${what} are still yours. ${trimmed.slice(0, 80)} — call dispatch.`,
      url: "/",
      tag: `handover-${handoverId}`,
    }, { event: "handover.rejected", audience: "driver", orderId: ids[0] }),
    dispatchNote(db, {
      title: "Handover refused",
      body: `${summary!.toDriverName} refused ${what} from ${summary!.fromDriverName} · ${trimmed.slice(0, 80)}`,
      handoverId,
      orderId: ids[0]!,
      event: "handover.rejected",
    }),
  ]);
  return summary!;
}

/** Called off before it was answered — by the driver who raised it, or by dispatch. */
export async function cancelHandover(
  handoverId: string,
  actor: { role: "driver" | "manager" | "admin"; id: string; name?: string | null },
  ctx: Ctx = {},
): Promise<HandoverSummary> {
  const db = dbOf(ctx);
  const handover = await loadHandover(db, handoverId);
  if (actor.role === "driver" && handover.from_driver_id !== actor.id) {
    throw new ForbiddenError("That handover is not yours to cancel");
  }
  const settled = await settle(db, handover, "cancelled", { actor });

  const { data: items } = await db.from("handover_items").select("order_id").eq("handover_id", handoverId);
  const ids = (items ?? []).map((i) => i.order_id);
  const [from, to] = await Promise.all([
    driverOf(db, handover.from_driver_id),
    driverOf(db, handover.to_driver_id),
  ]);
  const orders = await ordersOf(db, ids);
  await Promise.all(
    orders.map((o) =>
      logOrderEvent(db, o, {
        action: "handover_cancelled",
        actorRole: actor.role,
        actorId: actor.id,
        actorName: actor.role === "driver" ? (from?.name ?? null) : (actor.name ?? undefined),
        subjectName: to?.name ?? null,
      }),
    ),
  );

  const [summary] = await hydrate(db, [settled]);
  const what = `${ids.length} ${ids.length === 1 ? "delivery" : "deliveries"}`;
  await Promise.all([
    pushToDriver(db, handover.to_driver_id, {
      title: "Handover withdrawn",
      body: `${from?.name ?? "The other driver"} is keeping ${what}.`,
      url: "/",
      tag: `handover-${handoverId}`,
    }, { event: "handover.cancelled", audience: "driver", orderId: ids[0] }),
    actor.role === "driver"
      ? dispatchNote(db, {
          title: "Handover withdrawn",
          body: `${summary!.fromDriverName} withdrew ${what} offered to ${summary!.toDriverName}`,
          handoverId,
          orderId: ids[0]!,
          event: "handover.cancelled",
        })
      : Promise.resolve(),
  ]);
  return summary!;
}

/**
 * Close the request exactly once.
 *
 * Guarded on `status = 'pending'`, so a driver accepting at the same moment
 * as a dispatcher cancelling cannot both win — the loser is told plainly
 * rather than quietly doing nothing.
 */
async function settle(
  db: ServiceClient,
  handover: HandoverRow,
  status: "accepted" | "rejected" | "cancelled",
  opts: { actor: { role: "driver" | "manager" | "admin"; id: string }; reason?: string },
): Promise<HandoverRow> {
  const { data, error } = await db
    .from("handovers")
    .update({
      status,
      reason: opts.reason ?? null,
      responded_at: new Date().toISOString(),
      resolved_by: opts.actor.id,
      resolved_role: opts.actor.role,
    })
    .eq("id", handover.id)
    .eq("status", "pending")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError("That handover has already been answered", 409);
  return data;
}

/** One line to everyone watching the round, because a handover is dispatch's business. */
async function dispatchNote(
  db: ServiceClient,
  n: { title: string; body: string; handoverId: string; orderId: string; event: string },
): Promise<void> {
  const payload = { title: n.title, body: n.body, url: `/orders/${n.orderId}`, tag: `handover-${n.handoverId}` };
  await Promise.all([
    pushToManagers(db, payload, { context: { event: n.event, audience: "managers", orderId: n.orderId } }),
    pushToAdmins(db, payload, { event: n.event, audience: "admins", orderId: n.orderId }),
  ]);
}

/**
 * Takes a parcel out of any handover still waiting on an answer.
 *
 * Dispatch moving a parcel themselves settles the question the handover was
 * asking, so the request has no business staying open. Left open it was
 * worse than useless: the parcel itself was safe, because accepting is
 * guarded on the offering driver still holding it, but every message around
 * it lied. The driver it was offered to could press Accept and be told
 * nothing had moved, the driver who offered it was told their handover had
 * gone through, and dispatch went on seeing a live request for a parcel
 * they had already given to somebody else.
 *
 * An offer of several parcels only loses the one that moved. The rest are
 * still a real offer and can still be answered; the request itself is
 * cancelled only once nothing is left of it.
 *
 * Best effort, like dropping a route stop. The parcel has already moved by
 * the time this runs, and failing the reassignment over a notification
 * would leave dispatch unsure whether the move happened at all.
 */
export async function dropFromPendingHandovers(
  db: ServiceClient,
  orderId: string,
  actor: { role: "manager" | "admin"; id: string; name?: string | null },
  /** Where the parcel went, for the people who were waiting on it. */
  newDriverName: string | null,
): Promise<void> {
  let ids: string[] = [];
  try {
    const { data: rows } = await db
      .from("handover_items")
      .select("handover_id, handovers!inner(status)")
      .eq("order_id", orderId)
      .eq("handovers.status", "pending");
    ids = [...new Set((rows ?? []).map((r) => r.handover_id))];
  } catch (err) {
    console.error("[orders] pending handovers not read", err instanceof Error ? err.message : err);
    return;
  }

  // One of them failing must not leave the next one open.
  for (const handoverId of ids) {
    try {
      const handover = await loadHandover(db, handoverId);
      await db.from("handover_items").delete().eq("handover_id", handoverId).eq("order_id", orderId);

      const { data: left } = await db.from("handover_items").select("order_id").eq("handover_id", handoverId);
      const remaining = (left ?? []).length;
      const [order] = await ordersOf(db, [orderId]);
      const [from, to] = await Promise.all([
        driverOf(db, handover.from_driver_id),
        driverOf(db, handover.to_driver_id),
      ]);
      const went = newDriverName ?? "another driver";

      if (order) {
        await logOrderEvent(db, order, {
          action: "handover_cancelled",
          actorRole: actor.role,
          actorId: actor.id,
          actorName: actor.name ?? undefined,
          subjectName: to?.name ?? null,
          note: newDriverName ? `Dispatch moved this to ${went}` : "Dispatch took this back",
        });
      }

      // Settled only when there is nothing left to answer. settle is guarded
      // on pending, so a driver answering this very moment wins the race and
      // the throw lands in the catch below.
      if (remaining === 0) await settle(db, handover, "cancelled", { actor });

      const what =
        remaining === 0
          ? `Dispatch moved it to ${went}. Nothing is left of that handover.`
          : `Dispatch moved one to ${went}. ${remaining} ${remaining === 1 ? "is" : "are"} still waiting on an answer.`;
      const title = remaining === 0 ? "Handover cancelled by dispatch" : "Handover changed by dispatch";
      await Promise.all([
        pushToDriver(db, handover.to_driver_id, {
          title,
          body: `${from?.name ?? "The other driver"} offered you this. ${what}`,
          url: "/",
          tag: `handover-${handoverId}`,
        }, { event: "handover.cancelled", audience: "driver", orderId }),
        pushToDriver(db, handover.from_driver_id, {
          title,
          body: `You offered this to ${to?.name ?? "another driver"}. ${what}`,
          url: "/",
          tag: `handover-${handoverId}`,
        }, { event: "handover.cancelled", audience: "driver", orderId }),
      ]);
    } catch (err) {
      console.error("[orders] pending handover not cleared", err instanceof Error ? err.message : err);
    }
  }
}
