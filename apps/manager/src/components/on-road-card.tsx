"use client";

import Link from "next/link";
import { MapPin, Phone, Store, Truck } from "lucide-react";
import { Badge, Button, SlideRail, cn, slideItem } from "@getmed/ui";
import { formatDateOnly } from "@getmed/core/format";

export type OnRoadDelivery = {
  orderId: string;
  pharmacyName: string;
  pharmacyPhone: string | null;
  patientName: string;
  patientPhone: string | null;
  address: string;
  driverName: string | null;
  /** The day it was raised on, to mark the ones that have run over. */
  dispatchDay: string;
};

/**
 * Everything in a van right now, on one card at the top of today.
 *
 * Deliberately not filtered by the date above it. The rest of the board
 * answers "what was raised on this day"; this answers "what is out there
 * at this moment", and those are different questions. A parcel raised on
 * Tuesday and still undelivered on Thursday is out NOW — filing it under
 * Tuesday, where nobody is looking, is how it goes another night
 * unnoticed. So it appears here whatever day it belongs to, and the ones
 * that have run over say so.
 *
 * Both numbers are on it because a dispatcher chasing one of these is
 * ringing somebody within seconds: the patient, to ask if anyone came, or
 * the counter, to check what actually went out. No bag number — that is
 * for the driver holding the parcel, not for the person on the phone.
 */
export function OnRoadCard({ deliveries, today }: { deliveries: OnRoadDelivery[]; today: string }) {
  const late = deliveries.filter((d) => d.dispatchDay < today).length;

  return (
    <section className="surface overflow-hidden border-warning-500/50">
      <div className="flex items-start justify-between gap-3 p-4 pb-2.5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold text-ink-950">
            <Truck className="size-4 shrink-0 text-amber-700" />
            Delivering now
          </h2>
          <p className="mt-0.5 text-xs text-ink-500">
            {deliveries.length} {deliveries.length === 1 ? "parcel is" : "parcels are"} in a van, whatever day they
            were raised
          </p>
        </div>
        {late > 0 ? <Badge tone="danger">{late} from an earlier day</Badge> : null}
      </div>

      <SlideRail count={deliveries.length} tone="active">
        {deliveries.map((d) => {
          const overdue = d.dispatchDay < today;
          return (
            <div
              key={d.orderId}
              className={cn(
                slideItem(deliveries.length),
                "flex flex-col rounded-xl border p-3",
                overdue ? "border-danger-500/50 bg-danger-50/40" : "border-warning-500/30 bg-white",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-500">
                  <Store className="size-3 shrink-0" />
                  <span className="truncate">{d.pharmacyName}</span>
                </span>
                {overdue ? (
                  <span className="shrink-0 rounded bg-danger-100 px-1.5 py-0.5 text-[11px] font-bold text-red-800">
                    {formatDateOnly(d.dispatchDay)}
                  </span>
                ) : null}
              </div>

              <Link
                href={`/orders/${d.orderId}`}
                className="mt-2 block text-sm font-semibold text-ink-950 no-underline hover:text-brand-700"
              >
                {d.patientName}
              </Link>
              <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-500">
                <MapPin className="mt-0.5 size-3 shrink-0" />
                <span>{d.address}</span>
              </p>

              <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-amber-800">
                <Truck className="size-4 shrink-0" />
                <span className="truncate">{d.driverName ?? "No driver"}</span>
              </p>

              <div className="mt-auto flex gap-2 pt-3">
                <CallButton label="Patient" phone={d.patientPhone} who={d.patientName} />
                <CallButton label="Pharmacy" phone={d.pharmacyPhone} who={d.pharmacyName} />
              </div>
            </div>
          );
        })}
      </SlideRail>
    </section>
  );
}

/** Greyed rather than missing, so the row keeps its shape across a swipe. */
function CallButton({ label, phone, who }: { label: string; phone: string | null; who: string }) {
  if (!phone) {
    return (
      <Button size="sm" variant="outline" className="flex-1" disabled>
        <Phone /> {label}
      </Button>
    );
  }
  return (
    <Button asChild size="sm" variant="outline" className="flex-1">
      <a href={`tel:${phone}`} aria-label={`Call ${who}`}>
        <Phone /> {label}
      </a>
    </Button>
  );
}
