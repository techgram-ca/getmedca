"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Truck, UserMinus, UserRoundPlus } from "lucide-react";
import { Alert, Button, Dialog, DialogContent, Select, toast } from "@getmed/ui";
import { assignDriverAction, reassignDriverAction, unassignDriverAction } from "@/lib/actions/orders";
import { IN_CAR_STATUSES } from "@getmed/core/orders/state-machine";
import type { OrderStatus } from "@getmed/db/types";

type Driver = { id: string; name: string; phone: string; vehicle_make: string | null; vehicle_model: string | null };

/**
 * Who is driving this one, and the two ways to change the answer.
 *
 * After pickup only the move is offered, and it says what it really does:
 * the record follows the parcel, it does not move it. A driver whose van has
 * died still has the bag, and the screen that pretends otherwise is the one
 * that loses it.
 */
export function DriverAssign({
  orderId, currentDriverId, currentDriverName, status, drivers,
}: {
  orderId: string;
  currentDriverId: string | null;
  currentDriverName?: string | null;
  status: string;
  drivers: Driver[];
}) {
  const router = useRouter();
  const [id, setId] = useState("");
  const [pending, start] = useTransition();
  const [confirmTakeBack, setConfirmTakeBack] = useState(false);

  // In a car, started or not: both mean the same thing here — it cannot be
  // taken back, only moved to another driver.
  const pickedUp = IN_CAR_STATUSES.includes(status as OrderStatus);
  const assigned = !!currentDriverId;

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      toast.success(done);
      setId("");
      setConfirmTakeBack(false);
      router.refresh();
    });

  return (
    <div className="space-y-3">
      {assigned ? (
        <p className="flex items-center gap-2 text-sm text-ink-700">
          <Truck className="size-4 text-brand-700" />
          <span>
            {pickedUp ? "In the van of " : "Assigned to "}
            <span className="font-medium text-ink-950">{currentDriverName ?? "a driver"}</span>
          </span>
        </p>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Select value={id} onChange={(e) => setId(e.target.value)} className="flex-1" aria-label="Driver">
          <option value="">{assigned ? "Move it to…" : "Choose an available driver…"}</option>
          {drivers
            .filter((d) => d.id !== currentDriverId)
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.phone}
                {d.vehicle_make ? ` · ${d.vehicle_make} ${d.vehicle_model ?? ""}` : ""}
              </option>
            ))}
        </Select>
        <Button
          disabled={!id}
          loading={pending}
          loadingText={assigned ? "Moving…" : "Assigning…"}
          onClick={() =>
            run(
              () => (assigned ? reassignDriverAction(orderId, id) : assignDriverAction(orderId, id)),
              assigned ? "Moved to the new driver" : "Driver assigned",
            )
          }
        >
          <UserRoundPlus /> {assigned ? "Move driver" : "Assign driver"}
        </Button>
      </div>

      {assigned && !pickedUp ? (
        <Button variant="outline" disabled={pending} onClick={() => setConfirmTakeBack(true)}>
          <UserMinus /> Take it back
        </Button>
      ) : null}

      {pickedUp ? (
        <Alert tone="warning">
          This is already in a van. Moving it changes who owes it to the patient — the bag still has to change hands,
          and both drivers are told so. There is no taking it back: somebody is physically holding it.
        </Alert>
      ) : null}

      <Dialog open={confirmTakeBack} onOpenChange={(o) => !o && setConfirmTakeBack(false)}>
        <DialogContent
          title="Take this delivery back?"
          description={`It goes back in the ready queue with no driver, and ${currentDriverName ?? "the driver"} is told to stop.`}
        >
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setConfirmTakeBack(false)}>Cancel</Button>
            <Button
              className="flex-1"
              loading={pending}
              loadingText="Taking back…"
              onClick={() => run(() => unassignDriverAction(orderId), "Back in the ready queue")}
            >
              <UserMinus /> Take it back
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
