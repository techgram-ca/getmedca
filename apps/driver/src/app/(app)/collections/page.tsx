import { requireDriver } from "@getmed/core/auth";
import { collectionsForDriver } from "@getmed/core/collections";
import { CollectionsView } from "@/components/collections-view";

export const dynamic = "force-dynamic";

/**
 * What the driver is carrying that is not theirs.
 *
 * Never filtered by day: money collected on Tuesday is still in their
 * pocket on Thursday, and a screen that forgot it at midnight would be
 * the surest way to lose track of it.
 */
export default async function CollectionsPage() {
  const { driver } = await requireDriver();
  const all = await collectionsForDriver(driver.id);
  return <CollectionsView items={all} />;
}
