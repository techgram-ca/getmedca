"use client";

import { useState, useTransition } from "react";
import { Banknote, Check, Clock, FileText, Phone, TriangleAlert, Truck } from "lucide-react";
import type { CollectionView } from "@getmed/core/collections";
import { formatCurrency, formatDate, timeAgo } from "@getmed/core/format";
import { Badge, Button, EmptyState, Textarea, cn, toast } from "@getmed/ui";
import { disputeAction, markReceivedAction } from "@/lib/actions/collections";

const sum = (items: CollectionView[]) =>
  items.filter((i) => i.kind === "cash").reduce((t, i) => t + (i.amount ?? 0), 0);

/**
 * Four questions in the order a pharmacy asks them.
 *
 * Waiting on you comes first because it is the only one with a clock on
 * it. Still with the driver is next, because it is the one that quietly
 * goes wrong — and a pharmacy who already has the money in their hand can
 * say so from here without waiting for the driver's paperwork to catch up.
 */
export function PharmacyCollections({ items }: { items: CollectionView[] }) {
  const waiting = items.filter((i) => i.state === "waiting");
  const withDriver = items.filter((i) => i.state === "with_driver");
  const missed = items.filter((i) => i.state === "not_collected");
  const queried = items.filter((i) => i.state === "disputed");
  // Settled means settled. A query is still open, and filing it here was
  // the quickest way to make a pharmacy think it had been dealt with.
  const closed = items.filter((i) => i.state === "accepted" || i.state === "resolved");

  if (items.length === 0) {
    return (
      <EmptyState
        title="Nothing has been collected yet"
        description="When you ask a driver to bring back cash or an original prescription, it is tracked here until you have it."
      />
    );
  }

  return (
    <div className="space-y-5">
      <Group
        title="Waiting on you"
        caption="The driver says they handed these over. Confirm or query them — after three days they are taken as confirmed."
        items={waiting}
        tone="warning"
        answerable
      />
      <Group
        title="Still with the driver"
        caption="Collected at the door and not handed back yet. If you already have it, say so and the driver's copy closes too."
        items={withDriver}
        answerable
      />
      <Group
        title="Queried"
        caption="You said these never reached you. GetMed is looking into each one and will write back here."
        items={queried}
        tone="danger"
      />
      <Group
        title="Could not be collected"
        caption="The driver could not get these at the door. The reason is their own words — the patient is yours to chase."
        items={missed}
        tone="danger"
        count
      />
      {/* Grows for ever, so only the recent end of it is on the page. */}
      <Group title="Settled" caption="Everything already accounted for." items={closed.slice(0, 20)} muted />
    </div>
  );
}

