import { requireDriver } from "@getmed/core/auth";
import { formatCurrency } from "@getmed/core/format";
import { loadDriverRoute } from "@getmed/core/routing";
import { DriverMap, type DriverMapPoint } from "@/components/driver-map";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";
import { IN_CAR_STATUSES } from "@getmed/core/orders/state-machine";

export const dynamic = "force-dynamic";

/**
 * Everything the driver has to reach today.
 *
 * Built from the manifest rather than from the stored round, so the map is
 * right before anyone has optimized anything. Where a round does exist, its
 * numbers are laid over the same points — the map and the route list must
 * never disagree about which stop is third.
 */
export default async function MapPage() {
  const { driver, db } = await requireDriver();

  const [{ data: rows }, view] = await Promise.all([
    db.from("orders_dispatch").select("*").eq("assigned_driver_id", driver.id).in("status", [...IN_FLIGHT_STATUSES]),
    loadDriverRoute(db, driver.id),
  ]);

  const seqByOrder = new Map<string, number>();
  const seqByPharmacy = new Map<string, number>();
  // Held out of the round. Still on the map — the driver may well go there
  // later — but outside the numbering, which is the order of the round.
  const outOrders = new Set<string>();
  const outPharmacies = new Set<string>();
  for (const s of view.stops) {
    if (s.excluded) {
      if (s.kind === "delivery" && s.orderId) outOrders.add(s.orderId);
      if (s.kind === "pickup" && s.pharmacyId) outPharmacies.add(s.pharmacyId);
      continue;
    }
    if (s.seq == null) continue;
    if (s.kind === "delivery" && s.orderId) seqByOrder.set(s.orderId, s.seq);
    if (s.kind === "pickup" && s.pharmacyId) seqByPharmacy.set(s.pharmacyId, s.seq);
  }

  const points: DriverMapPoint[] = [];

  // One pickup per counter, and only while something of theirs is still on
  // it: a pharmacy already emptied is a stop the driver should not drive to.
  const toCollect = new Map<string, { name: string; address: string; lat: number; lng: number; count: number }>();
  for (const r of rows ?? []) {
    if (r.status !== "assigned" || r.pharmacy_lat == null || r.pharmacy_lng == null) continue;
    const got = toCollect.get(r.pharmacy_id);
    if (got) got.count += 1;
    else {
      toCollect.set(r.pharmacy_id, {
        name: r.pharmacy_name ?? "Pharmacy",
        address: r.pharmacy_address ?? "",
        lat: r.pharmacy_lat,
        lng: r.pharmacy_lng,
        count: 1,
      });
    }
  }
  for (const [pharmacyId, p] of toCollect) {
    points.push({
      id: `pickup:${pharmacyId}`,
      kind: "pickup",
      lat: p.lat,
      lng: p.lng,
      title: p.name,
      address: p.address,
      seq: seqByPharmacy.get(pharmacyId) ?? null,
      excluded: outPharmacies.has(pharmacyId),
      bagNumber: null,
      parcelCount: p.count,
      inCar: false,
      done: false,
      orderId: null,
      status: null,
      handling: null,
    });
  }

  for (const r of rows ?? []) {
    if (r.delivery_lat == null || r.delivery_lng == null) continue;
    points.push({
      id: `delivery:${r.id}`,
      kind: "delivery",
      lat: r.delivery_lat,
      lng: r.delivery_lng,
      title: r.patient_name ?? "Delivery",
      address: [r.delivery_address_line, r.delivery_city, r.delivery_postal_code].filter(Boolean).join(", "),
      seq: seqByOrder.get(r.id) ?? null,
      excluded: outOrders.has(r.id),
      bagNumber: r.bag_number,
      parcelCount: 0,
      inCar: IN_CAR_STATUSES.includes(r.status),
      done: false,
      orderId: r.id,
      status: r.status,
      handling: {
        requiresRefrigeration: r.requires_refrigeration,
        hasNarcotics: r.has_narcotics,
        cashToCollect: r.cash_to_collect != null ? formatCurrency(Number(r.cash_to_collect)) : null,
      },
    });
  }

  // Stops a person added by hand — a handover point, a depot — belong on the
  // map too, or the driver's own additions are invisible on the tab they
  // navigate from.
  for (const s of view.stops) {
    if (s.kind !== "waypoint" || s.lat == null || s.lng == null) continue;
    points.push({
      id: s.id,
      kind: "waypoint",
      lat: s.lat,
      lng: s.lng,
      title: s.label,
      address: s.addressLine ?? "",
      seq: s.seq,
      excluded: false,
      bagNumber: null,
      parcelCount: 0,
      inCar: false,
      // A waypoint the driver has ticked off leaves the round altogether,
      // so one that is still here is still to be driven to.
      done: false,
      orderId: null,
      status: null,
      handling: null,
    });
  }

  const missing = (rows ?? []).filter((r) => r.delivery_lat == null || r.delivery_lng == null).length;

  return <DriverMap points={points} token={process.env.NEXT_PUBLIC_MAPBOX_TOKEN} missing={missing} />;
}
