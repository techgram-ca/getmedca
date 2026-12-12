import type { ServiceClient } from "@getmed/db/service";
import type { DriverRouteRow, DriverRouteStopRow } from "@getmed/db/types";
import { haversineM, routeCostMatrix, routeLegs, type LngLat } from "../geo/mapbox";
import { isMisleadingLeg, optimizeRoute, type RouteStop } from "./optimize";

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
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null };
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
};

/** The driver's calendar day, as `YYYY-MM-DD`. */
export function routeDay(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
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
    .in("status", ["assigned", "picked_up"]);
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
  /** Seconds per stop for parking, walking and handing over. */
  serviceS?: number;
  /** Order on real road distances rather than straight lines. Costs elements. */
  useRoads?: boolean;
};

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
    ? optimizeRoute(placed, cost, { serviceS: input.serviceS ?? 0 })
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
    ? { total_distance_m: measured.distanceM, total_duration_s: measured.durationS + (input.serviceS ?? 0) * ordered.length }
    : { total_distance_m: result.totalDistanceM, total_duration_s: result.totalDurationS };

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
      working_distance_m: result.workingDistanceM,
      working_duration_s: result.workingDurationS,
      ordered_by: cost.source,
      optimized_at: new Date().toISOString(),
    })
    .eq("id", route.id)
    .select("*")
    .single();

  return buildView(saved ?? route, manifest, misleading, result.unplaceable, db);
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
      },
      parcelCount: s.kind === "pickup" ? (waiting.get(s.pharmacy_id ?? "") ?? 0) : 0,
      misleadingLeg: s.misleading_leg || misleading.has(stopKey(s)),
    };
  });

  // Routed stops in order, then everything held back, so the screen reads
  // as the day followed by the exceptions.
  view.sort((a, b) => (a.seq ?? 1e9) - (b.seq ?? 1e9) || a.label.localeCompare(b.label));
  return { route, stops: view, unplaceable };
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