function Group({
  title,
  caption,
  items,
  tone,
  answerable,
  muted,
  count,
}: {
  title: string;
  caption: string;
  items: CollectionView[];
  tone?: "warning" | "danger";
  answerable?: boolean;
  muted?: boolean;
  /** Show how many rather than how much: money that never arrived is not
   *  money anybody is holding, and a total beside it reads like a debt. */
  count?: boolean;
}) {
  if (items.length === 0) return null;
  const cash = count ? 0 : sum(items);
  return (
    <section className="surface overflow-hidden">
      <div
        className={cn(
          "border-b px-4 py-3",
          tone === "warning" ? "border-warning-500/30 bg-warning-50/50" : tone === "danger" ? "border-danger-500/30 bg-danger-50/40" : "border-ink-100",
        )}
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={cn("font-semibold", muted ? "text-ink-600" : "text-ink-950")}>{title}</h2>
          <span className="shrink-0 text-sm font-bold tabular-nums text-ink-700">
            {cash > 0 ? formatCurrency(cash) : `${items.length}`}
          </span>
        </div>
        <p className="mt-0.5 text-xs text-ink-500">{caption}</p>
      </div>
      <ul className="divide-y divide-ink-100">
        {items.map((i) => (
          <li key={i.id} className="px-4 py-3">
            <Item item={i} answerable={answerable} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Item({ item, answerable }: { item: CollectionView; answerable?: boolean }) {
  const [pending, start] = useTransition();
  const [querying, setQuerying] = useState(false);
  const [note, setNote] = useState("");
  const Icon = item.kind === "cash" ? Banknote : FileText;

  const confirm = () =>
    start(async () => {
      const r = await markReceivedAction([item.id]);
      if (!r.ok) toast.error(r.error);
      else toast.success("Marked as received");
    });

  const query = () =>
    start(async () => {
      const r = await disputeAction(item.id, note);
      if (!r.ok) toast.error(r.error);
      else {
        setQuerying(false);
        toast.success("Raised with GetMed. They will be in touch.");
      }
    });

  return (
    <div>
      <div className="flex items-start gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", item.kind === "cash" ? "text-green-700" : "text-ink-400")} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-950">
            <span>{item.kind === "cash" ? formatCurrency(item.amount ?? 0) : "Original prescription"}</span>
            <StateTag item={item} />
          </p>
          <p className="mt-0.5 text-xs text-ink-500">
            {item.patientName} · {item.reference} · collected {timeAgo(item.collectedAt)}
          </p>
          {/* Named, with a number: a pharmacy chasing this rings the driver,
              not us. */}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-ink-600">
            <span className="flex items-center gap-1">
              <Truck className="size-3" /> {item.driverName ?? "Driver"}
            </span>
            {/* Two drivers, when one handed it to another. The pharmacy is
                owed both names: one took it at the door, the other is the
                one walking in with it. */}
            {item.heldBy !== item.driverId && item.state !== "accepted" && item.state !== "resolved" ? (
              <span className="text-ink-500">now with {item.heldByName ?? "another driver"}</span>
            ) : null}
            {item.driverPhone ? (
              <a href={`tel:${item.driverPhone}`} className="flex items-center gap-1 text-brand-700">
                <Phone className="size-3" /> {item.driverPhone}
              </a>
            ) : null}
          </p>
          {item.state === "not_collected" && item.note ? (
            <p className="mt-1 text-xs italic text-ink-600">&ldquo;{item.note}&rdquo;</p>
          ) : null}
          {item.state === "disputed" ? (
            <p className="mt-1 text-xs font-medium text-red-700">
              Queried{item.disputeNote ? `: ${item.disputeNote}` : ""} — GetMed is looking into it.
            </p>
          ) : null}
          {item.state === "resolved" ? (
            <p className="mt-1 text-xs text-ink-600">Settled: {item.resolution}</p>
          ) : null}
          {item.state === "accepted" && item.returnSubmittedAt ? (
            <p className="mt-1 text-xs text-ink-500">Handed back {formatDate(item.returnSubmittedAt)}</p>
          ) : null}
        </div>
      </div>

      {answerable ? (
        querying ? (
          <div className="mt-2 pl-6">
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="What is wrong? The driver and GetMed will both see this."
            />
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="danger" onClick={query} disabled={pending}>
                Send to GetMed
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setQuerying(false)} disabled={pending}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex gap-2 pl-6">
            <Button size="sm" onClick={confirm} disabled={pending}>
              <Check /> I have this
            </Button>
            {item.state === "waiting" ? (
              <Button size="sm" variant="outline" onClick={() => setQuerying(true)} disabled={pending}>
                I do not
              </Button>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

function StateTag({ item }: { item: CollectionView }) {
  if (item.state === "waiting") {
    return (
      <Badge tone="warning">
        <Clock className="size-3" /> {item.daysLeft} {item.daysLeft === 1 ? "day" : "days"} to answer
      </Badge>
    );
  }
  if (item.state === "with_driver") return <Badge tone="neutral">With the driver</Badge>;
  if (item.state === "accepted") return <Badge tone="success">You have this</Badge>;
  if (item.state === "disputed") {
    return (
      <Badge tone="danger">
        <TriangleAlert className="size-3" /> Queried
      </Badge>
    );
  }
  if (item.state === "resolved") return <Badge tone="neutral">Settled</Badge>;
  return <Badge tone="danger">Not collected</Badge>;
}
