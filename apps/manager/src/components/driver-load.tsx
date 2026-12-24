"use client";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@getmed/ui/components/accordion";

export type DriverLoad = {
  /** Pharmacies they still have to collect from. One per pharmacy, not per parcel. */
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
export function DriverLoad({ name, load }: { name: string; load: DriverLoad }) {
  const open = load.toCollect + load.inVan + load.onTheRoad;
  const rows: { label: string; value: number; tone?: string }[] = [
    // Parcels and stops are different counts and are labelled as such: five
    // parcels waiting at one pharmacy is one place to drive to.
    { label: "Pending pickups", value: load.toCollect },
    { label: load.pickupStops === 1 ? "Pharmacy to collect from" : "Pharmacies to collect from", value: load.pickupStops },
    { label: "In the van", value: load.inVan },
    { label: "Out for delivery", value: load.onTheRoad, tone: "text-amber-800" },
    { label: "Delivered today", value: load.delivered, tone: "text-green-700" },
    { label: "Failed today", value: load.failed, tone: load.failed > 0 ? "text-red-700" : undefined },
  ];

  return (
    <Accordion type="single" collapsible className="mt-2 border-t border-ink-100">
      <AccordionItem value="load">
        <AccordionTrigger className="py-2 text-xs text-ink-500" aria-label={`What ${name} is carrying`}>
          {open === 0 ? "Nothing outstanding" : `${open} outstanding`}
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
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
