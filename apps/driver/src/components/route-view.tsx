"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowRight, Check, Clock, CornerUpRight, Flag, GripVertical, House, MapPin, Navigation,
  Package, Plus, Route as RouteIcon, TriangleAlert, Undo2, UserRoundPlus, X,
} from "lucide-react";
import { formatCurrency, formatDistance, formatDuration } from "@getmed/core/format";
import {
  AddressAutocomplete, Alert, Badge, Button, Dialog, DialogContent, Field, HandlingBadges,
  Input, toast, type AddressValue,
} from "@getmed/ui";
import {
  addWaypoint, confirmEndPoint, excludeStop, markWaypointDone, optimize, reorderStops,
  restoreStop, setEndpoint,
} from "@/lib/actions/route";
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
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null; prescription: boolean };
};

export type RouteSummaryProps = {
  startLabel: string | null;
  endLabel: string | null;
  endConfirmed: boolean;
  /** First pickup to last drop, in the order being driven now. */
  distanceM: number | null;
  durationS: number | null;
  /** The same segment, as the solver first ordered it. */
  plannedDistanceM: number | null;
  plannedDurationS: number | null;
  orderedBy: "road" | "straight-line";
  optimizedAt: string | null;
  reorderedAt: string | null;
  /** How much of the time above is spent at stops rather than driving. */
  serviceS: number;
};

type Result = { ok: boolean; error?: string };
type Run = (fn: () => Promise<Result>, done?: string) => void;
type Pending = { added: number; removed: number };

/**
 * The round, in the order it will actually be driven.
 *
 * Two figures, measuring the same thing: first pickup to last drop, as
 * planned and as it stands now. The commute at either end still steers the
 * ordering — the solver is given both — but it is not the driver's work and
 * is not reported as though it were.
 *
 * Re-optimizing is offered only when there is something new to order,
 * because otherwise it would hand back the round the driver has already
 * adjusted. The rest of the time they move stops themselves and nothing
 * re-sorts behind them: only the numbers are measured again.
 */
