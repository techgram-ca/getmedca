"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, ArrowLeftRight, Check, Phone, Undo2, X } from "lucide-react";
import type { HandoverSummary } from "@getmed/core/orders";
import {
  Alert,
  Avatar,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  HandlingBadges,
  Textarea,
  cn,
  toast,
} from "@getmed/ui";
import {
  acceptHandoverAction,
  cancelHandoverAction,
  rejectHandoverAction,
  requestHandoverAction,
} from "@/lib/actions/handover";

const count = (n: number) => `${n} ${n === 1 ? "delivery" : "deliveries"}`;

/** One parcel, the same way on every handover card. */
function Parcel({ parcel }: { parcel: HandoverSummary["parcels"][number] }) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-ink-200 bg-white p-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-100 leading-none text-brand-800">
        <span className="text-[9px] font-medium uppercase tracking-wide opacity-70">Bag</span>
        <span className="text-base font-bold">{parcel.bagNumber ?? "–"}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{parcel.patientName}</p>
        <p className="truncate text-xs text-ink-500">{parcel.address}</p>
        <HandlingBadges className="mt-1.5" handling={parcel.handling} compact />
      </div>
    </li>
  );
}

function CallDispatch({ phone, className }: { phone: string | null; className?: string }) {
  if (!phone) return null;
  return (
    <Button asChild size="sm" variant="outline" className={className}>
      <a href={`tel:${phone}`}>
        <Phone /> Call dispatch
      </a>
    </Button>
  );
}

/**
 * Somebody wants to give this driver their parcels.
 *
 * One card per sending driver — a driver can be offered parcels by two
 * people at once, and merging those into one list would be two different
 * boots of bags presented as one. Accept all or nothing: a half-accepted
 * handover is two drivers each believing the other has a parcel.
 */
