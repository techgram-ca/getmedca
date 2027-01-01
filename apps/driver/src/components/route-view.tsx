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
  Clock, Flag, GripVertical, MapPin, Navigation, Package,
  Route as RouteIcon, TriangleAlert,
} from "lucide-react";
import { formatCurrency, formatDistance, formatDuration } from "@getmed/core/format";
import { Alert, Badge, Button, HandlingBadges, toast } from "@getmed/ui";
import { reorderStops } from "@/lib/actions/route";
import { ClearRouteButton, RoutePlanner, type PlanItemProps } from "@/components/route-planner";
import { directionsUrl } from "@/lib/maps";
import { cashTag } from "@getmed/core/orders/collection";

export type RouteStopProps = {
  id: string;
  seq: number | null;
  kind: "pickup" | "delivery";
  label: string;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
  excluded: boolean;
  orderId: string | null;
  bagNumber: number | null;
  patientName: string | null;
  parcelCount: number;
  misleadingLeg: boolean;
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null; prescription: boolean };
};

export type RouteSummaryProps = {
  endLabel: string | null;
  endLat: number | null;
  endLng: number | null;
  /** First pickup to last drop, in the order being driven now. */
  distanceM: number | null;
  durationS: number | null;
  /** The same segment, as the solver first ordered it. */
  plannedDistanceM: number | null;
  /** What is still ahead, once some of the round is behind them. */
  remainingDistanceM: number | null;
  remainingDurationS: number | null;
  plannedDurationS: number | null;
  orderedBy: "road" | "straight-line";
  optimizedAt: string | null;
  reorderedAt: string | null;
  /** How much of the time above is spent at stops rather than driving. */
  serviceS: number;
};

type Result = { ok: boolean; error?: string };
type Run = (fn: () => Promise<Result>, done?: string) => void;
type Pending = { added: number };

/**
 * The stops, in the order they will actually be driven.
 *
 * Two figures, measuring the same thing: first pickup to last drop, as
 * sorted and as it stands now. The drive to the first stop and away from
 * the last still steers the ordering — the solver is given both — but it is
 * not the driver's work and is not reported as though it were.
 *
 * Sorting again is offered only when there is something new to sort,
 * because otherwise it would hand back the order the driver has already
 * adjusted. The rest of the time they move stops themselves and nothing
 * re-sorts behind them: only the numbers are measured again.
 */
