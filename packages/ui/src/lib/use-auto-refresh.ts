"use client";

import * as React from "react";

/** What the service worker posts to open windows when a push lands. */
export const REFRESH_MESSAGE = "getmed:refresh";

/**
 * Keeps a server-rendered page current without anybody pressing anything.
 *
 * Three different things can mean "this screen is out of date", and they
 * fail in different ways, so all three are here:
 *
 * - Coming back to the app. The commonest by far, and the one a websocket
 *   cannot help with: on a phone the socket is dead long before the person
 *   returns. A visibility change is the only reliable signal that somebody
 *   is looking again.
 * - A push arriving. The service worker forwards it, which covers the case
 *   live queries structurally cannot — a delivery taken AWAY from a driver
 *   stops matching their row filter, so no row event is ever sent for the
 *   one change they most need to see.
 * - Time passing, where polling is wanted.
 *
 * Refreshes are rate-limited together. Flicking between two tabs would
 * otherwise re-render the page on every flick, and a push that arrives the
 * moment somebody opens the app would do it twice.
 */
export function useAutoRefresh({
  onRefresh,
  pollMs,
  minGapMs = 8_000,
  enabled = true,
}: {
  onRefresh: () => void;
  /** Refetch this often while the page is visible. Omit for no polling. */
  pollMs?: number;
  /** Floor between refreshes, whatever asked for one. */
  minGapMs?: number;
  enabled?: boolean;
}) {
  // Held in a ref so changing the callback does not tear down the listeners,
  // and so the rate limiter is not reset by a re-render.
  const latest = React.useRef(onRefresh);
  latest.current = onRefresh;
  const lastAt = React.useRef(0);

  React.useEffect(() => {
    if (!enabled) return;

    const run = (force = false) => {
      const now = Date.now();
      if (!force && now - lastAt.current < minGapMs) return;
      lastAt.current = now;
      latest.current();
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === REFRESH_MESSAGE) run();
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);

    // Never while hidden: a backgrounded phone does not need the round
    // re-rendered forty times before anybody looks at it.
    const timer = pollMs
      ? setInterval(() => {
          if (document.visibilityState === "visible") run();
        }, pollMs)
      : null;

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      if (timer) clearInterval(timer);
    };
  }, [enabled, pollMs, minGapMs]);
}
