import type { ServiceClient } from "@getmed/db/service";
import type { DriverRouteRow, DriverRouteStopRow } from "@getmed/db/types";
import { haversineM, routeCostMatrix, routeLegs, type LngLat } from "../geo/mapbox";
import { AppError } from "../errors";
import { businessDay } from "../format";
import { isMisleadingLeg, optimizeRoute, serviceSecondsFor, type RouteStop, type ServiceTimes } from "./optimize";
import { getPlatformSettings } from "../settings";
import { IN_FLIGHT_STATUSES } from "../orders/state-machine";

/** A stop as the driver's screen needs it, with everything already joined. */
export type RouteStopView = {
  id: string;
  seq: number | null;
  kind: "pickup" | "delivery" | "waypoint";
  label: string;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
  excludedReason: "deferred" | "handover" | null;
  completedAt: string | null;
  /** Deliveries only. */
  orderId: string | null;
  pharmacyId: string | null;
  bagNumber: number | null;
  patientName: string | null;
  patientPhone: string | null;
  notes: string | null;
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null; prescription: boolean };
  /** Pickups only: how many parcels are waiting at this counter. */
  parcelCount: number;
  /** Road distance to this stop was far above the straight line to it. */
  misleadingLeg: boolean;
};

export type RouteView = {
  route: DriverRouteRow;
  stops: RouteStopView[];
  /** Named rather than silently missing from the round. */
  unplaceable: { id: string; reason: "unreachable" | "missing-pickup" }[];
  /**
   * Work the stored round does not account for yet.
   *
   * What re-optimizing is FOR. With none of it, the solver would hand back
   * the same order it already produced, so the button says so rather than
   * costing a Directions call to prove it.
   */
  pending: { added: number; removed: number };
};

/**
 * The driver's calendar day, as `YYYY-MM-DD`.
 *
 * The day it is where the driving happens, not where the server is. Read
 * from the machine, this rolled over at seven in the evening: a driver
 * still out on a winter round was handed tomorrow's empty route, and the
 * stops they had left belonged to a day that was over.
 */
export function routeDay(now = new Date()): string {
  return businessDay(now);
}

/**
 * Everything the driver is carrying or has still to collect.
 *
 * Not filtered by date. An order assigned yesterday and not delivered is
 * still theirs this morning, and a round that quietly forgot it would be a
 * prescription nobody delivers.
 */
async function loadManifest(db: ServiceClient, driverId: string) {
  const { data } = await db
    .from("orders_dispatch")
    .select("*")
    .eq("assigned_driver_id", driverId)
    .in("status", [...IN_FLIGHT_STATUSES]);
  return data ?? [];
}

/**
 * Turns the manifest into stops the solver can order.
 *
 * A pharmacy earns a pickup stop only while something of theirs is still on
 * the counter. An order already in the car needs no pickup and carries no
 * precedence — it can be dropped whenever it suits the route, which is the
 * whole point of having collected it.
 */
function manifestToStops(manifest: Awaited<ReturnType<typeof loadManifest>>) {
  const toCollect = manifest.filter((o) => o.status === "assigned");
  const pharmacies = new Map<string, { name: string; address: string | null; lat: number | null; lng: number | null; count: number }>();
  for (const o of toCollect) {
    const got = pharmacies.get(o.pharmacy_id);
    if (got) got.count += 1;
    else {
      pharmacies.set(o.pharmacy_id, {
        name: o.pharmacy_name ?? "Pharmacy",
        address: o.pharmacy_address,
        lat: o.pharmacy_lat,
        lng: o.pharmacy_lng,
        count: 1,
      });
    }
  }

  const solverStops: RouteStop[] = [];
  const rows: Omit<DriverRouteStopRow, "id" | "route_id" | "created_at">[] = [];

  for (const [pharmacyId, p] of pharmacies) {
    solverStops.push({ id: `pickup:${pharmacyId}`, kind: "pickup" });
    rows.push({
      seq: null, kind: "pickup", pharmacy_id: pharmacyId, order_id: null,
      label: p.name, address_line: p.address, lat: p.lat, lng: p.lng,
      completed_at: null, excluded_reason: null, misleading_leg: false,
    });
  }
  for (const o of manifest) {
    const needsCollecting = o.status === "assigned";
    solverStops.push({
      id: `delivery:${o.id}`,
      kind: "delivery",
      after: needsCollecting ? `pickup:${o.pharmacy_id}` : null,
    });
    rows.push({
      seq: null, kind: "delivery", pharmacy_id: o.pharmacy_id, order_id: o.id,
      label: o.patient_name, address_line: o.delivery_address_line,
      lat: o.delivery_lat, lng: o.delivery_lng,
      completed_at: null, excluded_reason: null, misleading_leg: false,
    });
  }
  return { solverStops, rows, pharmacies };
}

