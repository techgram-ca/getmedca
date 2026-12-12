import { requireManager } from "@getmed/core/auth";
import { groupForDispatch } from "@getmed/core/orders/dispatch";
import { TaskBoard } from "@/components/task-board";
import { localDay, toStop } from "@/lib/board";

export const dynamic = "force-dynamic";

/**
 * The dispatcher's day.
 *
 * Unassigned deliberately ignores the date. Everything else on this screen
 * is "what happened today", but an unassigned delivery is a backlog item:
 * one left over from yesterday that disappeared because the date rolled
 * over is a prescription nobody delivers. It shows everything outstanding,
 * oldest pickup first, and says so.
 */
export default async function BoardPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const { db } = await requireManager();
  const { day } = await searchParams;
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(day ?? "") ? day! : localDay(new Date());

  // The whole day in the dispatcher's own timezone, not UTC's: a delivery at
  // 8pm in Toronto belongs to that evening, not to the next morning.
  const from = new Date(`${selected}T00:00:00`);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);

  const [{ data: outstanding }, { data: working }, { data: finished }, { data: drivers }] = await Promise.all([
    db.from("orders_dispatch").select("*").eq("status", "ready_for_delivery"),
    db.from("orders_dispatch").select("*").in("status", ["assigned", "picked_up"]),
    db
      .from("orders_dispatch")
      .select("*")
      .in("status", ["delivered", "failed"])
      .gte("finished_at", from.toISOString())
      .lt("finished_at", to.toISOString()),
    db.from("drivers").select("id, name, phone, active").eq("active", true).order("name"),
  ]);

  return (
    <TaskBoard
      day={selected}
      unassigned={groupForDispatch((outstanding ?? []).map(toStop), "pharmacy")}
      assigned={groupForDispatch((working ?? []).map(toStop), "pharmacy-and-driver")}
      completed={groupForDispatch((finished ?? []).map(toStop), "pharmacy-and-driver")}
      drivers={drivers ?? []}
    />
  );
}
