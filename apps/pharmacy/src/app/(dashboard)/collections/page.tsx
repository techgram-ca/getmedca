import { requirePharmacy } from "@getmed/core/auth";
import { collectionBoardForPharmacy } from "@getmed/core/collections";
import { PharmacyCollections } from "@/components/pharmacy-collections";

export const dynamic = "force-dynamic";

/**
 * Money and paper a driver took at a door on this pharmacy's behalf.
 *
 * The same two tabs and the same words dispatch sees, so a phone call
 * between the two is about the collection rather than about whose screen
 * is right.
 */
export default async function CollectionsPage() {
  const { pharmacy } = await requirePharmacy();
  const { items, readAt } = await collectionBoardForPharmacy(pharmacy.id);
  return <PharmacyCollections items={items} readAt={readAt} />;
}
