"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { CounterHours, counterStatus } from "@getmed/ui/components/counter-hours";
import { formatDateOnly } from "@getmed/core/format";
import { pharmacyStatus } from "@getmed/core/hours";
import { Banknote, CalendarClock, Check, ChevronRight, MapPin, Navigation, Package, Phone, Store, Truck } from "lucide-react";
import { formatCurrency } from "@getmed/core/format";
import type { PharmacyFloat } from "@getmed/core/collections";
import {
  Alert, Badge, Button, Checkbox, Dialog, DialogContent, EmptyState, HandlingBadges, SlideRail,
  cn, handlingItems, slideItem, toast,
} from "@getmed/ui";
import type { HandoverSummary } from "@getmed/core/orders";
import { HandlingNotes, type PickedParcel } from "@/components/handling-notes";
import {
  HandoverButton,
  IncomingHandover,
  OutgoingHandover,
  SettledHandover,
  type PickableDriver,
} from "@/components/handover-cards";
import { pickUpAll, startDeliveriesAction } from "@/lib/actions/route";
import { directionsUrl } from "@/lib/maps";
import { cashTag } from "@getmed/core/orders/collection";

export type DriverOrder = {
  id: string;
  patientName: string;
  address: string;
  notes: string | null;
  /** The pharmacy's note to the driver. Separate from the delivery notes; both are shown. */
  driverNotes: string | null;
  bagNumber: number | null;
  status: string;
  /** Who it came from. Only shown where the section is not already grouped by it. */
  pharmacyName: string | null;
  lat: number | null;
  lng: number | null;
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null; prescription: boolean };
  /** The day it was meant for. Earlier than today means it has run over. */
  dispatchDay: string;
};

export type PharmacyGroup = {
  pharmacyId: string;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  /** So a driver at the door can ask rather than guess. */
  phone: string | null;
  /** The counter's week, for whether it is worth driving to now. */
  hours: unknown;
  orders: DriverOrder[];
};

/**
 * Receipts the driver has read and crossed off.
 *
 * Kept on the phone rather than the server: they clear themselves at
 * midnight anyway, and a dismissal is one person tidying their own screen,
 * not a fact about the handover. Read through an external store so the
 * server's first paint and the phone's agree without an effect that sets
 * state as soon as it runs.
 */
const DISMISSED_KEY = "getmed.driver.handoverReceiptsRead";
const EMPTY = "[]";

let watchers: (() => void)[] = [];
const watchDismissed = (fn: () => void) => {
  watchers = [...watchers, fn];
  return () => {
    watchers = watchers.filter((w) => w !== fn);
  };
};
const readDismissed = () => {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) ?? EMPTY;
  } catch {
    // Storage turned off. The cards simply stay until midnight.
    return EMPTY;
  }
};
const writeDismissed = (ids: string[]) => {
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids));
  } catch {
    // See above.
  }
  for (const w of watchers) w();
};