export function RouteView({
  route, stops, unplaceable, pending, homeLabel, homeLat, homeLng,
}: {
  route: RouteSummaryProps;
  stops: RouteStopProps[];
  unplaceable: { id: string; reason: "unreachable" | "missing-pickup" }[];
  pending: Pending;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RouteStopProps | null>(null);
  const [editing, setEditing] = useState<"start" | "end" | null>(null);
  const [saving, setSaving] = useState(false);

  const routed = stops.filter((s) => s.seq != null);
  const held = stops.filter((s) => s.seq == null);
  // Mirrors the server list while a drop is in flight, so the stop stays
  // where it was dropped instead of snapping back for a second.
  const [order, setOrder] = useState<string[] | null>(null);
  const ids = order ?? routed.map((s) => s.id);
  const byId = new Map(routed.map((s) => [s.id, s]));
  const list = ids.map((id) => byId.get(id)).filter((s): s is RouteStopProps => !!s);

  const pendingCount = pending.added + pending.removed;
  const neverOptimized = !route.optimizedAt;
  const canOptimize = neverOptimized || pendingCount > 0;

  const run: Run = (fn, done) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? "That did not work");
        return;
      }
      if (done) toast.success(done);
      setOrder(null);
      router.refresh();
    });

  const sensors = useSensors(
    // A short press before a drag starts, so scrolling the list with a
    // thumb does not pick a stop up by accident.
    useSensor(PointerSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const next = arrayMove(ids, from, to);
    setOrder(next);
    setSaving(true);
    start(async () => {
      const r = await reorderStops({ stopIds: next });
      setSaving(false);
      if (!r.ok) {
        toast.error(r.error ?? "Could not save that order");
        setOrder(null);
      }
      router.refresh();
    });
  };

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
        <p className="mt-0.5 text-xs text-ink-500">First pickup to last drop. Getting there and home again is not counted.</p>

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <Figure label="As planned" distance={route.plannedDistanceM} duration={route.plannedDurationS} />
          <Figure
            label="Now"
            distance={route.distanceM}
            duration={route.durationS}
            highlight={route.reorderedAt != null}
          />
        </div>
        {route.serviceS > 0 ? (
          <p className="mt-2 text-xs text-ink-500">
            Includes {formatDuration(route.serviceS)} at stops. The rest is driving.
          </p>
        ) : null}
        <Delta route={route} />

        <div className="mt-3 flex gap-2">
          <Button
            className="flex-1"
            loading={busy && !saving}
            loadingText="Working…"
            disabled={!canOptimize}
            onClick={() => run(() => optimize({}), neverOptimized ? "Route planned" : "Route re-ordered")}
          >
            <RouteIcon />
            {neverOptimized ? "Optimize route" : pendingCount > 0 ? `Re-optimize (${pendingCount} new)` : "Route is optimized"}
          </Button>
          <Button variant="outline" disabled={busy} onClick={optimizeFromHere} aria-label="Reorder what is left, starting from where I am now">
            <Navigation />
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setAdding(true)} aria-label="Add a stop that is not a delivery">
            <Plus />
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-ink-400">
          {neverOptimized
            ? "Nothing ordered yet."
            : canOptimize
              ? `${pending.added > 0 ? `${pending.added} new ` : ""}${pending.removed > 0 ? `${pending.added > 0 ? "and " : ""}${pending.removed} gone ` : ""}since this was ordered.`
              : "Nothing new to order. Drag a stop to change the order yourself — it will not be re-sorted."}
        </p>
      </section>

      {unplaceable.length ? (
        <Alert tone="warning">
          {unplaceable.length === 1 ? "One stop could not be" : `${unplaceable.length} stops could not be`} placed in the
          order — {unplaceable.some((u) => u.reason === "missing-pickup") ? "something is waiting at a pharmacy with no address on file" : "an address could not be located"}.
          Drive {unplaceable.length === 1 ? "it" : "them"} from the orders tab and tell dispatch.
        </Alert>
      ) : null}

      {list.length === 0 ? (
        <Alert tone="info">
          Nothing ordered yet. Once deliveries are assigned to you, tap <span className="font-semibold">Optimize route</span>.
        </Alert>
      ) : (
        <div className="space-y-2">
          <Endpoint which="start" label={route.startLabel ?? homeLabel} onEdit={() => setEditing("start")} />

          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={onDragEnd}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ol className="list-none space-y-2">
                {list.map((s, i) => (
                  <SortableStop
                    key={s.id}
                    stop={s}
                    position={i + 1}
                    pending={busy}
                    onRemove={() => setRemoving(s)}
                    run={run}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>

          <Endpoint which="end" label={route.endLabel} onEdit={() => setEditing("end")} />
          {saving ? <p className="text-center text-xs text-ink-500">Measuring the new order…</p> : null}
        </div>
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
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => restoreStop(s.id), "Back in the route")}>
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

      <EndPrompt
        open={!route.endConfirmed}
        homeLabel={homeLabel}
        homeLat={homeLat}
        homeLng={homeLng}
        run={run}
      />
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

function Figure({
  label, distance, duration, highlight,
}: {
  label: string;
  distance: number | null;
  duration: number | null;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-xl border p-3 ${highlight ? "border-brand-600 bg-brand-50" : "border-ink-200"}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{label}</p>
      <p className="mt-0.5 text-lg font-bold text-ink-950">{formatDistance(distance)}</p>
      <p className="flex items-center gap-1 text-xs text-ink-600">
        <Clock className="size-3" /> {formatDuration(duration)}
      </p>
    </div>
  );
}

/** Only once the two differ: otherwise it is a row of zeroes saying nothing. */
function Delta({ route }: { route: RouteSummaryProps }) {
  if (route.plannedDistanceM == null || route.distanceM == null) return null;
  const metres = route.distanceM - route.plannedDistanceM;
  if (Math.abs(metres) < 100) return null;
  const longer = metres > 0;
  return (
    <p className={`mt-2 text-xs font-medium ${longer ? "text-amber-700" : "text-green-700"}`}>
      Your order is {formatDistance(Math.abs(metres))} {longer ? "longer" : "shorter"} than the plan.
    </p>
  );
}

/** The two ends of the day, pinned where they belong in the list. */
function Endpoint({ which, label, onEdit }: { which: "start" | "end"; label: string | null; onEdit: () => void }) {
  const Icon = which === "start" ? CornerUpRight : Flag;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-ink-300 bg-ink-50 px-3.5 py-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-ink-200 text-ink-600">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink-500">
          {which === "start" ? "Start" : "Finish"}
        </span>
        <span className="block truncate text-sm text-ink-800">
          {label ?? <span className="text-ink-400">nowhere fixed</span>}
        </span>
      </span>
      <button type="button" className="shrink-0 cursor-pointer text-xs font-semibold text-brand-700 underline" onClick={onEdit}>
        Change
      </button>
    </div>
  );
}

function SortableStop({
  stop, position, pending, onRemove, run,
}: {
  stop: RouteStopProps;
  position: number;
  pending: boolean;
  onRemove: () => void;
  run: Run;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stop.id });
  const tone =
    stop.kind === "pickup"
      ? "bg-accent-500 text-ink-950"
      : stop.kind === "waypoint"
        ? "bg-ink-200 text-ink-700"
        : "bg-brand-600 text-white";

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`surface overflow-hidden ${isDragging ? "z-10 opacity-90 shadow-pop" : ""}`}
    >
      <div className="flex gap-2 p-3.5">
        <button
          type="button"
          className="-ml-1 cursor-grab touch-none self-start rounded-lg p-1 text-ink-400 active:cursor-grabbing"
          aria-label={`Move ${stop.label}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-5" />
        </button>
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl text-sm font-bold ${tone}`}>{position}</span>
        <div className="min-w-0 flex-1">
          {/* The address leads, because that is what the driver is about to
              drive to. A pickup has no patient, so its name line is the
              pharmacy's. */}
          <div className="flex items-start justify-between gap-2">
            <p className="flex min-w-0 items-start gap-1.5 text-[15px] font-semibold leading-snug text-ink-950">
              <MapPin className="mt-1 size-3.5 shrink-0 text-ink-400" />
              <span className="line-clamp-2">{stop.addressLine ?? "No address on file"}</span>
            </p>
            {stop.kind === "delivery" && stop.bagNumber != null ? (
              <Badge tone="brand" className="shrink-0" title="The number written on the bag">
                bag #{stop.bagNumber}
              </Badge>
            ) : stop.kind === "pickup" && stop.parcelCount > 0 ? (
              <Badge tone="warning" className="shrink-0">{stop.parcelCount} to collect</Badge>
            ) : null}
          </div>
          <p className="mt-1 truncate text-[11px] font-medium uppercase tracking-wide text-ink-500">
            {stop.kind === "delivery" ? (stop.patientName ?? stop.label) : stop.label}
          </p>
          <HandlingBadges
            className="mt-2"
            handling={{
              requiresRefrigeration: stop.handling.refrigeration,
              hasNarcotics: stop.handling.narcotics,
              cashToCollect: stop.handling.cash != null ? formatCurrency(Number(stop.handling.cash)) : null,
              collectPrescription: stop.handling.prescription,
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

/**
 * Asked once a day, before the round is ordered.
 *
 * Where the day ends changes the whole order, not just the last leg, and
 * the usual way it comes out wrong is nobody ever being asked.
 */
function EndPrompt({
  open, homeLabel, homeLat, homeLng, run,
}: {
  open: boolean;
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
  run: Run;
}) {
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState("");
  const [address, setAddress] = useState<AddressValue | null>(null);
  const hasHome = homeLabel != null && homeLat != null && homeLng != null;

  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent
        hideClose
        title="Where do you finish today?"
        description="It decides the order of the whole round, not just the last leg."
      >
        {picking || !hasHome ? (
          <div className="space-y-3">
            <AddressAutocomplete
              value={text}
              onChange={(t) => { setText(t); setAddress(null); }}
              onSelect={(v) => { setAddress(v); setText(v.line); }}
              placeholder="Search where you finish"
              autoFocus
            />
            <Button
              className="w-full"
              disabled={!address?.lat || !address?.lng}
              onClick={() => {
                if (address) run(() => confirmEndPoint({ label: address.line, lat: address.lat ?? null, lng: address.lng ?? null }), "Saved");
              }}
            >
              <Check /> Finish here today
            </Button>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => run(() => confirmEndPoint({ label: null, lat: null, lng: null }), "No fixed finish")}
            >
              I finish wherever the last delivery leaves me
            </Button>
            {hasHome ? (
              <Button variant="ghost" className="w-full" onClick={() => setPicking(false)}>Back</Button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2">
            <Button
              className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
              onClick={() => run(() => confirmEndPoint({ label: homeLabel, lat: homeLat, lng: homeLng }), "Finishing at home")}
            >
              <span className="flex items-center gap-2 font-semibold"><House className="size-4" /> Home</span>
              <span className="text-xs font-normal opacity-80">{homeLabel}</span>
            </Button>
            <Button
              variant="outline"
              className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
              onClick={() => setPicking(true)}
            >
              <span className="flex items-center gap-2 font-semibold"><ArrowRight className="size-4" /> Somewhere else</span>
              <span className="text-xs font-normal text-ink-500">A depot, a second job, a school run.</span>
            </Button>
            <Button
              variant="ghost"
              className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-3 text-left"
              onClick={() => run(() => confirmEndPoint({ label: null, lat: null, lng: null }), "No fixed finish")}
            >
              <span className="font-semibold">Nowhere in particular</span>
              <span className="text-xs font-normal text-ink-500">The round is ordered without a way back.</span>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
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
 * somebody else must be given it, which is not finished until the order
 * moves — so the wording says so rather than letting the stop vanish.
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
  const word = which === "start" ? "start" : "finish";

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