const stopKey = (r: { kind: string; pharmacy_id: string | null; order_id: string | null; label: string | null }) =>
  r.kind === "pickup" ? `pickup:${r.pharmacy_id}` : r.kind === "delivery" ? `delivery:${r.order_id}` : `waypoint:${r.label}`;

/** Finds today's round, or starts one from the driver's saved home address. */
export async function ensureRoute(db: ServiceClient, driverId: string, day = routeDay()): Promise<DriverRouteRow> {
  const { data: existing } = await db
    .from("driver_routes").select("*").eq("driver_id", driverId).eq("day", day).maybeSingle();
  if (existing) return existing;

  const { data: driver } = await db
    .from("drivers").select("home_address_line, home_lat, home_lng").eq("id", driverId).maybeSingle();
  const { data, error } = await db
    .from("driver_routes")
    .insert({
      driver_id: driverId,
      day,
      start_label: driver?.home_address_line ?? null,
      start_lat: driver?.home_lat ?? null,
      start_lng: driver?.home_lng ?? null,
      end_label: driver?.home_address_line ?? null,
      end_lat: driver?.home_lat ?? null,
      end_lng: driver?.home_lng ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export type OptimizeInput = {
  /** Overrides the saved start for this run only; the stored one is unchanged. */
  startAt?: LngLat & { label?: string };
  /**
   * What each kind of stop costs on top of the drive. Left out, the saved
   * platform setting is read — which is where it should come from, so that
   * changing it re-plans every round without a deploy.
   */
  service?: ServiceTimes;
  /** Order on real road distances rather than straight lines. Costs elements. */
  useRoads?: boolean;
};

/**
 * The part of the day that is work: first pickup to last drop.
 *
 * Measured off the real road legs, never off the solver's cost matrix. The
 * matrix is straight lines by default, which understates a city by a third,
 * and this is now the only figure the driver is shown — reporting a
 * straight-line number as if it were road distance would be a lie told in
 * kilometres.
 *
 * A round with nothing left to collect has no pickup, so the segment starts
 * at the first drop instead. Returning zero because the day is half done
 * would be the wrong answer to the right question.
 */
export function workingSegment(
  ordered: { kind: string }[],
  legs: { distanceM: number; durationS: number }[],
  hasStart: boolean,
  service: ServiceTimes,
): { distanceM: number; durationS: number } {
  const firstPickup = ordered.findIndex((r) => r.kind === "pickup");
  const firstStop = firstPickup >= 0 ? firstPickup : ordered.findIndex((r) => r.kind === "delivery");
  let lastDrop = -1;
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    if (ordered[i]!.kind === "delivery") {
      lastDrop = i;
      break;
    }
  }
  if (firstStop < 0 || lastDrop < firstStop) return { distanceM: 0, durationS: 0 };

  // legs[i] runs from legPoints[i] to legPoints[i + 1]; a start point shifts
  // every stop one place along.
  const offset = hasStart ? 1 : 0;
  let distanceM = 0;
  let durationS = 0;
  for (let i = firstStop; i < lastDrop; i += 1) {
    const leg = legs[offset + i];
    if (!leg) continue;
    distanceM += leg.distanceM;
    durationS += leg.durationS + serviceSecondsFor(ordered[i]!.kind, service);
  }
  // The last drop is worked too, and it is always a delivery.
  durationS += service.deliveryS;
  return { distanceM: Math.round(distanceM), durationS: Math.round(durationS) };
}

/**
 * What a stop costs beyond driving to it, as the admin has set it.
 *
 * Read here rather than passed in from the driver app, so that changing it in
 * Admin → Settings re-plans every driver's next round without a deploy. It
 * used to be a constant in one server action, which meant the only way to
 * find the number was to read the source and the only way to change it was
 * to ship.
 */
export async function routeServiceTimes(db: ServiceClient): Promise<ServiceTimes> {
  const s = await getPlatformSettings(db);
  return { pickupS: s.route_pickup_minutes * 60, deliveryS: s.route_delivery_minutes * 60 };
}

/**
 * Orders today's round and stores it.
 *
 * Replaces the stops rather than patching them, because the ordering is the
 * output and patching an ordering in place is how two of them end up half
 * applied. What survives a re-run is what a person decided: a stop kept out
 * of the round stays out, and a waypoint somebody added stays on it.
 */
export async function optimizeDriverRoute(
  db: ServiceClient,
  driverId: string,
  input: OptimizeInput = {},
  day = routeDay(),
): Promise<RouteView> {
  const route = await ensureRoute(db, driverId, day);
  const manifest = await loadManifest(db, driverId);
  const service = input.service ?? (await routeServiceTimes(db));

  // Decisions a person made, carried across the rebuild.
  const { data: previous } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);
  const excluded = new Map(
    (previous ?? []).filter((s) => s.excluded_reason).map((s) => [stopKey(s), s.excluded_reason!]),
  );
  const waypoints = (previous ?? []).filter((s) => s.kind === "waypoint");

  const built = manifestToStops(manifest);
  const rows = [...built.rows, ...waypoints.map((w) => ({
    seq: null, kind: w.kind, pharmacy_id: null, order_id: null,
    label: w.label, address_line: w.address_line, lat: w.lat, lng: w.lng,
    completed_at: w.completed_at, excluded_reason: null as "deferred" | "handover" | null, misleading_leg: false,
  }))];
  const solverStops: RouteStop[] = [
    ...built.solverStops,
    ...waypoints.map((w) => ({ id: `waypoint:${w.label}`, kind: "waypoint" as const })),
  ];

  // A stop somebody took out of the round is not offered to the solver at
  // all. Ordering it and then hiding it would waste the optimization on
  // work nobody is doing today.
  const live = solverStops.filter((s) => !excluded.has(s.id));
  const byKey = new Map(rows.map((r) => [stopKey(r), r]));

  const start: LngLat | null = input.startAt
    ? { lat: input.startAt.lat, lng: input.startAt.lng }
    : route.start_lat != null && route.start_lng != null
      ? { lat: route.start_lat, lng: route.start_lng }
      : null;
  const end: LngLat | null =
    route.end_lat != null && route.end_lng != null ? { lat: route.end_lat, lng: route.end_lng } : null;

  // Without somewhere to start from, the first leg is unmeasurable and the
  // whole order hangs off it. The first stop stands in, which costs the
  // commute figure and nothing else.
  const placed = live.filter((s) => {
    const r = byKey.get(s.id);
    return r?.lat != null && r?.lng != null;
  });
  const points: LngLat[] = [
    start ?? { lat: byKey.get(placed[0]?.id ?? "")?.lat ?? 0, lng: byKey.get(placed[0]?.id ?? "")?.lng ?? 0 },
    ...placed.map((s) => ({ lat: byKey.get(s.id)!.lat!, lng: byKey.get(s.id)!.lng! })),
    end ?? start ?? { lat: 0, lng: 0 },
  ];

  const cost = placed.length ? await routeCostMatrix(points, input.useRoads ?? false) : { distanceM: [], durationS: [], source: "road" as const };
  const result = placed.length
    ? optimizeRoute(placed, cost, { service })
    : { order: [], totalDistanceM: 0, totalDurationS: 0, workingDistanceM: 0, workingDurationS: 0, unplaceable: [] };

  // Real roads over the chosen order, whatever decided it. This is where
  // the reported numbers come from, and where a leg that is much further by
  // road than it looked gives the ordering away.
  const ordered = result.order.map((id) => byKey.get(id)!);
  const legPoints: LngLat[] = [
    ...(start ? [start] : []),
    ...ordered.map((r) => ({ lat: r.lat!, lng: r.lng! })),
    ...(end ? [end] : []),
  ];
  const measured = legPoints.length >= 2 ? await routeLegs(legPoints) : null;

  const misleading = new Set<string>();
  if (measured && measured.legs.length === legPoints.length - 1) {
    for (let i = 0; i < measured.legs.length; i += 1) {
      const straight = haversineM(legPoints[i]!, legPoints[i + 1]!);
      if (isMisleadingLeg(measured.legs[i]!.distanceM, straight)) {
        // Blamed on the stop being driven to, which is the one the driver
        // is looking at when the detour happens.
        const arriving = start ? i : i - 1;
        const id = result.order[arriving];
        if (id) misleading.add(id);
      }
    }
  }

  const totals = measured
    ? {
        total_distance_m: measured.distanceM,
        total_duration_s:
          measured.durationS + ordered.reduce((n, r) => n + serviceSecondsFor(r.kind, service), 0),
      }
    : { total_distance_m: result.totalDistanceM, total_duration_s: result.totalDurationS };
  // Road figures where we have them; the solver's own only as a last resort,
  // and then it is straight lines and `ordered_by` already says so.
  const working = measured
    ? workingSegment(ordered, measured.legs, !!start, service)
    : { distanceM: result.workingDistanceM, durationS: result.workingDurationS };

  await db.from("driver_route_stops").delete().eq("route_id", route.id);
  const seqById = new Map(result.order.map((id, i) => [id, i + 1]));
  const toInsert = rows.map((r) => {
    const key = stopKey(r);
    const reason = excluded.get(key) ?? null;
    return {
      ...r,
      route_id: route.id,
      seq: reason ? null : (seqById.get(key) ?? null),
      excluded_reason: reason,
      misleading_leg: misleading.has(key),
    };
  });
  if (toInsert.length) {
    const { error } = await db.from("driver_route_stops").insert(toInsert);
    if (error) throw error;
  }

  const { data: saved } = await db
    .from("driver_routes")
    .update({
      ...totals,
      working_distance_m: working.distanceM,
      working_duration_s: working.durationS,
      // The baseline the driver's own changes get compared against. Reset
      // here and nowhere else: re-optimizing is the one thing that makes a
      // new plan.
      planned_distance_m: working.distanceM,
      planned_duration_s: working.durationS,
      reordered_at: null,
      ordered_by: cost.source,
      optimized_at: new Date().toISOString(),
    })
    .eq("id", route.id)
    .select("*")
    .single();

  return buildView(saved ?? route, manifest, misleading, result.unplaceable, db);
}


/**
 * Writes the order the driver dragged the stops into, and remeasures it.
 *
 * Deliberately not an optimization. A driver who moves a stop knows
 * something the solver does not — a gate code, a lunch rush, a road closed
 * this morning — and a round that quietly re-sorted itself afterwards would
 * throw that away. So the order is taken as given and only the numbers are
 * recomputed, against the same start and end the plan was made with.
 *
 * `planned_*` is untouched, which is the whole point: it is what the driver
 * compares their own change against.
 */
export async function reorderRoute(
  db: ServiceClient,
  driverId: string,
  stopIdsInOrder: string[],
  options: { service?: ServiceTimes } = {},
  day = routeDay(),
): Promise<RouteView> {
  const route = await ensureRoute(db, driverId, day);

  // One call, one transaction, every check inside it. Done row by row from
  // here the positions collide the instant two stops share one — which is
  // exactly what reordering is — and a half-applied renumber leaves a round
  // nobody chose.
  const { error: reorderErr } = await db.rpc("reorder_route_stops", {
    p_route_id: route.id,
    p_stop_ids: stopIdsInOrder,
  });
  if (reorderErr) {
    // The function raises the sentence the driver should read.
    throw new AppError(reorderErr.message || "Could not save that order", 409);
  }

  const { data: existing, error: loadErr } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);
  if (loadErr) throw loadErr;
  const byId = new Map((existing ?? []).map((r) => [r.id, r]));
  const ordered = stopIdsInOrder.map((id) => byId.get(id)).filter((r): r is DriverRouteStopRow => !!r);
  const start: LngLat | null =
    route.start_lat != null && route.start_lng != null ? { lat: route.start_lat, lng: route.start_lng } : null;
  const end: LngLat | null =
    route.end_lat != null && route.end_lng != null ? { lat: route.end_lat, lng: route.end_lng } : null;
  const legPoints: LngLat[] = [
    ...(start ? [start] : []),
    ...ordered.filter((r) => r.lat != null && r.lng != null).map((r) => ({ lat: r.lat!, lng: r.lng! })),
    ...(end ? [end] : []),
  ];
  const measured = legPoints.length >= 2 ? await routeLegs(legPoints) : null;

  const service = options.service ?? (await routeServiceTimes(db));
  const placed = ordered.filter((r) => r.lat != null && r.lng != null);
  const working = measured
    ? workingSegment(placed, measured.legs, !!start, service)
    : { distanceM: route.working_distance_m ?? 0, durationS: route.working_duration_s ?? 0 };

  const { data: saved } = await db
    .from("driver_routes")
    .update({
      working_distance_m: working.distanceM,
      working_duration_s: working.durationS,
      ...(measured
        ? {
            total_distance_m: measured.distanceM,
            total_duration_s:
              measured.durationS + placed.reduce((n, r) => n + serviceSecondsFor(r.kind, service), 0),
          }
        : {}),
      reordered_at: new Date().toISOString(),
    })
    .eq("id", route.id)
    .select("*")
    .single();

  const manifest = await loadManifest(db, driverId);
  return buildView(saved ?? route, manifest, new Set(), [], db);
}

