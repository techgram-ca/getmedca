import { requireManager } from "@getmed/core/auth";
import { businessDay } from "@getmed/core/format";
import { groupForDispatch } from "@getmed/core/orders/dispatch";
import { TaskBoard } from "@/components/task-board";
import { toStop } from "@/lib/board";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";

export const dynamic = "force-dynamic";

/**
 * The dispatcher's day.
 *
 * Every tab is filtered by a day, and the two kinds of day are different on
 * purpose. Work sits on the day it was asked for — a prescription raised on
 * Tuesday and still out on Thursday is Tuesday's work, and moving it to
 * Thursday would hide how late it is. A finished delivery sits on the day it
 * finished, which is the only day anybody would look for it on.
 *
 * Both are decided in the database, where the time zone is known. Worked out
 * here they came from a server in UTC, where the day turns over at seven in
 * the evening and a delivery completed after dinner was filed under
 * tomorrow.
 */
export default async function BoardPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string; tab?: string }>;
}) {
  const { db } = await requireManager();
  const { day, tab } = await searchParams;
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(day ?? "") ? day! : businessDay();

  const [
    { data: outstanding },
    { data: working },
    { data: finished },
    { data: drivers },
    backlog,
    { data: onRoad },
    { data: raised },
  ] =
    await Promise.all([
      db.from("orders_dispatch").select("*").eq("status", "ready_for_delivery").eq("dispatch_day", selected),
      db.from("orders_dispatch").select("*").in("status", [...IN_FLIGHT_STATUSES]).eq("dispatch_day", selected),
      db.from("orders_dispatch").select("*").in("status", ["delivered", "failed"]).eq("finished_day", selected),
      db.from("drivers").select("id, name, phone, active").eq("active", true).order("name"),
      // Anything still out from an earlier day. Filtering by date is what
      // was asked for, but a delivery that silently stops appearing is a
      // prescription nobody delivers — so it is counted, named and
      // reachable in one tap.
      db
        .from("orders_dispatch")
        .select("dispatch_day")
        .in("status", ["ready_for_delivery", ...IN_FLIGHT_STATUSES])
        .lt("dispatch_day", selected)
        .order("dispatch_day")
        .limit(500),
      // Every parcel in a van anywhere, on no day filter at all. What is on
      // the road is a fact about right now, not about the day it was
      // raised, and a dispatcher looking at today has to see all of it.
      db.from("orders_dispatch").select("*").eq("status", "out_for_delivery").order("dispatch_day"),
      // Everything raised for this day whatever became of it, which the
      // three tabs between them do not cover: one raised and delivered on
      // the same day is in the finished list, not the working one.
      db
        .from("orders_dispatch")
        .select("pharmacy_id, picked_up_at, assigned_driver_id")
        .eq("dispatch_day", selected),
    ]);

  const older = backlog.data ?? [];

  // Each counter's number and its week, so a card can say whether the
  // pharmacy is still open and give the dispatcher one tap to ring it. The
  // dispatch view carries neither, and this is a handful of rows.
  const counterIds = [
    ...new Set([...(outstanding ?? []), ...(working ?? []), ...(finished ?? [])].map((r) => r.pharmacy_id)),
  ];
  const { data: counters } = counterIds.length
    ? await db.from("pharmacies").select("id, phone, hours").in("id", counterIds)
    : { data: [] };

  // What the day amounted to. Pickups are counted per counter, because
  // five parcels at one pharmacy is one stop to drive to; deliveries are
  // counted per parcel, because each is its own door. A counter counts as
  // done once nothing is left on it.
  const raisedRows = raised ?? [];
  const counterRows = new Map<string, { total: number; collected: number }>();
  for (const r of raisedRows) {
    const seen = counterRows.get(r.pharmacy_id) ?? { total: 0, collected: 0 };
    seen.total += 1;
    if (r.picked_up_at) seen.collected += 1;
    counterRows.set(r.pharmacy_id, seen);
  }
  // Delivered, not finished: a failed delivery earns nothing and is not a
  // delivery done. Counted on the day it finished and not the day it was
  // raised, so one that ran overnight is credited to the day it landed —
  // which is why done can come out higher than raised.
  const delivered = (finished ?? []).filter((r) => r.status === "delivered");
  const hands = new Set<string>();
  for (const r of raisedRows) if (r.picked_up_at && r.assigned_driver_id) hands.add(r.assigned_driver_id);
  for (const r of delivered) if (r.assigned_driver_id) hands.add(r.assigned_driver_id);

  const stats = {
    pickupsRaised: counterRows.size,
    pickupsDone: [...counterRows.values()].filter((c) => c.collected === c.total).length,
    deliveriesRaised: raisedRows.length,
    deliveriesDone: delivered.length,
    money: delivered.reduce((sum, r) => sum + (r.delivery_fee_charged ?? 0), 0),
    drivers: hands.size,
  };

  // Where a dispatcher opening the app should land: whatever actually needs
  // them. Parcels with nobody on them first, then the round in progress,
  // then the day's record. A chosen tab in the URL always wins over this.
  const fallback: "unassigned" | "assigned" | "completed" =
    (outstanding ?? []).length > 0
      ? "unassigned"
      : (working ?? []).length > 0 || (onRoad ?? []).length > 0
        ? "assigned"
        : (finished ?? []).length > 0
          ? "completed"
          : "unassigned";

  return (
    <TaskBoard
      day={selected}
      stats={stats}
      initialTab={tab === "assigned" || tab === "completed" || tab === "unassigned" ? tab : fallback}
      today={businessDay()}
      unassigned={groupForDispatch((outstanding ?? []).map(toStop), "pharmacy")}
      assigned={groupForDispatch((working ?? []).map(toStop), "pharmacy-and-driver")}
      completed={groupForDispatch((finished ?? []).map(toStop), "pharmacy-and-driver")}
      drivers={drivers ?? []}
      backlog={{ count: older.length, oldestDay: older[0]?.dispatch_day ?? null }}
      counters={new Map((counters ?? []).map((c) => [c.id, { phone: c.phone, hours: c.hours }]))}
      onRoad={(onRoad ?? []).map((r) => ({
        orderId: r.id,
        pharmacyName: r.pharmacy_name ?? "Pharmacy",
        pharmacyPhone: r.pharmacy_phone,
        patientName: r.patient_name,
        patientPhone: r.patient_phone,
        address: [r.delivery_address_line, r.delivery_city].filter(Boolean).join(", "),
        driverName: r.driver_name,
        dispatchDay: r.dispatch_day,
      }))}
    />
  );
}
