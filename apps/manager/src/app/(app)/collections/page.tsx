import { requireManager } from "@getmed/core/auth";
import { collectionBoard } from "@getmed/core/collections";
import { CollectionsBoard } from "@/components/collections-board";

export const dynamic = "force-dynamic";

/**
 * Where every collection has got to, from the pharmacy asking onwards.
 *
 * Read-only: a driver collects, a pharmacy confirms, an admin settles a
 * query. Dispatch does none of those and is still who gets asked.
 */
export default async function CollectionsPage() {
  await requireManager();
  const { items, readAt } = await collectionBoard();
  return <CollectionsBoard items={items} readAt={readAt} />;
}
