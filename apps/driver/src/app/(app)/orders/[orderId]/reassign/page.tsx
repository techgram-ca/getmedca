import { notFound } from "next/navigation";
import { requireDriver } from "@getmed/core/auth";
import { shortId } from "@getmed/core/format";
import { BackLink } from "@/components/back-link";
import { ReassignForm } from "@/components/reassign-form";
import { IN_FLIGHT_STATUSES } from "@getmed/core/orders/state-machine";

export default async function ReassignPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { driver, db } = await requireDriver();
  const { data: o } = await db.from("orders_driver").select("id, status").eq("id", orderId).eq("assigned_driver_id", driver.id).maybeSingle();
  if (!o || !IN_FLIGHT_STATUSES.includes(o.status)) notFound();
  const { data: others } = await db.from("drivers").select("id, name, phone, vehicle_make, vehicle_model").eq("active", true).neq("id", driver.id).order("name");
  return (
    <div>
      <BackLink href={`/orders/${o.id}`} label="Back to the delivery" />
      <h1 className="mt-1 text-lg font-semibold">Hand off {shortId(o.id)}</h1>
      <p className="text-sm text-ink-600">The other driver sees it immediately and it leaves your list. No approval needed.</p>
      <ReassignForm orderId={o.id} drivers={others ?? []} />
    </div>
  );
}
