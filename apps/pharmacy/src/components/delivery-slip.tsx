import { formatCurrency, formatDate, shortId } from "@getmed/core/format";

export type DeliverySlipProps = {
  shop: { name: string | null; phone: string | null; address: string };
  orderId: string;
  dateIso: string;
  bagNumber: number | null;
  patientName: string;
  patientPhone: string;
  patientAddress: string;
  requiresRefrigeration: boolean;
  hasNarcotics: boolean;
  cashToCollect: number | null;
  collectPrescription: boolean;
  deliveryNotes: string | null;
  notesForDriver: string | null;
};

/**
 * The slip that goes in the bag, as paper sees it.
 *
 * No GetMed mark anywhere on it. The patient is the pharmacy's customer and
 * the paper in their bag should say the pharmacy's name, not ours.
 *
 * Handling is a bordered block of bold capitals rather than coloured badges,
 * because the printer at the back of a pharmacy is mono more often than not
 * and "controlled substance" is not a line to lose in the toner. Only the
 * lines that apply are printed: a list of four with three of them crossed
 * out is a list nobody reads to the end.
 *
 * Nothing the driver wrote appears here. Their note is written at the door,
 * long after this paper went into the bag, and a slip reprinted afterwards
 * is the same slip — not a delivery record.
 */
export function DeliverySlip({
  shop, orderId, dateIso, bagNumber, patientName, patientPhone, patientAddress,
  requiresRefrigeration, hasNarcotics, cashToCollect, collectPrescription, deliveryNotes, notesForDriver,
}: DeliverySlipProps) {
  const handling = [
    requiresRefrigeration ? "COLD STORAGE — keep refrigerated" : null,
    hasNarcotics ? "CONTROLLED SUBSTANCE — ID required" : null,
    cashToCollect != null && Number(cashToCollect) > 0
      ? `COLLECT ${formatCurrency(Number(cashToCollect))} IN CASH`
      : null,
    collectPrescription ? "COLLECT THE ORIGINAL PRESCRIPTION" : null,
  ].filter((x): x is string => x != null);

  return (
    <main className="slip">
      <header>
        <h1>{shop.name ?? "Pharmacy"}</h1>
        {shop.address ? <p>{shop.address}</p> : null}
        {shop.phone ? <p>{shop.phone}</p> : null}
      </header>

      <p className="ref">
        <strong>Order {shortId(orderId)}</strong>
        <span>{formatDate(dateIso)}</span>
        {bagNumber != null ? <span>Bag #{bagNumber}</span> : null}
      </p>

      <section>
        <h2>Deliver to</h2>
        <p className="big">{patientName}</p>
        <p>{patientPhone}</p>
        <p>{patientAddress}</p>
      </section>

      {handling.length > 0 ? (
        <section className="handling">
          <h2>Handling</h2>
          <ul>{handling.map((h) => <li key={h}>{h}</li>)}</ul>
        </section>
      ) : null}

      {deliveryNotes ? (
        <section>
          <h2>Delivery notes</h2>
          <p className="wrap">{deliveryNotes}</p>
        </section>
      ) : null}

      {notesForDriver ? (
        <section>
          <h2>Notes for driver</h2>
          <p className="wrap">{notesForDriver}</p>
        </section>
      ) : null}
    </main>
  );
}
