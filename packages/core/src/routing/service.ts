import type { ServiceClient } from "@getmed/db/service";
import type { DriverRouteRow, DriverRouteStopRow } from "@getmed/db/types";
import { haversineM, routeCostMatrix, routeLegs, type LngLat } from "../geo/mapbox";
import { AppError } from "../errors";
import { businessDay } from "../format";
import { isMisleadingLeg, optimizeRoute, serviceSecondsFor, type RouteStop, type ServiceTimes } from "./optimize";
import { getPlatformSettings } from "../settings";
import { IN_FLIGHT_STATUSES } from "../orders/state-machine";

/**
 * A pickup taken out of the round takes its uncollected parcels with it.
 *
 * The driver is told so before confirming, and it is applied here as well,
 * because the rule is about what is physically possible rather than about
 * what anyone clicked: you cannot deliver a bag you have not collected. A
 * delivery left in while its pickup is out also names a stop the solver
 * never sees, and the solver refuses to place those — the parcel would be
 * dropped from the round silently instead of held out of it visibly.
 *
 * Only parcels still on the counter. One already in the car is the driver's
 * to drop wherever it suits them, and a counter they are no longer visiting
 * has nothing to do with it.
 */
export function withAttachedParcels(
  excluded: Iterable<string>,
  manifest: readonly { id: string; status: string; pharmacy_id: string }[],
): Set<string> {
  const out = new Set(excluded);
  for (const o of manifest) {
    if (o.status === "assigned" && out.has(`pickup:${o.pharmacy_id}`)) out.add(`delivery:${o.id}`);
  }
  return out;
}

/**
 * Whether the round is over: every stop it was planned around is behind them.
 *
 * Waypoints do not count. A meeting point nobody ticked off is not a reason
 * to keep a round alive after the last parcel has been handed over, and a
 * round whose deliveries are all done is done whatever else is on it.
 *
 * A round that was planned around nothing is not finished, it is empty —
 * otherwise a driver who excluded everything would be told their round was
 * complete the moment they planned it.
 */
/**
 * A round as its screens should read it.
 *
 * One that is over, or that was never sorted, is shown as no round at all
 * — and that has to cover its shape and its measurements, not only its
 * stops. A cleared round kept the line it had been given and the
 * kilometres it had been measured at, so the map went on drawing
 * yesterday's route across today's pins and the planner went on reporting
 * a distance for a round that no longer existed.
 *
 * Done on the way out rather than by a write, so a round already carrying
 * a stale line reads correctly from the next page load, without waiting
 * for the driver to clear it a second time.
 */
export function roundAsRead(route: DriverRouteRow, finished: boolean): DriverRouteRow {
  if (!finished && route.optimized_at != null) return route;
  return {
    ...route,
    path: null,
    optimized_at: null,
    reordered_at: null,
    total_distance_m: null,
    total_duration_s: null,
    working_distance_m: null,
    working_duration_s: null,
    planned_distance_m: null,
    planned_duration_s: null,
  };
}

export function routeFinished(
  optimized: boolean,
  stops: readonly { seq: number | null; kind: string; live: boolean }[],
): boolean {
  if (!optimized) return false;
  const routed = stops.filter((s) => s.seq != null && s.kind !== "waypoint");
  return routed.length > 0 && !routed.some((s) => s.live);
}

/** A stop as the driver's screen needs it, with everything already joined. */
export type RouteStopView = {
  id: string;
  seq: number | null;
  kind: "pickup" | "delivery";
  label: string;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
  /** Out of this round, still the driver's. */
  excluded: boolean;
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
   * costing a Directions call to prove it. Only arrivals count: work that
   * leaves — delivered, failed, handed to someone else — simply drops off
   * the list, and a round shortening is no reason to re-plan it.
   */
  pending: { added: number };
  /** Stops finished since the round was planned, for the progress line. */
  done: number;
  /**
   * What is still ahead: the legs between the stops that are left, and the
   * time at them. Null when the round was planned before legs were kept,
   * so the screen can fall back to the figure for the whole round.
   */
  remaining: { distanceM: number; durationS: number } | null;
  /**
   * Every delivery and pickup in the round is behind them.
   *
   * The round is over at that moment and the screen goes back to how it
   * looked before it was planned, which is also what Clear route does by
   * hand. Reported rather than written, so a read never quietly destroys a
   * round that a second request is still looking at.
   */
  finished: boolean;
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
      completed_at: null, excluded: false, misleading_leg: false,
      leg_distance_m: null, leg_duration_s: null,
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
      completed_at: null, excluded: false, misleading_leg: false,
      leg_distance_m: null, leg_duration_s: null,
    });
  }
  return { solverStops, rows, pharmacies };
}

