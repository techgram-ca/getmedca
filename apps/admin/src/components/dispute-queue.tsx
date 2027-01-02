"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Banknote, FileText, Phone, TriangleAlert, Truck } from "lucide-react";
import type { CollectionView, DriverFloat } from "@getmed/core/collections";
import { formatCurrency, formatDate } from "@getmed/core/format";
import { Badge, Button, EmptyState, Textarea, cn, toast } from "@getmed/ui";
import { resolveDisputeAction } from "@/lib/actions/collections";

/**
 * The two things this page is for, in the order they matter.
 *
 * A query is somebody saying money is missing, so it is at the top and it
 * does not leave until a person writes down how it ended. The float below
 * it is the same figure dispatch sees — here because the pattern across
 * drivers is only visible in one place.
 */
export function DisputeQueue({ disputes, float }: { disputes: CollectionView[]; float: DriverFloat[] }) {
  const carrying = float.filter((f) => f.cash > 0 || f.scripts > 0);
  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-lg font-semibold text-ink-950">Queries</h2>
        <p className="mt-0.5 text-sm text-ink-500">
          A pharmacy has taken up something a driver recorded — money that never came back, or a collection
          the driver says they could not make. Nothing closes one of these except somebody writing down what
          happened.
        </p>
        <div className="mt-3 space-y-3">
          {disputes.length === 0 ? (
            <EmptyState title="No open queries" description="Nothing a pharmacy has taken up is waiting on you." />
          ) : (
            disputes.map((d) => <Dispute key={d.id} item={d} />)
          )}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink-950">Out with drivers</h2>
        <p className="mt-0.5 text-sm text-ink-500">
          Collected at a door and not yet in a pharmacy&rsquo;s hands. A day is a round trip; longer is worth a call.
        </p>
        <div className="surface mt-3 overflow-hidden">
          {carrying.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-ink-500">No driver is holding anything.</p>
          ) : (
            <ul className="divide-y divide-ink-100">
              {carrying.map((f) => (
                <li key={f.driverId} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 font-medium text-ink-950">
                      <Truck className="size-4 shrink-0 text-ink-400" />
                      {f.driverName ?? "Driver"}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-500">
                      Oldest {f.ageDays === 0 ? "today" : `${f.ageDays} ${f.ageDays === 1 ? "day" : "days"} ago`}
                      {f.disputes > 0 ? ` · ${f.disputes} queried` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn("font-bold tabular-nums", f.ageDays >= 2 ? "text-red-700" : "text-ink-900")}>
                      {formatCurrency(f.cash)}
                    </p>
                    {f.scripts > 0 ? <p className="text-xs text-ink-500">{f.scripts} Rx</p> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function Dispute({ item }: { item: CollectionView }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const Icon = item.kind === "cash" ? Banknote : FileText;

  const close = () =>
    start(async () => {
      const r = await resolveDisputeAction(item.id, note);
      if (!r.ok) toast.error(r.error);
      else toast.success("Closed");
    });

  return (
    <div className="surface border-danger-500/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-950">
            <Icon className="size-4 shrink-0 text-ink-400" />
            {item.kind === "cash" ? formatCurrency(item.amount ?? 0) : "Original prescription"}
            <Badge tone="danger">
              <TriangleAlert className="size-3" /> Queried
            </Badge>
          </p>
          <p className="mt-1 text-sm text-ink-600">
            {item.pharmacyName} queries this collection.
            {item.disputeNote ? <span className="italic"> &ldquo;{item.disputeNote}&rdquo;</span> : null}
          </p>
          <p className="mt-1 text-xs text-ink-500">
            {item.patientName} ·{" "}
            <Link href={`/orders/${item.orderId}`} className="font-mono underline">
              {item.reference}
            </Link>{" "}
            {/* "Never handed back" is the whole story on money that went
                astray and a non-sequitur on a collection the driver says
                they never made. */}
            · {item.collected ? "collected" : "at the door"} {formatDate(item.collectedAt)}
            {item.collected
              ? item.returnSubmittedAt
                ? ` · handed back ${formatDate(item.returnSubmittedAt)}`
                : " · never handed back"
              : " · driver could not collect"}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs font-medium text-ink-600">
            <span className="flex items-center gap-1">
              {/* Nobody collected a thing that was not collected; the
                  driver named is the one who went to the door. */}
              <Truck className="size-3" /> {item.collected ? "collected by" : "at the door:"}{" "}
              {item.driverName ?? "a driver"}
            </span>
            {item.heldBy !== item.driverId ? (
              <span className="text-ink-500">· carried by {item.heldByName ?? "another driver"}</span>
            ) : null}
            {item.driverPhone ? (
              <a href={`tel:${item.driverPhone}`} className="flex items-center gap-1 text-brand-700">
                <Phone className="size-3" /> {item.driverPhone}
              </a>
            ) : null}
          </p>
        </div>
      </div>
      <div className="mt-3">
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="How did this end? The pharmacy and the driver both see this."
        />
        <Button className="mt-2" size="sm" onClick={close} disabled={pending || !note.trim()}>
          {pending ? "Closing…" : "Close this query"}
        </Button>
      </div>
    </div>
  );
}
