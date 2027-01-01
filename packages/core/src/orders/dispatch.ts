import type { OrderStatus } from "@getmed/db/types";
import { RECEIPT_STATUSES } from "./state-machine";

/**
 * Turning a list of orders into a dispatcher's day.
 *
 * An order in this system is one pharmacy and one patient. A driver's trip is
 * not: they collect several prescriptions from one pharmacy and drop them
 * around a neighbourhood. So the board groups rather than lists — one card
 * per pickup, with every delivery that leaves from it — and the grouping is
 * the only thing standing between a dispatcher and twenty identical rows.
 *
 * Nothing here is stored. A "task" exists for as long as the board is on
 * screen; what is real is which driver each order is assigned to, and that
 * already lives on the order. Modelling a trip as its own row would mean
 * keeping it honest as single orders get reassigned, cancelled and sent out
 * again, for no gain a dispatcher can see.
 */

export type DispatchStop = {
  orderId: string;
  /** Short, for reading aloud on the phone to a driver. */
  reference: string;
  patientName: string;
  address: string;
  city: string | null;
  postalCode: string | null;
  notes: string | null;
  /** The pharmacy's note to the driver. Separate from the delivery notes; both are shown. */
  driverNotes: string | null;
  zone: string | null;
  status: OrderStatus;
  lat: number | null;
  lng: number | null;
  /** What decides which driver can take it. */
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null; prescription: boolean };
  /** Written on the bag once collected; null until then. */
  bagNumber: number | null;
  driver: { id: string; name: string } | null;
  readyAt: string | null;
  /** What the pharmacy is charged for it. Null before a zone is settled. */
  price: number | null;
};

export type DispatchTask = {
  /** Stable across renders so React keeps card state while the list refreshes. */
  key: string;
  pharmacy: { id: string; name: string; address: string | null; lat: number | null; lng: number | null };
  /** Null on an unassigned task; set once every stop shares one driver. */
  driver: { id: string; name: string } | null;
  stops: DispatchStop[];
};

export type GroupBy = "pharmacy" | "pharmacy-and-driver";

/**
 * Groups stops into cards.
 *
 * By pharmacy alone for the unassigned queue, where the question is "who is
 * taking this pharmacy's run". By pharmacy *and* driver once assigned, which
 * is what splits one pharmacy's five deliveries into the two cards that
 * actually exist: two with one driver, three with another.
 *
 * Cards come back oldest-first on their earliest stop, because the oldest
 * unassigned pickup is the one at risk of being forgotten. Stops inside a
 * card sort by postal code, which keeps one street together in the list a
 * driver reads.
 */
export function groupForDispatch(
  stops: (DispatchStop & { pharmacy: DispatchTask["pharmacy"] })[],
  by: GroupBy,
): DispatchTask[] {
  const tasks = new Map<string, DispatchTask>();

  for (const stop of stops) {
    const driverKey = by === "pharmacy-and-driver" ? (stop.driver?.id ?? "none") : "all";
    const key = `${stop.pharmacy.id}:${driverKey}`;
    let task = tasks.get(key);
    if (!task) {
      task = { key, pharmacy: stop.pharmacy, driver: null, stops: [] };
      tasks.set(key, task);
    }
    const { pharmacy: _pharmacy, ...rest } = stop;
    task.stops.push(rest);
  }

  for (const task of tasks.values()) {
    // A card's driver is only a fact when every stop on it agrees. Grouped by
    // pharmacy alone, a half-assigned run would otherwise take the name of
    // whichever delivery happened to sort first.
    const ids = new Set(task.stops.map((s) => s.driver?.id ?? null));
    task.driver = ids.size === 1 ? (task.stops[0]!.driver ?? null) : null;
    // Missing postal codes go last, said outright rather than by sorting a
    // sentinel character: localeCompare does not place punctuation after
    // letters in every locale, so "~" quietly sorted first.
    task.stops.sort((a, b) => {
      if (a.postalCode && b.postalCode) {
        return a.postalCode.localeCompare(b.postalCode) || a.reference.localeCompare(b.reference);
      }
      if (a.postalCode) return -1;
      if (b.postalCode) return 1;
      return a.reference.localeCompare(b.reference);
    });
  }

  return [...tasks.values()].sort((a, b) => {
    const at = earliest(a), bt = earliest(b);
    if (at !== bt) return at < bt ? -1 : 1;
    return a.pharmacy.name.localeCompare(b.pharmacy.name);
  });
}

