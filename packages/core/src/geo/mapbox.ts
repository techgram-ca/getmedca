import { ONTARIO_BBOX } from "./ontario";

export type LngLat = { lng: number; lat: number };
export type GeocodeResult = LngLat & { placeName: string; postalCode?: string; city?: string };

function token(): string {
  const t = process.env.MAPBOX_SERVER_TOKEN ?? process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  if (!t) throw new Error("Mapbox token is not configured");
  return t;
}

/** Mapbox Geocoding API (v6, forward), restricted to Canada + Ontario bbox. */
export async function geocode(address: string): Promise<GeocodeResult | null> {
  const params = new URLSearchParams({
    q: address,
    country: "ca",
    bbox: ONTARIO_BBOX.join(","),
    limit: "1",
    access_token: token(),
  });
  const res = await fetch(`https://api.mapbox.com/search/geocode/v6/forward?${params}`, { next: { revalidate: 3600 } } as RequestInit);
  if (!res.ok) return null;
  const json = (await res.json()) as {
    features?: {
      geometry: { coordinates: [number, number] };
      properties: { full_address?: string; name?: string; context?: { postcode?: { name: string }; place?: { name: string } } };
    }[];
  };
  const f = json.features?.[0];
  if (!f) return null;
  return {
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    placeName: f.properties.full_address ?? f.properties.name ?? address,
    postalCode: f.properties.context?.postcode?.name,
    city: f.properties.context?.place?.name,
  };
}

export type MatrixEntry = { distanceM: number | null; durationS: number | null };

/**
 * Mapbox Matrix API: ONE batched call, origin → all destinations, returning
 * real driving distance + duration. Max 25 coordinates per request for the
 * driving profile, so we chunk at 24 destinations.
 */
export async function drivingMatrix(origin: LngLat, destinations: LngLat[]): Promise<MatrixEntry[]> {
  if (destinations.length === 0) return [];
  const CHUNK = 24;
  const out: MatrixEntry[] = [];
  for (let i = 0; i < destinations.length; i += CHUNK) {
    const chunk = destinations.slice(i, i + CHUNK);
    const coords = [origin, ...chunk].map((c) => `${c.lng},${c.lat}`).join(";");
    const params = new URLSearchParams({
      sources: "0",
      annotations: "distance,duration",
      access_token: token(),
    });
    const res = await fetch(`https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coords}?${params}`);
    if (!res.ok) {
      out.push(...chunk.map(() => ({ distanceM: null, durationS: null })));
      continue;
    }
    const json = (await res.json()) as { distances?: (number | null)[][]; durations?: (number | null)[][] };
    const d = json.distances?.[0] ?? [];
    const t = json.durations?.[0] ?? [];
    chunk.forEach((_, idx) => out.push({ distanceM: d[idx + 1] ?? null, durationS: t[idx + 1] ?? null }));
  }
  return out;
}

export type DrivingRoute = { distanceM: number; durationS: number; avoidsTolls: boolean };

/**
 * Car-drivable route between two points via the Mapbox Directions API.
 *
 * Toll roads are excluded by default. Where no toll-free route exists the
 * normal driving route is returned with `avoidsTolls: false`, so a distance is
 * still available and the caller can say the route uses a toll road rather
 * than presenting a misleading number.
 */
