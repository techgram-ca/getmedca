import { notFound } from "next/navigation";
import { Phone } from "lucide-react";
import { requireManager } from "@getmed/core/auth";
import { formatCurrency, formatDate, shortId, statusLabel } from "@getmed/core/format";
import { describeEvent, loadDeliveryProof, orderCharges, pendingHandoverForOrder } from "@getmed/core/orders";
import { zoneLabel } from "@getmed/core/pricing";
import {
  Badge, Card, CardContent, CardHeader, CardTitle, DeliveryProofCard, HandlingBadges,
  StatusBadge, TBody, TD, TH, THead, TR, Table,
} from "@getmed/ui";
import { BackLink } from "@/components/back-link";
import { HandoverPanel } from "@/components/handover-panel";
import { cashTag } from "@getmed/core/orders/collection";

export const dynamic = "force-dynamic";

const CHARGE_LABELS: Record<string, string> = {
  delivery: "Delivery",
  failed_delivery: "Failed attempt",
  refrigeration: "Refrigeration",
};

/**
 * One delivery, in full, for the dispatcher who has to answer for it.
 *
 * Built on the dispatch view rather than the orders table, so it carries
 * everything about the delivery — who drove it, what was charged, what the
 * driver photographed and who signed — and none of the clinical record. A
 * dispatcher explaining a delivery to a pharmacy needs the first; nothing
 * about the second helps them, and it is somebody's prescription.
 */
export default async function ManagerOrderDetail({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { orderId } = await params;
  const { from } = await searchParams;
  // Back to the tab this was opened from. Absent when the app was opened
  // straight here from a push notification, which is the case this link
  // exists for, so it falls back to the board as it loads by default.
  const backTo = from === "assigned" || from === "completed" ? `/?tab=${from}` : "/";
  const { db } = await requireManager();

  const { data: o } = await db.from("orders_dispatch").select("*").eq("id", orderId).maybeSingle();
  if (!o) notFound();

  const [{ data: events }, proof, charges, handover] = await Promise.all([
    db.from("order_events").select("*").eq("order_id", orderId).order("created_at"),
    loadDeliveryProof(db, orderId),
    orderCharges(db, orderId),
    pendingHandoverForOrder(orderId, { db }),
  ]);
  const billed = charges.reduce((sum, c) => sum + c.amount, 0);
  const deliveryAddress = [o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", ");

  return (
    <div className="space-y-4 p-3">
      <BackLink href={backTo} label="Back to the board" />

      {/* Above the detail, because it is the only thing on this page that
          is waiting on somebody. */}
      {handover ? <HandoverPanel handover={handover} /> : null}

      <div className="surface p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono font-semibold text-ink-950">{shortId(o.id)}</span>
          <StatusBadge status={o.status} />
        </div>
        <p className="mt-1 text-sm text-ink-600">
          {o.pharmacy_name ?? "Pharmacy"} · raised {formatDate(o.created_at)}
        </p>
        {o.scheduled_for ? (
          <Badge tone="accent" className="mt-2">Asked for {o.scheduled_for}</Badge>
        ) : null}
        <HandlingBadges
          className="mt-3"
          handling={{
            requiresRefrigeration: o.requires_refrigeration,
            hasNarcotics: o.has_narcotics,
            cashToCollect: cashTag(o.cash_to_collect),
            collectPrescription: o.collect_prescription,
          }}
        />
      </div>

      <Card>
        <CardHeader><CardTitle>Where it went</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <Row k="Patient" v={o.patient_name} />
          <Row
            k="Phone"
            v={<a href={`tel:${o.patient_phone}`} className="inline-flex items-center gap-1 text-brand-700"><Phone className="size-3.5" /> {o.patient_phone}</a>}
          />
          <Row k="Address" v={deliveryAddress} />
          {o.delivery_notes ? <Row k="Notes" v={<span className="text-accent-800">{o.delivery_notes}</span>} /> : null}
          {o.driver_notes ? <Row k="Notes for driver" v={<span className="text-accent-800">{o.driver_notes}</span>} /> : null}
          <Row k="Pickup" v={[o.pharmacy_address, o.pharmacy_city].filter(Boolean).join(", ") || "—"} />
          <Row k="Driver" v={o.driver_name ?? "Nobody yet"} />
          {o.bag_number != null ? <Row k="Bag" v={`#${o.bag_number}`} /> : null}
          {o.delivery_attempt > 1 ? <Row k="Attempt" v={String(o.delivery_attempt)} /> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>What it cost</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Charge</TH><TH>Attempt</TH><TH className="text-right">Amount</TH></TR></THead>
            <TBody>
              {charges.map((c, i) => (
                <TR key={`${c.kind}-${c.attempt}-${i}`}>
                  <TD className="font-medium">{CHARGE_LABELS[c.kind] ?? c.kind}</TD>
                  <TD>{c.attempt}</TD>
                  <TD className="text-right font-semibold">{formatCurrency(c.amount)}</TD>
                </TR>
              ))}
              {charges.length === 0 ? (
                <TR>
                  <TD colSpan={3} className="text-center text-ink-500">
                    Nothing billed yet{o.delivery_fee_charged != null ? ` — quoted ${formatCurrency(Number(o.delivery_fee_charged))}` : ""}.
                  </TD>
                </TR>
              ) : null}
            </TBody>
          </Table>
          {charges.length > 0 ? (
            <p className="border-t border-ink-100 px-4 py-2.5 text-sm">
              <span className="text-ink-500">Billed to {o.pharmacy_name ?? "the pharmacy"}</span>{" "}
              <span className="float-right font-semibold">{formatCurrency(billed)}</span>
            </p>
          ) : null}
          {o.delivery_type ? (
            <p className="border-t border-ink-100 px-4 py-2.5 text-xs text-ink-500">Zone: {zoneLabel(o.delivery_type)}</p>
          ) : null}
        </CardContent>
      </Card>

      {proof ? (
        <DeliveryProofCard proof={proof} capturedAtLabel={formatDate(proof.capturedAt)} />
      ) : null}

      <Card>
        <CardHeader><CardTitle>History</CardTitle></CardHeader>
        <CardContent className="p-0">
          <ol className="list-none divide-y divide-ink-100">
            {(events ?? []).map((e) => (
              <li key={e.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand-600" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink-900">{describeEvent(e)}</span>
                  <span className="block text-xs text-ink-500">
                    {formatDate(e.created_at)}
                    {e.note ? ` · ${e.note}` : ""}
                  </span>
                </span>
              </li>
            ))}
            {(events ?? []).length === 0 ? (
              <li className="px-4 py-3 text-center text-sm text-ink-500">Nothing recorded yet.</li>
            ) : null}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <p className="flex gap-3">
      <span className="w-20 shrink-0 text-ink-500">{k}</span>
      <span className="min-w-0 flex-1 text-ink-900">{v}</span>
    </p>
  );
}
