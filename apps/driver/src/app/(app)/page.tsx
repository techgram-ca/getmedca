import { requireDriver } from "@getmed/core/auth";
import { businessDay } from "@getmed/core/format";
import { handoversForDriver } from "@getmed/core/orders";
import { heldByDriverPerPharmacy } from "@getmed/core/collections";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";
import { OrdersByPharmacy, type PharmacyGroup, type DriverOrder } from "@/components/orders-by-pharmacy";

export const dynamic = "force-dynamic";

/**
 * The round, in the order the day happens: what is already out, what is in
 * the car waiting to go, and what still has to be collected.
 *
 * Grouped by pharmacy only where collecting happens, because that is how
 * collecting happens: a driver stands at one counter and takes everything
 * waiting there. Once the parcels are in the car the counter stops mattering
 * — they are driving to addresses now — so the other two sections are flat.
 */
export default async function OrdersPage() {
  const { driver, db } = await requireDriver();
  const [{ data }, handovers, { data: others }, held] = await Promise.all([
    db
      .from("orders_dispatch")
      .select("*")
      .eq("assigned_driver_id", driver.id)
      .in("status", [...IN_FLIGHT_STATUSES]),
    handoversForDriver(driver.id, { db }),
    db
      .from("drivers")
      .select("id, name, phone, vehicle_make, vehicle_model")
      .eq("active", true)
      .neq("id", driver.id)
      .order("name"),
    heldByDriverPerPharmacy(driver.id, { db }),
  ]);

  const orders = data ?? [];
  const toOrder = (o: (typeof orders)[number]): DriverOrder => ({
    id: o.id,
    patientName: o.patient_name,
    address: [o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", "),
    notes: o.delivery_notes,
    driverNotes: o.driver_notes,
    bagNumber: o.bag_number,
    status: o.status,
    pharmacyName: o.pharmacy_name,
    lat: o.delivery_lat,
    lng: o.delivery_lng,
    handling: {
      refrigeration: o.requires_refrigeration,
      narcotics: o.has_narcotics,
      cash: o.cash_to_collect,
      prescription: o.collect_prescription,
    },
    dispatchDay: o.dispatch_day,
  });

  // The counters this round collects from, so a card can say whether one
  // is still open and give the driver a number to ring. Read from the
  // pharmacies table rather than the dispatch view, which carries neither.
  const counterIds = [...new Set(orders.filter((o) => o.status === "assigned").map((o) => o.pharmacy_id))];
  const { data: counters } = counterIds.length
    ? await db.from("pharmacies").select("id, phone, hours").in("id", counterIds)
    : { data: [] };
  const counterById = new Map((counters ?? []).map((c) => [c.id, c]));

  const groups = new Map<string, PharmacyGroup>();
  for (const o of orders.filter((x) => x.status === "assigned")) {
    let g = groups.get(o.pharmacy_id);
    if (!g) {
      g = {
        pharmacyId: o.pharmacy_id,
        name: o.pharmacy_name ?? "Pharmacy",
        address: o.pharmacy_address,
        lat: o.pharmacy_lat,
        lng: o.pharmacy_lng,
        phone: counterById.get(o.pharmacy_id)?.phone ?? null,
        hours: counterById.get(o.pharmacy_id)?.hours ?? null,
        orders: [],
      };
      groups.set(o.pharmacy_id, g);
    }
    g.orders.push(toOrder(o));
  }

  const byBag = (a: DriverOrder, b: DriverOrder) => (a.bagNumber ?? 1e9) - (b.bagNumber ?? 1e9);
  const delivering = orders.filter((o) => o.status === "out_for_delivery").map(toOrder).sort(byBag);
  const inCar = orders.filter((o) => o.status === "picked_up").map(toOrder).sort(byBag);

  return (
    <OrdersByPharmacy
      delivering={delivering}
      groups={[...groups.values()].sort((a, b) => a.name.localeCompare(b.name))}
      inCar={inCar}
      handovers={handovers}
      today={businessDay()}
      drivers={others ?? []}
      // Not a hard-coded number: an office that moves gets a new one, and a
      // driver told to "call dispatch" with no number to tap is being told
      // nothing. Unset, the cards say to call and show no button.
      dispatchPhone={process.env.NEXT_PUBLIC_DISPATCH_PHONE ?? null}
      held={held}
    />
  );
}
