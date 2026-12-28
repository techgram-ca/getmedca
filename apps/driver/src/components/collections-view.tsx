"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banknote, Check, ChevronRight, Clock, FileText, TriangleAlert } from "lucide-react";
import type { CollectionView } from "@getmed/core/collections";
import { formatCurrency, timeAgo } from "@getmed/core/format";
import { Badge, Button, EmptyState, cn, toast } from "@getmed/ui";
import { handBackAction } from "@/lib/actions/collections";

const money = (items: CollectionView[]) =>
  items.filter((i) => i.kind === "cash").reduce((sum, i) => sum + (i.amount ?? 0), 0);

/** "$80.00 and 1 prescription", leaving out whichever half is zero. */
const carrying = (items: CollectionView[]): string => {
  const cash = money(items);
  const scripts = items.filter((i) => i.kind === "prescription").length;
  return (
    [
      cash > 0 ? formatCurrency(cash) : null,
      scripts > 0 ? `${scripts} prescription${scripts === 1 ? "" : "s"}` : null,
    ]
      .filter(Boolean)
      .join(" and ") || "nothing"
  );
};

/**
 * Two lists that answer two different questions.
 *
 * What is still in the car is the only part a driver can act on, so it
 * comes first and is grouped by counter: they walk into one pharmacy and
 * hand over everything for it at once, which is one button, not one per
 * parcel. Everything else is a record — handed back and waiting, taken,
 * argued over — and sits below it.
 */
export function CollectionsView({ items }: { items: CollectionView[] }) {
  const holding = items.filter((i) => i.state === "with_driver");
  const settled = items.filter((i) => i.state !== "with_driver" && i.state !== "not_collected");
  const missed = items.filter((i) => i.state === "not_collected");

  const counters = new Map<string, CollectionView[]>();
  for (const i of holding) counters.set(i.pharmacyId, [...(counters.get(i.pharmacyId) ?? []), i]);

  return (
    <div className="space-y-4">
      {holding.length > 0 ? (
        <p className="flex items-start gap-2 rounded-xl border border-warning-500/40 bg-warning-50 px-3 py-2.5 text-sm font-medium text-amber-900">
          <Banknote className="mt-0.5 size-4 shrink-0" />
          <span>
            You are carrying {carrying(holding)} for {counters.size}{" "}
            {counters.size === 1 ? "pharmacy" : "pharmacies"}.
          </span>
        </p>
      ) : null}

      {counters.size === 0 && settled.length === 0 && missed.length === 0 ? (
        <EmptyState
          title="Nothing to bring back"
          description="Cash and prescriptions you collect at a door show up here until the pharmacy has them."
        />
      ) : null}

      {[...counters.entries()].map(([pharmacyId, group]) => (
        <Counter key={pharmacyId} pharmacyId={pharmacyId} items={group} />
      ))}

      {missed.length > 0 ? (
        <section className="surface overflow-hidden">
          <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-950">Could not collect</h2>
          <ul className="divide-y divide-ink-100">
            {missed.map((i) => (
              <li key={i.id} className="px-4 py-3">
                <Row item={i} />
                {i.note ? <p className="mt-1 pl-6 text-xs italic text-ink-500">{i.note}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {settled.length > 0 ? (
        <section className="surface overflow-hidden">
          <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-950">Handed back</h2>
          <ul className="divide-y divide-ink-100">
            {settled.map((i) => (
              <li key={i.id} className="px-4 py-3">
                <Row item={i} showPharmacy />
                {i.state === "disputed" ? (
                  <p className="mt-1 pl-6 text-xs font-medium text-red-700">
                    {i.pharmacyName} says they did not get this{i.disputeNote ? `: ${i.disputeNote}` : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Counter({ pharmacyId, items }: { pharmacyId: string; items: CollectionView[] }) {
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  const router = useRouter();
  const cash = money(items);
  const scripts = items.filter((i) => i.kind === "prescription").length;

  const send = () =>
    start(async () => {
      const r = await handBackAction(pharmacyId, items.map((i) => i.id));
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setDone(true);
      toast.success("Handed back. The pharmacy has three days to confirm.");
      router.refresh();
    });

  return (
    <section className="surface overflow-hidden">
      <div className="border-b border-ink-100 px-4 py-3">
        <h2 className="font-semibold text-ink-950">{items[0]?.pharmacyName}</h2>
        <p className="mt-0.5 text-xs text-ink-500">
          {[cash > 0 ? formatCurrency(cash) : null, scripts > 0 ? `${scripts} prescription${scripts === 1 ? "" : "s"}` : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <ul className="divide-y divide-ink-100">
        {items.map((i) => (
          <li key={i.id} className="px-4 py-3">
            <Row item={i} />
          </li>
        ))}
      </ul>
      <div className="p-3">
        {/* One button for the whole counter: a driver hands the lot over in
            one go, and ticking parcels off one by one at the till is how
            something gets missed. */}
        <Button className="w-full" onClick={send} disabled={pending || done}>
          {done ? <Check /> : null}
          {done ? "Handed back" : pending ? "Sending…" : `Hand back to ${items[0]?.pharmacyName}`}
        </Button>
      </div>
    </section>
  );
}

function Row({ item, showPharmacy }: { item: CollectionView; showPharmacy?: boolean }) {
  const Icon = item.kind === "cash" ? Banknote : FileText;
  return (
    <div className="flex items-start gap-2">
      <Icon className={cn("mt-0.5 size-4 shrink-0", item.kind === "cash" ? "text-green-700" : "text-ink-400")} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink-950">
          <span>{item.kind === "cash" ? formatCurrency(item.amount ?? 0) : "Prescription"}</span>
          <StateTag item={item} />
        </p>
        <p className="mt-0.5 truncate text-xs text-ink-500">
          {item.patientName}
          {showPharmacy ? ` · ${item.pharmacyName}` : ""} · {timeAgo(item.collectedAt)}
        </p>
      </div>
      <Link
        href={`/orders/${item.orderId}`}
        aria-label="Open the delivery"
        className="shrink-0 rounded-lg p-1 text-ink-400 no-underline hover:bg-ink-50"
      >
        <ChevronRight className="size-4" />
      </Link>
    </div>
  );
}

function StateTag({ item }: { item: CollectionView }) {
  if (item.state === "waiting") {
    return (
      <Badge tone="warning">
        <Clock className="size-3" /> {item.daysLeft} {item.daysLeft === 1 ? "day" : "days"} left
      </Badge>
    );
  }
  if (item.state === "accepted") return <Badge tone="success">With the pharmacy</Badge>;
  if (item.state === "disputed") {
    return (
      <Badge tone="danger">
        <TriangleAlert className="size-3" /> Queried
      </Badge>
    );
  }
  if (item.state === "resolved") return <Badge tone="neutral">Settled</Badge>;
  if (item.state === "not_collected") return <Badge tone="neutral">Not collected</Badge>;
  return null;
}