/**
 * Records where the driver finishes, and that they were asked.
 *
 * The asking is the point. A round optimized against the wrong end point is
 * ordered wrongly all the way through, and the usual way that happens is
 * nobody ever being given the chance to say.
 */
export async function confirmRouteEnd(
  db: ServiceClient,
  driverId: string,
  end: { label: string | null; lat: number | null; lng: number | null },
  day = routeDay(),
): Promise<DriverRouteRow> {
  const route = await ensureRoute(db, driverId, day);
  const { data, error } = await db
    .from("driver_routes")
    .update({
      end_label: end.label,
      end_lat: end.lat,
      end_lng: end.lng,
      end_confirmed_at: new Date().toISOString(),
    })
    .eq("id", route.id)
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

/** Reads today's round back without reordering anything. */
export async function loadDriverRoute(db: ServiceClient, driverId: string, day = routeDay()): Promise<RouteView> {
  const route = await ensureRoute(db, driverId, day);
  const manifest = await loadManifest(db, driverId);
  return buildView(route, manifest, new Set(), [], db);
}

async function buildView(
  route: DriverRouteRow,
  manifest: Awaited<ReturnType<typeof loadManifest>>,
  misleading: Set<string>,
  unplaceable: RouteView["unplaceable"],
  db: ServiceClient,
): Promise<RouteView> {
  const { data: stops } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);
  const orderById = new Map(manifest.map((o) => [o.id, o]));
  const waiting = new Map<string, number>();
  for (const o of manifest) {
    if (o.status === "assigned") waiting.set(o.pharmacy_id, (waiting.get(o.pharmacy_id) ?? 0) + 1);
  }

  const view: RouteStopView[] = (stops ?? []).map((s) => {
    const order = s.order_id ? orderById.get(s.order_id) : null;
    return {
      id: s.id,
      seq: s.seq,
      kind: s.kind,
      label: s.label ?? (s.kind === "pickup" ? "Pharmacy" : "Stop"),
      addressLine: s.address_line,
      lat: s.lat,
      lng: s.lng,
      excludedReason: s.excluded_reason,
      completedAt: s.completed_at,
      orderId: s.order_id,
      pharmacyId: s.pharmacy_id,
      bagNumber: order?.bag_number ?? null,
      patientName: order?.patient_name ?? null,
      patientPhone: order?.patient_phone ?? null,
      notes: order?.delivery_notes ?? null,
      handling: {
        refrigeration: order?.requires_refrigeration ?? false,
        narcotics: order?.has_narcotics ?? false,
        cash: order?.cash_to_collect ?? null,
        prescription: order?.collect_prescription ?? false,
      },
      parcelCount: s.kind === "pickup" ? (waiting.get(s.pharmacy_id ?? "") ?? 0) : 0,
      misleadingLeg: s.misleading_leg || misleading.has(stopKey(s)),
    };
  });

  // Routed stops in order, then everything held back, so the screen reads
  // as the day followed by the exceptions.
  view.sort((a, b) => (a.seq ?? 1e9) - (b.seq ?? 1e9) || a.label.localeCompare(b.label));

  // What the stored round and the live manifest disagree about. A delivery
  // assigned since the last optimization has no stop; a stop whose order has
  // been moved to another driver has no manifest row. Either is a reason to
  // order the day again, and nothing else is.
  const stopOrderIds = new Set((stops ?? []).filter((s) => s.order_id).map((s) => s.order_id!));
  const manifestIds = new Set(manifest.map((o) => o.id));
  const added = manifest.filter((o) => !stopOrderIds.has(o.id)).length;
  const removed = [...stopOrderIds].filter((id) => !manifestIds.has(id)).length;

  return { route, stops: view, unplaceable, pending: { added, removed } };
}

