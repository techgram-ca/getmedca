"use client";

import { useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * The classes every card in a rail wears: equal width, no shrinking, snapping
 * to the left edge.
 *
 * Under full width on purpose, so the next card peeks in and the row reads as
 * a row. `slideItem(count)` drops that for a rail of one: there is no next
 * card to hint at, and the gap left for it is just a strip of empty card.
 */
export const SLIDE_ITEM = "w-[85%] shrink-0 snap-start";

export function slideItem(count: number): string {
  return count > 1 ? SLIDE_ITEM : "w-full shrink-0 snap-start";
}

/**
 * Which colour the active dot is. `brand` is the ordinary row; `active` marks
 * the deliveries a driver is actually out with, which is the one section they
 * glance at while driving and so is the one that must not look like the rest.
 */
export type RailTone = "brand" | "active";

/**
 * A horizontal row of equal cards with dots underneath.
 *
 * Phone cards hold several deliveries, and without the dots a card of four
 * looks like a card of one — nothing on screen says the row moves. The dots
 * also say where in the row you are, which is why the active one is tracked
 * by scroll position rather than by nearest card: the last dot lights up
 * exactly when the last card is fully in view, and the first when the row is
 * back at its start.
 */
export function SlideRail({
  count,
  children,
  className,
  tone = "brand",
  /** Dots stop at this many however long the row is — more is unreadable at 6px. */
  maxDots = 8,
}: {
  /** How many cards the rail holds. The dots are drawn from this. */
  count: number;
  children: ReactNode;
  className?: string;
  tone?: RailTone;
  maxDots?: number;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  const dots = Math.min(count, maxDots);

  const onScroll = () => {
    const el = rail.current;
    if (!el || dots < 2) return;
    const travel = el.scrollWidth - el.clientWidth;
    setSlide(travel > 0 ? Math.round((el.scrollLeft / travel) * (dots - 1)) : 0);
  };

  return (
    <>
      <div
        ref={rail}
        onScroll={onScroll}
        // px-4 to sit under the card header's own gutter, and scroll-px-4 to
        // keep it: mandatory snapping aligns the first card to the SCROLLPORT
        // edge, which scrolls straight past the padding and leaves it flush
        // against the card. scroll-padding moves the snap line in to match.
        className={cn(
          "flex snap-x snap-mandatory items-stretch gap-2.5 overflow-x-auto scroll-px-4 px-4 py-3",
          className,
        )}
      >
        {children}
      </div>
      {count > 1 ? (
        <div className="flex justify-center gap-1.5 pb-3" aria-hidden>
          {Array.from({ length: dots }, (_, i) => (
            <span
              key={i}
              className={cn(
                "h-1.5 rounded-full transition-soft",
                i === slide ? (tone === "active" ? "w-4 bg-warning-500" : "w-4 bg-brand-600") : "w-1.5 bg-ink-300",
              )}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
