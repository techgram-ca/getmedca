import { requireDriver } from "@getmed/core/auth";
import { collectionHandoversForDriver, collectionsForDriver } from "@getmed/core/collections";
import { CollectionsView } from "@/components/collections-view";

export const dynamic = "force-dynamic";

/**
 * What the driver is carrying that is not theirs.
 *
 * Never filtered by day: money collected on Tuesday is still in their
 * pocket on Thursday, and a screen that forgot it at midnight would be
 * the surest way to lose track of it.
 */
export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; pharmacy?: string; kind?: string }>;
}) {
  const { driver, db } = await requireDriver();
  const { tab, pharmacy, kind } = await searchParams;
  const [all, handovers, { data: others }] = await Promise.all([
    collectionsForDriver(driver.id, { db }),
    collectionHandoversForDriver(driver.id, { db }),
    db.from("drivers").select("id, name").eq("active", true).neq("id", driver.id).order("name"),
  ]);
  return (
    <CollectionsView
      items={all}
      incoming={handovers.incoming}
      outgoing={handovers.outgoing}
      drivers={others ?? []}
      tabFilter={tab === "settled" ? "settled" : ""}
      pharmacyFilter={pharmacy ?? ""}
      kindFilter={kind === "cash" || kind === "prescription" ? kind : ""}
    />
  );
}