/**
 * Adds a stop that is not an order: a handover point, a break, a depot.
 *
 * It joins the round at the next optimization rather than being squeezed in
 * now, because where it belongs is the solver's question, not a guess about
 * the end of the list.
 */
export async function addRouteWaypoint(
  db: ServiceClient,
  routeId: string,
  stop: { label: string; addressLine?: string | null; lat?: number | null; lng?: number | null },
): Promise<void> {
  const { error } = await db.from("driver_route_stops").insert({
    route_id: routeId,
    seq: null,
    kind: "waypoint",
    label: stop.label.trim(),
    address_line: stop.addressLine ?? null,
    lat: stop.lat ?? null,
    lng: stop.lng ?? null,
  });
  if (error) throw error;
}

/**
 * Takes a stop out of today's round without taking it off the driver.
 *
 * `deferred` is "not today" — tomorrow is a new round, so it comes back on
 * its own. `handover` is "going to somebody else", and is only the first
 * half: the order still belongs to this driver until it is reassigned, and
 * the screen has to keep saying so. A delivery that is neither routed nor
 * reassigned is the one state nobody should be able to lose.
 */
export async function excludeRouteStop(
  db: ServiceClient,
  stopId: string,
  reason: "deferred" | "handover",
): Promise<void> {
  const { error } = await db
    .from("driver_route_stops")
    .update({ seq: null, excluded_reason: reason })
    .eq("id", stopId);
  if (error) throw error;
}