export function RouteView({
  route, stops, unplaceable, pending, done, planItems, homeLabel, homeLat, homeLng,
}: {
  route: RouteSummaryProps;
  stops: RouteStopProps[];
  unplaceable: { id: string; reason: "unreachable" | "missing-pickup" }[];
  pending: Pending;
  /** Stops already behind the driver, for the progress line. */
  done: number;
  planItems: PlanItemProps[];
  homeLabel: string | null;
  homeLat: number | null;
  homeLng: number | null;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [planning, setPlanning] = useState(false);
  const [saving, setSaving] = useState(false);

  const routed = stops.filter((s) => s.seq != null);
  const held = stops.filter((s) => s.excluded);
  // Mirrors the server list while a drop is in flight, so the stop stays
  // where it was dropped instead of snapping back for a second.
  const [order, setOrder] = useState<string[] | null>(null);
  const ids = order ?? routed.map((s) => s.id);
  const byId = new Map(routed.map((s) => [s.id, s]));
  const list = ids.map((id) => byId.get(id)).filter((s): s is RouteStopProps => !!s);

  const neverOptimized = !route.optimizedAt;
  // Nothing assigned is nothing to sort. The planner would otherwise ask a
  // driver for a location fix and a finishing address in order to sort an
  // empty list.
  const hasWork = planItems.length > 0;
  // Planned and nothing new since: there is nothing for the solver to do
  // that the driver has not already seen, so the button says so instead of
  // spending a Directions call to prove it.
  const canOptimize = hasWork && (neverOptimized || pending.added > 0);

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

  // Part of the round is behind them, and we know what the rest costs. A
  // round planned before legs were recorded has no remaining figure, so it
  // keeps reading as it did until the driver sorts it again.
  const underway = done > 0 && route.remainingDistanceM != null;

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
        <p className="mt-0.5 text-xs text-ink-500">
          {underway
            ? "What is left, from the stop you are driving to. Getting home again is not counted."
            : "First pickup to last drop. Getting there and home again is not counted."}
        </p>
        {/* What is behind them. Finished stops leave the list, so without
            this a driver three hours in sees a short list and no sign of
            the morning that made it short. */}
        {done > 0 ? (
          <p className="mt-2 text-sm font-semibold text-green-700">
            {done} done · {routed.length} to go
          </p>
        ) : null}

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <Figure label="As planned" distance={route.plannedDistanceM} duration={route.plannedDurationS} />
          {/* Once stops start coming off, the whole round's figure is a
              number about a morning already driven. What a driver wants
              then is what is still in front of them. */}
          <Figure
            label={underway ? "Left to drive" : "Now"}
            distance={underway ? route.remainingDistanceM : route.distanceM}
            duration={underway ? route.remainingDurationS : route.durationS}
            highlight={underway || route.reorderedAt != null}
          />
        </div>
        {route.serviceS > 0 ? (
          <p className="mt-2 text-xs text-ink-500">
            Includes {formatDuration(route.serviceS)} at stops. The rest is driving.
          </p>
        ) : null}
        {/* The two figures only describe the same journey while the whole
            round is still ahead. Once part of it is behind them, one is the
            plan and the other is the rest, and the difference is progress
            rather than a worse order. */}
        {underway ? null : <Delta route={route} />}

        <div className="mt-3 flex gap-2">
          <Button
            className="flex-1"
            loading={busy && !saving}
            loadingText="Working…"
            disabled={!canOptimize}
            onClick={() => setPlanning(true)}
          >
            <RouteIcon />
            {neverOptimized
              ? "Optimize route"
              : pending.added > 0
                ? `Re-optimize route (${pending.added} new)`
                : "Route is optimized"}
          </Button>
          {neverOptimized ? null : <ClearRouteButton held={held.length} run={run} busy={busy} />}
        </div>
        <p className="mt-2 text-[11px] text-ink-400">
          {!hasWork
            ? "You have no pickups or deliveries right now."
            : neverOptimized
              ? "You will be asked where you are and where you finish."
              : canOptimize
                ? `${pending.added} new since this was sorted.`
                : "Drag a stop to move it — nothing re-sorts behind you. Clear the route to sort it again."}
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
          {hasWork ? (
            <>
              Tap <span className="font-semibold">Optimize route</span> to put your stops in driving order.
            </>
          ) : (
            "Your stops appear here as deliveries are assigned to you."
          )}
        </Alert>
      ) : (
        <div className="space-y-2">
          {/* No start row. The order begins wherever the driver was standing
              when they sorted it, and a line repeating that is a line
              between them and the stop they are driving to next. */}
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={onDragEnd}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ol className="list-none space-y-2">
                {list.map((s, i) => (
                  <SortableStop key={s.id} stop={s} position={i + 1} />
                ))}
              </ol>
            </SortableContext>
          </DndContext>

          <Endpoint label={route.endLabel} />
          {saving ? <p className="text-center text-xs text-ink-500">Measuring the new order…</p> : null}
        </div>
      )}

      {held.length > 0 ? (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-ink-700">Crossed off ({held.length})</h2>
          <ul className="list-none space-y-2">
            {held.map((s) => (
              <li key={s.id} className="surface flex items-center gap-3 p-3.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink-900">
                    {s.kind === "delivery" ? (s.patientName ?? s.label) : s.label}
                  </span>
                  {s.addressLine ? <span className="block truncate text-xs text-ink-500">{s.addressLine}</span> : null}
                </span>
                {s.kind === "delivery" && s.bagNumber != null ? (
                  <Badge tone="neutral" className="shrink-0">bag #{s.bagNumber}</Badge>
                ) : s.kind === "pickup" && s.parcelCount > 0 ? (
                  <Badge tone="neutral" className="shrink-0">{s.parcelCount} waiting</Badge>
                ) : null}
              </li>
            ))}
          </ul>
          {/* Nothing to press. These are still the driver's work and still on
              the orders tab; this is the route saying what it does not cover,
              and a list that reads as a to-do invites it to be worked from. */}
          <p className="mt-2 text-xs text-ink-500">
            Still yours, just not stops on this route. Optimize again to put any of them back.
          </p>
        </section>
      ) : null}

      <RoutePlanner
        open={planning}
        onClose={() => setPlanning(false)}
        items={planItems}
        endLabel={route.endLabel}
        endLat={route.endLat}
        endLng={route.endLng}
        homeLabel={homeLabel}
        homeLat={homeLat}
        homeLng={homeLng}
        replanning={!neverOptimized}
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

/** Where the driver finishes, pinned to the bottom of the list. */
function Endpoint({ label }: { label: string | null }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-ink-300 bg-ink-50 px-3.5 py-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-ink-200 text-ink-600">
        <Flag className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink-500">Finish</span>
        <span className="block truncate text-sm text-ink-800">
          {label ?? <span className="text-ink-400">nowhere fixed</span>}
        </span>
      </span>
    </div>
  );
}

function SortableStop({ stop, position }: { stop: RouteStopProps; position: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stop.id });
  const tone = stop.kind === "pickup" ? "bg-accent-500 text-ink-950" : "bg-brand-600 text-white";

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
              cashToCollect: cashTag(stop.handling.cash),
              collectPrescription: stop.handling.prescription,
            }}
          />
          {stop.misleadingLeg ? (
            <p className="mt-2 flex items-start gap-1 text-[11px] font-medium text-amber-700">
              <TriangleAlert className="mt-px size-3 shrink-0" />
              Much further by road than it looks on the map — check the directions before you set off.
            </p>
          ) : null}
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
        {/* No cross. Everything that is or is not a stop is decided in the
            planner, before anything is sorted. */}
        {stop.kind === "delivery" && stop.orderId ? (
          <Button asChild size="sm" className="flex-1">
            <Link href={`/orders/${stop.orderId}`}>Open</Link>
          </Button>
        ) : null}
        {stop.kind === "pickup" ? (
          <Button asChild size="sm" className="flex-1">
            <Link href="/">
              <Package /> Collect
            </Link>
          </Button>
        ) : null}
      </div>
    </li>
  );
}
