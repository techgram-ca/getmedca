import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldOff } from "lucide-react";
import { requireAdmin } from "@getmed/core/auth";
import { formatCurrency, formatDate, formatDistance, formatDuration, orderTypeLabel, shortId, statusLabel } from "@getmed/core/format";
import { describeEvent, loadDeliveryProof, orderCharges, pendingHandoverForOrder } from "@getmed/core/orders";
import { zoneLabel, resolvePricing } from "@getmed/core/pricing";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, DeliveryProofCard, HandlingBadges, PageHeader, StatusBadge } from "@getmed/ui";
import { DeliveryDistance } from "@/components/delivery-distance";
import { DeliveryZonePicker } from "@/components/delivery-zone-picker";
import { DriverAssign } from "@/components/driver-assign";
import { EscalationForm } from "@/components/escalation-form";
import { RetryDelivery } from "@/components/retry-delivery";
import { adminOrders, escalationReason, withNames } from "@/lib/queries";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";

export default async function AdminOrderDetail({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { db } = await requireAdmin();
  const { data: row } = await adminOrders(db).eq("id", orderId).maybeSingle();
  if (!row) notFound();

  // One round trip for everything the page needs. These used to run in three
  // waves — names, then the four below, then pricing — and each wave paid the
  // full latency to the database before the next could start.
  const [[o], { data: events }, { data: drivers }, proof, charges, pricing, handover] = await Promise.all([
    withNames(db, [row]),
    db.from("order_events").select("*").eq("order_id", orderId).order("created_at"),
    db.from("drivers").select("id, name, phone, vehicle_make, vehicle_model").eq("active", true).order("name"),
    loadDeliveryProof(db, orderId),
    orderCharges(db, orderId),
    resolvePricing(db, row.pharmacy_id),
    pendingHandoverForOrder(orderId, { db }),
  ]);
  const billed = charges.reduce((sum, c) => sum + c.amount, 0);
  const r = escalationReason(o!);
  const canAssign = IN_FLIGHT_STATUSES.includes(o!.status) || o!.status === "ready_for_delivery";
  // The service refuses on a missing PRICE, not a missing zone: a staff
  // order is priced by hand and may carry no zone at all.
  const needsPrice = o!.delivery_fee_charged == null;
  // The price is settled before pickup; afterwards it is final.
  const pricingLocked = !["accepted", "ready_for_delivery", "assigned"].includes(o!.status);

  return (
    <div>
      <PageHeader title={<span className="flex items-center gap-3"><span className="font-mono">{shortId(o!.id)}</span><StatusBadge status={o!.status} />{o!.source === "manual" ? <Badge tone="accent">Manual</Badge> : null}</span>} description={`${orderTypeLabel(o!.order_type)} · ${o!.pharmacy?.name ?? "—"} · created ${formatDate(o!.created_at)}`} />
      <HandlingBadges
        className="mb-4"
        handling={{
          requiresRefrigeration: o!.requires_refrigeration,
          hasNarcotics: o!.has_narcotics,
          cashToCollect: o!.cash_to_collect != null ? formatCurrency(Number(o!.cash_to_collect)) : null,
          collectPrescription: o!.collect_prescription,
        }}
      />
      <Alert tone="info" className="mb-6">
        <span className="inline-flex items-center gap-2">
          <ShieldOff className="size-4" />
          PHI redacted: prescription files, insurance details, health card and date of birth are not accessible from the admin portal.
        </span>
      </Alert>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          {o!.escalated_at ? (
            <Card className="border-accent-300">
              <CardHeader><CardTitle>Escalation — {r.kind}</CardTitle></CardHeader>
              <CardContent>
                {r.text ? <p className="mb-4 rounded-lg bg-accent-50 px-3 py-2 text-sm">{r.text}</p> : null}
                <p className="mb-4 text-sm">Contact <strong>{o!.patient_name}</strong> at <a href={`tel:${o!.patient_phone}`} className="font-medium text-brand-700">{o!.patient_phone}</a>.</p>
                <EscalationForm orderId={o!.id} status={o!.escalation_status ?? "open"} note={o!.escalation_note} />
              </CardContent>
            </Card>
          ) : null}

          {o!.status === "failed" ? (
            <Card>
              <CardHeader>
                <CardTitle>Delivery failed</CardTitle>
                <CardDescription>{o!.failure_reason ?? "No reason recorded."}</CardDescription>
              </CardHeader>
              <CardContent><RetryDelivery orderId={o!.id} attempt={o!.delivery_attempt} /></CardContent>
            </Card>
          ) : null}

          {proof ? <DeliveryProofCard proof={proof} capturedAtLabel={formatDate(proof.capturedAt)} /> : null}

          <Card>
            <CardHeader>
              <CardTitle>1 · Delivery zone &amp; price</CardTitle>
              <CardDescription>Resolved automatically when the order arrived. Zones 1–4 are final; Zone 5 needs a price confirmed before a driver can be assigned.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <DeliveryDistance
                orderId={o!.id}
                address={[o!.delivery_address_line, o!.delivery_city, o!.delivery_postal_code].filter(Boolean).join(", ") || null}
                route={{
                  distanceM: o!.delivery_distance_m != null ? Number(o!.delivery_distance_m) : null,
                  durationS: o!.delivery_duration_s,
                  avoidsTolls: o!.delivery_route_avoids_tolls,
                }}
              />
              <DeliveryZonePicker
                orderId={o!.id}
                current={{
                  zone: o!.delivery_type,
                  fee: o!.delivery_fee_charged != null ? Number(o!.delivery_fee_charged) : null,
                  source: o!.delivery_price_source,
                }}
                pricing={pricing}
                distanceM={o!.delivery_distance_m != null ? Number(o!.delivery_distance_m) : null}
                city={o!.delivery_city}
                postalCode={o!.delivery_postal_code}
                locked={pricingLocked}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>2 · Driver assignment</CardTitle></CardHeader>
            <CardContent>
              {needsPrice ? (
                <Alert tone="warning">Set the delivery price above before assigning a driver.</Alert>
              ) : canAssign ? (
                <DriverAssign
                  orderId={o!.id}
                  currentDriverId={o!.assigned_driver_id}
                  currentDriverName={o!.driver?.name ?? null}
                  status={o!.status}
                  drivers={drivers ?? []}
                />
              ) : (
                <p className="text-sm text-ink-500">
                  {o!.driver ? `Assigned to ${o!.driver.name}.` : "Drivers can be assigned once the pharmacy marks the order ready for delivery."}
                </p>
              )}
              {o!.reassigned_at ? (
                <p className="mt-2 text-xs text-ink-500">
                  Moved to another driver {formatDate(o!.reassigned_at)}
                  {o!.reassigned_by ? " by the driver who had it" : " by GetMed staff"}. The history below says who.
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Order metadata</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
              <Row k="Patient" v={o!.patient_name} /><Row k="Phone" v={o!.patient_phone} />
              <Row k="Source" v={o!.source === "manual" ? "Entered manually by the pharmacy" : "Submitted online by the patient"} />
              <Row k="Pharmacy" v={<Link href={`/pharmacies/${o!.pharmacy_id}`} className="text-brand-700 hover:underline">{o!.pharmacy?.name ?? "—"}</Link>} />
              <Row k="Delivery address" v={[o!.delivery_address_line, o!.delivery_city, o!.delivery_postal_code].filter(Boolean).join(", ") || "—"} />
              <Row k="Delivery notes" v={o!.delivery_notes ?? "—"} />
              <Row k="Distance" v={o!.delivery_distance_m != null ? `${formatDistance(Number(o!.delivery_distance_m))}${o!.delivery_duration_s != null ? ` · ${formatDuration(o!.delivery_duration_s)}` : ""}` : "—"} />
              <Row k="Driver" v={o!.driver ? <Link href={`/drivers/${o!.assigned_driver_id}`} className="text-brand-700 hover:underline">{o!.driver.name}</Link> : "—"} />
              <Row k="Delivery type" v={o!.delivery_type ? zoneLabel(o!.delivery_type) : "Not set"} />
              <Row k="Quoted delivery fee" v={o!.delivery_fee_charged != null ? formatCurrency(o!.delivery_fee_charged) : "—"} />
              <Row
                k="Billed to date"
                v={charges.length ? `${formatCurrency(billed)} over ${charges.length} ${charges.length === 1 ? "charge" : "charges"}` : "Not billed yet"}
              />
              <Row k="Delivery attempt" v={o!.delivery_attempt > 1 ? `Attempt ${o!.delivery_attempt}` : "First attempt"} />
              <Row k="Proof of delivery" v={proof ? <Badge tone="success">Captured {formatDate(proof.capturedAt)}</Badge> : "—"} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4 self-start">
        {/* Read-only here. A handover is settled by the two drivers, or by
            the dispatcher who is on the phone to both of them. */}
        {handover ? (
          <Alert tone="warning" title="Handover waiting to be accepted">
            {handover.fromDriverName} has offered{" "}
            {handover.parcels.length === 1 ? "this delivery" : `${handover.parcels.length} deliveries`} to{" "}
            {handover.toDriverName} and still has{" "}
            {handover.parcels.length === 1 ? "it" : "them"}. Nothing moves until {handover.toDriverName} accepts.
          </Alert>
        ) : null}
        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent>
            <ol className="relative ml-2 space-y-4 border-l border-ink-200 pl-4 text-sm">
              {(events ?? []).map((e) => (
                <li key={e.id} className="relative"><span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-brand-500 ring-4 ring-white" /><p className="font-medium">{describeEvent(e)}</p><p className="text-xs text-ink-500">{formatDate(e.created_at)}</p>{e.note ? <p className="mt-0.5 text-xs text-ink-600">{e.note}</p> : null}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
        </div>
      </div>
      <Button asChild variant="link" className="mt-6"><Link href="/orders">← Orders</Link></Button>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div><p className="text-xs uppercase tracking-wide text-ink-500">{k}</p><div className="mt-0.5">{v}</div></div>;
}