const stopKey = (r: { kind: string; pharmacy_id: string | null; order_id: string | null; label: string | null }) =>
  r.kind === "pickup" ? `pickup:${r.pharmacy_id}` : r.kind === "delivery" ? `delivery:${r.order_id}` : `waypoint:${r.label}`;

/**
 * The driver's round, started from their saved home address if there is none.
 *
 * One per driver, not one per day. A round is not a calendar day: it ends
 * when everything in it has been delivered or when the driver clears it, and
 * a driver still out at half past midnight is on the same round they planned
 * at four in the afternoon.
 */
export async function ensureRoute(db: ServiceClient, driverId: string): Promise<DriverRouteRow> {
  const { data: existing } = await db
    .from("driver_routes").select("*").eq("driver_id", driverId).maybeSingle();
  if (existing) return existing;

  const { data: driver } = await db
    .from("drivers").select("home_address_line, home_lat, home_lng").eq("id", driverId).maybeSingle();
  const { data, error } = await db
    .from("driver_routes")
    .insert({
      driver_id: driverId,
      day: routeDay(),
      // No start. It used to be seeded from the home address, which is a
      // guess at where the driver will be and was never true of a driver
      // already out. The start is written only by a sort, from the fix the
      // phone gave at that moment, so a row with no start has not been
      // sorted rather than quietly claiming to begin at home.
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
  /**
   * Where the driver is standing, required.
   *
   * Not optional and with no fallback to the saved home address, because a
   * round ordered from the wrong start is ordered wrongly all the way
   * through. A driver planning at two in the afternoon from a pharmacy car
   * park used to be given a round that assumed they were at home.
   */
  startAt: LngLat & { label?: string | null };
  /**
   * The complete set of stops to keep out of the round, as stop keys.
   *
   * Whole set, not a delta: the planner collects every decision and sends
   * them together, so what arrives replaces what was stored. Left out
   * entirely — a re-measure rather than a re-plan — the round keeps the
   * exclusions it already had.
   */
  excludeKeys?: string[];
  /**
   * Where the round finishes, as the planner just asked.
   *
   * Three states, and they are three different answers. An object is a
   * place. `null` is "nowhere in particular", and the round is ordered with
   * no leg home. Left out is "nobody was asked", and whatever the round
   * already said stands — which is what a re-measure wants.
   *
   * It arrives here rather than being written while the planner is open, so
   * a driver who changes their mind about the finish and then backs out of
   * planning has not silently changed it.
   */
  endAt?: { label: string | null; lat: number | null; lng: number | null } | null;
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
 * What is still ahead of the driver, from the stops they have left.
 *
 * The round's stored distance is what the whole round was going to cost
 * when it was planned, so it never moved while the driver worked through
 * it: three stops from home they still read the morning's figure. This
 * adds up only the legs between the stops that are left.
 *
 * The leg that arrives at the first remaining stop is left out: the driver
 * is somewhere along it already, and counting it would charge them for a
 * drive they are in the middle of. Time at the stops is counted for all of
 * them, because none of that work has been done yet.
 *
 * Returns null when a leg it needs was never recorded — a round planned
 * before those were kept — so the caller can fall back to the stored
 * figure rather than show a number that is quietly too small.
 */
export function remainingWork(
  stops: { kind: string; legDistanceM: number | null; legDurationS: number | null }[],
  service: ServiceTimes,
): { distanceM: number; durationS: number } | null {
  if (stops.length === 0) return { distanceM: 0, durationS: 0 };
  let distanceM = 0;
  let durationS = 0;
  for (const [i, stop] of stops.entries()) {
    durationS += serviceSecondsFor(stop.kind, service);
    if (i === 0) continue;
    if (stop.legDistanceM == null || stop.legDurationS == null) return null;
    distanceM += stop.legDistanceM;
    durationS += stop.legDurationS;
  }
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
 * applied. What survives a re-run is what a person decided: a stop they
 * crossed off stays crossed off.
 */
export async function optimizeDriverRoute(
  db: ServiceClient,
  driverId: string,
  input: OptimizeInput,
): Promise<RouteView> {
  if (!input.startAt) throw new AppError("Can't plan a round without your location");
  const route = await ensureRoute(db, driverId);
  const manifest = await loadManifest(db, driverId);
  const service = input.service ?? (await routeServiceTimes(db));

  // Decisions a person made, carried across the rebuild.
  const { data: previous } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);
  // What the planner sent replaces what was stored; see OptimizeInput.
  const excluded = withAttachedParcels(
    input.excludeKeys ?? (previous ?? []).filter((s) => s.excluded).map((s) => stopKey(s)),
    manifest,
  );


  const built = manifestToStops(manifest);
  const rows = built.rows;
  const solverStops: RouteStop[] = built.solverStops;

  // A stop somebody took out of the round is not offered to the solver at
  // all. Ordering it and then hiding it would waste the optimization on
  // work nobody is doing today.
  const live = solverStops.filter((s) => !excluded.has(s.id));
  const byKey = new Map(rows.map((r) => [stopKey(r), r]));

  const start: LngLat = { lat: input.startAt.lat, lng: input.startAt.lng };
  const chosenEnd = input.endAt;
  const end: LngLat | null =
    chosenEnd === undefined
      ? route.end_lat != null && route.end_lng != null
        ? { lat: route.end_lat, lng: route.end_lng }
        : null
      : chosenEnd && chosenEnd.lat != null && chosenEnd.lng != null
        ? { lat: chosenEnd.lat, lng: chosenEnd.lng }
        : null;

  // Without somewhere to start from, the first leg is unmeasurable and the
  // whole order hangs off it. The first stop stands in, which costs the
  // commute figure and nothing else.
  const placed = live.filter((s) => {
    const r = byKey.get(s.id);
    return r?.lat != null && r?.lng != null;
  });
  const points: LngLat[] = [
    start,
    ...placed.map((s) => ({ lat: byKey.get(s.id)!.lat!, lng: byKey.get(s.id)!.lng! })),
    end ?? start,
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
    start,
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
        const id = result.order[i];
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
    ? workingSegment(ordered, measured.legs, true, service)
    : { distanceM: result.workingDistanceM, durationS: result.workingDurationS };

  await db.from("driver_route_stops").delete().eq("route_id", route.id);
  const seqById = new Map(result.order.map((id, i) => [id, i + 1]));
  const toInsert = rows.map((r) => {
    const key = stopKey(r);
    const out = excluded.has(key);
    const seq = out ? null : (seqById.get(key) ?? null);
    // The leg that arrives at this stop. Kept so the screen can add up what
    // is left of the round without measuring it again.
    const leg = seq != null ? measured?.legs[seq - 1] : undefined;
    return {
      ...r,
      route_id: route.id,
      seq,
      excluded: out,
      misleading_leg: misleading.has(key),
      leg_distance_m: leg ? Math.round(leg.distanceM) : null,
      leg_duration_s: leg ? Math.round(leg.durationS) : null,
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
      // Where they actually set off from, so the map and the figures agree
      // with the round rather than with an address nobody was standing at.
      path: measured?.path ?? null,
      start_label: input.startAt.label ?? "Where you were",
      start_lat: input.startAt.lat,
      start_lng: input.startAt.lng,
      ...(chosenEnd === undefined
        ? {}
        : {
            end_label: chosenEnd?.label ?? null,
            end_lat: chosenEnd?.lat ?? null,
            end_lng: chosenEnd?.lng ?? null,
            end_confirmed_at: new Date().toISOString(),
          }),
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
/**
 * Puts a driver's chosen order back into a round that is partly behind them.
 *
 * A driver only ever sees the stops still ahead, so that is all they can
 * drag and all they can send back. The round still holds the finished ones.
 * Their order is slotted into the positions their own stops already held,
 * and every other stop stays exactly where it is — so what is done keeps
 * its place in the day's record and the renumber still covers the round.
 *
 * Sending only the visible stops used to be refused outright, which meant
 * one completed delivery made the round unsortable for the rest of the day.
 */
export function slotIntoRound(inRound: string[], chosen: string[]): string[] {
  const moving = new Set(chosen);
  const queue = [...chosen];
  return inRound.map((id) => (moving.has(id) ? (queue.shift() ?? id) : id));
}

export async function reorderRoute(
  db: ServiceClient,
  driverId: string,
  stopIdsInOrder: string[],
  options: { service?: ServiceTimes } = {},
): Promise<RouteView> {
  const route = await ensureRoute(db, driverId);

  const { data: existing, error: loadErr } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);
  if (loadErr) throw loadErr;
  const byId = new Map((existing ?? []).map((r) => [r.id, r]));

  // The driver only ever sees the stops still ahead of them, so that is all
  // they can send back. The round still holds the finished ones, in their
  // own places, and renumbering has to account for every one of them.
  //
  // So the order the driver chose is slotted into the positions their own
  // stops already occupied, and everything else stays exactly where it is.
  // Sending only the visible stops used to be refused outright — "the round
  // changed while you were moving it" — which meant that one completed
  // delivery made the round unsortable for the rest of the day.
  for (const id of stopIdsInOrder) {
    const row = byId.get(id);
    if (!row || row.seq == null) throw new AppError("A stop in that order is not in this round", 409);
  }
  const fullOrder = slotIntoRound(
    (existing ?? [])
      .filter((r) => r.seq != null)
      .sort((a, b) => a.seq! - b.seq!)
      .map((r) => r.id),
    stopIdsInOrder,
  );

  // One call, one transaction, every check inside it. Done row by row from
  // here the positions collide the instant two stops share one — which is
  // exactly what reordering is — and a half-applied renumber leaves a round
  // nobody chose.
  const { error: reorderErr } = await db.rpc("reorder_route_stops", {
    p_route_id: route.id,
    p_stop_ids: fullOrder,
  });
  if (reorderErr) {
    // The function raises the sentence the driver should read.
    throw new AppError(reorderErr.message || "Could not save that order", 409);
  }
  const ordered = fullOrder.map((id) => byId.get(id)).filter((r): r is DriverRouteStopRow => !!r);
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

  // Same again for the order the driver has just chosen by hand.
  if (measured) {
    const offset = start ? 1 : 0;
    await Promise.all(
      placed.map((r, j) => {
        const leg = j === 0 && !start ? undefined : measured.legs[offset + j - 1];
        return db
          .from("driver_route_stops")
          .update({
            leg_distance_m: leg ? Math.round(leg.distanceM) : null,
            leg_duration_s: leg ? Math.round(leg.durationS) : null,
          })
          .eq("id", r.id);
      }),
    );
  }

  const { data: saved } = await db
    .from("driver_routes")
    .update({
      working_distance_m: working.distanceM,
      working_duration_s: working.durationS,
      path: measured?.path ?? null,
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

/** Reads the round back without reordering anything. */
export async function loadDriverRoute(db: ServiceClient, driverId: string): Promise<RouteView> {
  const route = await ensureRoute(db, driverId);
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
  const service = await routeServiceTimes(db);
  const { data: stops } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);
  const orderById = new Map(manifest.map((o) => [o.id, o]));
  const waiting = new Map<string, number>();
  for (const o of manifest) {
    if (o.status === "assigned") waiting.set(o.pharmacy_id, (waiting.get(o.pharmacy_id) ?? 0) + 1);
  }

  // A stop is finished when the work behind it is: a delivery whose order
  // has left the driver's hands, a pickup whose counter is empty. Finished
  // stops leave the list rather than sitting in it wearing a badge — a
  // driver halfway through the day wants what is left, not to scroll past
  // the morning to find it — and are counted into the progress line.
  const all = stops ?? [];
  const liveStop = (s: DriverRouteStopRow): boolean =>
    s.kind === "delivery"
      ? s.order_id != null && orderById.has(s.order_id)
      : (waiting.get(s.pharmacy_id ?? "") ?? 0) > 0;
  // A stop a driver added by hand is no longer a thing that exists. Rows
  // left over from when it was are not stops and are never shown; the next
  // sort drops them from the table.
  const live = all.filter((s) => s.kind !== "waypoint").filter(liveStop);

  // Being finished is a conclusion drawn here, never a write: a read that
  // quietly destroyed a route would do it to whichever request happened to
  // arrive first. The caller shows the unsorted screen; the next sort
  // rebuilds the stops from scratch anyway.
  const finished = routeFinished(
    route.optimized_at != null,
    all.map((s) => ({ seq: s.seq, kind: s.kind, live: liveStop(s) })),
  );

  const view: RouteStopView[] = live.map((s) => {
    const order = s.order_id ? orderById.get(s.order_id) : null;
    return {
      id: s.id,
      seq: s.seq,
      kind: s.kind === "pickup" ? ("pickup" as const) : ("delivery" as const),
      label: s.label ?? (s.kind === "pickup" ? "Pharmacy" : "Stop"),
      addressLine: s.address_line,
      lat: s.lat,
      lng: s.lng,
      excluded: s.excluded,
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

  // Work the round has never seen: assigned since it was planned. Work that
  // has left is not counted — the stop simply goes, and a round getting
  // shorter is no reason to plan it again.
  const stopOrderIds = new Set(all.filter((s) => s.order_id).map((s) => s.order_id!));
  const added = manifest.filter((o) => !stopOrderIds.has(o.id)).length;

  return {
    route: roundAsRead(route, finished),
    // A finished round is shown as no round at all, so the screen a driver
    // comes back to is the one they started from.
    stops: finished ? [] : view,
    unplaceable,
    // Everything is new again once the round is over, including whatever
    // was held out of it.
    pending: { added: finished ? manifest.length : added },
    done: finished ? 0 : all.length - live.length,
    // Measured over the stops in the round, in their order. One held back
    // is not driven to, so it is not part of what is left to drive.
    remaining: finished
      ? { distanceM: 0, durationS: 0 }
      : remainingWork(
          view
            .filter((st) => st.seq != null && !st.excluded)
            .map((st) => {
              const row = all.find((r) => r.id === st.id);
              return {
                kind: st.kind,
                legDistanceM: row?.leg_distance_m ?? null,
                legDurationS: row?.leg_duration_s ?? null,
              };
            }),
          service,
        ),
    finished,
  };
}

/**
 * What the driver is asked about before a round is planned.
 *
 * Everything live, whether or not the round has seen it, because the
 * planner is where every decision about the round is made now. There is no
 * cross on a stop any more: a driver who wants something out of the round
 * says so here, and a driver who changes their mind says so here too.
 *
 * A finished round is treated as no round at all, so the next plan starts
 * from all of the live work and none of last round's decisions.
 */
export type PlanItem = {
  /** The stop key the planner sends back in `excludeKeys`. */
  key: string;
  kind: "pickup" | "delivery";
  label: string;
  addressLine: string | null;
  /** Pickups: parcels still on that counter. */
  parcelCount: number;
  /** Deliveries: what is written on the bag, once it has been collected. */
  bagNumber: number | null;
  /** Deliveries: the counter it comes from, so a driver can pair the two. */
  pharmacyName: string | null;
  /** Both kinds, so the planner can take a counter's parcels out with it. */
  pharmacyId: string;
  /** Deliveries: whether it is still at the counter, in the car, or on its way. */
  status: string | null;
  /** Held out of the round as it stands. */
  excluded: boolean;
  /** Assigned since the round was planned; nobody has had a say on it yet. */
  isNew: boolean;
};

export async function planCandidates(db: ServiceClient, driverId: string): Promise<PlanItem[]> {
  const route = await ensureRoute(db, driverId);
  const manifest = await loadManifest(db, driverId);
  const { data: stops } = await db
    .from("driver_route_stops").select("*").eq("route_id", route.id);

  const all = stops ?? [];
  const orderIds = new Set(manifest.map((o) => o.id));
  const waiting = new Map<string, number>();
  for (const o of manifest) {
    if (o.status === "assigned") waiting.set(o.pharmacy_id, (waiting.get(o.pharmacy_id) ?? 0) + 1);
  }
  // A round whose routed work is all behind the driver is over, and its
  // decisions with it. Same test as the view's, for the same reason.
  const stillLive = (s: DriverRouteStopRow) =>
    s.kind === "delivery" ? s.order_id != null && orderIds.has(s.order_id) : (waiting.get(s.pharmacy_id ?? "") ?? 0) > 0;
  const finished = routeFinished(
    route.optimized_at != null,
    all.map((s) => ({ seq: s.seq, kind: s.kind, live: stillLive(s) })),
  );
  const known = finished ? new Map<string, DriverRouteStopRow>() : new Map(all.map((s) => [stopKey(s), s]));

  const items: PlanItem[] = [];
  const counters = new Map<string, { name: string; address: string | null; count: number }>();
  for (const o of manifest) {
    if (o.status !== "assigned") continue;
    const got = counters.get(o.pharmacy_id);
    if (got) got.count += 1;
    else counters.set(o.pharmacy_id, { name: o.pharmacy_name ?? "Pharmacy", address: o.pharmacy_address, count: 1 });
  }
  for (const [pharmacyId, c] of counters) {
    const key = `pickup:${pharmacyId}`;
    const seen = known.get(key);
    items.push({
      key, kind: "pickup", label: c.name, addressLine: c.address, parcelCount: c.count,
      bagNumber: null, pharmacyName: null, pharmacyId, status: null,
      excluded: seen?.excluded ?? false, isNew: !seen,
    });
  }
  for (const o of manifest) {
    const key = `delivery:${o.id}`;
    const seen = known.get(key);
    items.push({
      key, kind: "delivery", label: o.patient_name ?? "Delivery", addressLine: o.delivery_address_line,
      parcelCount: 0, bagNumber: o.bag_number, pharmacyName: o.pharmacy_name,
      pharmacyId: o.pharmacy_id, status: o.status,
      excluded: seen?.excluded ?? false, isNew: !seen,
    });
  }
  return items;
}

/**
 * Throws the round away and leaves the driver where they started.
 *
 * The round is a plan, not a record — what was collected and delivered lives
 * on the orders and in their history — so there is nothing here to keep and
 * nothing to tidy up. Everything held out of the round goes with it, which
 * is the point: the next plan starts from all of the driver's live work and
 * none of the decisions they made about the last one.
 */
export async function clearRoute(db: ServiceClient, driverId: string): Promise<void> {
  const route = await ensureRoute(db, driverId);
  const { error } = await db.from("driver_route_stops").delete().eq("route_id", route.id);
  if (error) throw error;
  const { error: cleared } = await db
    .from("driver_routes")
    .update({
      optimized_at: null,
      reordered_at: null,
      // The drawn line belongs to the sort that produced it. Left behind,
      // it is drawn over whatever the driver does next.
      path: null,
      // Asked again on the next plan. The address itself is kept, so the
      // question arrives already answered for the driver who finishes at
      // home every day.
      end_confirmed_at: null,
      total_distance_m: null,
      total_duration_s: null,
      working_distance_m: null,
      working_duration_s: null,
      planned_distance_m: null,
      planned_duration_s: null,
    })
    .eq("id", route.id);
  // Checked, as the stop delete above is. A clear that half happened — the
  // stops gone, the measurements still there — is worse than one that
  // failed outright and said so.
  if (cleared) throw cleared;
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
