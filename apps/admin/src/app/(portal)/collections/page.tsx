import { requireAdmin } from "@getmed/core/auth";
import { openDisputes, outstandingByDriver } from "@getmed/core/collections";
import { DisputeQueue } from "@/components/dispute-queue";

export const dynamic = "force-dynamic";

/**
 * Where a pharmacy's query lands, and what every driver is still holding.
 *
 * A query with nowhere to go is a button that files a complaint into
 * nothing, so this is the other half of the pharmacy's "I do not have
 * this": somebody here reads it, rings whoever they need to, and writes
 * down how it ended.
 */
export default async function CollectionsPage() {
  const { db } = await requireAdmin();
  const [disputes, float] = await Promise.all([openDisputes({ db }), outstandingByDriver({ db })]);
  return <DisputeQueue disputes={disputes} float={float} />;
}
