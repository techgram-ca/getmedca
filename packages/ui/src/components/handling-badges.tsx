import { Banknote, FileText, Pill, Snowflake } from "lucide-react";
import { cn } from "../lib/cn";

export type Handling = {
  requiresRefrigeration: boolean;
  hasNarcotics: boolean;
  /** Null when nothing is collected at the door. */
  cashToCollect: string | null;
  /** The driver has to bring the paper prescription back. */
  collectPrescription?: boolean;
};

export type HandlingItem = {
  key: "cold" | "controlled" | "cash" | "prescription";
  label: string;
  /** For the map popups, which are built as HTML strings rather than nodes. */
  color: string;
};

/**
 * One wording for these, everywhere.
 *
 * There used to be three sets — the shared badges said "Keep refrigerated",
 * the driver's own cards said "Cold chain", the dispatch board said something
 * else again — which is how a driver ends up unsure whether two screens are
 * telling them about the same parcel. The words are short because the places
 * they have to fit are small: a swipeable card on a phone, a map popup.
 */
export function handlingItems(handling: Handling): HandlingItem[] {
  const items: HandlingItem[] = [];
  if (handling.requiresRefrigeration) items.push({ key: "cold", label: "Cold storage", color: "#1e3a8a" });
  if (handling.hasNarcotics) items.push({ key: "controlled", label: "Controlled", color: "#92400e" });
  if (handling.cashToCollect) items.push({ key: "cash", label: `Collect ${handling.cashToCollect}`, color: "#166534" });
  if (handling.collectPrescription) items.push({ key: "prescription", label: "Collect prescription", color: "#115e59" });
  return items;
}

const ICONS = { cold: Snowflake, controlled: Pill, cash: Banknote, prescription: FileText } as const;

const TONES = {
  cold: "bg-info-100 text-blue-900",
  controlled: "bg-warning-100 text-amber-900",
  cash: "bg-success-100 text-green-900",
  prescription: "bg-brand-100 text-brand-800",
} as const;

/**
 * How a delivery has to be handled, for whoever is about to carry it.
 *
 * Loud on purpose. A driver who misses "keep this cold" ruins the medication,
 * and one who misses "collect $40" finishes the round without the money. These
 * sit above the address rather than among the notes for that reason.
 *
 * Cold and controlled are coloured apart from each other and from the money,
 * because on a phone held at arm's length the colour is read before the word.
 *
 * Renders nothing when there is nothing to say, so an ordinary delivery is not
 * given a row of reassuring empty badges to read past.
 */
export function HandlingBadges({
  handling,
  className,
  compact,
}: {
  handling: Handling;
  className?: string;
  /** For cards and list rows, where a full-size badge would crowd the address. */
  compact?: boolean;
}) {
  const items = handlingItems(handling);
  if (items.length === 0) return null;

  return (
    <div className={cn("flex flex-wrap", compact ? "gap-1.5" : "gap-2", className)}>
      {items.map((item) => {
        const Icon = ICONS[item.key];
        return (
          <span
            key={item.key}
            className={cn(
              "inline-flex items-center rounded-full font-semibold",
              compact ? "gap-1 px-2 py-0.5 text-[11px]" : "gap-1.5 px-3 py-1 text-xs",
              TONES[item.key],
            )}
          >
            <Icon className={compact ? "size-3" : "size-3.5"} /> {item.label}
          </span>
        );
      })}
    </div>
  );
}