/** Puts it back in the running. It takes a position at the next optimization. */
export async function restoreRouteStop(db: ServiceClient, stopId: string): Promise<void> {
  const { error } = await db
    .from("driver_route_stops")
    .update({ excluded_reason: null })
    .eq("id", stopId);
  if (error) throw error;
}

export async function setRouteEndpoints(
  db: ServiceClient,
  routeId: string,
  ends: {
    start?: { label: string | null; lat: number | null; lng: number | null };
    end?: { label: string | null; lat: number | null; lng: number | null };
  },
): Promise<void> {
  const patch: Partial<DriverRouteRow> = {
    ...(ends.start
      ? { start_label: ends.start.label, start_lat: ends.start.lat, start_lng: ends.start.lng }
      : {}),
    ...(ends.end ? { end_label: ends.end.label, end_lat: ends.end.lat, end_lng: ends.end.lng } : {}),
  };
  if (!Object.keys(patch).length) return;
  const { error } = await db.from("driver_routes").update(patch).eq("id", routeId);
  if (error) throw error;
}

/** Marks a waypoint done. Pickups and deliveries read completion off the order. */
export async function completeWaypoint(db: ServiceClient, stopId: string): Promise<void> {
  const { error } = await db
    .from("driver_route_stops")
    .update({ completed_at: new Date().toISOString() })
    .eq("id", stopId)
    .eq("kind", "waypoint");
  if (error) throw error;
}
