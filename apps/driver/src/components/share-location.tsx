"use client";

import { useState, useSyncExternalStore } from "react";
import { LocateFixed } from "lucide-react";
import { toast } from "@getmed/ui";
import { reportLocation } from "@/lib/actions/location";
import {
  readLocationAllowed,
  rememberLocationAllowed,
  wasRefused,
  watchLocationAllowed,
} from "@/lib/location-allowed";

/**
 * Lets a driver turn location on from anywhere in the app.
 *
 * Every other place that asks for it is attached to a job in hand: the map
 * draws a dot, the planner sorts from where they are standing. A driver
 * with nothing assigned has neither, and so had no way to say yes at all —
 * which is exactly the driver this matters most for, because where they
 * are is what decides the work they get given next.
 *
 * Worded for what the driver gets: with location on, the map and the route
 * both work from where they actually are. Granting it here is also what
 * puts them on dispatch's map, which the wording no longer mentions — a
 * deliberate choice, made by the people who run the service and who tell
 * their drivers how it works.
 *
 * It asks only when pressed, which is the whole point of its being here
 * rather than on a page load. Once permission is given the beacon takes
 * over and this says so instead.
 */
export function ShareLocation() {
  // Read through the store: the server has no idea what this phone has
  // agreed to, and this also follows the beacon, so granting on the map
  // changes the line here without a reload.
  const known = useSyncExternalStore(watchLocationAllowed, readLocationAllowed, () => "") === "1";
  const [asking, setAsking] = useState(false);

  if (known) {
    return (
      <p className="flex items-center gap-3 px-3 py-3 text-sm font-medium text-green-700">
        <LocateFixed className="size-5 shrink-0" /> Location is on
      </p>
    );
  }

  const ask = () => {
    if (!navigator.geolocation) {
      toast.error("This phone cannot share a location");
      return;
    }
    setAsking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setAsking(false);
        rememberLocationAllowed();
        void reportLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        });
        toast.success("Location is on");
      },
      (err) => {
        setAsking(false);
        toast.error(
          wasRefused(err)
            ? "Location is turned off for this app. Turn it back on in your phone's settings."
            : "Could not get a location just now",
        );
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 120_000 },
    );
  };

  return (
    <button
      type="button"
      onClick={ask}
      disabled={asking}
      className="flex w-full cursor-pointer items-start gap-3 rounded-lg px-3 py-3 text-left text-sm font-medium text-ink-700 hover:bg-ink-50 disabled:opacity-60"
    >
      <LocateFixed className="mt-0.5 size-5 shrink-0 text-ink-400" />
      <span>
        {asking ? "Asking…" : "Turn on location"}
        <span className="mt-0.5 block text-xs font-normal text-ink-500">
          Your map and route work from where you are
        </span>
      </span>
    </button>
  );
}
