"use client";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@getmed/ui/components/accordion";
import { Banknote } from "lucide-react";
import { cn } from "@getmed/ui";
import { formatCurrency } from "@getmed/core/format";
import type { DriverFloat } from "@getmed/core/collections";

export type DriverLoad = {
  /** Pickups still to make: one per pharmacy, however many parcels wait there. */
  pickupStops: number;
  /** Parcels still waiting at a pharmacy for them. */
  toCollect: number;
  /** Collected, not yet set off with. */
  inVan: number;
  /** Out with a patient expecting them. */
  onTheRoad: number;
  /** Finished today, either way. */
  delivered: number;
  failed: number;
};

/**
 * What one driver's day actually consists of.
 *
 * The list could only say how many deliveries were open, which answers
 * "are they busy" and nothing else. A dispatcher deciding who takes the
 * next job needs to know whether those parcels are still sitting on
 * counters across town or are already in the van two streets from the
 * patient — the same number means opposite things.
 *
 * Folded away because the list is read at a glance far more often than any
 * one driver is studied.
 */
export function DriverLoad({
  name,
  load,
  float,
  record,
}: {
  name: string;
  load: DriverLoad;
  /** What they are still carrying back to a counter, if anything. */
  float?: DriverFloat | null;
  /** What they have delivered, beyond today. Null for a driver with none. */
  record?: { delivered_all_time: number; delivered_this_month: number } | null;
}) {
  const open = load.toCollect + load.inVan + load.onTheRoad;
  const carrying = !!float && (float.cash > 0 || float.scripts > 0);
  // A day is a round trip; two is somebody forgetting. Dispatch sees it
  // turn red before the pharmacy thinks to ask.
  const stale = carrying && float!.ageDays >= 2;
  const rows: { label: string; value: number; tone?: string }[] = [
    // Parcels and stops are different counts and are labelled as such: five
    // parcels waiting at one pharmacy is one place to drive to.
    { label: "Deliveries to pick", value: load.toCollect },
    { label: "Pickups pending", value: load.pickupStops },
    { label: "In the van", value: load.inVan },
    { label: "Out for delivery", value: load.onTheRoad, tone: "text-amber-800" },
    { label: "Delivered today", value: load.delivered, tone: "text-green-700" },
    { label: "Failed today", value: load.failed, tone: load.failed > 0 ? "text-red-700" : undefined },
  ];
  const owed: { label: string; value: string; tone?: string }[] = carrying
    ? [
        { label: "Cash to return", value: formatCurrency(float!.cash), tone: stale ? "text-red-700" : "text-amber-800" },
        { label: "Prescriptions", value: `${float!.scripts}`, tone: stale ? "text-red-700" : "text-amber-800" },
        {
          label: "Oldest",
          value: float!.ageDays === 0 ? "Today" : `${float!.ageDays} ${float!.ageDays === 1 ? "day" : "days"}`,
          tone: stale ? "text-red-700" : undefined,
        },
        ...(float!.disputes > 0 ? [{ label: "Queried", value: `${float!.disputes}`, tone: "text-red-700" }] : []),
      ]
    : [];

  return (
    <Accordion type="single" collapsible className="mt-2 border-t border-ink-100">
      <AccordionItem value="load">
        <AccordionTrigger className="py-2 text-xs text-ink-500" aria-label={`What ${name} is carrying`}>
          <span className="flex items-center gap-2">
            <span>{open === 0 ? "Nothing outstanding" : `${open} outstanding`}</span>
            {/* On the closed row, not inside it: a float only matters if
                somebody sees it without going looking. */}
            {carrying ? (
              <span
                className={cn(
                  "flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold",
                  stale ? "bg-danger-100 text-red-800" : "bg-warning-100 text-amber-900",
                )}
              >
                <Banknote className="size-3" />
                {[float!.cash > 0 ? formatCurrency(float!.cash) : null, float!.scripts > 0 ? `${float!.scripts} Rx` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ) : null}
          </span>
        </AccordionTrigger>
        <AccordionContent className="pb-2">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {rows.map((r) => (
              <div key={r.label} className="flex items-baseline justify-between gap-2">
                <dt className="truncate text-xs text-ink-500">{r.label}</dt>
                <dd className={`shrink-0 text-sm font-bold ${r.tone ?? "text-ink-900"}`}>{r.value}</dd>
              </div>
            ))}
          </dl>
          {/* Kept apart from the live load above: those six are what is in
              the car right now, these two are what the driver has done.
              Read together they answer different questions. */}
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-ink-100 pt-2">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-xs text-ink-500">Delivered this month</dt>
              <dd className="shrink-0 text-sm font-bold text-ink-900">{record?.delivered_this_month ?? 0}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-xs text-ink-500">Delivered all time</dt>
              <dd className="shrink-0 text-sm font-bold text-ink-900">{record?.delivered_all_time ?? 0}</dd>
            </div>
          </dl>
          {owed.length > 0 ? (
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-ink-100 pt-2">
              {owed.map((r) => (
                <div key={r.label} className="flex items-baseline justify-between gap-2">
                  <dt className="truncate text-xs text-ink-500">{r.label}</dt>
                  <dd className={`shrink-0 text-sm font-bold ${r.tone ?? "text-ink-900"}`}>{r.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
