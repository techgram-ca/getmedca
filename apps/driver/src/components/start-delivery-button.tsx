"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Truck } from "lucide-react";
import { Button, toast } from "@getmed/ui";
import { startDeliveryAction } from "@/lib/actions/orders";

/**
 * Setting off, as a deliberate tap.
 *
 * It is the moment the patient is texted, so it is never a side effect of
 * collecting: a parcel can sit in the car for an hour while the driver works
 * through the other counters, and "on its way" sent then is a lie the patient
 * waits by the door for.
 */
export function StartDeliveryButton({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="lg"
      className="w-full"
      loading={pending}
      loadingText="Starting…"
      onClick={() =>
        start(async () => {
          const r = await startDeliveryAction(orderId);
          if (!r.ok) {
            toast.error(r.error);
            return;
          }
          toast.success("On your way — patient notified");
          router.refresh();
        })
      }
    >
      <Truck /> Start this delivery
    </Button>
  );
}
