import { cn } from "../lib/cn";

/**
 * Whether a counter is worth driving to right now.
 *
 * Open and closed are not the only two answers a driver or a dispatcher
 * needs. A pharmacy that shuts in twenty minutes is open, and is also the
 * one to go to first — so the last hour is its own colour, and the label
 * says how long is left rather than leaving it to be worked out.
 *
 * The state is worked out by the caller, where the pharmacy's week is
 * known: this package stays presentational and does not reach into the
 * business rules.
 */
export function CounterHours({
  status,
  className,
}: {
  /** Null for a counter with no hours on file: a guess sends somebody across town. */
  status: { state: "open" | "closing" | "closed"; label: string } | null;
  className?: string;
}) {
  if (!status) return null;
  const { state, label } = status;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none",
        state === "open" && "bg-success-50 text-green-800",
        state === "closing" && "bg-warning-50 text-amber-800",
        state === "closed" && "bg-ink-100 text-ink-600",
        className,
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          state === "open" && "bg-green-600",
          state === "closing" && "bg-amber-500",
          state === "closed" && "bg-ink-400",
        )}
      />
      {label}
    </span>
  );
}

/** Nothing to say when a pharmacy has never filled its hours in. */
export function counterStatus<T>(hours: unknown, read: (hours: unknown) => T): T | null {
  if (!hours || typeof hours !== "object" || Object.keys(hours).length === 0) return null;
  return read(hours);
}
