import type { ReactNode } from "react";
import { Banknote, Check, FileText, StickyNote, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./card";

export type DeliveryProofView = {
  photoUrl: string | null;
  signatureUrl: string | null;
  note: string | null;
  capturedAt: string;
  driverName: string | null;
  /** Null when nothing of that kind was owed, so the driver was never asked. */
  collectedCash?: boolean | null;
  collectedCashNote?: string | null;
  collectedPrescription?: boolean | null;
  collectedPrescriptionNote?: string | null;
};

/**
 * What the driver captured on delivery, shown to the pharmacy and to admin.
 * The URLs are short-lived signed links, so the page is rendered per request
 * rather than cached.
 */
export function DeliveryProofCard({
  proof,
  capturedAtLabel,
}: {
  proof: DeliveryProofView;
  /** Pre-formatted timestamp — formatting lives in the app, not the UI package. */
  capturedAtLabel: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Proof of delivery</CardTitle>
        <CardDescription>
          Captured {capturedAtLabel}
          {proof.driverName ? ` by ${proof.driverName}` : ""}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <figure className="m-0">
            <figcaption className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-500">Photo at the door</figcaption>
            {proof.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed URL from a private bucket, expires in minutes
              <img
                src={proof.photoUrl}
                alt="Delivery photo taken by the driver"
                className="aspect-[4/3] w-full rounded-xl border border-ink-200 object-cover"
              />
            ) : (
              <p className="rounded-xl border border-dashed border-ink-300 px-3 py-6 text-center text-sm text-ink-500">
                Photo unavailable
              </p>
            )}
          </figure>
          <figure className="m-0">
            <figcaption className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-500">Recipient signature</figcaption>
            {proof.signatureUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed URL from a private bucket, expires in minutes
              <img
                src={proof.signatureUrl}
                alt="Signature captured on delivery"
                className="aspect-[4/3] w-full rounded-xl border border-ink-200 bg-white object-contain p-2"
              />
            ) : (
              <p className="rounded-xl border border-dashed border-ink-300 px-3 py-6 text-center text-sm text-ink-500">
                Signature unavailable
              </p>
            )}
          </figure>
        </div>

        {proof.collectedCash != null || proof.collectedPrescription != null ? (
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Collected at the door</p>
            <Collected
              icon={<Banknote className="size-4" />}
              what="Cash"
              collected={proof.collectedCash}
              note={proof.collectedCashNote}
            />
            <Collected
              icon={<FileText className="size-4" />}
              what="Original prescription"
              collected={proof.collectedPrescription}
              note={proof.collectedPrescriptionNote}
            />
          </div>
        ) : null}

        {proof.note ? (
          <div className="flex gap-3 rounded-xl bg-ink-50 px-4 py-3">
            <StickyNote className="mt-0.5 size-4 shrink-0 text-brand-600" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Driver's note</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink-800">{proof.note}</p>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * One answer the driver gave. Renders nothing when the order owed nothing of
 * that kind — an absent row means the question was never put, which is not the
 * same as a no and should not read like one.
 */
function Collected({
  icon,
  what,
  collected,
  note,
}: {
  icon: ReactNode;
  what: string;
  collected: boolean | null | undefined;
  note: string | null | undefined;
}) {
  if (collected == null) return null;
  return (
    <div className={`flex gap-3 rounded-xl px-4 py-3 ${collected ? "bg-success-100" : "bg-warning-100"}`}>
      <span className={`mt-0.5 shrink-0 ${collected ? "text-green-900" : "text-amber-900"}`}>{icon}</span>
      <div>
        <p className={`flex items-center gap-1.5 text-sm font-semibold ${collected ? "text-green-900" : "text-amber-900"}`}>
          {collected ? <Check className="size-4" /> : <X className="size-4" />}
          {what} {collected ? "collected" : "not collected"}
        </p>
        {note ? <p className="mt-1 whitespace-pre-wrap text-sm text-ink-800">{note}</p> : null}
      </div>
    </div>
  );
}
