import { requireManager } from "@getmed/core/auth";
import { businessDay } from "@getmed/core/format";
import { formatCurrency } from "@getmed/core/format";
import { DispatchMap, type DriverPin, type MapPoint } from "@/components/dispatch-map";
import { IN_FLIGHT_STATUSES, outstandingWork } from "@getmed/core/orders/state-machine";
import { cashTag } from "@getmed/core/orders/collection";

export const dynamic = "force-dynamic";

/**
 * Every pickup and drop still in play, on one map.
 *
 * Shows what is outstanding and what is out, never what is finished — a map
 * of this morning's completed deliveries is a picture of work nobody can do
 * anything about.
 */
export default async function MapPage({
  searchParams,
}: {
  searchParams: Promise<{ hide?: string }>;
}) {
  const { hide } = await searchParams;
  const { db } = await requireManager();
  const [{ data: rows }, { data: driverRows, error: driverErr }] = await Promise.all([
    db.from("orders_dispatch").select("*").in("status", ["ready_for_delivery", ...IN_FLIGHT_STATUSES]),
    // Active drivers who have ever reported a position. One that never has
    // — permission refused, or the app not opened since this shipped — is
    // simply not on the map, which says less but nothing untrue.
    db
      .from("drivers")
      .select("id, name, last_lat, last_lng, last_location_at, last_location_accuracy_m")
      .eq("active", true)
      .not("last_location_at", "is", null),
  ]);

  // A failed query here returns no rows, which looks exactly like no driver
  // having reported yet. On a deployment whose database has not had the
  // location columns added, that silence is the whole symptom — so say it.
  if (driverErr) console.error("driver positions unavailable", driverErr.message);

  const points: MapPoint[] = [];

  // One pickup per counter, and only while something of theirs is still on
  // it. A parcel that is picked up or out for delivery is in a van, so the
  // counter it came from is not a stop any more — leaving its pin up had a
  // dispatcher looking at collections that were already done, which showed
  // most plainly after a handover, when they went back to the map.
  const toCollect = new Map<string, { name: string; address: string; lat: number; lng: number; count: number }>();
  for (const r of rows ?? []) {
    if (r.status !== "ready_for_delivery" && r.status !== "assigned") continue;
    if (r.pharmacy_lat == null || r.pharmacy_lng == null) continue;
    const got = toCollect.get(r.pharmacy_id);
    if (got) {
      got.count += 1;
      continue;
    }
    toCollect.set(r.pharmacy_id, {
      name: r.pharmacy_name ?? "Pharmacy",
      address: r.pharmacy_address ?? "",
      lat: r.pharmacy_lat,
      lng: r.pharmacy_lng,
      count: 1,
    });
  }
  for (const [pharmacyId, p] of toCollect) {
    points.push({
      kind: "pickup",
      id: `p-${pharmacyId}`,
      lat: p.lat,
      lng: p.lng,
      pharmacyName: p.name,
      address: p.address,
      driverName: null,
      status: null,
      patientName: null,
      parcelCount: p.count,
      orderId: null,
      dispatchDay: null,
      bagNumber: null,
      handling: null,
    });
  }

  for (const r of rows ?? []) {
    if (r.delivery_lat != null && r.delivery_lng != null) {
      points.push({
        kind: "delivery",
        id: `d-${r.id}`,
        lat: r.delivery_lat,
        lng: r.delivery_lng,
        pharmacyName: r.pharmacy_name ?? "Pharmacy",
        address: [r.delivery_address_line, r.delivery_city, r.delivery_postal_code].filter(Boolean).join(", "),
        driverName: r.driver_name,
        status: r.status,
        parcelCount: 0,
        patientName: r.patient_name,
        orderId: r.id,
        dispatchDay: r.dispatch_day,
        bagNumber: r.bag_number,
        handling: {
          requiresRefrigeration: r.requires_refrigeration,
          hasNarcotics: r.has_narcotics,
          cashToCollect: cashTag(r.cash_to_collect),
          collectPrescription: r.collect_prescription,
        },
      });
    }
  }

  // Deliveries with no geocode cannot be drawn, and silently leaving them off
  // a map a dispatcher is working from would be worse than saying so.
  const missing = (rows ?? []).filter((r) => r.delivery_lat == null || r.delivery_lng == null).length;

  // What each driver still has to do, so the pin answers "can they take
  // another" as well as "where are they". Deliveries are parcels, because
  // each is its own door. Pickups are counters, because five parcels
  // waiting at one pharmacy is one stop to drive to — the same thing the
  // Pickups filter counts, so the two numbers agree.
  const pickupStops = new Map<string, Set<string>>();
  const deliveries = new Map<string, number>();
  for (const r of rows ?? []) {
    if (!r.assigned_driver_id) continue;
    const owes = outstandingWork(r.status);
    if (owes.delivery) deliveries.set(r.assigned_driver_id, (deliveries.get(r.assigned_driver_id) ?? 0) + 1);
    if (owes.pickup) {
      const seen = pickupStops.get(r.assigned_driver_id) ?? new Set<string>();
      seen.add(r.pharmacy_id);
      pickupStops.set(r.assigned_driver_id, seen);
    }
  }

  const drivers: DriverPin[] = (driverRows ?? [])
    .filter((d) => d.last_lat != null && d.last_lng != null && d.last_location_at != null)
    .map((d) => ({
      id: d.id,
      name: d.name,
      lat: d.last_lat!,
      lng: d.last_lng!,
      at: d.last_location_at!,
      activePickups: pickupStops.get(d.id)?.size ?? 0,
      activeDeliveries: deliveries.get(d.id) ?? 0,
    }));

  return (
    <DispatchMap
      points={points}
      drivers={drivers}
      token={process.env.NEXT_PUBLIC_MAPBOX_TOKEN}
      missing={missing}
      today={businessDay()}
      hidden={(hide ?? "").split(",").filter(Boolean)}
      driverNote={
        driverErr
          ? "Driver positions cannot be read on this deployment. The database is missing the location columns — run the outstanding migration."
          : null
      }
    />
  );
}
