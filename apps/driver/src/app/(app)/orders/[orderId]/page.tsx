import Link from "next/link";
import { notFound } from "next/navigation";
import { Camera, MapPin, Navigation, Phone, Store, Users, XCircle } from "lucide-react";
import { requireDriver } from "@getmed/core/auth";
import { formatCurrency, shortId } from "@getmed/core/format";
import { Button, Card, CardContent, HandlingBadges, StatusBadge } from "@getmed/ui";
import { BackLink } from "@/components/back-link";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";
import { PickupButton } from "@/components/pickup-button";
import { StartDeliveryButton } from "@/components/start-delivery-button";
import { directionsUrl, staticMap } from "@/lib/maps";
import { cashTag } from "@getmed/core/orders/collection";

export default async function DriverOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { driver, db } = await requireDriver();
  const { data: o } = await db.from("orders_driver").select("*").eq("id", orderId).eq("assigned_driver_id", driver.id).maybeSingle();
  if (!o) notFound();
  const deliveryAddr = [o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", ");
  const dropMap = staticMap(o.delivery_lat, o.delivery_lng);
  const active = IN_FLIGHT_STATUSES.includes(o.status);
  const handling = {
    requiresRefrigeration: o.requires_refrigeration,
    hasNarcotics: o.has_narcotics,
    cashToCollect: cashTag(o.cash_to_collect),
    collectPrescription: o.collect_prescription,
  };

  return (
    <div className="space-y-4">
      <BackLink href="/" label="Back to orders" className="-mt-1" />
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="font-mono text-lg font-semibold">{shortId(o.id)}</h1>
          {/* The number written on the bag, which is what the driver is
              hunting for in the back of the van — the reference above it is
              for reading down a phone line to the office. */}
          {o.bag_number != null ? (
            <span className="flex shrink-0 items-center gap-1 rounded-lg bg-brand-100 px-2 py-1 text-xs font-bold text-brand-800">
              <span className="font-medium uppercase tracking-wide opacity-70">Bag</span>
              {o.bag_number}
            </span>
          ) : null}
        </div>
        <StatusBadge status={o.status} />
      </div>

      {/* One card, not two. The pickup had its own card with its own map and
          its own Navigate button, which is the right screen for a driver on
          their way to a counter and dead weight for one standing at a door
          with the parcel already in hand. What survives of it is the only
          part still useful there: who to ring if something is wrong with
          what they are holding. */}
      <Card>
        {dropMap ? <img src={dropMap} alt="" className="h-40 w-full rounded-t-2xl object-cover" /> : null}
        <CardContent>
          <p className="flex items-start gap-1.5 text-lg font-semibold leading-snug text-ink-950">
            <MapPin className="mt-1 size-4 shrink-0 text-ink-400" />
            <span>{deliveryAddr}</span>
          </p>
          <p className="mt-1 text-xs font-medium uppercase tracking-wide text-ink-500">{o.patient_name}</p>
          <HandlingBadges className="mt-3" handling={handling} />
          {o.delivery_notes ? <p className="mt-2 rounded-lg bg-accent-50 px-3 py-2 text-sm text-accent-800">{o.delivery_notes}</p> : null}
          {o.driver_notes ? (
            <p className="mt-2 rounded-lg bg-accent-50 px-3 py-2 text-sm text-accent-800">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-accent-700">From the pharmacy</span>
              {o.driver_notes}
            </p>
          ) : null}
          <div className="mt-3 flex gap-2">
            <Button asChild size="sm" variant="outline" className="flex-1"><a href={directionsUrl(deliveryAddr, o.delivery_lat, o.delivery_lng)} target="_blank" rel="noreferrer"><Navigation /> Navigate</a></Button>
            <Button asChild size="sm" variant="outline" className="flex-1"><a href={`tel:${o.patient_phone}`}><Phone /> Call patient</a></Button>
          </div>

          <div className="mt-4 flex items-center gap-2 border-t border-ink-100 pt-3">
            <Store className="size-4 shrink-0 text-ink-400" />
            <span className="min-w-0 flex-1 truncate text-sm text-ink-600">From {o.pharmacy_name}</span>
            {o.pharmacy_phone ? (
              <Button asChild size="sm" variant="ghost" className="shrink-0">
                <a href={`tel:${o.pharmacy_phone}`}><Phone /> Call</a>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {active ? (
        <div className="space-y-2">
          {o.status === "assigned" ? (
            <PickupButton
              orderId={o.id}
              bagNumber={o.bag_number}
              patientName={o.patient_name}
              handling={handling}
            />
          ) : null}
          {o.status === "picked_up" ? <StartDeliveryButton orderId={o.id} /> : null}
          {o.status === "out_for_delivery" ? (
            <>
              <Button asChild size="lg" className="w-full"><Link href={`/orders/${o.id}/deliver`}><Camera /> Complete delivery</Link></Button>
              <Button asChild size="lg" variant="outline" className="w-full"><Link href={`/orders/${o.id}/fail`}><XCircle /> Delivery failed</Link></Button>
            </>
          ) : null}
          {/* Collected, not yet set off with. Once the patient has been
              told it is on its way, swapping drivers is dispatch's call. */}
          {o.status === "picked_up" ? (
            <Button asChild variant="ghost" className="w-full"><Link href={`/orders/${o.id}/reassign`}><Users /> Hand over to another driver</Link></Button>
          ) : null}
        </div>
      ) : (
        <p className="text-center text-sm text-ink-500">This delivery is complete.</p>
      )}
    </div>
  );
}
