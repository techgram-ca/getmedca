"use client";

import { useEffect } from "react";
import { reportLocation } from "@/lib/actions/location";
import {
  forgetLocationAllowed,
  locationWasAllowed,
  rememberLocationAllowed,
  wasRefused,
} from "@/lib/location-allowed";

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
 * It never raises the permission prompt itself. It starts only where
 * permission has already been given — a dialog thrown at someone the
 * moment they open an app is the fastest way to be refused for good. The
 * route planner and the map's locate button ask in places where the reason
 * is obvious.
 *
 * Whether it has been given is not a question the browser answers
 * honestly. On iOS the Permissions API reports "prompt" for a permission
 * the driver has already granted, until something on the page calls the
 * Geolocation API again — which is why dispatch only ever saw a driver
 * move while the map was open, and why a driver with no deliveries, and so
 * no map to open, stopped appearing to move at all. So a grant is recorded
 * when a position actually arrives, and that is believed over the API.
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
      // A position arrived, so permission was given, whatever the browser
      // says when asked.
      rememberLocationAllowed();
      void reportLocation({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
      });
    };

    // Only a refusal stops this. A phone that cannot get a fix in a lift or
    // a basement is not a driver saying no, and treating it as one would
    // leave the app silent for the rest of the shift.
    const refused = (err: GeolocationPositionError) => {
      if (!wasRefused(err)) return;
      forgetLocationAllowed();
      stop();
    };

    const start = () => {
      if (!live || watch !== undefined) return;
      // No timeout: a watch that times out stops being useful, and there is
      // nothing a driver could do about it anyway. It simply keeps trying.
      watch = navigator.geolocation.watchPosition(offer, refused, {
        enableHighAccuracy: false,
        maximumAge: 60_000,
      });
      // The watch reports as soon as it has something, but a phone that has
      // just woken may take a while. An older fix is worth more than
      // nothing while that happens.
      navigator.geolocation.getCurrentPosition(offer, refused, {
        enableHighAccuracy: false,
        maximumAge: 300_000,
      });
    };

    const stop = () => {
      if (watch === undefined) return;
      navigator.geolocation.clearWatch(watch);
      watch = undefined;
    };

    // Already allowed? A grant this app has seen for itself settles it.
    // Otherwise ask the Permissions API, which can say yes but cannot be
    // trusted to say no, and which throws where it does not know the name.
    const allowed = async () => {
      if (locationWasAllowed()) return true;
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
