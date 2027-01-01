import { Badge, Card, EmptyState } from "@getmed/ui";
import { Banknote, FileText, Clock, TriangleAlert, Check } from "lucide-react";
import { formatCurrency, timeAgo } from "@getmed/core/format";
import type { CollectionView } from "@getmed/core/collections";

/**
 * Where the money and the paperwork are, for a desk that cannot move any
 * of it.
 *
 * Dispatch settles nothing here. A driver hands back, a pharmacy confirms,
 * an admin resolves a query — but dispatch is who gets rung up and asked
 * where a payment got to, so the whole board is worth showing even though
 * every row is read-only.
 */

/** Cash and scripts in one phrase, pluralised, skipping whichever is zero. */
function carrying(cash: number, scripts: number): string {
  const parts: string[] = [];
  if (cash > 0) parts.push(formatCurrency(cash));
  if (scripts > 0) parts.push(`${scripts} ${scripts === 1 ? "prescription" : "prescriptions"}`);
  return parts.join(" and ") || "nothing";
}

function Total({ items }: { items: CollectionView[] }) {
  const cash = items.filter((i) => i.kind === "cash").reduce((s, i) => s + (i.amount ?? 0), 0);
  const scripts = items.filter((i) => i.kind === "prescription").length;
  return <span className="text-ink-600">{carrying(cash, scripts)}</span>;
}

function Row({ item }: { item: CollectionView }) {
  return (
    <li className="flex items-start justify-between gap-3 border-t border-ink-100 py-2 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-ink-800">
          {item.kind === "cash" ? (
            <Banknote className="mr-1 inline size-4 text-ink-400" />
          ) : (
            <FileText className="mr-1 inline size-4 text-ink-400" />
          )}
          {item.kind === "cash" ? formatCurrency(item.amount ?? 0) : "Prescription"}
        </p>
        <p className="truncate text-xs text-ink-500">
          {item.pharmacyName} · {item.patientName} · {item.reference}
        </p>
        {item.disputeNote ? <p className="mt-1 text-xs text-danger-700">“{item.disputeNote}”</p> : null}
      </div>
      <div className="shrink-0 text-right">
        <p className="text-xs text-ink-500">{item.heldByName ?? "Unassigned"}</p>
        <p className="text-xs text-ink-400">{timeAgo(item.collectedAt)}</p>
        {/* The countdown, not the age: dispatch is asked when a pharmacy
            has to answer by, and the age does not say. */}
        {item.state === "waiting" ? (
          <p className="text-xs font-medium text-brand-700">
            {item.daysLeft > 0
              ? `${item.daysLeft} ${item.daysLeft === 1 ? "day" : "days"} left`
              : "due today"}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function Group({
  title,
  hint,
  tone,
  icon: Icon,
  items,
}: {
  title: string;
  hint: string;
  tone: "brand" | "warning" | "danger" | "neutral";
  icon: typeof Banknote;
  items: CollectionView[];
}) {
  if (!items.length) return null;
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-800">
          <Icon className="size-4" />
          {title}
        </h2>
        <Badge tone={tone}>{items.length}</Badge>
      </div>
      <p className="mt-1 text-xs text-ink-500">{hint}</p>
      <p className="mt-2 text-sm font-medium">
        <Total items={items} />
      </p>
      <ul className="mt-2">
        {items.map((i) => (
          <Row key={i.id} item={i} />
        ))}
      </ul>
    </Card>
  );
}

export function CollectionsBoard({ items }: { items: CollectionView[] }) {
  const inCar = items.filter((i) => i.state === "with_driver");
  const waiting = items.filter((i) => i.state === "waiting");
  const disputed = items.filter((i) => i.state === "disputed");
  const settled = items.filter((i) => i.state === "accepted");

  if (!items.length) {
    return (
      <EmptyState
        title="Nothing outstanding"
        description="Cash and prescriptions collected at the door show up here until the pharmacy has them back."
      />
    );
  }

  return (
    <div className="space-y-3">
      <Group
        title="In the car"
        hint="Collected at a door and not yet handed back."
        tone="warning"
        icon={Banknote}
        items={inCar}
      />
      <Group
        title="With the pharmacy"
        hint="Handed back and waiting for the counter to confirm. Accepted on its own after three days."
        tone="brand"
        icon={Clock}
        items={waiting}
      />
      <Group
        title="Queried"
        hint="The pharmacy disagrees. An admin settles these — they do not clear on their own."
        tone="danger"
        icon={TriangleAlert}
        items={disputed}
      />
      <Group
        title="Settled"
        hint="Confirmed by the counter, or accepted after three days with no objection."
        tone="neutral"
        icon={Check}
        items={settled}
      />
    </div>
  );
}
