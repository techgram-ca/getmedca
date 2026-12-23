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
 * asks in a place where the reason is obvious, and from the next app open
 * this picks up what that granted.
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

    const start = () => {
      if (!live) return;
      send();
      timer = setInterval(send, EVERY_MS);
      document.addEventListener("visibilitychange", send);
    };

    // Only where it has already been allowed. Browsers without the
    // Permissions API report nothing, so nothing is started there either
    // rather than risking a prompt.
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((status) => {
        if (status.state === "granted") start();
        // Granted later, in the route planner: pick it up without a reload.
        status.onchange = () => {
          if (status.state === "granted" && !timer) start();
        };
      })
      .catch(() => {});

    return () => {
      live = false;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", send);
    };
  }, []);

  return null;
}
