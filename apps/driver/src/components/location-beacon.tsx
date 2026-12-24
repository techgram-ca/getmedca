"use client";

import { useEffect } from "react";
import { reportLocation } from "@/lib/actions/location";

/** Offered to the server about this often; the server keeps one a minute. */
const EVERY_MS = 90_000;
/** How often the permission is re-read, in case it was granted elsewhere. */
const RECHECK_MS = 30_000;

/**
 * Tells dispatch roughly where this driver is, while the app is open.
 *
 * Renders nothing. There is no background anything here — a service worker
 * cannot read a position at all, and both phones stop a backgrounded page
 * from doing it — so this reports while a driver is actually looking at the
 * app and stops when they are not. A driver who is not using it goes stale
 * on the board, which is the honest answer rather than a pin that lies.
 *
 * It listens rather than asks. It used to poll with a one-shot request
 * every ninety seconds, and on a phone with nothing else using the
 * location hardware that request often returned nothing at all: the only
 * positions dispatch ever saw were the ones that happened while the driver
 * had the map open, because the map holds a watch and that watch keeps a
 * fix available. A driver could work a whole round from the orders screen
 * and never appear to have moved. So this now holds its own watch, which
 * hands over a position as the driver drives instead of hoping one can be
 * conjured on demand.
 *
 * The watch is dropped the moment the app is not on screen, which is both
 * the battery answer and the honest one: a backgrounded page would not be
 * given positions anyway.
 *
 * It never raises the permission prompt itself. The Permissions API says
 * whether location is already allowed without asking for anything, and if
 * it is not, this stays quiet: a dialog thrown at someone the moment they
 * open an app is the fastest way to be refused for good. The route planner
 * and the map's locate button ask in places where the reason is obvious.
 *
 * That permission is re-read rather than checked once at mount. It used to
 * be read once and, if the answer was no, this never ran again: a driver
 * who allowed location afterwards on the map was still never reported,
 * because the layout holding this is not remounted by moving between tabs.
 * The Permissions API's change event was supposed to cover that and does
 * not fire dependably. Asking again costs nothing and never prompts.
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
    let watch: number | undefined;
    let lastSent = 0;

    // Positions arrive as fast as the phone cares to give them; dispatch
    // needs one every minute or two, so most are dropped on the floor here
    // rather than turned into a write.
    const offer = (pos: GeolocationPosition) => {
      if (!live || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastSent < EVERY_MS) return;
      lastSent = now;
      void reportLocation({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
      });
    };

    const start = () => {
      if (!live || watch !== undefined) return;
      // No timeout: a watch that times out stops being useful, and there is
      // nothing a driver could do about it anyway. It simply keeps trying.
      watch = navigator.geolocation.watchPosition(offer, () => {}, {
        enableHighAccuracy: false,
        maximumAge: 60_000,
      });
      // The watch reports as soon as it has something, but a phone that has
      // just woken may take a while. An older fix is worth more than
      // nothing while that happens.
      navigator.geolocation.getCurrentPosition(offer, () => {}, {
        enableHighAccuracy: false,
        maximumAge: 300_000,
      });
    };

    const stop = () => {
      if (watch === undefined) return;
      navigator.geolocation.clearWatch(watch);
      watch = undefined;
    };

    // Already allowed? Asked again and again, because the answer changes
    // while this is mounted. Browsers without the Permissions API answer
    // no, so nothing is watched there either rather than risking a prompt.
    const allowed = async () => {
      try {
        const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
        return status?.state === "granted";
      } catch {
        return false;
      }
    };

    const tick = () => {
      if (!live) return;
      if (document.visibilityState !== "visible") {
        stop();
        return;
      }
      void allowed().then((ok) => {
        if (!live) return;
        if (ok) start();
        else stop();
      });
    };

    tick();
    const timer = setInterval(tick, RECHECK_MS);
    document.addEventListener("visibilitychange", tick);

    return () => {
      live = false;
      stop();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  return null;
}
