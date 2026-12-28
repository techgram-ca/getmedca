import { requireManager } from "@getmed/core/auth";
import { Badge, EmptyState, Logo } from "@getmed/ui";
import { MapPin, Phone, Truck } from "lucide-react";
import { isStale } from "@getmed/core/drivers";
import { timeAgo } from "@getmed/core/format";
import { IN_FLIGHT_STATUSES, outstandingWork } from "@getmed/core/orders/state-machine";
import { businessDay } from "@getmed/core/format";
import { DriverLoad, type DriverLoad as Load } from "@/components/driver-load";
import { outstandingByDriver } from "@getmed/core/collections";

export const dynamic = "force-dynamic";

/**
 * Who is out, and how much each is carrying.
 *
 * Read-only on purpose: a dispatcher gives drivers work, an admin decides
 * who the drivers are. Their records hold licence and insurance documents.
 */
export default async function DriversPage() {
  const { db } = await requireManager();
  const today = businessDay();
  const [{ data: drivers }, { data: live }, { data: done }, { data: totals }] = await Promise.all([
    db.from("drivers").select("id, name, phone, email, active, last_location_at").order("active", { ascending: false }).order("name"),
    db.from("orders_dispatch").select("assigned_driver_id, status, pharmacy_id").in("status", [...IN_FLIGHT_STATUSES]),
    // Today's finished work, so the panel says what a driver has done and
    // not only what is left. Their day is the business day, not the
    // server's: a delivery at nine in the evening is still tonight's.
    db
      .from("orders_dispatch")
      .select("assigned_driver_id, status")
      .in("status", ["delivered", "failed"])
      .eq("finished_day", today),
    // One query for everyone rather than two per driver: see 0066.
    db.from("driver_delivery_totals").select("*"),
  ]);
  const record = new Map((totals ?? []).map((t) => [t.driver_id, t]));

  const load = new Map<string, number>();
  // Counted the same way the map's driver pins count: deliveries are
  // parcels, because each is its own door, and pickups are counters,
  // because five parcels at one shop is one stop to drive to.
  // What each driver is still holding for a pharmacy. Dispatch sees this
  // but cannot settle it: money in a car for a week is theirs to chase,
  // and a query about it is for an admin to close.
  const float = new Map((await outstandingByDriver({ db })).map((f) => [f.driverId, f]));

  const detail = new Map<string, Load & { stops: Set<string> }>();
  const of = (id: string) => {
    let d = detail.get(id);
    if (!d) {
      d = { pickupStops: 0, toCollect: 0, inVan: 0, onTheRoad: 0, delivered: 0, failed: 0, stops: new Set() };
      detail.set(id, d);
    }
    return d;
  };
  for (const o of live ?? []) {
    if (!o.assigned_driver_id) continue;
    load.set(o.assigned_driver_id, (load.get(o.assigned_driver_id) ?? 0) + 1);
    const d = of(o.assigned_driver_id);
    if (o.status === "picked_up") d.inVan += 1;
    if (o.status === "out_for_delivery") d.onTheRoad += 1;
    if (outstandingWork(o.status).pickup) {
      d.toCollect += 1;
      d.stops.add(o.pharmacy_id);
    }
  }
  for (const o of done ?? []) {
    if (!o.assigned_driver_id) continue;
    const d = of(o.assigned_driver_id);
    if (o.status === "delivered") d.delivered += 1;
    else d.failed += 1;
  }
  for (const d of detail.values()) d.pickupStops = d.stops.size;

  if (!(drivers ?? []).length) {
    return (
      <div className="p-4">
        <EmptyState icon={<Truck />} title="No drivers yet" description="An admin adds drivers in the GetMed admin portal." />
      </div>
    );
  }

  return (
    <div className="p-3">
      <ul className="list-none space-y-2">
        {(drivers ?? []).map((d) => {
          const n = load.get(d.id) ?? 0;
          return (
            <li key={d.id} className={`surface p-3.5 ${d.active ? "" : "opacity-60"}`}>
              <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">
                {d.name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink-950">{d.name}</p>
                <a href={`tel:${d.phone}`} className="mt-0.5 inline-flex items-center gap-1 text-xs text-ink-500 no-underline">
                  <Phone className="size-3" /> {d.phone}
                </a>
                {/* Only ever as good as the last time they had the app
                    open, and said so rather than implied. */}
                {d.last_location_at ? (
                  <p className={`mt-0.5 flex items-center gap-1 text-xs ${isStale(d.last_location_at) ? "text-ink-400" : "text-ink-500"}`}>
                    <MapPin className="size-3" /> Seen {timeAgo(d.last_location_at)}
                  </p>
                ) : null}
              </div>
              {d.active ? (
                <Badge tone={n > 0 ? "brand" : "neutral"}>{n} out</Badge>
              ) : (
                <Badge tone="neutral">Inactive</Badge>
              )}
              </div>
              {d.active ? (
                <DriverLoad
                  name={d.name}
                  load={{
                    pickupStops: detail.get(d.id)?.pickupStops ?? 0,
                    toCollect: detail.get(d.id)?.toCollect ?? 0,
                    inVan: detail.get(d.id)?.inVan ?? 0,
                    onTheRoad: detail.get(d.id)?.onTheRoad ?? 0,
                    delivered: detail.get(d.id)?.delivered ?? 0,
                    failed: detail.get(d.id)?.failed ?? 0,
                  }}
                  float={float.get(d.id) ?? null}
                  record={record.get(d.id) ?? null}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-4 flex items-center justify-center gap-2 text-xs text-ink-400">
        <Logo className="h-4 w-auto opacity-40" /> Drivers are managed by an admin
      </p>
    </div>
  );
}
