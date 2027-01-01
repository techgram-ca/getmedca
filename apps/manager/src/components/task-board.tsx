"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, MapPin, Package, Pencil, Phone, Plus, Truck, UserMinus } from "lucide-react";
import { CounterHours, counterStatus } from "@getmed/ui/components/counter-hours";
import { pharmacyStatus } from "@getmed/core/hours";
// From the dispatch module directly, never the orders barrel: that
// re-exports the order service, which reaches nodemailer and web-push
// and drags fs/net/tls into the browser bundle.
import { formatCurrency, formatDateOnly, shiftDay } from "@getmed/core/format";
import { unassignedCount, type DayStats, type DispatchTask } from "@getmed/core/orders/dispatch";
import { Badge, Button, EmptyState, HandlingBadges, Select, SlideRail, cn, handlingItems, slideItem, toast } from "@getmed/ui";
import { assignDeliveries, moveDelivery, unassignDeliveries } from "@/lib/actions/dispatch";
import { OnRoadCard, type OnRoadDelivery } from "@/components/on-road-card";
import { setUrlParam, useUrlParam } from "@/lib/url-state";
import { IN_CAR_STATUSES } from "@getmed/core/orders/state-machine";
import type { OrderStatus } from "@getmed/db/types";
import { cashTag } from "@getmed/core/orders/collection";

/** Collected, whether or not the driver has set off. Both are past taking back. */
const inCar = (status: string) => IN_CAR_STATUSES.includes(status as OrderStatus);

/**
 * The option that means "nobody", inside the same list as the drivers.
 *
 * A string that is not a uuid, so it can never collide with a driver id —
 * and if it ever reached the server it would be refused rather than matched.
 */
const UNASSIGN = "__unassign__";

/** Who has it, and how far along they are. */
function driverLine(stop: { status: string; driver: { name: string } | null }): string {
  const name = stop.driver?.name ?? "";
  if (stop.status === "out_for_delivery") return `On the way with ${name}`;
  if (stop.status === "picked_up") return `In ${name}'s van`;
  return name;
}

type Driver = { id: string; name: string; phone: string; active: boolean };
type Tab = "unassigned" | "assigned" | "completed";

/** Never "Invalid Date" on a dispatcher's screen: an em dash says the same
 *  thing without looking like the app is broken. */
const time = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
};


/**
 * What the day came to, where the day's description used to be.
 *
 * Pickups are counted per counter, not per parcel: five parcels waiting at
 * one pharmacy is one stop to drive to. Done and pending split the day's
 * counters between them — a counter is pending while anything is still on
 * it, and done once nothing is — so the two always add up to the counters
 * the day raised.
 *
 * Deliveries are counted per parcel, because each is its own door, and the
 * two sides are counted on different days on purpose. Raised is the day the
 * work was asked for; done and revenue are the day it landed. So done can
 * run past raised, which is not a fault: a parcel raised last night and
 * delivered this morning belongs to the morning somebody drove it. That is
 * also why neither is shown as a share of the other.
 *
 * Revenue counts delivered parcels only. A failed delivery earns nothing.
 */
function DayStats({ stats }: { stats: DayStats }) {
  const cells = [
    { label: "Pickups done", value: `${stats.pickupsDone}` },
    { label: "Pickups pending", value: `${stats.pickupsPending}` },
    { label: "Deliveries raised", value: `${stats.deliveriesRaised}` },
    { label: "Deliveries done", value: `${stats.deliveriesDone}` },
    { label: "Drivers", value: `${stats.drivers}` },
    { label: "Revenue", value: formatCurrency(stats.money) },
  ];
  return (
    <div className="mt-2.5 grid grid-cols-3 gap-1.5">
      {cells.map((cell) => (
        <div key={cell.label} className="flex flex-col justify-between rounded-lg bg-white/10 px-1.5 py-1.5 text-center">
          <span className="block truncate text-sm font-bold leading-none text-white">{cell.value}</span>
          <span className="mt-1 block text-[9px] uppercase leading-tight tracking-wide text-white/60">
            {cell.label}
          </span>
        </div>
      ))}
    </div>
  );
}

