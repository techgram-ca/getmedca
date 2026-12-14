"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { RotateCw } from "lucide-react";
import { cn } from "@getmed/ui";

/**
 * Fetches the board again, and says how old what you are looking at is.
 *
 * The age matters more than the button. Dispatch is read between phone
 * calls, and a screen that looks current while a driver has already
 * collected half of it is the thing that sends somebody to the wrong
 * pharmacy. Past five minutes it stops being quiet about it.
 *
 * `loadedAt` comes from the server and changes on every render, so finishing
 * an assignment resets the clock too — not only pressing this.
 */
export function RefreshButton({ loadedAt }: { loadedAt: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [now, setNow] = useState(() => Date.now());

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
      onClick={() => start(() => router.refresh())}
      className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-2 text-white transition-soft hover:bg-white/10 disabled:opacity-60"
      disabled={pending}
    >
      <RotateCw className={cn("size-5", pending && "animate-spin")} />
      <span className={cn("text-[11px] tabular-nums", stale ? "font-semibold text-accent-300" : "text-white/70")}>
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