export function OrdersByPharmacy({
  delivering,
  groups,
  inCar,
  handovers,
  drivers,
  dispatchPhone,
  today,
  held,
}: {
  delivering: DriverOrder[];
  groups: PharmacyGroup[];
  inCar: DriverOrder[];
  handovers: { incoming: HandoverSummary[]; outgoing: HandoverSummary[]; settledToday: HandoverSummary[] };
  drivers: PickableDriver[];
  dispatchPhone: string | null;
  /** Decided on the server, where the time zone is known. */
  today: string;
  /** What this driver is still carrying back, per counter. */
  held: PharmacyFloat[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Shown straight after collecting: the numbers to write on the bags.
  const [justPicked, setJustPicked] = useState<PickedParcel[] | null>(null);
  const [pickedAt, setPickedAt] = useState<string | null>(null);
  // Which parcels in the car the driver is about to set off with. A driver
  // leaving a counter with six bags starts six deliveries, not one.
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmStart, setConfirmStart] = useState(false);

  const storedDismissed = useSyncExternalStore(watchDismissed, readDismissed, () => EMPTY);
  const dismissed = useMemo<string[]>(() => {
    try {
      const parsed = JSON.parse(storedDismissed) as unknown;
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  }, [storedDismissed]);
  const dismiss = (id: string) => {
    // Only ids still on today's list are kept, so this cannot grow without
    // end as the days go by.
    const next = [...new Set([...dismissed, id])].filter(
      (kept) => kept === id || handovers.settledToday.some((h) => h.id === kept),
    );
    writeDismissed(next);
  };
  const receipts = handovers.settledToday.filter((h) => !dismissed.includes(h.id));

  // Work that should have gone yesterday or before. A driver's list is not
  // filtered by day — everything of theirs is here — so without saying so
  // an overdue parcel looks exactly like one raised an hour ago, and sits
  // in the middle of the list being no more urgent than anything else.
  const older = [...delivering, ...inCar, ...groups.flatMap((g) => g.orders)].filter(
    (o) => o.dispatchDay < today,
  );
  const oldestDay = older.reduce<string | null>(
    (old, o) => (old == null || o.dispatchDay < old ? o.dispatchDay : old),
    null,
  );

  // Parcels already offered to somebody else. Still this driver's — that is
  // the whole point of a handover needing an answer — but not theirs to set
  // off with or to offer twice while the other driver is deciding.
  const offered = new Map<string, string>();
  for (const h of handovers.outgoing) {
    for (const p of h.parcels) offered.set(p.orderId, h.toDriverName);
  }
  const free = inCar.filter((o) => !offered.has(o.id));
  // Reconciled against what is actually still in the car, not just against
  // what has been offered. A parcel another driver has already taken is
  // gone from inCar but was still sitting in this list, so after handing
  // over three of four the button offered all four again and the server
  // refused the lot as not this driver's.
  const inCarIds = new Set(free.map((o) => o.id));
  const picked = selected.filter((id) => inCarIds.has(id));

  const collect = (g: PharmacyGroup) => {
    setBusyId(g.pharmacyId);
    start(async () => {
      const r = await pickUpAll(g.pharmacyId);
      setBusyId(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (r.picked.length === 0) {
        toast.error("Nothing left to collect here");
        router.refresh();
        return;
      }
      const byId = new Map(g.orders.map((o) => [o.id, o]));
      setPickedAt(g.pharmacyId);
      setJustPicked(
        r.picked.map((p) => {
          const o = byId.get(p.orderId);
          return {
            bagNumber: p.bagNumber,
            name: o?.patientName ?? "Parcel",
            handling: o ? toHandling(o.handling) : null,
          };
        }),
      );
      router.refresh();
    });
  };

  const startSelected = () => {
    const ids = starting;
    setConfirmStart(false);
    setBusyId("start");
    start(async () => {
      const r = await startDeliveriesAction(ids);
      setBusyId(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSelected([]);
      // Partial success is the normal case worth reporting: dispatch may have
      // moved one while the driver was deciding.
      if (r.failed.length) toast.error(`${r.failed.length} could not start — ${r.failed[0]?.error ?? ""}`);
      if (r.started) toast.success(r.started === 1 ? "On your way — patient notified" : `${r.started} started — patients notified`);
      router.refresh();
    });
  };

  // What Start would set off with. Named, because the confirmation lists it
  // back: a driver can only check that nothing in it belongs to someone else
  // if they can see what is in it.
  const starting = picked.length ? picked : free.map((o) => o.id);
  const startingRows = free.filter((o) => starting.includes(o.id));

  const hasHandovers =
    handovers.incoming.length > 0 || handovers.outgoing.length > 0 || receipts.length > 0;
  if (delivering.length === 0 && groups.length === 0 && inCar.length === 0 && !hasHandovers) {
    return (
      <EmptyState
        icon={<Package />}
        title="Nothing assigned"
        description="New deliveries appear here as soon as they are assigned to you."
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Always first. It is the only section with a patient waiting by a
          door, and the only one a driver glances at between stops. */}
      {older.length > 0 ? (
        <p className="flex items-start gap-2 rounded-xl border border-danger-500/40 bg-danger-50 px-3 py-2.5 text-sm font-medium text-red-900">
          <CalendarClock className="mt-0.5 size-4 shrink-0" />
          <span>
            {older.length === 1 ? "1 delivery is" : `${older.length} deliveries are`} still to go from an earlier
            day{oldestDay ? `, oldest ${formatDateOnly(oldestDay)}` : ""}. They are marked below.
          </span>
        </p>
      ) : null}

      {delivering.length > 0 ? (
        <section>
          <h1 className="mb-2 flex items-center gap-2 text-lg font-semibold">
            <Truck className="size-5 text-amber-700" />
            Delivering now <span className="text-ink-400">({delivering.length})</span>
          </h1>
          <div className="overflow-hidden rounded-2xl border border-warning-500/40 bg-warning-100">
            <SlideRail count={delivering.length} tone="active">
              {delivering.map((o) => (
                <div key={o.id} className={cn(slideItem(delivering.length), "flex flex-col rounded-xl border border-warning-500/30 bg-white p-3")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-500">
                      <Store className="size-3 shrink-0" />
                      <span className="truncate">{o.pharmacyName ?? "Pharmacy"}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 rounded-lg bg-warning-100 px-2 py-1 text-xs font-bold text-amber-900">
                      <span className="font-medium uppercase tracking-wide opacity-70">Bag</span>
                      {o.bagNumber ?? "–"}
                    </span>
                  </div>
                  <div className="mt-2">
                    <Delivery today={today} order={o} slots={slotsFor(delivering)} />
                  </div>
                  <div className="mt-auto flex gap-2 pt-3">
                    <Button asChild size="sm" className="flex-1 bg-warning-500 hover:bg-amber-700">
                      <Link href={`/orders/${o.id}`}>Open</Link>
                    </Button>
                    <Button asChild size="sm" variant="outline" aria-label={`Directions to ${o.patientName}`}>
                      <a href={directionsUrl(o.address, o.lat, o.lng)} target="_blank" rel="noreferrer">
                        <Navigation />
                      </a>
                    </Button>
                  </div>
                </div>
              ))}
            </SlideRail>
          </div>
        </section>
      ) : null}

      {/* Somebody else's parcels, waiting on an answer from this driver.
          One card per sending driver: two people can offer at once, and two
          boots of bags shown as one list is how a parcel goes missing. */}
      {handovers.incoming.map((h) => (
        <IncomingHandover key={h.id} handover={h} dispatchPhone={dispatchPhone} />
      ))}

      {/* Today's answers. A refusal especially: the parcels came back to
          this driver's car and somebody has to decide what happens to them,
          so it stays on the screen rather than vanishing into a log. */}
      {receipts.map((h) => (
        <SettledHandover key={h.id} handover={h} dispatchPhone={dispatchPhone} onDismiss={() => dismiss(h.id)} />
      ))}

      {groups.length > 0 ? (
        <section>
          <h2 className="mb-2 text-lg font-semibold">
            To collect <span className="text-ink-400">({groups.reduce((n, g) => n + g.orders.length, 0)})</span>
          </h2>
          <ul className="space-y-3">
            {groups.map((g) => (
              <li key={g.pharmacyId} className="surface overflow-hidden">
                <div className="flex items-start justify-between gap-2 p-4 pb-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-950">{g.name}</p>
                    <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-500">
                      <MapPin className="mt-0.5 size-3 shrink-0" />
                      <span>{g.address ?? "No address"}</span>
                    </p>
                    <CounterHours status={counterStatus(g.hours, pharmacyStatus)} className="mt-1.5" />
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {/* A counter that has shut, a parcel that is not where
                        it should be: the answer is the same call, so it is
                        here rather than two screens away. */}
                    {g.phone ? (
                      <a
                        href={`tel:${g.phone}`}
                        aria-label={`Call ${g.name}`}
                        className="flex size-8 items-center justify-center rounded-full border border-ink-200 text-ink-700 no-underline hover:bg-ink-50"
                      >
                        <Phone className="size-4" />
                      </a>
                    ) : null}
                    <Badge tone="brand">{g.orders.length}</Badge>
                  </div>
                </div>

                <SlideRail count={g.orders.length}>
                  {g.orders.map((o) => (
                    <div key={o.id} className={cn(slideItem(g.orders.length), "rounded-xl border border-ink-200 p-3")}>
                      <Delivery today={today} order={o} slots={slotsFor(g.orders)} />
                    </div>
                  ))}
                </SlideRail>

                <div className="flex gap-2 border-t border-ink-100 p-3">
                  <Button
                    className="flex-1"
                    loading={pending && busyId === g.pharmacyId}
                    loadingText="Collecting…"
                    onClick={() => collect(g)}
                  >
                    <Package /> Pick up all {g.orders.length}
                  </Button>
                  {g.lat != null && g.lng != null ? (
                    <Button asChild variant="outline" aria-label={`Directions to ${g.name}`}>
                      <a href={directionsUrl(g.address ?? g.name, g.lat, g.lng)} target="_blank" rel="noreferrer">
                        <Navigation />
                      </a>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {inCar.length > 0 ? (
        <section>
          <h2 className="mb-2 text-lg font-semibold">
            In your car <span className="text-ink-400">({inCar.length})</span>
          </h2>
          <p className="mb-2 text-xs text-ink-500">
            The patient is told when you start, not when you collect — so start the ones you are driving to now.
          </p>
          {handovers.outgoing.length > 0 ? (
            <div className="mb-2 space-y-2">
              {handovers.outgoing.map((h) => (
                <OutgoingHandover key={h.id} handover={h} />
              ))}
            </div>
          ) : null}
          <ul className="space-y-2">
            {inCar.map((o) => (
              <li key={o.id} className={cn("surface flex items-start gap-3 p-3.5", offered.has(o.id) && "opacity-60")}>
                <Checkbox
                  className="mt-1 shrink-0"
                  aria-label={`Select the delivery for ${o.patientName}`}
                  // Offered away: not this driver's to start, and not
                  // theirs to offer to a second person either.
                  disabled={offered.has(o.id)}
                  checked={selected.includes(o.id)}
                  onCheckedChange={(v) =>
                    setSelected((s) => (v === true ? [...s, o.id] : s.filter((x) => x !== o.id)))
                  }
                />
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-100 leading-none text-brand-800">
                  <span className="text-[9px] font-medium uppercase tracking-wide opacity-70">Bag</span>
                  <span className="text-base font-bold">{o.bagNumber ?? "–"}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-xs text-ink-500">
                    <Store className="size-3 shrink-0" />
                    <span className="truncate">{o.pharmacyName ?? "Pharmacy"}</span>
                  </p>
                  {offered.has(o.id) ? (
                    <p className="mt-0.5 text-xs font-medium text-blue-900">
                      Offered to {offered.get(o.id)} — still yours until they accept
                    </p>
                  ) : null}
                  {/* Its own needs, not the list's: reserving room matters
                      across a swipe, where the eye returns to the same spot,
                      and only wastes a phone screen down a list. */}
                  <Delivery today={today} order={o} slots={slotsFor([o])} />
                </div>
                <Link
                  href={`/orders/${o.id}`}
                  aria-label={`Open the delivery for ${o.patientName}`}
                  className="mt-2.5 shrink-0 text-ink-400 no-underline"
                >
                  <ChevronRight className="size-5" />
                </Link>
              </li>
            ))}
          </ul>
          <Button
            className="mt-3 w-full bg-warning-500 hover:bg-amber-700"
            size="lg"
            disabled={free.length === 0}
            loading={pending && busyId === "start"}
            loadingText="Starting…"
            onClick={() => setConfirmStart(true)}
          >
            <Truck />
            {picked.length
              ? `Start ${picked.length} ${picked.length === 1 ? "delivery" : "deliveries"}`
              : `Start all ${free.length}`}
          </Button>
          {/* Deliberately not "start all": handing over is always a chosen
              few, so it stays dark until the driver has ticked them. */}
          <HandoverButton className="mt-2 w-full" orderIds={picked} drivers={drivers} onSent={() => setSelected([])} />
        </section>
      ) : null}

      {/* Setting off is the last moment a handover is possible, and nothing
          on the screen used to say so. The patient is told a named driver is
          coming; after that, moving the parcel is dispatch's call. */}
      <Dialog open={confirmStart} onOpenChange={(o) => !o && setConfirmStart(false)}>
        <DialogContent
          title={startingRows.length === 1 ? "Start this delivery?" : `Start ${startingRows.length} deliveries?`}
          className="max-w-sm"
        >
          <p className="text-sm text-ink-700">
            {startingRows.length === 1 ? "It" : `All ${startingRows.length}`} will be marked out for delivery and each
            patient will be notified.
          </p>
          <p className="mt-2 text-sm font-semibold text-ink-900">
            After this you cannot hand {startingRows.length === 1 ? "it" : "them"} to another driver. If one of these
            belongs to any other driver, hand it over first.
          </p>
          <ul className="mt-3 max-h-56 list-none space-y-1.5 overflow-y-auto">
            {startingRows.map((o) => (
              <li key={o.id} className="flex items-center gap-2 rounded-lg bg-ink-50 px-2.5 py-2">
                {o.bagNumber != null ? (
                  <Badge tone="brand" className="shrink-0">#{o.bagNumber}</Badge>
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink-900">{o.patientName}</span>
                  <span className="block truncate text-[11px] text-ink-500">{o.address}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-500">
            If something happens on the road, call dispatch — they can move a delivery to another driver.
          </p>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setConfirmStart(false)}>
              Go back
            </Button>
            <Button
              className="flex-1 bg-warning-500 hover:bg-amber-700"
              loading={pending && busyId === "start"}
              loadingText="Starting…"
              onClick={startSelected}
            >
              <Truck /> Start {startingRows.length}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* The one moment the numbers matter: parcels are in hand and a pen is
          the next thing the driver reaches for. */}
      <Dialog open={justPicked !== null} onOpenChange={(o) => !o && setJustPicked(null)}>
        <DialogContent title="Write these on the bags" className="max-w-sm">
          <Alert tone="info">Each parcel keeps this number all day, whatever order you end up driving in.</Alert>
          <ul className="mt-3 space-y-2">
            {(justPicked ?? []).map((p) => (
              <li key={p.bagNumber} className="flex items-start gap-3 rounded-xl border border-ink-200 p-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-600 text-lg font-bold text-white">
                  {p.bagNumber}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink-900">{p.name}</span>
                  {p.handling ? <HandlingBadges compact className="mt-1.5" handling={p.handling} /> : null}
                </span>
              </li>
            ))}
          </ul>
          <HandlingNotes parcels={justPicked ?? []} />
          {/* The one moment this driver can act on this counter's money: they
              are standing at it. Below the bag numbers rather than in a
              dialog of its own, because a second box to dismiss is a box
              that gets dismissed. */}
          <CounterFloat float={held.find((f) => f.pharmacyId === pickedAt) ?? null} onDone={() => setJustPicked(null)} />
          <Button className="mt-3 w-full" variant={held.some((f) => f.pharmacyId === pickedAt) ? "outline" : "primary"} onClick={() => setJustPicked(null)}>
            <Check /> Got it
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * What this driver is still carrying for the counter they just collected
 * from.
 *
 * Deliberately after the pickup, never before it: a driver with a queue
 * behind them needs the parcels marked collected, and a question in front
 * of that is a question answered carelessly. Nothing here blocks anything
 * — both ways out close the box.
 */
function CounterFloat({ float, onDone }: { float: PharmacyFloat | null; onDone: () => void }) {
  const router = useRouter();
  if (!float || (float.cash === 0 && float.scripts === 0)) return null;

  const what = [
    float.cash > 0 ? formatCurrency(float.cash) : null,
    float.scripts > 0 ? `${float.scripts} prescription${float.scripts === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(" and ");

  return (
    <div className="mt-4 rounded-xl border border-warning-500/50 bg-warning-50 p-3">
      <p className="flex items-start gap-2 text-sm font-medium text-amber-900">
        <Banknote className="mt-0.5 size-4 shrink-0" />
        <span>
          You are also carrying {what} for this pharmacy, from {float.orders}{" "}
          {float.orders === 1 ? "order" : "orders"}. Hand it over while you are here.
        </span>
      </p>
      <Button
        className="mt-2.5 w-full"
        size="sm"
        onClick={() => {
          onDone();
          // Straight to that counter's own list, filtered, so the driver
          // lands on the things in their hand and not a page to search.
          router.push(`/collections?pharmacy=${float.pharmacyId}`);
        }}
      >
        Mark what I returned
      </Button>
    </div>
  );
}

/**
 * Which lines a card reserves room for.
 *
 * A swipeable card is only readable if the same thing sits in the same place
 * on every delivery in it. One delivery with a note used to push the address
 * of the one beside it out of line, so the eye had to find it again on every
 * swipe. Room is kept for whatever ANY delivery in the rail needs — and for
 * nothing none of them needs, so a rail of plain deliveries stays short.
 *
 * Pass a single order to reserve nothing: down a vertical list there is no
 * swipe to hold still for, and the empty slots are just lost screen.
 */
function slotsFor(orders: DriverOrder[]) {
  return {
    notes: orders.some((o) => o.notes),
    driverNotes: orders.some((o) => o.driverNotes),
    // Asked of the badges rather than by listing the fields again: the
    // dispatcher's copy of this list fell behind them and dropped a tag.
    handling: orders.some((o) => handlingItems(toHandling(o.handling)).length > 0),
  };
}

/**
 * A delivery, address first.
 *
 * The address is the thing a driver is navigating to and the thing they read
 * at a door, so it is the biggest line on the card; the patient's name is
 * what they say when somebody opens it, which needs to be legible rather
 * than prominent. It used to be the other way round, which put the largest
 * type on the one piece of information that never decides where to drive.
 */
function Delivery({
  order,
  slots,
  today,
}: {
  order: DriverOrder;
  slots: ReturnType<typeof slotsFor>;
  today?: string;
}) {
  return (
    <>
      {today && order.dispatchDay < today ? (
        <span className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-danger-100 px-2 py-0.5 text-[11px] font-bold leading-none text-red-800">
          <CalendarClock className="size-3" /> From {formatDateOnly(order.dispatchDay)}
        </span>
      ) : null}
      <span className="flex items-start gap-1.5 text-[15px] font-semibold leading-snug text-ink-950">
        <MapPin className="mt-1 size-3.5 shrink-0 text-ink-400" />
        <span className="line-clamp-2">{order.address}</span>
      </span>
      <span className="mt-1 block truncate text-[11px] font-medium uppercase tracking-wide text-ink-500">
        {order.patientName}
      </span>
      {slots.notes ? (
        <span className="mt-1 line-clamp-2 block min-h-8 text-xs italic text-ink-500" title={order.notes ?? undefined}>
          {order.notes}
        </span>
      ) : null}
      {/* The pharmacy wrote this one to the driver, so it is not greyed out
          beside the address the way the delivery notes are. */}
      {slots.driverNotes ? (
        <span className="mt-1 line-clamp-2 block min-h-8 text-xs font-medium text-accent-800" title={order.driverNotes ?? undefined}>
          {order.driverNotes}
        </span>
      ) : null}
      {slots.handling ? (
        <span className="mt-1 block min-h-6">
          <HandlingBadges compact handling={toHandling(order.handling)} />
        </span>
      ) : null}
    </>
  );
}

/** The card's handling shape, in the words the rest of the app uses. */
export function toHandling(h: DriverOrder["handling"]) {
  return {
    requiresRefrigeration: h.refrigeration,
    hasNarcotics: h.narcotics,
    cashToCollect: cashTag(h.cash),
    collectPrescription: h.prescription,
  };
}
