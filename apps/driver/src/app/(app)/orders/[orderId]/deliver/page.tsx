import { notFound, redirect } from "next/navigation";
import { requireDriver } from "@getmed/core/auth";
import { formatCurrency, shortId } from "@getmed/core/format";
import { ProofOfDelivery } from "@/components/proof-of-delivery";

export default async function DeliverPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { driver, db } = await requireDriver();
  const { data: o } = await db
    .from("orders_driver")
    .select("id, status, patient_name, cash_to_collect, collect_prescription, requires_refrigeration, has_narcotics")
    .eq("id", orderId)
    .eq("assigned_driver_id", driver.id)
    .maybeSingle();
  if (!o) notFound();
  // Proof of delivery belongs to a delivery that was started: the patient
  // has been told it is coming.
  if (o.status !== "out_for_delivery") redirect(`/orders/${orderId}`);
  return (
    <div>
      <h1 className="text-lg font-semibold">Proof of delivery</h1>
      <p className="text-sm text-ink-600">Order {shortId(o.id)} · {o.patient_name}</p>
      <ProofOfDelivery
        orderId={o.id}
        duty={{
          cash: o.cash_to_collect != null ? Number(o.cash_to_collect) : null,
          prescription: o.collect_prescription,
        }}
        handling={{
          requiresRefrigeration: o.requires_refrigeration,
          hasNarcotics: o.has_narcotics,
          cashToCollect: o.cash_to_collect != null ? formatCurrency(Number(o.cash_to_collect)) : null,
          collectPrescription: o.collect_prescription,
        }}
      />
    </div>
  );
}
