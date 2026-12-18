import { requireManager } from "@getmed/core/auth";
import { formatCurrency } from "@getmed/core/format";
import { DispatchMap, type MapPoint } from "@/components/dispatch-map";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";

export const dynamic = "force-dynamic";

/**
 * Every pickup and drop still in play, on one map.
 *
 * Shows what is outstanding and what is out, never what is finished — a map
 * of this morning's completed deliveries is a picture of work nobody can do
 * anything about.
 */
export default async function MapPage() {
  const { db } = await requireManager();
  const { data: rows } = await db
    .from("orders_dispatch")
    .select("*")
    .in("status", ["ready_for_delivery", ...IN_FLIGHT_STATUSES]);

  const points: MapPoint[] = [];
  const seenPharmacies = new Set<string>();
  for (const r of rows ?? []) {
    if (r.pharmacy_lat != null && r.pharmacy_lng != null && !seenPharmacies.has(r.pharmacy_id)) {
      seenPharmacies.add(r.pharmacy_id);
      points.push({
        kind: "pickup",
        id: `p-${r.pharmacy_id}`,
        lat: r.pharmacy_lat,
        lng: r.pharmacy_lng,
        pharmacyName: r.pharmacy_name ?? "Pharmacy",
        address: r.pharmacy_address ?? "",
        driverName: null,
        status: null,
        orderId: null,
        bagNumber: null,
        handling: null,
      });
    }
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
        orderId: r.id,
        bagNumber: r.bag_number,
        handling: {
          requiresRefrigeration: r.requires_refrigeration,
          hasNarcotics: r.has_narcotics,
          cashToCollect: r.cash_to_collect != null ? formatCurrency(Number(r.cash_to_collect)) : null,
        },
      });
    }
  }

  // Deliveries with no geocode cannot be drawn, and silently leaving them off
  // a map a dispatcher is working from would be worse than saying so.
  const missing = (rows ?? []).filter((r) => r.delivery_lat == null || r.delivery_lng == null).length;

  return <DispatchMap points={points} token={process.env.NEXT_PUBLIC_MAPBOX_TOKEN} missing={missing} />;
}
