"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { Alert, handlingItems, type Handling } from "@getmed/ui";
import "mapbox-gl/dist/mapbox-gl.css";
import { rememberLocationAllowed } from "@/lib/location-allowed";

export type DriverMapPoint = {
  id: string;
  kind: "pickup" | "delivery" | "endpoint";
  lat: number;
  lng: number;
  title: string;
  address: string;
  /** Position in the sorted order, when there is one. */
  seq: number | null;
  /** Crossed off: on the map for orientation, not in the numbering. */
  excluded: boolean;
  /** The number written on the bag. Deliveries only. */
  bagNumber: number | null;
  /** How many parcels are waiting. Pickups only. */
  parcelCount: number;
  /** The day it was meant for. Earlier than today means it has run over. */
  dispatchDay: string | null;
  inCar: boolean;
  done: boolean;
  /** Deliveries only: the counter it came from, so a driver can pair the two. */
  pharmacyName: string | null;
  /** Deliveries only: the order to open, and how far along it is. */
  orderId: string | null;
  status: string | null;
  handling: Handling | null;
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const FILL: Record<DriverMapPoint["kind"], string> = {
  pickup: "bg-accent-500 text-ink-950",
  delivery: "bg-brand-600 text-white",
  endpoint: "bg-white text-ink-800",
};

/** Overdue, in the same purple the dispatcher's map uses for the same thing. */
const OLDER_FILL = "bg-purple-600 text-white";
const isOlder = (p: DriverMapPoint, today: string) =>
  p.kind === "delivery" && !p.done && p.dispatchDay != null && p.dispatchDay < today;

/**
 * The driver's own day, on one map.
 *
 * Pickups and drops are told apart twice over — colour and shape — because
 * one of them is read at arm's length in a moving van, and colour alone
 * fails both that and a red-green driver. A pickup is a square counter; a
 * drop is a round door.
 *
 * Markers carry the route position once the stops have been sorted, so the
 * map and the route list are the same list. The popup carries the bag
 * number, which is what the driver is actually hunting for in the back.
 *
 * Popups are built as escaped HTML because Mapbox takes HTML rather than
 * nodes, and a delivery address is whatever a patient typed into a form.
 */
export function DriverMap({
  points, path, token, missing, today,
}: {
  points: DriverMapPoint[];
  /** The driven line as [lng, lat] pairs, from the Directions measurement. */
  path: [number, number][] | null;
  token?: string;
  missing: number;
  /** Today, from the server where the time zone is known. */
  today: string;
}) {
  const holder = useRef<HTMLDivElement>(null);
  // Read inside the map effect, which must not be rebuilt by the day
  // changing underneath it.
  const todayNow = useRef(today);
  useEffect(() => {
    todayNow.current = today;
  }, [today]);
  const router = useRouter();
  // Held in a ref so the map is not rebuilt when the router identity
  // changes: tearing it down loses wherever the driver had panned to.
  const go = useRef(router.push);
  useEffect(() => {
    go.current = router.push;
  }, [router]);

  useEffect(() => {
    if (!token || !holder.current || points.length === 0) return;
    let map: { remove: () => void } | null = null;
    let cancelled = false;
    let watch: number | undefined;
    let cleanupVisibility: (() => void) | undefined;

    void (async () => {
      const mapboxgl = (await import("mapbox-gl")).default;
      if (cancelled || !holder.current) return;
      mapboxgl.accessToken = token;

      const bounds = new mapboxgl.LngLatBounds();
      for (const p of points) bounds.extend([p.lng, p.lat]);
      // The drive can swing well outside the pins — a highway loop around a
      // ravine, a one-way system — and a map fitted to the pins alone cuts
      // the line off at the edge.
      for (const c of path ?? []) bounds.extend(c);

      const m = new mapboxgl.Map({
        container: holder.current,
        style: "mapbox://styles/mapbox/streets-v12",
        bounds,
        fitBoundsOptions: { padding: 48, maxZoom: 14 },
      });
      map = m;
      m.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
      // The button centres the map; it does not own the dot. Mapbox only
      // draws its own after a tap and loses it whenever this map is rebuilt,
      // which is every time the driver comes back to this tab — so the dot
      // is ours and the button is just a button.
      const locate = new mapboxgl.GeolocateControl({
        trackUserLocation: true,
        showUserLocation: false,
        showUserHeading: false,
      });
      m.addControl(locate, "top-right");

      // Where the driver is, from the moment the map opens and for as long
      // as it is open. High accuracy here where the beacon uses low: this is
      // a map being read at a junction, and the screen is already on.
      const dot = document.createElement("div");
      dot.className = "size-4 rounded-full border-2 border-white bg-[#1d4ed8] shadow-[0_0_0_6px_rgba(29,78,216,0.18)]";
      dot.setAttribute("aria-label", "You are here");
      const me = new mapboxgl.Marker({ element: dot });
      let placed = false;

      const draw = (pos: GeolocationPosition) => {
        if (cancelled) return;
        // A position arrived, so permission was given. Recorded because the
        // browser will not report it honestly later, and the beacon that
        // keeps dispatch up to date has no other way to know.
        rememberLocationAllowed();
        me.setLngLat([pos.coords.longitude, pos.coords.latitude]);
        // Added only once there is somewhere to put it, so no dot ever sits
        // at nowhere in the Atlantic while the phone gets a fix.
        if (!placed) {
          me.addTo(m);
          placed = true;
        }
      };

      const follow = () => {
        // Draw something at once from whatever fix the phone already has,
        // even a few minutes old. A first high-accuracy fix can take tens of
        // seconds from cold, and the dot used to appear only on the second
        // visit, when the earlier one was still cached — a map that shows
        // where the driver was five minutes ago beats one showing nothing.
        navigator.geolocation?.getCurrentPosition(draw, () => {}, {
          enableHighAccuracy: false,
          maximumAge: 300_000,
        });
        // Then the real thing, which replaces it as soon as it lands. No
        // timeout: a slow first fix should still arrive rather than error
        // out and leave the driver with no dot at all.
        watch = navigator.geolocation?.watchPosition(draw, () => {}, {
          enableHighAccuracy: true,
          maximumAge: 10_000,
        });
      };

      // Pressing the button is the other way in, and the one that works
      // when location has not been allowed yet: Mapbox asks, and hands the
      // position straight here. This used to wait on the Permissions API's
      // change event, which does not fire dependably — so the driver
      // pressed the button, saw nothing, and the dot turned up only after
      // leaving the tab and coming back, which remounted all of this.
      locate.on("geolocate", (pos: GeolocationPosition) => {
        if (cancelled) return;
        draw(pos);
        if (watch === undefined) follow();
      });

      // Never asks by itself. Re-checked whenever the driver comes back to
      // the page, so permission granted anywhere else is picked up without
      // a reload.
      const maybeFollow = () => {
        if (cancelled || watch !== undefined) return;
        void navigator.permissions
          ?.query({ name: "geolocation" as PermissionName })
          .then((status) => {
            if (!cancelled && status.state === "granted" && watch === undefined) follow();
          })
          .catch(() => {});
      };
      maybeFollow();
      document.addEventListener("visibilitychange", maybeFollow);
      cleanupVisibility = () => document.removeEventListener("visibilitychange", maybeFollow);

      // The roads, as Directions returned them when the stops were sorted.
      // It used to be a straight line from pin to pin, which in a city
      // understates the driving badly and, worse, reads as a route — a
      // driver following it across a ravine with no bridge is the obvious
      // failure. No geometry, no line.
      if (path && path.length >= 2) {
        m.on("load", () => {
          m.addSource("route", {
            type: "geojson",
            data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: path } },
          });
          m.addLayer({
            id: "route-casing",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 },
          });
          m.addLayer({
            id: "route",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#0f7a73", "line-width": 4, "line-opacity": 0.9 },
          });
        });
      }

      for (const p of points) {
        const el = document.createElement("div");
        // A stop the driver left out of the round is still somewhere they
        // may go today, so it stays on the map — hollowed out and unnumbered,
        // because the numbers are the order of the round and it is not in it.
        el.className = [
          "grid size-7 place-items-center border-2 text-[11px] font-bold shadow-card",
          p.kind === "pickup" ? "rounded-md" : "rounded-full",
          p.excluded
            ? "border-dashed border-ink-400 bg-white text-ink-500"
            : p.done
              ? "border-white bg-ink-400 text-white"
              : `border-white ${isOlder(p, todayNow.current) ? OLDER_FILL : FILL[p.kind]}`,
        ].join(" ");
        el.textContent = p.excluded
          ? "·"
          : p.seq != null
            ? String(p.seq)
            : p.kind === "pickup"
              ? "P"
              : p.kind === "delivery"
                ? "D"
                : "•";
        el.setAttribute("aria-label", `${p.kind}: ${p.title}`);

        const lines = [
          `<p style="font-weight:600;margin:0 0 2px">${esc(p.title)}</p>`,
          `<p style="margin:0;color:#52525b">${esc(p.address)}</p>`,
          // Which counter it came from. A driver holding a bag wants to
          // know whose it is without opening the order.
          p.kind === "delivery" && p.pharmacyName
            ? `<p style="margin:4px 0 0;color:#52525b">From ${esc(p.pharmacyName)}</p>`
            : "",
          p.kind === "delivery" && p.bagNumber != null
            ? `<p style="margin:6px 0 0;font-weight:600;color:#0f7a73">Bag #${p.bagNumber}</p>`
            : "",
          p.kind === "pickup" && p.parcelCount > 0
            ? `<p style="margin:6px 0 0;font-weight:500;color:#52525b">${p.parcelCount} to collect</p>`
            : "",
          p.kind === "delivery" && p.inCar ? `<p style="margin:4px 0 0;color:#52525b">In your van</p>` : "",
          // The same words as the cards and the badge colours, so a parcel
          // does not read as two different things on two screens.
          ...(p.handling ? handlingItems(p.handling) : []).map(
            (h) => `<p style="margin:4px 0 0;font-weight:600;color:${h.color}">${esc(h.label)}</p>`,
          ),
          p.done ? `<p style="margin:4px 0 0;color:#15803d">Done</p>` : "",
          p.excluded ? `<p style="margin:4px 0 0;color:#a16207">Crossed off your route</p>` : "",
        ].filter(Boolean);

        const body = document.createElement("div");
        body.style.cssText = "font-size:13px;line-height:1.35;max-width:220px";
        body.innerHTML = lines.join("");

        // Where the delivery is in its own life decides where this goes.
        // At the door — out for delivery — it opens proof of delivery. In
        // the van, it opens the delivery itself, which is where the start
        // button is. Still on the counter, it opens the orders list, which
        // is where a counter is collected, parcel by parcel or all at once.
        // It never opens a page that would only bounce them back.
        if (p.kind === "delivery" && p.orderId) {
          const started = p.status === "out_for_delivery";
          const inVan = p.status === "picked_up";
          const to = started
            ? `/orders/${p.orderId}/deliver`
            : inVan
              ? `/orders/${p.orderId}`
              : "/";
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = started ? "Complete delivery" : inVan ? "Start delivery" : "Go to delivery";
          button.style.cssText =
            "margin-top:8px;width:100%;border:0;border-radius:10px;padding:8px 10px;font:inherit;" +
            "font-weight:600;color:#fff;background:#0f7a73;cursor:pointer";
          button.addEventListener("click", () => go.current(to));
          body.appendChild(button);
        }

        new mapboxgl.Marker({ element: el })
          .setLngLat([p.lng, p.lat])
          .setPopup(new mapboxgl.Popup({ offset: 16, closeButton: false }).setDOMContent(body))
          .addTo(m);
      }
    })();

    return () => {
      cancelled = true;
      cleanupVisibility?.();
      if (watch !== undefined) navigator.geolocation?.clearWatch(watch);
      map?.remove();
    };
  }, [points, path, token]);

  if (!token) {
    return (
      <div className="p-4">
        <Alert tone="warning" title="The map is not set up">
          Ask the office to add the map key to this app. Your orders and your route still work without it.
        </Alert>
      </div>
    );
  }

  if (points.length === 0) {
    return (
      <div className="p-4">
        <Alert tone="info">Nothing to map yet. Pickups and drops appear here as deliveries are assigned to you.</Alert>
      </div>
    );
  }

  return (
    <div className="relative -mx-4">
      <div
        ref={holder}
        className="h-[calc(100dvh-var(--chrome-top,3.5rem)-var(--chrome-bottom,6rem)-1rem)] w-full [&_.mapboxgl-ctrl-top-right]:mt-10"
      />
      <div className="pointer-events-none absolute left-3 top-12 rounded-xl bg-white/95 px-3 py-2 text-[11px] font-medium shadow-card">
        <p className="flex items-center gap-1.5"><span className="inline-block size-3 rounded-sm bg-accent-500" /> Pickup</p>
        <p className="mt-1 flex items-center gap-1.5"><span className="inline-block size-3 rounded-full bg-brand-600" /> Drop</p>
        {points.some((p) => isOlder(p, today)) ? (
          <p className="mt-1 flex items-center gap-1.5"><span className="inline-block size-3 rounded-full bg-purple-600" /> From an earlier day</p>
        ) : null}
        <p className="mt-1 flex items-center gap-1.5"><span className="inline-block size-3 rounded-full bg-ink-400" /> Done</p>
      </div>
      {missing > 0 ? (
        <div className="absolute inset-x-3 bottom-3">
          <Alert tone="warning">
            {missing === 1 ? "One delivery has" : `${missing} deliveries have`} no map location.{" "}
            {missing === 1 ? "It is" : "They are"} on your orders list — call the patient for directions.
          </Alert>
        </div>
      ) : null}
    </div>
  );
}
