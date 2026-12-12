"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  Check, Clock, CornerUpRight, Flag, MapPin, Navigation, Package,
  Plus, Route as RouteIcon, TriangleAlert, Undo2, UserRoundPlus, X,
} from "lucide-react";
import { formatCurrency, formatDistance, formatDuration } from "@getmed/core/format";
import {
  AddressAutocomplete, Alert, Badge, Button, Dialog, DialogContent, Field, HandlingBadges,
  Input, toast, type AddressValue,
} from "@getmed/ui";
import { addWaypoint, excludeStop, markWaypointDone, optimize, restoreStop, setEndpoint } from "@/lib/actions/route";
import { directionsUrl } from "@/lib/maps";

export type RouteStopProps = {
  id: string;
  seq: number | null;
  kind: "pickup" | "delivery" | "waypoint";
  label: string;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
  excludedReason: "deferred" | "handover" | null;
  completedAt: string | null;
  orderId: string | null;
  bagNumber: number | null;
  patientName: string | null;
  parcelCount: number;
  misleadingLeg: boolean;
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null };
};

export type RouteSummaryProps = {
  startLabel: string | null;
  endLabel: string | null;
  totalDistanceM: number | null;
  totalDurationS: number | null;
  workingDistanceM: number | null;
  workingDurationS: number | null;
  orderedBy: "road" | "straight-line";
  optimizedAt: string | null;
};

type Result = { ok: boolean; error?: string };
type Run = (fn: () => Promise<Result>, done?: string) => void;

/**
 * The round, in the order to drive it.
 *
 * Two numbers on every delivery, and they are deliberately not the same
 * number: the position in the route, and the number written on the bag.
 * Re-optimizing moves the first and never the second, which is the only
 * reason a driver can write on a parcel before the day settles.
 */
