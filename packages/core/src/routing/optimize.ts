/**
 * Ordering a driver's day.
 *
 * A driver collects from several pharmacies and drops around a city, and the
 * only hard rule is that a parcel cannot be delivered before it is collected.
 * That one constraint is what rules out every off-the-shelf travelling-
 * salesman routine: they will happily hand back a perfect loop that visits a
 * doorstep before the pharmacy.
 *
 * Solved here rather than by a hosted optimizer for three reasons. The
 * precedence rule is one line in `feasible` instead of a service's data
 * model. Re-optimizing mid-round starts from where the driver actually is,
 * with finished stops frozen, which is awkward to express to anything
 * remote. And a pure function can be proved right in tests that run in
 * milliseconds, which matters more here than the last two percent of
 * shortness.
 */

export type RouteStop = {
  /** Stable across re-optimizations: the route's identity for this stop. */
  id: string;
  kind: "pickup" | "delivery" | "waypoint";
  /**
   * The stop that must come first. A delivery names the pickup that collects
   * it. Pickups and waypoints name nothing.
   */
  after?: string | null;
};

/**
 * Travel cost between every pair, including the start and the end.
 *
 * Indices are [start, ...stops in the order given, end]. A null means the
 * pair could not be measured — a missing geocode, or a routing service that
 * declined — and is treated as impassable rather than free, because a free
 * leg is the cheapest leg and would be chosen every time.
 */
export type CostMatrix = {
  distanceM: (number | null)[][];
  durationS: (number | null)[][];
};

/**
 * Seconds a stop takes beyond driving to it: parking, walking, handing over.
 *
 * Two numbers because they are two jobs. A counter where the driver queues,
 * checks six bags off and writes numbers on them is not the same length as
 * handing one parcel to somebody at a door, and a single figure has to be
 * wrong about one of them.
 */
export type ServiceTimes = { pickupS: number; deliveryS: number };

/** Driving time only. The default, so a caller must opt in to padding. */
export const NO_SERVICE: ServiceTimes = { pickupS: 0, deliveryS: 0 };

export function serviceSecondsFor(kind: string, times: ServiceTimes): number {
  return kind === "pickup" ? times.pickupS : times.deliveryS;
}

export type OptimizeOptions = {
  /** What each kind of stop costs on top of the drive. */
  service?: ServiceTimes;
  /** Bound on the improvement passes. Reached only on very long rounds. */
  maxPasses?: number;
};

export type OptimizedRoute = {
  /** Stop ids, in the order to drive them. */
  order: string[];
  /** Start to end, including the legs out and back. */
  totalDistanceM: number;
  totalDurationS: number;
  /**
   * First pickup to last delivery. The working part of the day, with the
   * commute at either end taken off.
   */
  workingDistanceM: number;
  workingDurationS: number;
  /** Stops that could not be placed, with why. Never silently dropped. */
  unplaceable: { id: string; reason: "unreachable" | "missing-pickup" }[];
};

const BIG = Number.POSITIVE_INFINITY;

/**
 * Cheapest-insertion, then improvement passes that may not break precedence.
 *
 * Deterministic on purpose. A driver who taps Optimize twice and is handed
 * two different routes stops believing either, so ties break on stop id and
 * only a strict improvement is ever accepted.
 */
