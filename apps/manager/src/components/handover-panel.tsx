"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ArrowLeftRight, Check, Phone, X } from "lucide-react";
import type { HandoverSummary } from "@getmed/core/orders";
import { Alert, Button, Card, CardContent, HandlingBadges, toast } from "@getmed/ui";
import { cancelHandoverAsManager, forceAcceptHandover } from "@/lib/actions/handover";

/**
 * A handover these two drivers have not settled, and the two ways a
 * dispatcher can settle it for them.
 *
 * A request waits for an answer rather than expiring, because no clock
 * knows whether two drivers have actually met in a car park. When they
 * have met and nobody tapped anything, dispatch pushes it through; when
 * they have not and will not, dispatch calls it off. Either way the order
 * history records the dispatcher, not the driver.
 */
export function HandoverPanel({ handover }: { handover: HandoverSummary }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const n = handover.parcels.length;

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      toast.success(done);
      router.refresh();
    });

  return (
    <Card className="border-warning-500/50 bg-warning-100">
      <CardContent>
        <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
          <ArrowLeftRight className="size-4" />
          Handover waiting on {handover.toDriverName}
        </p>
        <p className="mt-1 text-xs text-amber-900/80">
          {handover.fromDriverName} offered {n === 1 ? "this delivery" : `${n} deliveries`} and still has{" "}
          {n === 1 ? "it" : "them"}. Nothing moves until {handover.toDriverName} accepts.
        </p>
        {n > 1 ? (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {handover.parcels.map((p) => (
              <li key={p.orderId} className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-amber-900">
                Bag {p.bagNumber ?? "–"}
              </li>
            ))}
          </ul>
        ) : (
          <HandlingBadges className="mt-2" handling={handover.parcels[0]!.handling} compact />
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {handover.fromDriverPhone ? (
            <Button asChild size="sm" variant="outline">
              <a href={`tel:${handover.fromDriverPhone}`}>
                <Phone /> {handover.fromDriverName}
              </a>
            </Button>
          ) : null}
          {handover.toDriverPhone ? (
            <Button asChild size="sm" variant="outline">
              <a href={`tel:${handover.toDriverPhone}`}>
                <Phone /> {handover.toDriverName}
              </a>
            </Button>
          ) : null}
        </div>
        <div className="mt-2 flex gap-2">
          <Button
            size="sm"
            className="flex-1"
            disabled={pending}
            onClick={() => act(() => forceAcceptHandover(handover.id), "Pushed through")}
          >
            <Check /> Push it through
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => act(() => cancelHandoverAsManager(handover.id), "Handover called off")}
          >
            <X /> Call it off
          </Button>
        </div>
        <Alert tone="warning" className="mt-2">
          Pushing it through moves {n === 1 ? "the delivery" : `all ${n}`} to {handover.toDriverName}. Only do it once
          they really have the bags.
        </Alert>
      </CardContent>
    </Card>
  );
}
