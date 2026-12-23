"use client";

import { useEffect } from "react";
import { reportLocation } from "@/lib/actions/location";

/** Offered to the server about this often; the server keeps one a minute. */
const EVERY_MS = 90_000;

/**
 * Tells dispatch roughly where this driver is, while the app is open.
 *
 * Renders nothing. There is no background anything here — a service worker
 * cannot read a position at all, and both phones stop a backgrounded page
 * from doing it — so this reports while a driver is actually looking at the
 * app and stops when they are not. A driver who is not using it goes stale
 * on the board, which is the honest answer rather than a pin that lies.
 *
 * It never raises the permission prompt itself. The Permissions API says
 * whether location is already allowed without asking for anything, and if
 * it is not, this stays quiet: a dialog thrown at someone the moment they
 * open an app is the fastest way to be refused for good. The route planner
 * and the map's locate button ask in places where the reason is obvious.
 *
 * That permission is checked on every tick rather than once at mount. It
 * used to be read once and, if the answer was no, this never ran again:
 * a driver who allowed location afterwards on the map was still never
 * reported, because the layout holding this is not remounted by moving
 * between tabs. The Permissions API's change event was supposed to cover
 * that and does not fire dependably. Asking again costs nothing and never
 * prompts.
 *
 * The fix asked for is deliberately coarse — wifi and cell towers rather
 * than the GPS chip. It costs a fraction of the battery on a phone that has
 * to last a shift, and lands well inside what "who is nearest this pickup"
 * needs.
 */
export function LocationBeacon() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const send = () => {
      // Nothing to report from a page nobody is looking at, and on iOS the
      // call would not be answered anyway.
      if (!live || document.visibilityState !== "visible") return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!live) return;
          void reportLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          });
        },
        // Refused, or the phone has no fix. Either way there is nothing for
        // a driver to do about it and nothing worth interrupting them with.
        () => {},
        { enableHighAccuracy: false, timeout: 15_000, maximumAge: 120_000 },
      );
    };

    // Already allowed? Asked every time, because the answer changes while
    // this is mounted. Browsers without the Permissions API answer no, so
    // nothing is sent there either rather than risking a prompt.
    const allowed = async () => {
      try {
        const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
        return status?.state === "granted";
      } catch {
        return false;
      }
    };

    const tick = () => {
      if (!live || document.visibilityState !== "visible") return;
      void allowed().then((ok) => {
        if (ok) send();
      });
    };

    tick();
    timer = setInterval(tick, EVERY_MS);
    document.addEventListener("visibilitychange", tick);

    return () => {
      live = false;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  return null;
}
