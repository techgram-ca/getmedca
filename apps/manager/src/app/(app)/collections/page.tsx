import { requireManager } from "@getmed/core/auth";
import { Logo } from "@getmed/ui";
import { openCollections } from "@getmed/core/collections";
import { CollectionsBoard } from "@/components/collections-board";

export const dynamic = "force-dynamic";

/**
 * Where the money and the paperwork are.
 *
 * Read-only on purpose: a driver hands back, a pharmacy confirms, an admin
 * settles a query. Dispatch does none of those, but is who gets rung up and
 * asked, so it sees the whole board.
 */
export default async function CollectionsPage() {
  await requireManager();
  const items = await openCollections();

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-ink-900">Collections</h1>
        <Logo className="h-6" />
      </header>
      <CollectionsBoard items={items} />
    </div>
  );
}