export function TaskBoard({
  day, today, unassigned, assigned, completed, drivers, backlog, counters, onRoad, initialTab, stats,
}: {
  day: string;
  /**
   * Today, decided on the server where the zone is known. Not read from the
   * browser's clock during render: the two can disagree across a midnight,
   * and the hint would then be in the HTML on one side and not the other.
   */
  today: string;
  unassigned: DispatchTask[];
  assigned: DispatchTask[];
  completed: DispatchTask[];
  drivers: Driver[];
  /** Still out from an earlier day, so a date filter cannot hide it. */
  backlog: { count: number; oldestDay: string | null };
  /** Each counter's number and its week, by pharmacy id. */
  counters: Map<string, { phone: string | null; hours: unknown }>;
  /** Everything out for delivery anywhere, whatever day it belongs to. */
  onRoad: OnRoadDelivery[];
  /** From the URL, so a swipe back opens where the dispatcher left off. */
  initialTab: Tab;
  stats: DayStats;
}) {
  const router = useRouter();
  // The URL is the only copy. Keeping a useState alongside it meant the
  // two could disagree after a swipe back, which is exactly what this is
  // for; see lib/url-state for why the value is read rather than passed.
  const asTab = (v: string): Tab | null =>
    v === "unassigned" || v === "assigned" || v === "completed" ? v : null;
  const tab = asTab(useUrlParam("tab", initialTab)) ?? initialTab;
  const openTab = (t: Tab) => setUrlParam("tab", t);
  const lists: Record<Tab, DispatchTask[]> = { unassigned, assigned, completed };
  const tasks = lists[tab];

  // Deliberately without the tab. Carrying it meant a dispatcher who was
  // on Unassigned for today — where it is the right tab — arrived at
  // yesterday on an Unassigned tab with nothing in it, because an explicit
  // tab in the URL beats the landing rule and yesterday has nothing left
  // to assign. Each day picks the tab that suits what is on it.
  const goToDay = (next: string) => router.push(`/?day=${next}`);
  const stepDay = (delta: number) => goToDay(shiftDay(day, delta));
  const isToday = day === today;

  const counts = {
    unassigned: unassigned.reduce((n, t) => n + unassignedCount(t), 0),
    assigned: assigned.reduce((n, t) => n + t.stops.length, 0),
    completed: completed.reduce((n, t) => n + t.stops.length, 0),
  };

  return (
    <div>
      <div className="bg-brand-600 px-4 pb-4 text-white">
        {/* The date steers Assigned and Completed. Unassigned is a backlog,
            not a day, so it is never hidden by the date being wrong. */}
        <div className="mb-3 flex items-center justify-center gap-2">
          <button aria-label="Previous day" onClick={() => stepDay(-1)} className="cursor-pointer rounded-lg p-1.5 hover:bg-white/10">
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => goToDay(today)}
            disabled={isToday}
            className="min-w-36 cursor-pointer rounded-lg px-2 py-0.5 text-center text-sm font-semibold hover:bg-white/10 disabled:cursor-default disabled:hover:bg-transparent"
          >
            {formatDateOnly(`${day}T12:00:00Z`)}
            {isToday ? null : <span className="block text-[10px] font-medium text-white/70">tap for today</span>}
          </button>
          <button aria-label="Next day" onClick={() => stepDay(1)} className="cursor-pointer rounded-lg p-1.5 hover:bg-white/10">
            <ChevronRight className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/10 p-1">
          {(["unassigned", "assigned", "completed"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => openTab(t)}
              aria-current={tab === t ? "true" : undefined}
              className={cn(
                "cursor-pointer rounded-lg py-2 text-center transition-soft",
                tab === t ? "bg-white text-brand-700" : "text-white/80 hover:bg-white/10",
              )}
            >
              <span className="block text-lg font-bold leading-none">{counts[t]}</span>
              <span className="text-[10px] font-semibold uppercase tracking-wide">{t}</span>
            </button>
          ))}
        </div>
        {tab === "completed" ? (
          <p className="mt-2 text-center text-[11px] text-white/70">Finished on this day. Tap one to see the proof.</p>
        ) : (
          <DayStats stats={stats} />
        )}
      </div>

      {backlog.count > 0 && tab !== "completed" ? (
        <button
          type="button"
          onClick={() => backlog.oldestDay && goToDay(backlog.oldestDay)}
          className="flex w-full cursor-pointer items-center gap-2 border-b border-warning-500/30 bg-warning-100 px-4 py-2.5 text-left text-xs font-medium text-amber-900"
        >
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            {backlog.count} {backlog.count === 1 ? "delivery is" : "deliveries are"} still out from an earlier day.
          </span>
          <span className="shrink-0 underline">Oldest</span>
        </button>
      ) : null}

      {/* At the top and the full width, rather than a circle floating over
          the board. A floating button covers whichever card happens to be
          under it, and this one scrolled with the list anyway, so it was
          neither pinned nor out of the way. */}
      <div className="px-3 pt-3">
        <Button asChild variant="outline" className="w-full">
          <Link href="/new"><Plus /> Add order</Link>
        </Button>
      </div>

      {/* Only on today, and never filtered by the date above it: a parcel
          from Tuesday that is still in a van is out NOW, and a dispatcher
          looking at today is the one who needs to know. Hiding it behind
          the day it was raised on is how it goes another night unnoticed. */}
      {tab === "assigned" && day === today && onRoad.length > 0 ? (
        <div className="px-3 pt-3">
          <OnRoadCard deliveries={onRoad} today={today} />
        </div>
      ) : null}

      <div className="space-y-3 p-3">
        {tasks.length === 0 ? (
          <EmptyState
            icon={<Package />}
            title={tab === "unassigned" ? "Nothing waiting" : tab === "assigned" ? "Nothing out for delivery" : "Nothing finished on this day"}
            description={tab === "unassigned" ? "Every ready delivery has a driver." : undefined}
          />
        ) : (
          tasks.map((task) => (
            <TaskCard
              key={task.key}
              task={task}
              drivers={drivers}
              counter={counters.get(task.pharmacy.id) ?? null}
              from={tab}
              readOnly={tab === "completed"}
              onDone={() => router.refresh()}
            />
          ))
        )}
      </div>

    </div>
  );
}

