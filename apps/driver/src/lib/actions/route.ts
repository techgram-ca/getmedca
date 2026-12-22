"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireDriver } from "@getmed/core/auth";
import { AppError } from "@getmed/core/errors";
import { pickUpPharmacyOrders, startDeliveries } from "@getmed/core/orders";
import {
  addRouteWaypoint, clearRoute, completeWaypoint, loadDriverRoute,
  optimizeDriverRoute, reorderRoute, setRouteEndpoints,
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
  // Required, and with no fallback: the planner asks the phone for a fix and
  // refuses to go on without one, so there is nothing sensible to default to
  // here either.
  startAt: z.object({ lat: z.number(), lng: z.number(), label: z.string().max(240).optional() }),
  excludeKeys: z.array(z.string().max(80)).max(500).optional(),
  // Three states; see OptimizeInput. `null` is "nowhere in particular",
  // absent is "unchanged".
  endAt: z
    .object({
      label: z.string().trim().max(240).nullable(),
      lat: z.number().nullable(),
      lng: z.number().nullable(),
    })
    .nullable()
    .optional(),
});

/**
 * Plans the round, from where the driver is standing.
 *
 * Everything the planner collected arrives in one call — the fix, and the
 * complete set of stops to hold back — because they are one decision. Sent
 * separately, a driver whose signal dropped between the two would be given a
 * round built from half of what they said.
 */
export async function optimize(input: unknown): Promise<R> {
  try {
    const d = optimizeSchema.parse(input);
    const { driver, db } = await requireDriver();
    // How long a stop takes on top of the drive is not this app's to decide:
    // the planner reads it from the platform settings, so an admin changing
    // it re-plans every round without a deploy.
    await optimizeDriverRoute(db, driver.id, {
      startAt: d.startAt,
      excludeKeys: d.excludeKeys,
      ...(d.endAt === undefined ? {} : { endAt: d.endAt }),
    });
    revalidatePath("/");
    revalidatePath("/route");
    revalidatePath("/map");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Throws the round away. Everything held out of it goes too; see core. */
export async function clearRouteAction(): Promise<R> {
  try {
    const { driver, db } = await requireDriver();
    await clearRoute(db, driver.id);
    revalidatePath("/");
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
  label: z.string().trim().max(240).nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
});

/**
 * Moves where the round finishes.
 *
 * Only the end. The round starts wherever the driver was standing when they
 * planned it, which the planner reads from the phone and nobody types.
 *
 * A null label means "use my home", which writes the home address onto the
 * route rather than clearing it.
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
    await setRouteEndpoints(db, route.id, { end: point });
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
 * Saved on the driver, and carried onto the round where it still shows the
 * address being replaced.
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

    // Pushed onto the round as well when that end is still sitting on the
    // old home address — otherwise setting it this morning would not take
    // effect until the round after next. Only the end: the start is a fix
    // from the phone, taken afresh every time a round is planned.
    const { route } = await loadDriverRoute(db, driver.id);
    if (route.end_label == null || route.end_label === previous) {
      await setRouteEndpoints(db, route.id, { end: { label: d.label, lat: d.lat, lng: d.lng } });
    }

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
    await reorderRoute(db, driver.id, d.stopIds);
    revalidatePath("/route");
    revalidatePath("/map");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
