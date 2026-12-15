"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireDriver } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { pickUpPharmacyOrders, startDeliveries } from "@getmed/core/orders";
import {
  addRouteWaypoint, completeWaypoint, confirmRouteEnd, excludeRouteStop, loadDriverRoute,
  optimizeDriverRoute, reorderRoute, restoreRouteStop, setRouteEndpoints,
} from "@getmed/core/routing";

type R<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof AppError ? e.message : "Something went wrong",
});

/** Collects everything waiting at one pharmacy, and reports the bag numbers. */
export async function pickUpAll(pharmacyId: string): Promise<R<{ picked: { orderId: string; bagNumber: number }[] }>> {
  try {
    const { driver, db } = await requireDriver();
    const picked = await pickUpPharmacyOrders(pharmacyId, driver.id, { db });
    revalidatePath("/");
    revalidatePath("/route");
    return { ok: true, picked };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Sets off with one or more parcels. This is where the patient hears from us,
 * so it is a deliberate tap and not a side effect of collecting.
 */
export async function startDeliveriesAction(
  orderIds: string[],
): Promise<R<{ started: number; failed: { orderId: string; error: string }[] }>> {
  try {
    const { driver, db } = await requireDriver();
    const ids = [...new Set(orderIds)].slice(0, 100);
    if (!ids.length) return { ok: false, error: "Choose at least one delivery to start" };
    const r = await startDeliveries(ids, driver.id, { db });
    revalidatePath("/");
    revalidatePath("/route");
    return { ok: true, started: r.started.length, failed: r.failed };
  } catch (e) {
    return fail(e);
  }
}

const optimizeSchema = z.object({
  startAt: z.object({ lat: z.number(), lng: z.number(), label: z.string().optional() }).nullable().optional(),
  serviceS: z.number().int().min(0).max(1800).optional(),
});

export async function optimize(input: unknown = {}): Promise<R> {
  try {
    const d = optimizeSchema.parse(input ?? {});
    const { driver, db } = await requireDriver();
    await optimizeDriverRoute(db, driver.id, {
      startAt: d.startAt ?? undefined,
      // Driving time alone is not delivery time, and across a full round
      // the difference is hours rather than minutes.
      serviceS: d.serviceS ?? SERVICE_S,
    });
    revalidatePath("/route");
    revalidatePath("/map");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const waypointSchema = z.object({
  label: z.string().trim().min(2, "Give the stop a name").max(120),
  addressLine: z.string().trim().max(240).optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
});

export async function addWaypoint(input: unknown): Promise<R> {
  try {
    const d = waypointSchema.parse(input);
    const { driver, db } = await requireDriver();
    const { route } = await loadDriverRoute(db, driver.id);
    await addRouteWaypoint(db, route.id, d);
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Takes a stop out of today's round. Still the driver's either way — the
 * route screen keeps showing it, because a delivery that is neither routed
 * nor handed over is the one that gets forgotten.
 */
export async function excludeStop(stopId: string, reason: "deferred" | "handover"): Promise<R> {
  try {
    const { driver, db } = await requireDriver();
    await assertOwnStop(db, driver.id, stopId);
    await excludeRouteStop(db, stopId, reason);
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function restoreStop(stopId: string): Promise<R> {
  try {
    const { driver, db } = await requireDriver();
    await assertOwnStop(db, driver.id, stopId);
    await restoreRouteStop(db, stopId);
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function markWaypointDone(stopId: string): Promise<R> {
  try {
    const { driver, db } = await requireDriver();
    await assertOwnStop(db, driver.id, stopId);
    await completeWaypoint(db, stopId);
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const endSchema = z.object({
  which: z.enum(["start", "end"]),
  label: z.string().trim().max(240).nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
});

/**
 * Moves one end of today's round.
 *
 * A null label means "use my home", which writes the home address onto the
 * route rather than clearing it. Clearing it would leave the solver with no
 * start at all while the screen still showed the home address — the round
 * would quietly be measured from its own first pickup.
 */
export async function setEndpoint(input: unknown): Promise<R> {
  try {
    const d = endSchema.parse(input);
    const { driver, db } = await requireDriver();
    const { route } = await loadDriverRoute(db, driver.id);
    const point =
      d.label == null
        ? { label: driver.home_address_line, lat: driver.home_lat, lng: driver.home_lng }
        : { label: d.label, lat: d.lat, lng: d.lng };
    await setRouteEndpoints(db, route.id, { [d.which]: point });
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const homeSchema = z.object({
  label: z.string().trim().min(3, "Pick your address from the list").max(240),
  lat: z.number(),
  lng: z.number(),
});

/**
 * The address a driver starts and finishes from.
 *
 * Saved on the driver, and pushed onto today's round as well when that end
 * is still sitting on the old home address — otherwise setting it this
 * morning would not take effect until tomorrow's route row is created.
 */
export async function setHomeAddress(input: unknown): Promise<R> {
  try {
    const d = homeSchema.parse(input);
    const { driver, db } = await requireDriver();
    const previous = driver.home_address_line;

    const { error } = await db
      .from("drivers")
      .update({ home_address_line: d.label, home_lat: d.lat, home_lng: d.lng })
      .eq("id", driver.id);
    if (error) throw error;

    const { route } = await loadDriverRoute(db, driver.id);
    const patch: Parameters<typeof setRouteEndpoints>[2] = {};
    if (route.start_label == null || route.start_label === previous) {
      patch.start = { label: d.label, lat: d.lat, lng: d.lng };
    }
    if (route.end_label == null || route.end_label === previous) {
      patch.end = { label: d.label, lat: d.lat, lng: d.lng };
    }
    if (patch.start || patch.end) await setRouteEndpoints(db, route.id, patch);

    revalidatePath("/settings");
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/**
 * The route id is in the page, so the stop id arrives from a browser. One
 * driver's stop id must never move another driver's round.
 */
async function assertOwnStop(db: Awaited<ReturnType<typeof requireDriver>>["db"], driverId: string, stopId: string) {
  const { data } = await db
    .from("driver_route_stops")
    .select("id, route_id, driver_routes!inner(driver_id)")
    .eq("id", stopId)
    .maybeSingle();
  const owner = (data as { driver_routes?: { driver_id?: string } } | null)?.driver_routes?.driver_id;
  if (!data || owner !== driverId) throw new AppError("That stop is not on your round", 403);
}

/** Four minutes a stop, the same figure the solver plans with. */
const SERVICE_S = 240;

const reorderSchema = z.object({
  stopIds: z.array(z.string().uuid()).min(1).max(200),
});

/**
 * Saves the order the driver dragged the stops into.
 *
 * Only the distance and time are recomputed. Re-sorting afterwards would
 * undo the move they just made, which is the opposite of letting them make
 * it.
 */
export async function reorderStops(input: unknown): Promise<R> {
  try {
    const d = reorderSchema.parse(input);
    const { driver, db } = await requireDriver();
    await reorderRoute(db, driver.id, d.stopIds, { serviceS: SERVICE_S });
    revalidatePath("/route");
    revalidatePath("/map");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const confirmEndSchema = z.object({
  label: z.string().trim().max(240).nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
});

/**
 * Answers "where do you finish today?", once a day.
 *
 * A null label means nowhere fixed: the round is then ordered without a
 * return leg, which is the right plan for a driver who stops wherever the
 * last delivery leaves them.
 */
export async function confirmEndPoint(input: unknown): Promise<R> {
  try {
    const d = confirmEndSchema.parse(input);
    const { driver, db } = await requireDriver();
    await confirmRouteEnd(db, driver.id, d);
    revalidatePath("/route");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