function earliest(task: DispatchTask): string {
  let out = "~";
  for (const s of task.stops) {
    const t = s.readyAt ?? "~";
    if (t < out) out = t;
  }
  return out;
}

/** How many of a card's stops still have no driver. */
export function unassignedCount(task: DispatchTask): number {
  return task.stops.filter((s) => !s.driver).length;
}

export type DayRow = {
  pharmacyId: string;
  status: OrderStatus;
  pickedUpAt: string | null;
  driverId: string | null;
};

export type DeliveredRow = { driverId: string | null };

/**
 * One billable event, as `order_charges` records it.
 *
 * Revenue is summed from these rather than from the fee on the order,
 * which is what the invoice does and the only way the numbers agree. An
 * order that failed on Monday and was redelivered on Tuesday earned money
 * on both days: the quoted fee on the order can only land on one of them,
 * and says nothing about the share a failed trip bills.
 */
export type ChargeRow = { amount: number | null };

export type DayStats = {
  pickupsDone: number;
  pickupsPending: number;
  deliveriesRaised: number;
  deliveriesDone: number;
  money: number;
  drivers: number;
};

/**
 * What a day came to.
 *
 * Only orders that became a delivery are counted. The dispatch view carries
 * every order the pharmacy ever raised, and one that was cancelled, rejected
 * or never released is not work anybody was asked to do — but it also never
 * gets a pickup time, so counting it left its counter pending for good.
 * Days long finished still showed pickups outstanding that nobody could
 * ever collect.
 *
 * Pickups are counted per counter, because five parcels at one pharmacy is
 * one stop to drive to. Done and pending divide the day's counters between
 * them: pending while anything is still on it, done once nothing is.
 *
 * Deliveries are counted per parcel, because each is its own door, and the
 * two sides come from different days on purpose. Raised is the day the work
 * was asked for; done and money are the day it landed. So done can run past
 * raised, which is why neither is shown as a share of the other.
 */
export function dayStats(raised: DayRow[], delivered: DeliveredRow[], charges: ChargeRow[]): DayStats {
  const real = raised.filter((r) => RECEIPT_STATUSES.includes(r.status));

  const counters = new Map<string, boolean>();
  for (const r of real) {
    // Pending wins: one parcel still on the counter is a stop still to make.
    const clear = (counters.get(r.pharmacyId) ?? true) && r.pickedUpAt != null;
    counters.set(r.pharmacyId, clear);
  }
  const done = [...counters.values()].filter(Boolean).length;

  const hands = new Set<string>();
  for (const r of real) if (r.pickedUpAt && r.driverId) hands.add(r.driverId);
  for (const r of delivered) if (r.driverId) hands.add(r.driverId);

  return {
    pickupsDone: done,
    pickupsPending: counters.size - done,
    deliveriesRaised: real.length,
    deliveriesDone: delivered.length,
    // Every kind of charge: a delivery, the share a failed trip bills, and
    // the cold-chain surcharge. All three are on the pharmacy's invoice, so
    // all three are the day's takings.
    money: charges.reduce((sum, c) => sum + (c.amount ?? 0), 0),
    drivers: hands.size,
  };
}

export type DispatchTab = "unassigned" | "assigned" | "completed";

export type TabCounts = {
  /** Ready on this day with nobody on them. */
  unassigned: number;
  /** In flight on this day. */
  assigned: number;
  /** In a van right now, whatever day they were raised on. */
  onRoad: number;
  /** Finished on this day, delivered or failed. */
  completed: number;
};

/**
 * Which tab a dispatcher should land on: whatever actually needs them.
 *
 * Parcels with nobody on them first, then the round in progress, then the
 * day's record. A tab chosen in the URL always wins over this.
 *
 * On-road only counts on today. It is deliberately not filtered by the
 * date above it — a parcel from Tuesday still in a van is out NOW — but
 * the card that shows it only renders on today, so letting it steer any
 * other day sends a dispatcher to an Assigned tab with nothing on it at
 * all: no assigned rows for that day, and no on-road card either.
 *
 * With nothing on any of them the answer is the day's record rather than
 * the queue. An empty Unassigned claims every ready delivery has a
 * driver, which on a day that had no deliveries is not true of anything.
 */
export function initialDispatchTab(c: TabCounts, isToday: boolean): DispatchTab {
  if (c.unassigned > 0) return "unassigned";
  if (c.assigned > 0 || (isToday && c.onRoad > 0)) return "assigned";
  return "completed";
}