export async function drivingRoute(origin: LngLat, destination: LngLat): Promise<DrivingRoute | null> {
  const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;

  const request = async (excludeTolls: boolean) => {
    const params = new URLSearchParams({
      overview: "false",
      alternatives: "false",
      geometries: "geojson",
      access_token: token(),
    });
    if (excludeTolls) params.set("exclude", "toll");
    const res = await fetch(`https://api.mapbox.com/directions/v5/mapbox/driving/${coords}?${params}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { code?: string; routes?: { distance: number; duration: number }[] };
    if (json.code !== "Ok") return null;
    const route = json.routes?.[0];
    return route ? { distanceM: route.distance, durationS: route.duration } : null;
  };

  try {
    const tollFree = await request(true);
    if (tollFree) return { ...tollFree, avoidsTolls: true };
    const anyRoute = await request(false);
    return anyRoute ? { ...anyRoute, avoidsTolls: false } : null;
  } catch (err) {
    console.error("[mapbox] directions lookup failed", err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Straight-line metres between two points.
 *
 * Not a road distance, and never reported as one. It is here so a very long
 * round can still be ordered: see `routeCostMatrix`.
 */
export function haversineM(a: LngLat, b: LngLat): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s)));
}

/** Mapbox will return a full matrix from one request of this many points. */
export const MATRIX_MAX_POINTS = 25;

export type RouteCostMatrix = {
  distanceM: (number | null)[][];
  durationS: (number | null)[][];
  /** Which it is, so nothing downstream reports a guess as a measurement. */
  source: "road" | "straight-line";
};

/**
 * Every pair of points, for the route solver to search over.
 *
 * Straight lines unless asked otherwise, and the reason is the bill rather
 * than the request count. Matrix is charged per *element* — per
 * origin-destination pair — so a 26-point day is 676 elements however few
 * requests carry them. Three drivers optimizing five times a day comes to
 * roughly 320,000 a month against a 100,000 free allowance; caching it down
 * to 78,000 fits three drivers and breaks on the fourth, and an
 * infrastructure choice that fails on a hiring decision is the wrong one.
 *
 * What is lost is a few percent of route length. What is not lost is the
 * reported distance: totals always come from `routeLegs` over the chosen
 * order, which is real roads whatever decided the sequence.
 *
 * Straight lines are misled by barriers — a ravine, a rail line, a highway
 * with few crossings. That is visible rather than silent: the leg distances
 * that come back from `routeLegs` are compared against the straight line,
 * and a leg far longer than it looks is flagged on the driver's route.
 */
export async function routeCostMatrix(points: LngLat[], roads = false): Promise<RouteCostMatrix> {
  const n = points.length;
  const straight = (): RouteCostMatrix => {
    const distanceM: (number | null)[][] = [];
    const durationS: (number | null)[][] = [];
    for (let i = 0; i < n; i += 1) {
      distanceM.push([]);
      durationS.push([]);
      for (let j = 0; j < n; j += 1) {
        const d = i === j ? 0 : haversineM(points[i]!, points[j]!);
        distanceM[i]!.push(d);
        // Only to break ties consistently; the real clock comes from the
        // Directions call over the finished order.
        durationS[i]!.push(Math.round(d / 8));
      }
    }
    return { distanceM, durationS, source: "straight-line" };
  };

  if (n === 0) return { distanceM: [], durationS: [], source: "road" };
  if (!roads || n > MATRIX_MAX_POINTS) return straight();

  const coords = points.map((c) => `${c.lng},${c.lat}`).join(";");
  const params = new URLSearchParams({ annotations: "distance,duration", access_token: token() });
  try {
    const res = await fetch(`https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coords}?${params}`);
    if (!res.ok) return straight();
    const json = (await res.json()) as { distances?: (number | null)[][]; durations?: (number | null)[][] };
    if (!json.distances || !json.durations) return straight();
    return { distanceM: json.distances, durationS: json.durations, source: "road" };
  } catch {
    // A round that cannot be ordered at all is worse than one ordered by
    // straight lines and labelled as such.
    return straight();
  }
}

export type RouteLegs = {
  distanceM: number;
  durationS: number;
  legs: { distanceM: number; durationS: number }[];
  /** The driven line as [lng, lat] pairs, for drawing. Simplified. */
  path: [number, number][];
};

/**
 * Real driving distance and time along a sequence that has already been
 * chosen, chunked because Directions takes a bounded number of waypoints.
 *
 * Chunks overlap by one point so the joins are counted exactly once and no
 * leg is lost between them.
 */
export async function routeLegs(points: LngLat[]): Promise<RouteLegs | null> {
  if (points.length < 2) return { distanceM: 0, durationS: 0, legs: [], path: [] };
  const CHUNK = 24;
  const legs: { distanceM: number; durationS: number }[] = [];
  const path: [number, number][] = [];

  for (let start = 0; start < points.length - 1; start += CHUNK - 1) {
    const slice = points.slice(start, start + CHUNK);
    if (slice.length < 2) break;
    const coords = slice.map((c) => `${c.lng},${c.lat}`).join(";");
    const params = new URLSearchParams({
      // The shape of the drive, not only its length. Simplified rather than
      // full: this is drawn on a phone at city zoom, where every bend of
      // every side street is bytes nobody can see.
      overview: "simplified",
      geometries: "geojson",
      annotations: "distance,duration",
      access_token: token(),
    });
    const res = await fetch(`https://api.mapbox.com/directions/v5/mapbox/driving/${coords}?${params}`);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      routes?: {
        legs?: { distance?: number; duration?: number }[];
        geometry?: { coordinates?: [number, number][] };
      }[];
    };
    const got = json.routes?.[0]?.legs;
    if (!got) return null;
    for (const l of got) legs.push({ distanceM: Math.round(l.distance ?? 0), durationS: Math.round(l.duration ?? 0) });
    // Chunks overlap by one point, so the join would otherwise repeat it.
    const shape = json.routes?.[0]?.geometry?.coordinates ?? [];
    for (const c of path.length ? shape.slice(1) : shape) path.push(c);
  }

  return {
    distanceM: legs.reduce((s, l) => s + l.distanceM, 0),
    durationS: legs.reduce((s, l) => s + l.durationS, 0),
    legs,
    path,
  };
}
