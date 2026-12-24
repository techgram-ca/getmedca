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
 * Lets a driver turn themselves on for dispatch, from anywhere in the app.
 *
 * Every other place that asks for location is attached to work: the map
 * draws a dot, the planner sorts a round. A driver with nothing assigned
 * has neither, and so had no way to grant permission at all — which is
 * exactly the driver dispatch most wants to see, because where they are
 * decides what they get given next.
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
        <LocateFixed className="size-5 shrink-0" /> Dispatch can see where you are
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
        toast.success("Dispatch can see where you are");
      },
      (err) => {
        setAsking(false);
        toast.error(wasRefused(err) ? "Location is off for this app" : "Could not get a location just now");
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 120_000 },
    );
  };

  return (
    <button
      type="button"
      onClick={ask}
      disabled={asking}
      className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-medium text-ink-700 hover:bg-ink-50 disabled:opacity-60"
    >
      <LocateFixed className="size-5 text-ink-400" />
      {asking ? "Asking…" : "Share my location with dispatch"}
    </button>
  );
}