export function optimizeRoute(
  stops: RouteStop[],
  cost: CostMatrix,
  options: OptimizeOptions = {},
): OptimizedRoute {
  const service = options.service ?? NO_SERVICE;
  const maxPasses = options.maxPasses ?? 8;

  const END = stops.length + 1;
  const indexOf = new Map(stops.map((s, i) => [s.id, i + 1]));
  const byId = new Map(stops.map((s) => [s.id, s]));

  const unplaceable: OptimizedRoute["unplaceable"] = [];
  // A delivery whose pickup is not on this route cannot be ordered against
  // anything. Named rather than quietly placed anywhere.
  const placeable = stops.filter((s) => {
    if (s.after && !byId.has(s.after)) {
      unplaceable.push({ id: s.id, reason: "missing-pickup" });
      return false;
    }
    return true;
  });

  const leg = (a: number, b: number) => cost.distanceM[a]?.[b] ?? null;
  const legTime = (a: number, b: number) => cost.durationS[a]?.[b] ?? null;
  const dist = (a: number, b: number) => {
    const d = leg(a, b);
    return d == null ? BIG : d;
  };

  /** Precedence holds when every delivery sits after the pickup it names. */
  const feasible = (seq: string[]): boolean => {
    const seen = new Set<string>();
    for (const id of seq) {
      const after = byId.get(id)?.after;
      if (after && !seen.has(after)) return false;
      seen.add(id);
    }
    return true;
  };

  const routeDistance = (seq: string[]): number => {
    let total = 0;
    let prev = 0;
    for (const id of seq) {
      const i = indexOf.get(id)!;
      total += dist(prev, i);
      prev = i;
    }
    return total + dist(prev, END);
  };

  // Pickups first, then deliveries, each alphabetically: a fixed order in
  // means a fixed route out.
  const queue = [...placeable].sort((a, b) => {
    const rank = (s: RouteStop) => (s.kind === "pickup" ? 0 : s.kind === "waypoint" ? 1 : 2);
    return rank(a) - rank(b) || a.id.localeCompare(b.id);
  });

  let seq: string[] = [];
  for (const stop of queue) {
    let bestAt = -1;
    let bestCost = BIG;
    for (let at = 0; at <= seq.length; at += 1) {
      const candidate = [...seq.slice(0, at), stop.id, ...seq.slice(at)];
      if (!feasible(candidate)) continue;
      const c = routeDistance(candidate);
      if (c < bestCost) {
        bestCost = c;
        bestAt = at;
      }
    }
    if (bestAt < 0 || bestCost === BIG) {
      // Every position is unreachable: the stop has no measurable leg to
      // anything. It belongs on the screen as a problem, not in the route.
      unplaceable.push({ id: stop.id, reason: "unreachable" });
      continue;
    }
    seq = [...seq.slice(0, bestAt), stop.id, ...seq.slice(bestAt)];
  }

  // Or-opt: lift one stop and put it back somewhere cheaper. Enough on a
  // round of this size, and every candidate is precedence-checked, so no
  // improvement can produce a route that cannot be driven.
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let improved = false;
    for (let from = 0; from < seq.length; from += 1) {
      const without = [...seq.slice(0, from), ...seq.slice(from + 1)];
      const id = seq[from]!;
      const current = routeDistance(seq);
      for (let to = 0; to <= without.length; to += 1) {
        if (to === from) continue;
        const candidate = [...without.slice(0, to), id, ...without.slice(to)];
        if (!feasible(candidate)) continue;
        if (routeDistance(candidate) < current - 0.5) {
          seq = candidate;
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
    if (!improved) break;
  }

  // Totals walked once over the final order, rather than accumulated during
  // the search, so what is reported is what will be driven.
  let totalDistanceM = 0;
  let totalDurationS = 0;
  let prev = 0;
  for (const id of seq) {
    const i = indexOf.get(id)!;
    totalDistanceM += leg(prev, i) ?? 0;
    totalDurationS += (legTime(prev, i) ?? 0) + serviceSecondsFor(byId.get(id)?.kind ?? "delivery", service);
    prev = i;
  }
  totalDistanceM += leg(prev, END) ?? 0;
  totalDurationS += legTime(prev, END) ?? 0;

  // The working span: first pickup to last delivery, with the commute at
  // either end removed. Zero when the round has no pickup or no delivery.
  const firstPickup = seq.findIndex((id) => byId.get(id)?.kind === "pickup");
  let lastDelivery = -1;
  for (let i = seq.length - 1; i >= 0; i -= 1) {
    if (byId.get(seq[i]!)?.kind === "delivery") {
      lastDelivery = i;
      break;
    }
  }
  let workingDistanceM = 0;
  let workingDurationS = 0;
  if (firstPickup >= 0 && lastDelivery > firstPickup) {
    for (let i = firstPickup; i < lastDelivery; i += 1) {
      const a = indexOf.get(seq[i]!)!;
      const b = indexOf.get(seq[i + 1]!)!;
      workingDistanceM += leg(a, b) ?? 0;
      workingDurationS += (legTime(a, b) ?? 0) + serviceSecondsFor(byId.get(seq[i]!)?.kind ?? "delivery", service);
    }
    // The last delivery is worked too, and it is always a delivery.
    workingDurationS += service.deliveryS;
  }

  return {
    order: seq,
    totalDistanceM: Math.round(totalDistanceM),
    totalDurationS: Math.round(totalDurationS),
    workingDistanceM: Math.round(workingDistanceM),
    workingDurationS: Math.round(workingDurationS),
    unplaceable,
  };
}

/**
 * How much further a leg really is than it looks.
 *
 * Straight-line ordering is misled by things it cannot see: a ravine, a rail
 * corridor, a highway with one crossing. Two stops a kilometre apart on the
 * map can be eight by road, and the ordering put them side by side believing
 * otherwise.
 *
 * The road distances come back anyway when the totals are measured, so this
 * costs nothing and turns a silent weakness into something on the driver's
 * screen. A detour factor of 1.3 or so is ordinary city driving; past about
 * 2.5 there is something in the way.
 */
export const DETOUR_FLAG_RATIO = 2.5;

export function detourRatio(roadM: number, straightLineM: number): number | null {
  // Below a few hundred metres the ratio is noise: a one-way system around
  // the corner is not a barrier worth telling anybody about.
  if (straightLineM < 300 || roadM <= 0) return null;
  return roadM / straightLineM;
}

export function isMisleadingLeg(roadM: number, straightLineM: number): boolean {
  const r = detourRatio(roadM, straightLineM);
  return r != null && r >= DETOUR_FLAG_RATIO;
}