/**
 * One pickup and the deliveries that leave from it.
 *
 * The stops scroll sideways with snap points rather than stacking, so a
 * pharmacy with fourteen deliveries is still one card you can thumb
 * through — the shape the brief asked for, and the reason a card can be
 * read at a glance at all.
 */
function TaskCard({
  task, drivers, counter, readOnly, onDone, from,
}: {
  task: DispatchTask;
  drivers: Driver[];
  counter: { phone: string | null; hours: unknown } | null;
  /** The tab this card is being read on, so an order can come back to it. */
  from: Tab;
  readOnly: boolean;
  onDone: () => void;
}) {
  const [pending, start] = useTransition();
  const [driverId, setDriverId] = useState("");
  const [openStop, setOpenStop] = useState<string | null>(null);
  const waiting = unassignedCount(task);
  const done = task.stops.filter((s) => s.status === "delivered").length;

  // A card is only readable if the same thing is in the same place on every
  // delivery in it. One stop with a note used to push its driver line and
  // its buttons below the card beside it, so the eye had to find them again
  // on every swipe. Room is reserved for whatever ANY stop in this card
  // needs — and for nothing it does not, so a card of plain deliveries
  // stays short.
  const anyNotes = task.stops.some((s) => s.notes);
  const anyDriverNotes = task.stops.some((s) => s.driverNotes);
  // Asked of the badges themselves rather than by listing the fields
  // again. The list was written out here and then fell behind: collecting
  // a prescription was added to the badges and not to this, so an order
  // that needed only that reserved no room and showed no tag at all.
  const anyHandling = task.stops.some((s) => handlingItems(toHandling(s.handling)).length > 0);

  // Assigned but not yet in a van: the only ones that can come back.
  const takeBackable = task.stops.filter((s) => s.driver && s.status === "assigned");

  // Which stop's driver is being changed. Separate from openStop, which is
  // "give this one a driver": the same control, a different sentence.
  const [movingStop, setMovingStop] = useState<string | null>(null);

  const report = (r: Awaited<ReturnType<typeof assignDeliveries>>, verb: string) => {
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    const failed = r.outcomes.filter((o) => !o.ok);
    const ok = r.outcomes.length - failed.length;
    if (ok) toast.success(`${ok} ${ok === 1 ? "delivery" : "deliveries"} ${verb}`);
    // Named, not counted: "3 of 5" is not something you can act on.
    for (const f of failed) toast.error(`${f.orderId.slice(0, 8)}: ${f.error}`);
  };

  const move = (orderId: string, to: string) =>
    start(async () => {
      const r = await moveDelivery(orderId, to);
      if (!r.ok) {
        toast.error(r.error ?? "Could not move this delivery");
        return;
      }
      toast.success("Moved to the new driver");
      setMovingStop(null);
      onDone();
    });

  const takeBack = (orderIds: string[]) =>
    start(async () => {
      report(await unassignDeliveries(orderIds), "back in the ready queue");
      setMovingStop(null);
      onDone();
    });

  const assign = (orderIds: string[], to: string) =>
    start(async () => {
      const r = await assignDeliveries(orderIds, to);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      const failed = r.outcomes.filter((o) => !o.ok);
      const ok = r.outcomes.length - failed.length;
      if (ok) toast.success(`${ok} ${ok === 1 ? "delivery" : "deliveries"} assigned`);
      // Named, not counted: "3 of 5 assigned" is not something you can act on.
      for (const f of failed) toast.error(`${f.orderId.slice(0, 8)}: ${f.error}`);
      setDriverId("");
      setOpenStop(null);
      onDone();
    });

  return (
    <div className="surface overflow-hidden">
      <div className="flex items-start justify-between gap-3 p-4 pb-2.5">
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink-950">{task.pharmacy.name}</p>
          <p className="mt-0.5 text-xs text-ink-500">
            1 pickup · {task.stops.length} {task.stops.length === 1 ? "delivery" : "deliveries"}
          </p>
          <CounterHours status={counterStatus(counter?.hours, pharmacyStatus)} className="mt-1.5" />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* A dispatcher chasing a parcel rings the counter, and used to
              have to go and find the number first. */}
          {counter?.phone ? (
            <a
              href={`tel:${counter.phone}`}
              aria-label={`Call ${task.pharmacy.name}`}
              className="flex size-8 items-center justify-center rounded-full border border-ink-200 text-ink-700 no-underline hover:bg-ink-50"
            >
              <Phone className="size-4" />
            </a>
          ) : null}
          {task.driver ? (
            <Badge tone="brand"><Truck className="size-3" /> {task.driver.name}</Badge>
          ) : waiting > 0 ? (
            <Badge tone="warning">{waiting} unassigned</Badge>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-2 border-y border-ink-100 bg-ink-50 px-4 py-2.5 text-xs">
        <span className="mt-px rounded bg-accent-400 px-1.5 py-0.5 font-bold text-ink-950">P</span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink-800">{task.pharmacy.address ?? "No address on file"}</p>
          <p className="text-ink-500">Ready from {time(task.stops[0]?.readyAt ?? null)}</p>
        </div>
        {readOnly ? <span className="text-ink-500">{done}/{task.stops.length} delivered</span> : null}
      </div>

      <SlideRail count={task.stops.length}>
        {task.stops.map((stop, i) => {
          // On the road with a patient expecting it. Marked here as well as
          // in the section above, because this is the card a dispatcher is
          // looking at when they ask which of these is already moving.
          const onTheWay = stop.status === "out_for_delivery";
          return (
          <div
            key={stop.orderId}
            className={cn(
              slideItem(task.stops.length),
              "flex flex-col rounded-xl border p-3",
              onTheWay ? "border-warning-500/50 bg-warning-50/40" : "border-ink-200",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              {/* Every stop opens, not just the finished ones: a dispatcher
                  on the phone about a delivery still out needs the same
                  history and the same numbers. */}
              <Link
                href={`/orders/${stop.orderId}?from=${from}`}
                className="flex items-center gap-1.5 text-xs font-semibold text-ink-500 no-underline hover:text-brand-700"
              >
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-bold",
                    onTheWay ? "bg-warning-200 text-amber-900" : "bg-brand-100 text-brand-800",
                  )}
                >
                  D{i + 1}
                </span>
                <span className="font-mono underline">{stop.reference}</span>
              </Link>
              <span className="flex shrink-0 items-center gap-1.5">
                {/* What is written on the parcel. A dispatcher on the phone
                    to a driver asks for it by this number, not by the
                    reference above, which is for the office. */}
                {stop.bagNumber != null ? (
                  <span
                    className={cn(
                      "flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold",
                      onTheWay ? "bg-warning-200 text-amber-900" : "bg-ink-100 text-ink-700",
                    )}
                  >
                    <span className="font-medium uppercase tracking-wide opacity-70">Bag</span>
                    {stop.bagNumber}
                  </span>
                ) : null}
                <StatusChip status={stop.status} />
              </span>
            </div>
            {/* Address first and largest: it is what decides where this stop
                sits on a map and in a round. The name is what somebody says
                at a door, which needs to be legible, not prominent. */}
            {readOnly ? (
              <Link
                href={`/orders/${stop.orderId}?from=${from}`}
                className="mt-2 flex min-h-10 items-start gap-1.5 text-[15px] font-semibold leading-snug text-ink-950 no-underline hover:text-brand-700"
              >
                <MapPin className="mt-1 size-3.5 shrink-0 text-ink-400" />
                <span className="line-clamp-2">
                  {stop.address}{stop.city ? `, ${stop.city}` : ""}{stop.postalCode ? ` ${stop.postalCode}` : ""}
                </span>
              </Link>
            ) : (
              <p className="mt-2 flex min-h-10 items-start gap-1.5 text-[15px] font-semibold leading-snug text-ink-950">
                <MapPin className="mt-1 size-3.5 shrink-0 text-ink-400" />
                <span className="line-clamp-2">
                  {stop.address}{stop.city ? `, ${stop.city}` : ""}{stop.postalCode ? ` ${stop.postalCode}` : ""}
                </span>
              </p>
            )}
            {/* Indented past the pin so it starts where the address starts.
                Sitting under the icon instead made the two lines read as a
                list of two things rather than one address and whose it is. */}
            {/* On the name's row rather than one of its own: the card is
                already as tall as it should be, and the right-hand side of
                this line was empty. */}
            <p className="mt-1 flex items-baseline gap-2 pl-5 text-xs font-medium uppercase tracking-wide text-ink-500">
              <span className="min-w-0 flex-1 truncate">{stop.patientName}</span>
              {stop.price != null ? (
                <span className="shrink-0 font-bold tabular-nums text-ink-700">{formatCurrency(stop.price)}</span>
              ) : null}
            </p>
            {anyNotes ? (
              <p className="mt-1 line-clamp-2 min-h-8 text-xs italic text-ink-500" title={stop.notes ?? undefined}>
                {stop.notes}
              </p>
            ) : null}
            {/* Written by the pharmacy to whoever drives this, so it is not
                greyed out the way the delivery notes are. */}
            {anyDriverNotes ? (
              <p className="mt-1 line-clamp-2 min-h-8 text-xs font-medium text-accent-800" title={stop.driverNotes ?? undefined}>
                {stop.driverNotes}
              </p>
            ) : null}
            {anyHandling ? (
              <span className="mt-1 block min-h-6">
                <Handling handling={stop.handling} />
              </span>
            ) : null}

            <div className="mt-auto">
            {stop.driver ? (
              readOnly ? (
                <p className={cn("mt-2 flex items-center gap-1.5 text-sm font-semibold", onTheWay ? "text-amber-800" : "text-brand-700")}>
                  <Truck className="size-4 shrink-0" />
                  <span className="truncate">{driverLine(stop)}</span>
                </p>
              ) : movingStop === stop.orderId ? (
                <>
                  {/* Taking it back lives in this list rather than beside it.
                      Moving it and taking it off are the same decision —
                      "who has this now" — and two controls made it look like
                      two. */}
                  <DriverPicker
                    drivers={drivers.filter((d) => d.id !== stop.driver?.id)}
                    pending={pending}
                    onCancel={() => setMovingStop(null)}
                    onPick={(to) =>
                      to === UNASSIGN ? takeBack([stop.orderId]) : move(stop.orderId, to)
                    }
                    label="Change driver"
                    unassignLabel={inCar(stop.status) ? undefined : `Unassign ${stop.driver.name}`}
                  />
                  {inCar(stop.status) ? (
                    <p className="mt-1.5 text-[11px] text-amber-700">
                      The bag is already collected. Moving it changes who owes it to the patient — both drivers are
                      told, and the handover still happens in the street.
                    </p>
                  ) : null}
                </>
              ) : (
                // The name IS the button. It was a line of 11px text with a
                // separate "Change driver" underneath it, which spent two
                // rows of a phone card saying one thing.
                <button
                  type="button"
                  onClick={() => setMovingStop(stop.orderId)}
                  className={cn(
                    "mt-2 flex w-full cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left transition-soft",
                    onTheWay
                      ? "border-warning-500/50 hover:border-amber-600 hover:bg-warning-50"
                      : "border-ink-200 hover:border-brand-600 hover:bg-brand-50",
                  )}
                >
                  <Truck className={cn("size-4 shrink-0", onTheWay ? "text-amber-800" : "text-brand-700")} />
                  <span className={cn("min-w-0 flex-1 truncate text-sm font-semibold", onTheWay ? "text-amber-800" : "text-brand-700")}>
                    {driverLine(stop)}
                  </span>
                  <Pencil className="size-3.5 shrink-0 text-ink-400" />
                </button>
              )
            ) : readOnly ? null : openStop === stop.orderId ? (
              <DriverPicker
                drivers={drivers}
                pending={pending}
                onCancel={() => setOpenStop(null)}
                onPick={(to) => assign([stop.orderId], to)}
                label="Assign this one"
              />
            ) : (
              <Button size="sm" variant="outline" className="mt-2 w-full" onClick={() => setOpenStop(stop.orderId)}>
                Assign this delivery
              </Button>
            )}
            </div>
          </div>
          );
        })}
      </SlideRail>

      {!readOnly && waiting > 0 ? (
        <div className="border-t border-ink-100 p-3">
          <DriverPicker
            drivers={drivers}
            pending={pending}
            value={driverId}
            onChange={setDriverId}
            onPick={(to) => assign(task.stops.filter((s) => !s.driver).map((s) => s.orderId), to)}
            label={`Assign all ${waiting} to`}
          />
        </div>
      ) : null}

      {/* The whole run at once, which is the shape of the problem when a
          driver calls in sick halfway through a morning. */}
      {!readOnly && takeBackable.length > 1 ? (
        <div className="border-t border-ink-100 p-3">
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            disabled={pending}
            onClick={() => takeBack(takeBackable.map((s) => s.orderId))}
          >
            <UserMinus /> Unassign {task.driver?.name ?? "their drivers"} off all {takeBackable.length}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Pick somebody, then confirm.
 *
 * Two taps on purpose. A select that acted on change would reassign a
 * delivery the moment a thumb grazed it, and there is no undo for telling
 * two drivers their round has changed — so the tick is the commit, and
 * nothing happens until it is pressed.
 *
 * `unassignLabel` puts "nobody" in the same list as the drivers, because
 * moving a delivery and taking it off are one decision about who has it.
 * Left out where the parcel is already in a car and there is nothing to take
 * back.
 */
function DriverPicker({
  drivers, pending, onPick, onCancel, label, value, onChange, unassignLabel,
}: {
  drivers: Driver[];
  pending: boolean;
  onPick: (driverId: string) => void;
  onCancel?: () => void;
  label: string;
  value?: string;
  onChange?: (v: string) => void;
  unassignLabel?: string;
}) {
  const [local, setLocal] = useState("");
  const picked = value ?? local;
  const set = onChange ?? setLocal;
  if (drivers.length === 0 && !unassignLabel) {
    return <p className="mt-2 text-xs text-danger-500">No active drivers. An admin adds them under Drivers.</p>;
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <Select aria-label={label} value={picked} onChange={(e) => set(e.target.value)} className="h-10 flex-1 text-sm">
        <option value="">{label}…</option>
        {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        {unassignLabel ? <option value={UNASSIGN}>{unassignLabel}</option> : null}
      </Select>
      <Button
        size="sm"
        className="h-10 px-3"
        aria-label="Confirm"
        disabled={!picked || pending}
        loading={pending}
        onClick={() => onPick(picked)}
      >
        <Check />
      </Button>
      {onCancel ? <Button size="sm" variant="ghost" className="h-10" onClick={onCancel}>Cancel</Button> : null}
    </div>
  );
}

/** The board's handling shape, in the words every other screen uses. */
type StopHandling = { refrigeration: boolean; narcotics: boolean; cash: number | null; prescription: boolean };

/** The board's shape, in the words the badges use. One place, so that
 *  what decides whether to show them and what they show cannot differ. */
function toHandling(h: StopHandling) {
  return {
    requiresRefrigeration: h.refrigeration,
    hasNarcotics: h.narcotics,
    cashToCollect: cashTag(h.cash),
    collectPrescription: h.prescription,
  };
}

function Handling({ handling }: { handling: StopHandling }) {
  return <HandlingBadges compact className="mt-2" handling={toHandling(handling)} />;
}

function StatusChip({ status }: { status: string }) {
  const tone =
    status === "delivered"
      ? "success"
      : status === "failed"
        ? "danger"
        : status === "out_for_delivery"
          ? "warning"
          : status === "picked_up"
            ? "info"
            : "neutral";
  const label =
    status === "ready_for_delivery"
      ? "Ready"
      : status === "picked_up"
        ? "Picked up"
        : status === "out_for_delivery"
          ? "On the way"
          : status.replace(/_/g, " ");
  return (
    <Badge tone={tone as "success" | "danger" | "brand" | "warning" | "neutral"} className="capitalize">
      {label}
    </Badge>
  );
}