export function RouteView({
  route, stops, unplaceable, homeLabel,
}: {
  route: RouteSummaryProps;
  stops: RouteStopProps[];
  unplaceable: { id: string; reason: "unreachable" | "missing-pickup" }[];
  homeLabel: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RouteStopProps | null>(null);
  const [editing, setEditing] = useState<"start" | "end" | null>(null);

  const routed = stops.filter((s) => s.seq != null);
  const held = stops.filter((s) => s.seq == null);

  const run: Run = (fn, done) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      if (done) toast.success(done);
      router.refresh();
    });

  const optimizeFromHere = () => {
    if (!navigator.geolocation) {
      toast.error("This device will not share its location");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        run(
          () => optimize({ startAt: { lat: pos.coords.latitude, lng: pos.coords.longitude } }),
          "Reordered from where you are",
        ),
      () => toast.error("Could not get your location"),
    );
  };

  return (
    <div className="space-y-4">
      <section className="surface p-4">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-lg font-semibold text-ink-950">Your route</h1>
          {route.optimizedAt && route.orderedBy === "straight-line" ? (
            <Badge tone="neutral" title="Ordered by straight-line distance. The distance and time shown are real road figures.">
              straight-line order
            </Badge>
          ) : null}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <Figure label="Whole round" sub={route.startLabel ?? homeLabel ? "start to end" : "no start set"} distance={route.totalDistanceM} duration={route.totalDurationS} />
          <Figure label="Working" sub="1st pickup → last drop" distance={route.workingDistanceM} duration={route.workingDurationS} />
        </div>

        <div className="mt-3 space-y-1.5 text-xs">
          <EndRow which="start" label={route.startLabel ?? homeLabel} onEdit={() => setEditing("start")} />
          <EndRow which="end" label={route.endLabel ?? homeLabel} onEdit={() => setEditing("end")} />
        </div>

        <div className="mt-3 flex gap-2">
          <Button className="flex-1" loading={pending} loadingText="Working…" onClick={() => run(() => optimize({}), route.optimizedAt ? "Route updated" : "Route planned")}>
            <RouteIcon /> {route.optimizedAt ? "Re-optimize" : "Optimize route"}
          </Button>
          <Button variant="outline" disabled={pending} onClick={optimizeFromHere} aria-label="Reorder what is left, starting from where I am now">
            <Navigation />
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setAdding(true)} aria-label="Add a stop that is not a delivery">
            <Plus />
          </Button>
        </div>
        {route.optimizedAt ? (
          <p className="mt-2 text-[11px] text-ink-400">
            Ordered {new Date(route.optimizedAt).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })}
            {" · "}work added since then is not in the order — tap again.
          </p>
        ) : null}
      </section>

      {unplaceable.length ? (
        <Alert tone="warning">
          {unplaceable.length === 1 ? "One stop could not be" : `${unplaceable.length} stops could not be`} placed in the
          order — {unplaceable.some((u) => u.reason === "missing-pickup") ? "something is waiting at a pharmacy with no address on file" : "an address could not be located"}.
          Drive {unplaceable.length === 1 ? "it" : "them"} from the orders tab and tell dispatch.
        </Alert>
      ) : null}

      {routed.length === 0 ? (
        <Alert tone="info">
          Nothing ordered yet. Once deliveries are assigned to you, tap <span className="font-semibold">Optimize route</span>.
        </Alert>
      ) : (
        <ol className="list-none space-y-2">
          {routed.map((s) => (
            <StopCard key={s.id} stop={s} pending={pending} onRemove={() => setRemoving(s)} run={run} />
          ))}
        </ol>
      )}

      {held.length > 0 ? (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-ink-700">Not in today&apos;s route ({held.length})</h2>
          <ul className="list-none space-y-2">
            {held.map((s) => (
              <li key={s.id} className="surface flex items-center gap-3 p-3.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink-900">{s.label}</span>
                  {s.addressLine ? <span className="block truncate text-xs text-ink-500">{s.addressLine}</span> : null}
                  <Badge tone={s.excludedReason === "handover" ? "warning" : "neutral"} className="mt-1.5">
                    {s.excludedReason === "handover" ? "Handing to another driver" : s.excludedReason === "deferred" ? "Left for tomorrow" : "Not placed"}
                  </Badge>
                </span>
                <span className="flex shrink-0 flex-col gap-1.5">
                  {s.excludedReason === "handover" && s.orderId ? (
                    <Button asChild size="sm">
                      <Link href={`/orders/${s.orderId}/reassign`}>
                        <UserRoundPlus /> Hand off
                      </Link>
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => restoreStop(s.id), "Back in the route")}>
                    <Undo2 /> Put back
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {held.some((s) => s.excludedReason === "handover") ? (
            <Alert tone="warning" className="mt-2">
              A handover is not finished until the order is moved to the other driver. Tap{" "}
              <span className="font-semibold">Hand off</span> once you have given them the bag — until then it is still
              yours.
            </Alert>
          ) : null}
        </section>
      ) : null}

      <AddWaypointDialog open={adding} onClose={() => setAdding(false)} run={run} />
      <RemoveDialog stop={removing} onClose={() => setRemoving(null)} run={run} />
      <EndpointDialog
        which={editing}
        current={editing === "start" ? route.startLabel : route.endLabel}
        onClose={() => setEditing(null)}
        run={run}
      />
    </div>
  );
}

function Figure({ label, sub, distance, duration }: { label: string; sub: string; distance: number | null; duration: number | null }) {
  return (
    <div className="rounded-xl border border-ink-200 p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{label}</p>
      <p className="mt-0.5 text-lg font-bold text-ink-950">{formatDistance(distance)}</p>
      <p className="flex items-center gap-1 text-xs text-ink-600">
        <Clock className="size-3" /> {formatDuration(duration)}
      </p>
      <p className="mt-0.5 text-[11px] text-ink-400">{sub}</p>
    </div>
  );
}

function EndRow({ which, label, onEdit }: { which: "start" | "end"; label: string | null; onEdit: () => void }) {
  const Icon = which === "start" ? CornerUpRight : Flag;
  return (
    <div className="flex items-center gap-2">
      <Icon className="size-3.5 shrink-0 text-ink-400" />
      <span className="min-w-0 flex-1 truncate text-ink-600">
        <span className="font-medium text-ink-800">{which === "start" ? "Start" : "End"}:</span>{" "}
        {label ?? <span className="text-red-700">not set</span>}
      </span>
      <button type="button" className="shrink-0 cursor-pointer font-semibold text-brand-700 underline" onClick={onEdit}>
        Change
      </button>
    </div>
  );
}

function StopCard({
  stop, pending, onRemove, run,
}: {
  stop: RouteStopProps;
  pending: boolean;
  onRemove: () => void;
  run: Run;
}) {
  const tone =
    stop.kind === "pickup"
      ? "bg-accent-500 text-ink-950"
      : stop.kind === "waypoint"
        ? "bg-ink-200 text-ink-700"
        : "bg-brand-600 text-white";
  return (
    <li className="surface overflow-hidden">
      <div className="flex gap-3 p-3.5">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl text-sm font-bold ${tone}`}>{stop.seq}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-ink-950">
              {stop.kind === "delivery" ? (stop.patientName ?? stop.label) : stop.label}
            </p>
            {stop.kind === "delivery" && stop.bagNumber != null ? (
              <Badge tone="brand" className="shrink-0" title="The number written on the bag">
                bag #{stop.bagNumber}
              </Badge>
            ) : stop.kind === "pickup" && stop.parcelCount > 0 ? (
              <Badge tone="warning" className="shrink-0">{stop.parcelCount} to collect</Badge>
            ) : null}
          </div>
          <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-500">
            <MapPin className="mt-0.5 size-3 shrink-0" />
            <span>{stop.addressLine ?? "No address on file"}</span>
          </p>
          <HandlingBadges
            className="mt-2"
            handling={{
              requiresRefrigeration: stop.handling.refrigeration,
              hasNarcotics: stop.handling.narcotics,
              cashToCollect: stop.handling.cash != null ? formatCurrency(Number(stop.handling.cash)) : null,
            }}
          />
          {stop.misleadingLeg ? (
            <p className="mt-2 flex items-start gap-1 text-[11px] font-medium text-amber-700">
              <TriangleAlert className="mt-px size-3 shrink-0" />
              Much further by road than it looks on the map — check the directions before you set off.
            </p>
          ) : null}
          {stop.completedAt ? <Badge tone="success" className="mt-2">Done</Badge> : null}
        </div>
      </div>
      <div className="flex gap-2 border-t border-ink-100 p-2.5">
        {stop.lat != null && stop.lng != null ? (
          <Button asChild size="sm" variant="outline" className="flex-1">
            <a href={directionsUrl(stop.addressLine ?? stop.label, stop.lat, stop.lng)} target="_blank" rel="noreferrer">
              <Navigation /> Navigate
            </a>
          </Button>
        ) : null}
        {stop.kind === "delivery" && stop.orderId ? (
          <>
            <Button asChild size="sm" className="flex-1">
              <Link href={`/orders/${stop.orderId}`}>Open</Link>
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={onRemove} aria-label="Take off today's route">
              <X />
            </Button>
          </>
        ) : null}
        {stop.kind === "pickup" ? (
          <Button asChild size="sm" className="flex-1">
            <Link href="/">
              <Package /> Collect
            </Link>
          </Button>
        ) : null}
        {stop.kind === "waypoint" && !stop.completedAt ? (
          <Button size="sm" className="flex-1" disabled={pending} onClick={() => run(() => markWaypointDone(stop.id), "Marked done")}>
            <Check /> Done
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function AddWaypointDialog({ open, onClose, run }: { open: boolean; onClose: () => void; run: Run }) {
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [address, setAddress] = useState<AddressValue | null>(null);

  const submit = () => {
    run(
      () =>
        addWaypoint({
          label: label.trim(),
          addressLine: address?.line ?? undefined,
          lat: address?.lat ?? null,
          lng: address?.lng ?? null,
        }),
      "Stop added — re-optimize to place it",
    );
    setLabel("");
    setText("");
    setAddress(null);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Add a stop" description="A handover point, a depot, a break. It joins the round at the next optimization.">
        <div className="space-y-3">
          <Field label="What is it" htmlFor="wp-label">
            <Input id="wp-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Handover to Sam" autoFocus />
          </Field>
          <Field label="Where" hint="Leave blank for a stop with no address — it will not be placed in the order.">
            <AddressAutocomplete
              value={text}
              onChange={(t) => { setText(t); setAddress(null); }}
              onSelect={(v) => { setAddress(v); setText(v.line); }}
              placeholder="Search an address"
            />
          </Field>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
            <Button className="flex-1" disabled={label.trim().length < 2} onClick={submit}>Add stop</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Two reasons, because they are not the same promise.
 *
 * "Tomorrow" means the driver still has the parcel. "Handover" means
 * somebody else must be given it, which is dispatch's job to finish — so the
 * wording says so rather than letting the stop simply disappear.
 */
function RemoveDialog({ stop, onClose, run }: { stop: RouteStopProps | null; onClose: () => void; run: Run }) {
  return (
    <Dialog open={!!stop} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Take off today's route" description={stop ? `${stop.label}${stop.bagNumber != null ? ` · bag #${stop.bagNumber}` : ""}` : undefined}>
        <div className="space-y-2">
          <Button
            variant="outline"
            className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
            onClick={() => {
              if (stop) run(() => excludeStop(stop.id, "deferred"), "Left for tomorrow");
              onClose();
            }}
          >
            <span className="font-semibold">Deliver it tomorrow</span>
            <span className="text-xs font-normal text-ink-500">Stays with you. Comes back when you re-optimize tomorrow.</span>
          </Button>
          <Button
            variant="outline"
            className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
            onClick={() => {
              if (stop) run(() => excludeStop(stop.id, "handover"), "Off your round — hand off the bag to finish");
              onClose();
            }}
          >
            <span className="font-semibold">Handing it to another driver</span>
            <span className="text-xs font-normal text-ink-500">
              Comes off your round now. Tap Hand off once you have given them the bag, and it leaves your list.
            </span>
          </Button>
          <Button variant="ghost" className="w-full" onClick={onClose}>Keep it on the route</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EndpointDialog({
  which, current, onClose, run,
}: {
  which: "start" | "end" | null;
  current: string | null;
  onClose: () => void;
  run: Run;
}) {
  const [text, setText] = useState("");
  const [address, setAddress] = useState<AddressValue | null>(null);
  const word = which === "start" ? "start" : "end";

  const reset = () => {
    setText("");
    setAddress(null);
  };

  return (
    <Dialog open={!!which} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={which === "start" ? "Where do you start?" : "Where do you finish?"}
        description={current ? `Now: ${current}` : "Your home address is used when nothing is set here."}
      >
        <div className="space-y-3">
          <AddressAutocomplete
            value={text}
            onChange={(t) => { setText(t); setAddress(null); }}
            onSelect={(v) => { setAddress(v); setText(v.line); }}
            placeholder={`Search the ${word} address`}
          />
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => {
                if (which) run(() => setEndpoint({ which, label: null, lat: null, lng: null }), "Back to your home address");
                reset();
                onClose();
              }}
            >
              Use home
            </Button>
            <Button
              className="flex-1"
              disabled={!address?.lat || !address?.lng}
              onClick={() => {
                if (which && address) {
                  run(
                    () => setEndpoint({ which, label: address.line, lat: address.lat ?? null, lng: address.lng ?? null }),
                    `Saved your ${word}`,
                  );
                }
                reset();
                onClose();
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
