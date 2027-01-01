import { notFound, redirect } from "next/navigation";
import { Phone } from "lucide-react";
import { requireDriver } from "@getmed/core/auth";
import { formatCurrency, shortId } from "@getmed/core/format";
import { Button } from "@getmed/ui";
import { BackLink } from "@/components/back-link";
import { ProofOfDelivery } from "@/components/proof-of-delivery";
import { cashTag } from "@getmed/core/orders/collection";

export default async function DeliverPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { driver, db } = await requireDriver();
  const { data: o } = await db
    .from("orders_driver")
    .select("id, status, patient_name, patient_phone, cash_to_collect, collect_prescription, requires_refrigeration, has_narcotics")
    .eq("id", orderId)
    .eq("assigned_driver_id", driver.id)
    .maybeSingle();
  if (!o) notFound();
  // Proof of delivery belongs to a delivery that was started: the patient
  // has been told it is coming.
  if (o.status !== "out_for_delivery") redirect(`/orders/${orderId}`);
  return (
    <div>
      <BackLink href={`/orders/${o.id}`} label="Back to the delivery" />
      {/* The call button belongs here and not only on the delivery itself:
          the driver who needs it is at the door, on this screen, with
          nobody answering it. */}
      <div className="mt-1 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold">Proof of delivery</h1>
          <p className="text-sm text-ink-600">Order {shortId(o.id)} · {o.patient_name}</p>
        </div>
        {o.patient_phone ? (
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <a href={`tel:${o.patient_phone}`}><Phone /> Call patient</a>
          </Button>
        ) : null}
      </div>
      <ProofOfDelivery
        orderId={o.id}
        duty={{
          cash: o.cash_to_collect != null ? Number(o.cash_to_collect) : null,
          prescription: o.collect_prescription,
        }}
        handling={{
          requiresRefrigeration: o.requires_refrigeration,
          hasNarcotics: o.has_narcotics,
          cashToCollect: cashTag(o.cash_to_collect),
          collectPrescription: o.collect_prescription,
        }}
      />
    </div>
  );
}
