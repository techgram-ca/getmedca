import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePharmacy } from "@getmed/core/auth";
import { canPrintReceipt, notesForDriver } from "@getmed/core/orders/state-machine";
import { AutoPrint } from "@/components/auto-print";
import { DeliverySlip } from "@/components/delivery-slip";

export const dynamic = "force-dynamic";
// The browser prints the document title in its own header when the user
// has headers and footers switched on, so the title is the slip's running
// head. "absolute" escapes the root layout's "%s · GetMed Pharmacy"
// template: the paper in a patient's bag says the pharmacy's name, and the
// corner of it should not say ours.
export const metadata: Metadata = { title: { absolute: "Delivery slip" } };

/**
 * The slip for one order.
 *
 * Deliberately outside the dashboard layout: this renders inside a hidden
 * frame on the orders list, and nothing but the slip should reach the paper.
 *
 * Printed from the browser rather than built as a PDF. The print dialog can
 * save a file when somebody wants one, and the rest of the time a slip that
 * goes from the button to the tray beats one that goes via the downloads
 * folder and has to be deleted afterwards.
 */
export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ auto?: string }>;
}) {
  const { orderId } = await params;
  const { auto } = await searchParams;
  const { pharmacy, db } = await requirePharmacy();

  // requirePharmacy carries the identity, not the shop's details, and the
  // slip is headed by the shop.
  const [{ data: o }, { data: shop }] = await Promise.all([
    db
      .from("orders")
      .select("id, status, source, created_at, ready_at, patient_name, patient_phone, delivery_address_line, delivery_city, delivery_postal_code, delivery_notes, allergies, requires_refrigeration, has_narcotics, cash_to_collect, collect_prescription, bag_number")
      .eq("id", orderId)
      .eq("pharmacy_id", pharmacy.id)
      .maybeSingle(),
    db
      .from("pharmacies")
      .select("name, phone, address_line, city, province, postal_code")
      .eq("id", pharmacy.id)
      .maybeSingle(),
  ]);

  // Another pharmacy's order, or one with no bag behind it yet, is not a
  // page with an error on it — it is a page that does not exist.
  if (!o || !canPrintReceipt(o.status)) notFound();

  // Only where a pharmacist wrote it for the driver; see notesForDriver.
  const driverNotes = notesForDriver(o.source, o.allergies);

  return (
    <>
      {auto ? <AutoPrint /> : null}
      <DeliverySlip
        shop={{
          name: shop?.name ?? pharmacy.name,
          phone: shop?.phone ?? null,
          address: [shop?.address_line, shop?.city, shop?.province, shop?.postal_code].filter(Boolean).join(", "),
        }}
        orderId={o.id}
        dateIso={o.ready_at ?? o.created_at}
        bagNumber={o.bag_number}
        patientName={o.patient_name}
        patientPhone={o.patient_phone}
        patientAddress={[o.delivery_address_line, o.delivery_city, o.delivery_postal_code].filter(Boolean).join(", ")}
        requiresRefrigeration={o.requires_refrigeration}
        hasNarcotics={o.has_narcotics}
        cashToCollect={o.cash_to_collect != null ? Number(o.cash_to_collect) : null}
        collectPrescription={o.collect_prescription}
        deliveryNotes={o.delivery_notes}
        notesForDriver={driverNotes}
      />
    </>
  );
}
