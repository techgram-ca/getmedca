import { requirePharmacy } from "@getmed/core/auth";
import { collectionsForPharmacy } from "@getmed/core/collections";
import { PharmacyCollections } from "@/components/pharmacy-collections";

export const dynamic = "force-dynamic";

/**
 * Money and paper the driver took at a door on this pharmacy's behalf.
 *
 * Four questions, in the order a pharmacy asks them: what is still out
 * there, what needs an answer from me, what the driver could not get, and
 * what has already been settled.
 */
export default async function CollectionsPage() {
  const { pharmacy } = await requirePharmacy();
  const items = await collectionsForPharmacy(pharmacy.id);
  return <PharmacyCollections items={items} />;
}
