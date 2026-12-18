"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, PackageCheck } from "lucide-react";
import { Button, Dialog, DialogContent, HandlingBadges, type Handling, toast } from "@getmed/ui";
import { HandlingNotes } from "@/components/handling-notes";
import { pickUpAction } from "@/lib/actions/orders";

/**
 * Collecting one parcel, from the order's own page.
 *
 * The round is normally collected a counter at a time from the orders list;
 * this is the single-parcel case — a driver who went back for one, or who
 * opened the order from the map. Either way the handling notice is the same
 * one shown there, for the same reason: this is the moment the parcel is in
 * hand and a cooler is still an option.
 */
export function PickupButton({
  orderId,
  bagNumber,
  patientName,
  handling,
}: {
  orderId: string;
  bagNumber: number | null;
  patientName: string;
  handling: Handling;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState(false);
  const special = handling.requiresRefrigeration || handling.hasNarcotics;

  return (
    <>
      <Button
        size="lg"
        className="w-full"
        loading={pending}
        loadingText="Updating…"
        onClick={() =>
          start(async () => {
            const r = await pickUpAction(orderId);
            if (!r.ok) {
              toast.error(r.error);
              return;
            }
            // Nothing to say about an ordinary parcel, so nothing is said:
            // a dialog that is always dismissed stops being read.
            if (special) setNotice(true);
            else toast.success("Picked up");
            router.refresh();
          })
        }
      >
        <PackageCheck /> I&apos;ve picked it up
      </Button>

      <Dialog open={notice} onOpenChange={setNotice}>
        <DialogContent title="How to carry this one" className="max-w-sm">
          <div className="flex items-start gap-3 rounded-xl border border-ink-200 p-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-600 leading-none text-white">
              <span className="text-[9px] font-medium uppercase tracking-wide opacity-80">Bag</span>
              <span className="text-lg font-bold">{bagNumber ?? "–"}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink-900">{patientName}</span>
              <HandlingBadges compact className="mt-1.5" handling={handling} />
            </span>
          </div>
          <HandlingNotes parcels={[{ bagNumber: bagNumber ?? 0, name: patientName, handling }]} />
          <Button className="mt-4 w-full" onClick={() => setNotice(false)}>
            <Check /> Got it
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
