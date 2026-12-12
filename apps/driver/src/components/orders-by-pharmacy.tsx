"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Banknote, Check, ChevronRight, MapPin, Navigation, Package, Pill, Snowflake } from "lucide-react";
import { formatCurrency } from "@getmed/core/format";
import { Alert, Badge, Button, Dialog, DialogContent, EmptyState, toast } from "@getmed/ui";
import { pickUpAll } from "@/lib/actions/route";
import { directionsUrl } from "@/lib/maps";

export type DriverOrder = {
  id: string;
  patientName: string;
  address: string;
  notes: string | null;
  bagNumber: number | null;
  status: string;
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null };
};

export type PharmacyGroup = {
  pharmacyId: string;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  orders: DriverOrder[];
};

export function OrdersByPharmacy({ groups, inCar }: { groups: PharmacyGroup[]; inCar: DriverOrder[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Shown straight after collecting: the numbers to write on the bags.
  const [justPicked, setJustPicked] = useState<{ bagNumber: number; name: string }[] | null>(null);

  const collect = (g: PharmacyGroup) => {
    setBusyId(g.pharmacyId);
    start(async () => {
      const r = await pickUpAll(g.pharmacyId);
      setBusyId(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (r.picked.length === 0) {
        toast.error("Nothing left to collect here");
        router.refresh();
        return;
      }
      const byId = new Map(g.orders.map((o) => [o.id, o.patientName]));
      setJustPicked(r.picked.map((p) => ({ bagNumber: p.bagNumber, name: byId.get(p.orderId) ?? "Parcel" })));
      router.refresh();
    });
  };

  if (groups.length === 0 && inCar.length === 0) {
    return (
      <EmptyState
        icon={<Package />}
        title="Nothing assigned"
        description="New deliveries appear here as soon as they are assigned to you."
      />
    );
  }

  return (
    <div className="space-y-5">
      {groups.length > 0 ? (
        <section>
          <h1 className="mb-2 text-lg font-semibold">
            To collect <span className="text-ink-400">({groups.reduce((n, g) => n + g.orders.length, 0)})</span>
          </h1>
          <ul className="space-y-3">
            {groups.map((g) => (
              <li key={g.pharmacyId} className="surface overflow-hidden">
                <div className="p-4 pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink-950">{g.name}</p>
                      <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-500">
                        <MapPin className="mt-0.5 size-3 shrink-0" />
                        <span>{g.address ?? "No address"}</span>
                      </p>
                    </div>
                    <Badge tone="brand">{g.orders.length}</Badge>
                  </div>

                  <ul className="mt-3 space-y-1.5 border-t border-ink-100 pt-3">
                    {g.orders.map((o) => (
                      <li key={o.id} className="text-sm">
                        <span className="font-medium text-ink-800">{o.patientName}</span>
                        <span className="block truncate text-xs text-ink-500">{o.address}</span>
                        <Handling handling={o.handling} />
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex gap-2 border-t border-ink-100 p-3">
                  <Button
                    className="flex-1"
                    loading={pending && busyId === g.pharmacyId}
                    loadingText="Collecting…"
                    onClick={() => collect(g)}
                  >
                    <Package /> Pick up all {g.orders.length}
                  </Button>
                  {g.lat != null && g.lng != null ? (
                    <Button asChild variant="outline" aria-label={`Directions to ${g.name}`}>
                      <a href={directionsUrl(g.address ?? g.name, g.lat, g.lng)} target="_blank" rel="noreferrer">
                        <Navigation />
                      </a>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {inCar.length > 0 ? (
        <section>
          <h2 className="mb-2 text-lg font-semibold">
            In your car <span className="text-ink-400">({inCar.length})</span>
          </h2>
          <ul className="space-y-2">
            {inCar.map((o) => (
              <li key={o.id}>
                <Link href={`/orders/${o.id}`} className="surface flex items-center gap-3 p-3.5 no-underline transition-soft active:scale-[0.99]">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-base font-bold text-brand-800">
                    {o.bagNumber ?? "–"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink-950">{o.patientName}</span>
                    <span className="block truncate text-xs text-ink-500">{o.address}</span>
                    <Handling handling={o.handling} />
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-ink-400" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* The one moment the numbers matter: parcels are in hand and a pen is
          the next thing the driver reaches for. */}
      <Dialog open={justPicked !== null} onOpenChange={(o) => !o && setJustPicked(null)}>
        <DialogContent title="Write these on the bags" className="max-w-sm">
          <Alert tone="info">Each parcel keeps this number all day, whatever order you end up driving in.</Alert>
          <ul className="mt-3 space-y-2">
            {(justPicked ?? []).map((p) => (
              <li key={p.bagNumber} className="flex items-center gap-3 rounded-xl border border-ink-200 p-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-600 text-lg font-bold text-white">
                  {p.bagNumber}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink-900">{p.name}</span>
              </li>
            ))}
          </ul>
          <Button className="mt-4 w-full" onClick={() => setJustPicked(null)}>
            <Check /> Written
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Handling({ handling }: { handling: DriverOrder["handling"] }) {
  const items = [
    handling.refrigeration ? { icon: Snowflake, label: "Cold chain" } : null,
    handling.narcotics ? { icon: Pill, label: "Narcotics" } : null,
    handling.cash ? { icon: Banknote, label: `Collect ${formatCurrency(Number(handling.cash))}` } : null,
  ].filter((x): x is { icon: typeof Snowflake; label: string } => !!x);
  if (!items.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1.5">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1 rounded-full bg-warning-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
          <i.icon className="size-3" /> {i.label}
        </span>
      ))}
    </span>
  );
}
