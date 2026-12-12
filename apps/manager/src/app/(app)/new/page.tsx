import { requireManager } from "@getmed/core/auth";
import { NewOrderForm } from "@/components/new-order-form";

export const dynamic = "force-dynamic";

export default async function NewOrderPage() {
  const { db } = await requireManager();
  // Only pharmacies that can actually take an order. A dispatcher choosing
  // from a list that includes pending ones would raise a billable delivery
  // against a pharmacy with no agreement behind it.
  const { data: pharmacies } = await db
    .from("pharmacies")
    .select("id, name, city")
    .eq("status", "approved")
    .order("name");
  return <NewOrderForm pharmacies={pharmacies ?? []} />;
}
