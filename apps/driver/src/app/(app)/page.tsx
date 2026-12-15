import { requireDriver } from "@getmed/core/auth";
import { OrdersByPharmacy, type PharmacyGroup, type DriverOrder } from "@/components/orders-by-pharmacy";

export const dynamic = "force-dynamic";

/**
 * What to collect, and what is already in the car.
 *
 * Grouped by pharmacy because that is how collecting happens: a driver
 * stands at one counter and takes everything waiting there. A flat list of
 * orders makes them find the same pharmacy five times.
 */
export default async function OrdersPage() {
  const { driver, db } = await requireDriver();
  const { data } = await db
    .from("orders_dispatch")
    .select("*")
    .eq("assigned_driver_id", driver.id)
    .in("status", ["assigned", "picked_up"]);

  const orders = data ?? [];
  const toOrder = (o: (typeof orders)[number]): DriverOrder => ({
    id: o.id,
    patientName: o.patient_name,
    address: [o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", "),
    notes: o.delivery_notes,
    bagNumber: o.bag_number,
    status: o.status,
    handling: {
      refrigeration: o.requires_refrigeration,
      narcotics: o.has_narcotics,
      cash: o.cash_to_collect,
      prescription: o.collect_prescription,
    },
  });

  const groups = new Map<string, PharmacyGroup>();
  // Only `assigned` reaches here — the query above asks for assigned and
  // picked_up — but saying so beats a condition that implies a third
  // state the driver never sees.
  for (const o of orders.filter((x) => x.status === "assigned")) {
    let g = groups.get(o.pharmacy_id);
    if (!g) {
      g = {
        pharmacyId: o.pharmacy_id,
        name: o.pharmacy_name ?? "Pharmacy",
        address: o.pharmacy_address,
        lat: o.pharmacy_lat,
        lng: o.pharmacy_lng,
        orders: [],
      };
      groups.set(o.pharmacy_id, g);
    }
    g.orders.push(toOrder(o));
  }

  const inCar = orders.filter((o) => o.status === "picked_up").map(toOrder);

  return (
    <OrdersByPharmacy
      groups={[...groups.values()].sort((a, b) => a.name.localeCompare(b.name))}
      inCar={inCar.sort((a, b) => (a.bagNumber ?? 1e9) - (b.bagNumber ?? 1e9))}
    />
  );
}
