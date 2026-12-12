import type { OrderDispatchRow } from "@getmed/db/types";
import type { DispatchStop, DispatchTask } from "@getmed/core/orders/dispatch";

/** The row shape the view hands back, turned into what the board draws. */
export function toStop(r: OrderDispatchRow): DispatchStop & { pharmacy: DispatchTask["pharmacy"] } {
  return {
    orderId: r.id,
    // Short enough to read down a phone line, and the same eight characters
    // the admin portal shows for the same order.
    reference: r.id.slice(0, 8),
    patientName: r.patient_name,
    address: r.delivery_address_line,
    city: r.delivery_city,
    postalCode: r.delivery_postal_code,
    notes: r.delivery_notes,
    zone: r.delivery_type,
    status: r.status,
    lat: r.delivery_lat,
    lng: r.delivery_lng,
    handling: {
      refrigeration: r.requires_refrigeration,
      narcotics: r.has_narcotics,
      cash: r.cash_to_collect,
    },
    driver: r.assigned_driver_id && r.driver_name ? { id: r.assigned_driver_id, name: r.driver_name } : null,
    readyAt: r.ready_at,
    pharmacy: {
      id: r.pharmacy_id,
      name: r.pharmacy_name ?? "Pharmacy",
      address: r.pharmacy_address,
      lat: r.pharmacy_lat,
      lng: r.pharmacy_lng,
    },
  };
}

/** `YYYY-MM-DD` for the dispatcher's own calendar, not UTC's. */
export function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
