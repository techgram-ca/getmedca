"use client";

import * as React from "react";
import { RotateCw } from "lucide-react";

const THRESHOLD = 70;
const MAX = 110;

/**
 * Pull down from the top to fetch again.
 *
 * The gesture everyone already knows, which is the point: a driver whose
 * round looks wrong reaches for it before they look for a button, and until
 * now the page simply did not move. The refresh button in the header stays —
 * this is the second way in, not a replacement.
 *
 * Only engages at the very top of the page and only on a downward drag, so
 * an ordinary scroll never triggers it. The pull is damped: a hundred pixels
 * of finger is forty of movement, which is what stops a flick from firing a
 * refresh nobody asked for.
 */
export function PullToRefresh({
  onRefresh,
  refreshing = false,
  children,
}: {
  /** Fetches the page again. */
  onRefresh: () => void | Promise<void>;
  /**
   * Whether that fetch is still running. Passed in because the thing that
   * knows is the caller's transition: `router.refresh()` returns the moment
   * it is asked, not the moment the server answers, so a spinner that stops
   * when it returns stops immediately and says nothing.
   */
  refreshing?: boolean;
  children: React.ReactNode;
}) {
  const [pull, setPull] = React.useState(0);
  const [running, setRunning] = React.useState(false);
  // Whether the refresh in flight is the one this gesture asked for.
  //
  // `refreshing` goes true for any refresh, the header button's included,
  // and showing the indicator for that one dragged the page down and put a
  // spinner on screen for somebody who had just pressed a button six
  // inches above it. The indicator belongs to the gesture, not to the
  // fetch — so pressing the button now changes nothing here.
  const [pulled, setPulled] = React.useState(false);
  // A fetch is in flight, whoever started it: enough to refuse a second.
  const fetching = running || refreshing;
  const busy = pulled && fetching;
  const startY = React.useRef<number | null>(null);
  // Read inside the listener, which is registered once and must not close
  // over a stale value.
  const busyRef = React.useRef(false);
  busyRef.current = fetching;

  React.useEffect(() => {
    const onStart = (e: TouchEvent) => {
      // Not at the top, mid-pinch, or already refreshing: not our gesture.
      if (busyRef.current || window.scrollY > 0 || e.touches.length !== 1) {
        startY.current = null;
        return;
      }
      startY.current = e.touches[0]!.clientY;
    };

    const onMove = (e: TouchEvent) => {
      if (startY.current == null) return;
      const delta = e.touches[0]!.clientY - startY.current;
      if (delta <= 0) {
        // They are scrolling the page, not pulling it. Let go entirely so
        // the scroll is never fought for.
        startY.current = null;
        setPull(0);
        return;
      }
      // Damped, and capped. Without this a fast flick clears the threshold
      // before anyone has decided to refresh.
      setPull(Math.min(MAX, delta * 0.4));
      // Only once the gesture is unambiguously ours, so a page that does
      // scroll still scrolls.
      if (delta > 8 && e.cancelable) e.preventDefault();
    };

    const onEnd = () => {
      if (startY.current == null) return;
      startY.current = null;
      setPull((current) => {
        if (current < THRESHOLD) return 0;
        setRunning(true);
        setPulled(true);
        void (async () => {
          try {
            await onRefresh();
          } finally {
            setRunning(false);
          }
        })();
        return THRESHOLD;
      });
    };

    // touchmove cannot be passive: it has to be able to stop the page
    // rubber-banding out from under the gesture.
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [onRefresh]);

  React.useEffect(() => {
    if (!busy) setPull(0);
  }, [busy]);

  // Hands the indicator back once the fetch it was raised for is done. Held
  // until `refreshing` falls as well as `running`, because `router.refresh()`
  // returns the moment it is asked, not the moment the server answers.
  React.useEffect(() => {
    if (pulled && !fetching) setPulled(false);
  }, [pulled, fetching]);

  const showing = pull > 0 || busy;

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-40 flex justify-center"
        style={{
          transform: `translateY(${showing ? Math.max(pull, busy ? THRESHOLD : 0) - 34 : -40}px)`,
          opacity: showing ? 1 : 0,
          transition: startY.current == null ? "transform 200ms, opacity 200ms" : undefined,
        }}
      >
        <span className="mt-2 grid size-9 place-items-center rounded-full bg-white shadow-card">
          <RotateCw
            className={`size-4 text-brand-600 ${busy ? "animate-spin" : ""}`}
            style={busy ? undefined : { transform: `rotate(${pull * 3}deg)` }}
          />
        </span>
      </div>
      <div
        style={{
          transform: `translateY(${showing ? Math.max(pull, busy ? THRESHOLD : 0) * 0.5 : 0}px)`,
          transition: startY.current == null ? "transform 200ms" : undefined,
        }}
      >
        {children}
      </div>
    </>
  );
}
