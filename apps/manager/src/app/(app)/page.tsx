import { requireManager } from "@getmed/core/auth";
import { businessDay, shiftDay, startOfBusinessDay } from "@getmed/core/format";
import { dayStats, groupForDispatch } from "@getmed/core/orders/dispatch";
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
    { data: charges },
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
        .select("pharmacy_id, status, picked_up_at, assigned_driver_id")
        .eq("dispatch_day", selected),
      // Revenue comes from the billing table, which is what the pharmacy's
      // invoice bills from. Bounded by when the charge was written, in
      // Toronto: a trip that failed on this day earned its share on this
      // day, whatever becomes of the order afterwards.
      db
        .from("order_charges")
        .select("amount")
        .gte("created_at", startOfBusinessDay(selected).toISOString())
        .lt("created_at", startOfBusinessDay(shiftDay(selected, 1)).toISOString())
        .limit(5000),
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

  // What the day amounted to. The rule is in core with its own tests:
  // which orders count is not obvious, and getting it wrong left finished
  // days showing pickups nobody could ever collect.
  const stats = dayStats(
    (raised ?? []).map((r) => ({
      pharmacyId: r.pharmacy_id,
      status: r.status,
      pickedUpAt: r.picked_up_at,
      driverId: r.assigned_driver_id,
    })),
    (finished ?? [])
      .filter((r) => r.status === "delivered")
      .map((r) => ({ driverId: r.assigned_driver_id })),
    (charges ?? []).map((c) => ({ amount: c.amount })),
  );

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
