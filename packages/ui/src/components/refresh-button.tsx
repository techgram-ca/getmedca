"use client";

import { useEffect, useState, useTransition } from "react";
import { RotateCw } from "lucide-react";
import { cn } from "../lib/cn";

/**
 * Fetches the page again, and says how old what you are looking at is.
 *
 * The age matters more than the button. Both of the screens this sits on are
 * read standing up, between other things — a dispatcher between phone calls,
 * a driver between doors — and one that looks current while the work has
 * moved on is what sends somebody to the wrong address. Past five minutes it
 * stops being quiet about it.
 *
 * `loadedAt` comes from the server and changes on every render, so finishing
 * an action resets the clock too, not only pressing this.
 *
 * The refetch itself arrives as a prop. This package knows nothing about any
 * router, and one component is not the place to teach it.
 */
export function RefreshButton({
  loadedAt,
  onRefresh,
  tone = "light",
  className,
}: {
  /** When the server last built this page. See above. */
  loadedAt: number;
  /** Refetches the page. Run inside a transition, so the spinner is honest. */
  onRefresh: () => void;
  /** "light" sits on a brand-coloured header, "dark" on a white one. */
  tone?: "light" | "dark";
  className?: string;
}) {
  const [pending, start] = useTransition();
  // Seeded from the prop, not the clock. Reading the clock here makes the
  // first render differ between the server and the browser whenever more
  // than a few seconds pass between them: the server writes "just now", the
  // browser hydrates with "2m ago", and React throws the tree away and
  // renders it again. The interval corrects it within fifteen seconds.
  const [now, setNow] = useState(loadedAt);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);

  // Clamped because the two clocks are not the same clock: a browser a few
  // seconds behind the server would otherwise read "in 3 seconds".
  const seconds = Math.max(0, Math.round((now - loadedAt) / 1000));
  const stale = seconds >= 300;

  return (
    <button
      type="button"
      aria-label="Fetch the latest"
      onClick={() => start(() => onRefresh())}
      className={cn(
        "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-2 transition-soft disabled:opacity-60",
        tone === "light" ? "text-white hover:bg-white/10" : "text-ink-700 hover:bg-ink-100",
        className,
      )}
      disabled={pending}
    >
      <RotateCw className={cn("size-5", pending && "animate-spin")} />
      <span
        className={cn(
          "text-[11px] tabular-nums",
          stale
            ? cn("font-semibold", tone === "light" ? "text-accent-300" : "text-amber-700")
            : tone === "light" ? "text-white/70" : "text-ink-500",
        )}
      >
        {pending ? "…" : age(seconds)}
      </span>
    </button>
  );
}

function age(seconds: number): string {
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}