export function IncomingHandover({ handover, dispatchPhone }: { handover: HandoverSummary; dispatchPhone: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");

  const accept = () =>
    start(async () => {
      const r = await acceptHandoverAction(handover.id);
      setConfirming(false);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(`${count(r.data.moved)} are yours now`);
      router.refresh();
    });

  const refuse = () =>
    start(async () => {
      const r = await rejectHandoverAction(handover.id, reason);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setRefusing(false);
      setReason("");
      toast.success(`${handover.fromDriverName} has been told`);
      router.refresh();
    });

  return (
    <Card className="border-warning-500/50 bg-warning-100">
      <CardContent>
        <p className="text-base font-semibold text-amber-900">Handover from {handover.fromDriverName}</p>
        <p className="mt-0.5 text-xs text-amber-900/80">
          {count(handover.parcels.length)} · these stay with {handover.fromDriverName} until you accept them.
        </p>
        <ul className="mt-3 space-y-2">
          {handover.parcels.map((p) => (
            <Parcel key={p.orderId} parcel={p} />
          ))}
        </ul>
        <Button
          className="mt-3 w-full bg-warning-500 hover:bg-amber-700"
          size="lg"
          disabled={pending}
          onClick={() => setConfirming(true)}
        >
          <Check /> Accept all {handover.parcels.length}
        </Button>
        <div className="mt-2 flex gap-2">
          <Button className="flex-1" size="sm" variant="outline" disabled={pending} onClick={() => setRefusing(true)}>
            <X /> Can&apos;t take these
          </Button>
          {handover.fromDriverPhone ? (
            <Button asChild size="sm" variant="ghost" className="flex-1">
              <a href={`tel:${handover.fromDriverPhone}`}>
                <Phone /> Call {handover.fromDriverName}
              </a>
            </Button>
          ) : null}
        </div>
      </CardContent>

      {/* The parcels are the point, not the tap. Accepting means a driver
          has the bags in their hands, and the one moment to say so is
          before the record changes. */}
      <Dialog open={confirming} onOpenChange={(o) => !o && setConfirming(false)}>
        <DialogContent title={`Taking ${count(handover.parcels.length)}`} className="max-w-sm">
          <Alert tone="warning">
            Make sure you have all {handover.parcels.length} bags from {handover.fromDriverName} in your hands. From
            the moment you accept, these deliveries are your responsibility.
          </Alert>
          <ul className="mt-3 space-y-2">
            {handover.parcels.map((p) => (
              <Parcel key={p.orderId} parcel={p} />
            ))}
          </ul>
          <Button className="mt-4 w-full" size="lg" loading={pending} loadingText="Taking them…" onClick={accept}>
            <Check /> I have all {handover.parcels.length}
          </Button>
          <Button
            className="mt-2 w-full"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            Not yet
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog open={refusing} onOpenChange={(o) => !o && setRefusing(false)}>
        <DialogContent title="Why can you not take these?" className="max-w-sm">
          <p className="text-sm text-ink-600">
            {handover.fromDriverName} keeps {count(handover.parcels.length)} and has to do something about them, so
            they need to know what went wrong.
          </p>
          <Textarea
            className="mt-3"
            rows={3}
            maxLength={300}
            autoFocus
            placeholder="My van is full. I am finishing in the east end today."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            className="mt-4 w-full"
            size="lg"
            variant="danger"
            disabled={!reason.trim()}
            loading={pending}
            loadingText="Sending…"
            onClick={refuse}
          >
            Refuse the handover
          </Button>
          <div className="mt-2 flex gap-2">
            <Button className="flex-1" size="sm" variant="ghost" disabled={pending} onClick={() => setRefusing(false)}>
              Back
            </Button>
            <CallDispatch phone={dispatchPhone} className="flex-1" />
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/**
 * What came back today, for the driver who raised it.
 *
 * A refusal is not a row to tidy away: the parcels are still in this
 * driver's car and still assigned to them, and somebody has to decide what
 * happens to them, so the card stays up with every delivery on it for the
 * rest of the day, and there is nothing to press to make it go.
 *
 * An acceptance is only a receipt that the bags changed hands, so it can be
 * crossed off once it has been read. Left alone, it goes at midnight with
 * everything else from today.
 */
export function SettledHandover({
  handover,
  dispatchPhone,
  onDismiss,
}: {
  handover: HandoverSummary;
  dispatchPhone: string | null;
  onDismiss?: () => void;
}) {
  const refused = handover.status === "rejected";
  const cancelled = handover.status === "cancelled";
  if (cancelled) return null;

  return (
    <Card className={cn(refused ? "border-danger-500/50 bg-danger-50" : "border-success-500/40 bg-success-50")}>
      <CardContent>
        <div className="flex items-start gap-2">
          <p className={cn("flex flex-1 items-start gap-2 text-base font-semibold", refused ? "text-red-900" : "text-green-900")}>
            {refused ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <Check className="mt-0.5 size-4 shrink-0" />}
            {refused
              ? `${handover.toDriverName} did not accept these`
              : `${handover.toDriverName} took ${count(handover.parcels.length)}`}
          </p>
          {refused ? null : (
            <button
              type="button"
              aria-label="Clear this"
              onClick={onDismiss}
              className="-mr-1 -mt-1 shrink-0 cursor-pointer rounded-lg p-1.5 text-green-900/50 hover:bg-white/60 hover:text-green-900"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {refused ? (
          <>
            <p className="mt-1 text-sm font-medium text-red-900">
              {count(handover.parcels.length)} are still assigned to you. Call dispatch now.
            </p>
            {handover.reason ? (
              <p className="mt-1 rounded-lg bg-white/70 px-3 py-2 text-xs text-red-900">
                &ldquo;{handover.reason}&rdquo;
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-0.5 text-xs text-green-900/80">These deliveries are not assigned to you now.</p>
        )}
        <ul className="mt-3 space-y-2">
          {handover.parcels.map((p) => (
            <Parcel key={p.orderId} parcel={p} />
          ))}
        </ul>
        {refused ? <CallDispatch phone={dispatchPhone} className="mt-3 w-full" /> : null}
      </CardContent>
    </Card>
  );
}

/** Raised and still waiting, on the sending driver's own screen. */
export function OutgoingHandover({ handover }: { handover: HandoverSummary }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const withdraw = () =>
    start(async () => {
      const r = await cancelHandoverAction(handover.id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Handover withdrawn");
      router.refresh();
    });

  return (
    <Card className="border-info-500/40 bg-info-100">
      <CardContent>
        <p className="text-sm font-semibold text-blue-900">Waiting for {handover.toDriverName}</p>
        <p className="mt-0.5 text-xs text-blue-900/80">
          {count(handover.parcels.length)} offered. Until {handover.toDriverName} accepts, they are still assigned to you.
        </p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {handover.parcels.map((p) => (
            <li key={p.orderId} className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-blue-900">
              Bag {p.bagNumber ?? "–"}
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="outline" loading={pending} loadingText="Withdrawing…" onClick={withdraw}>
            <Undo2 /> Withdraw
          </Button>
          {handover.toDriverPhone ? (
            <Button asChild size="sm" variant="ghost">
              <a href={`tel:${handover.toDriverPhone}`}>
                <Phone /> Call {handover.toDriverName}
              </a>
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export type PickableDriver = {
  id: string;
  name: string;
  phone: string;
  vehicle_make: string | null;
  vehicle_model: string | null;
};

/**
 * Offering a selection to somebody else.
 *
 * Disabled until parcels are ticked, because "hand over" with nothing
 * chosen has no meaning, and a button that is tappable but does nothing is
 * worse than one that is plainly not ready.
 */
export function HandoverButton({
  orderIds,
  drivers,
  className,
  onSent,
}: {
  orderIds: string[];
  drivers: PickableDriver[];
  className?: string;
  /** Clear whatever was ticked: those parcels are now somebody else's problem. */
  onSent?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = orderIds.length;

  const send = () =>
    start(async () => {
      const r = await requestHandoverAction(chosen!, orderIds);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setOpen(false);
      setChosen(null);
      onSent?.();
      toast.success("Handover sent — they have to accept it");
      router.refresh();
    });

  return (
    <>
      <Button
        variant="outline"
        size="lg"
        className={className}
        disabled={n === 0}
        onClick={() => setOpen(true)}
      >
        <ArrowLeftRight /> {n === 0 ? "Handover" : `Handover ${n}`}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent title={`Hand over ${count(n)}`} className="max-w-sm">
          <Alert tone="warning">
            Until the other driver accepts these, they are still your responsibility. Make sure they accept before
            you drive off.
          </Alert>
          {drivers.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500">No other active drivers right now.</p>
          ) : (
            <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">
              {drivers.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => setChosen(d.id)}
                    className={cn(
                      "surface flex w-full items-center gap-3 p-3 text-left transition-soft",
                      chosen === d.id && "ring-2 ring-brand-500",
                    )}
                  >
                    <Avatar name={d.name} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{d.name}</span>
                      <span className="block text-xs text-ink-500">
                        {[d.vehicle_make, d.vehicle_model].filter(Boolean).join(" ") || d.phone}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Button
            size="lg"
            className="mt-4 w-full"
            disabled={!chosen}
            loading={pending}
            loadingText="Sending…"
            onClick={send}
          >
            Send the handover request
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
