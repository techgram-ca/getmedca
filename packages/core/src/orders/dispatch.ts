import type { OrderStatus } from "@getmed/db/types";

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
  handling: { refrigeration: boolean; narcotics: boolean; cash: number | null };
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
