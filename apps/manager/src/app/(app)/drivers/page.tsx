import { requireManager } from "@getmed/core/auth";
import { Badge, EmptyState, Logo } from "@getmed/ui";
import { MapPin, Phone, Truck } from "lucide-react";
import { isStale } from "@getmed/core/drivers";
import { timeAgo } from "@getmed/core/format";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";

export const dynamic = "force-dynamic";

/**
 * Who is out, and how much each is carrying.
 *
 * Read-only on purpose: a dispatcher gives drivers work, an admin decides
 * who the drivers are. Their records hold licence and insurance documents.
 */
export default async function DriversPage() {
  const { db } = await requireManager();
  const [{ data: drivers }, { data: live }] = await Promise.all([
    db.from("drivers").select("id, name, phone, email, active, last_location_at").order("active", { ascending: false }).order("name"),
    db.from("orders_dispatch").select("assigned_driver_id, status").in("status", [...IN_FLIGHT_STATUSES]),
  ]);

  const load = new Map<string, number>();
  for (const o of live ?? []) {
    if (o.assigned_driver_id) load.set(o.assigned_driver_id, (load.get(o.assigned_driver_id) ?? 0) + 1);
  }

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
            <li key={d.id} className={`surface flex items-center gap-3 p-3.5 ${d.active ? "" : "opacity-60"}`}>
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
