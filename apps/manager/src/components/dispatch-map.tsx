"use client";

import { useRouter } from "next/navigation";
import { setUrlParam, useUrlParam } from "@/lib/url-state";
import { useEffect, useMemo, useRef, useState } from "react";
import { isStale } from "@getmed/core/drivers";
import { timeAgo } from "@getmed/core/format";
import { Alert, handlingItems, type Handling } from "@getmed/ui";
import "mapbox-gl/dist/mapbox-gl.css";

export type MapPoint = {
  kind: "pickup" | "delivery";
  id: string;
  lat: number;
  lng: number;
  pharmacyName: string;
  address: string;
  driverName: string | null;
  status: string | null;
  /** Pickups only: how many parcels are still on that counter. */
  parcelCount: number;
  /** Deliveries only: who it is for. */
  patientName: string | null;
  /** Deliveries only: the order behind the pin. */
  orderId: string | null;
  /** The day it was meant for. Earlier than today means it has run over. */
  dispatchDay: string | null;
  bagNumber: number | null;
  handling: Handling | null;
};

/**
 * Where a driver's phone last said they were.
 *
 * Carries its own age because that is half the information: a fix from
 * forty minutes ago is a guess, and a dispatcher deciding who takes the
 * next pickup should see which pins they can lean on.
 */
export type DriverPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  at: string;
  /** Counters they still have to call at. One per pharmacy, not per parcel. */
  activePickups: number;
  /** Parcels assigned and not yet delivered, collected or not. */
  activeDeliveries: number;
};

/** The four things a dispatcher can show or hide. */
type Layer = "pickup" | "out" | "older" | "assigned" | "unassigned" | "driver";

// Purple rather than the red the eye expects, because red already means
// "nobody is carrying this" on this map and two reds would be one colour.
// Out ranks above it: a late parcel already in a van is being dealt with,
// and what Older is left holding is the worse case — late and not even
// moving. Older still outranks having a driver, because a delivery from
// Tuesday that is merely assigned is first an overdue one.
const OLDER_DOT = "bg-purple-600";
// The amber the Delivering now card is bordered in, so the same parcels
// are the same colour wherever a dispatcher meets them. It only works
// because a pickup is no longer gold: the two were a shade apart.
const OUT_DOT = "bg-warning-500";
// Blue, freed up by that swap, and further from the red of a delivery
// nobody is carrying than the gold ever was.
const PICKUP_DOT = "bg-blue-600";

/** Compared with the server's day, so a phone's own clock cannot move it. */
const isOlder = (p: { kind: string; dispatchDay: string | null }, today: string) =>
  p.kind === "delivery" && p.dispatchDay != null && p.dispatchDay < today;
const isOut = (p: { kind: string; status: string | null }) =>
  p.kind === "delivery" && p.status === "out_for_delivery";

const LAYERS: { key: Layer; label: string; dot: string; title: string }[] = [
  { key: "pickup", label: "Pickups", dot: PICKUP_DOT, title: "Parcels waiting on a pharmacy counter" },
  { key: "out", label: "Out for delivery", dot: OUT_DOT, title: "In a van with the patient expecting it, whatever day it was raised" },
  { key: "older", label: "Older", dot: OLDER_DOT, title: "Should have gone on an earlier day and is still not on the road" },
  { key: "assigned", label: "Assigned", dot: "bg-brand-600", title: "Deliveries with a driver on them" },
  { key: "unassigned", label: "Unassigned", dot: "bg-danger-500", title: "Deliveries nobody is carrying yet" },
  { key: "driver", label: "Drivers", dot: "bg-ink-900", title: "Where each driver's phone last reported. Grey means the fix is old." },
];

/** A marker already on the map, with the switch that hides it. */
type Pin = { layer: Layer; add: () => void; hide: () => void };

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Pickups and drops, as a dispatcher's map.
 *
 * Mapbox is loaded on the client only and imported lazily, so the bundle
 * cost lands on the one tab that needs it rather than on the board people
 * open first.
 *
 * Popup contents are escaped by hand because Mapbox takes HTML, not nodes:
 * a pharmacy or a patient named with an apostrophe is ordinary, and a
 * delivery address is user input that reached us through a form.
 */
export function DispatchMap({
  points,
  drivers,
  token,
  missing,
  today,
  hidden,
  driverNote,
}: {
  points: MapPoint[];
  drivers: DriverPin[];
  token?: string;
  missing: number;
  /** Today, from the server where the time zone is known. */
  today: string;
  /** Layers switched off, from the URL, so a swipe back keeps them off. */
  hidden: string[];
  /** Only set when driver positions cannot be read at all. Nobody having
   * reported yet is not worth a banner: the driver list already says it,
   * and the map is short of space. */
  driverNote?: string | null;
}) {
  const holder = useRef<HTMLDivElement>(null);
  // Markers are hidden and re-added rather than the map rebuilt: a rebuild
  // would throw away wherever the dispatcher had panned and zoomed to,
  // which is most of the work of reading a map.
  const pins = useRef<Pin[]>([]);
  // Kept in the URL for the same reason the board's tab is: opening a
  // delivery and coming back used to put every layer on again, so a
  // dispatcher who had narrowed the map to what they were working on had
  // to narrow it a second time. See lib/url-state.
  const off = useUrlParam("hide", hidden.join(","));
  const show = useMemo<Record<Layer, boolean>>(() => {
    const gone = new Set(off.split(",").filter(Boolean));
    return {
      pickup: !gone.has("pickup"),
      out: !gone.has("out"),
      older: !gone.has("older"),
      assigned: !gone.has("assigned"),
      unassigned: !gone.has("unassigned"),
      driver: !gone.has("driver"),
    };
  }, [off]);
  const toggle = (key: Layer) => {
    const gone = new Set(off.split(",").filter(Boolean));
    if (gone.has(key)) gone.delete(key);
    else gone.add(key);
    setUrlParam("hide", LAYERS.filter((l) => gone.has(l.key)).map((l) => l.key).join(","));
  };

  // Read inside the map effect without making it depend on the filters,
  // which would rebuild the map on every click.
  const showNow = useRef(show);
  // Read inside the map effect, which must not re-run when only the day
  // changes — the same reason the filters are held in a ref.
  const todayNow = useRef(today);
  useEffect(() => {
    showNow.current = show;
  }, [show]);
  useEffect(() => {
    todayNow.current = today;
  }, [today]);
  const router = useRouter();
  // Held in a ref so the map is not rebuilt when the router identity
  // changes: tearing it down loses wherever the dispatcher had panned to.
  const go = useRef(router.push);
  useEffect(() => {
    go.current = router.push;
  }, [router]);

  useEffect(() => {
    if (!token || !holder.current || (points.length === 0 && drivers.length === 0)) return;
    let map: { remove: () => void } | null = null;
    let cancelled = false;
    pins.current = [];

    void (async () => {
      const mapboxgl = (await import("mapbox-gl")).default;
      if (cancelled || !holder.current) return;
      mapboxgl.accessToken = token;

      const bounds = new mapboxgl.LngLatBounds();
      for (const p of points) bounds.extend([p.lng, p.lat]);
      for (const d of drivers) bounds.extend([d.lng, d.lat]);

      const m = new mapboxgl.Map({
        container: holder.current,
        style: "mapbox://styles/mapbox/streets-v12",
        bounds,
        fitBoundsOptions: { padding: 56, maxZoom: 14 },
      });
      map = m;
      m.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");

      for (const p of points) {
        const el = document.createElement("div");
        el.className = [
          "grid size-7 place-items-center rounded-full border-2 border-white text-[11px] font-bold text-white shadow-card",
          p.kind === "pickup"
            ? PICKUP_DOT
            : isOut(p)
              ? OUT_DOT
              : isOlder(p, todayNow.current)
                ? OLDER_DOT
                : p.driverName
                  ? "bg-brand-600"
                  : "bg-danger-500",
        ].join(" ");
        el.textContent = p.kind === "pickup" ? "P" : "D";
        el.setAttribute("aria-label", p.kind === "pickup" ? "Pickup" : "Delivery");

        const lines = [
          `<p style="font-weight:600;margin:0 0 2px">${esc(p.pharmacyName)}</p>`,
          // Who it is for. A dispatcher on the phone about a delivery is
          // talking about a person, not an address.
          p.kind === "delivery" && p.patientName
            ? `<p style="margin:0 0 2px">${esc(p.patientName)}</p>`
            : "",
          `<p style="margin:0;color:#52525b">${esc(p.address)}</p>`,
          p.kind === "delivery"
            ? p.driverName
              ? `<p style="margin:6px 0 0;font-weight:500;color:#0f7a73">Driver: ${esc(p.driverName)}</p>`
              : `<p style="margin:6px 0 0;font-weight:500;color:#dc2626">No driver assigned</p>`
            : `<p style="margin:6px 0 0;color:#52525b">${p.parcelCount} to collect</p>`,
          p.kind === "delivery" && p.bagNumber != null
            ? `<p style="margin:4px 0 0;color:#52525b">Bag ${p.bagNumber}</p>`
            : "",
          // Same words, same colours as the driver sees: a dispatcher on the
          // phone to a driver should be reading off the same parcel.
          ...(p.handling ? handlingItems(p.handling) : []).map(
            (h) => `<p style="margin:4px 0 0;font-weight:600;color:${h.color}">${esc(h.label)}</p>`,
          ),
        ].filter(Boolean);

        const body = document.createElement("div");
        body.style.cssText = "font-size:13px;line-height:1.35;max-width:220px";
        body.innerHTML = lines.join("");

        // One target, whatever the delivery is doing: the dispatcher's job
        // is to see the whole order, not to take the next step on it.
        if (p.kind === "delivery" && p.orderId) {
          const orderId = p.orderId;
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "Go to delivery";
          button.style.cssText =
            "margin-top:8px;width:100%;border:0;border-radius:10px;padding:8px 10px;font:inherit;" +
            "font-weight:600;color:#fff;background:#0f7a73;cursor:pointer";
          button.addEventListener("click", () => go.current(`/orders/${orderId}`));
          body.appendChild(button);
        }

        const layer: Layer = p.kind === "pickup"
          ? "pickup"
          : isOut(p)
            ? "out"
            : isOlder(p, todayNow.current)
              ? "older"
              : p.driverName
                ? "assigned"
                : "unassigned";
        const marker = new mapboxgl.Marker({ element: el })
          .setLngLat([p.lng, p.lat])
          .setPopup(new mapboxgl.Popup({ offset: 16, closeButton: false }).setDOMContent(body));
        pins.current.push({ layer, add: () => void marker.addTo(m), hide: () => void marker.remove() });
        if (showNow.current[layer]) marker.addTo(m);
      }

      // Drivers last, so a van sits above the stop it is parked at rather
      // than under it.
      for (const d of drivers) {
        const stale = isStale(d.at);
        const el = document.createElement("div");
        el.className = [
          "rounded-full border-2 border-white px-2 py-1 text-[11px] font-semibold leading-none text-white shadow-card",
          stale ? "bg-ink-400" : "bg-ink-900",
        ].join(" ");
        // The name they are called, not initials to decode. A dispatcher
        // looking at this is deciding who to ring.
        el.textContent = d.name.trim().split(" ")[0] || d.name;
        el.setAttribute("aria-label", `${d.name}, last seen ${timeAgo(d.at)}`);

        const body = document.createElement("div");
        body.style.cssText = "font-size:13px;line-height:1.35;max-width:220px";
        body.innerHTML = [
          `<p style="font-weight:600;margin:0 0 2px">${esc(d.name)}</p>`,
          // The age is said plainly, and said differently when it is old
          // enough that planning around it would be a mistake.
          `<p style="margin:0;color:${stale ? "#a1a1aa" : "#52525b"}">Last seen ${esc(timeAgo(d.at))}${
            stale ? " — may have moved" : ""
          }</p>`,
          // What is left, not what was ever theirs: stops to collect
          // from, and parcels still to hand over.
          d.activeDeliveries > 0
            ? `<p style="margin:6px 0 0;font-weight:500;color:#52525b">${d.activePickups}P · ${d.activeDeliveries}D</p>`
            : `<p style="margin:6px 0 0;color:#a1a1aa">Nothing outstanding</p>`,
        ].filter(Boolean).join("");

        const marker = new mapboxgl.Marker({ element: el })
          .setLngLat([d.lng, d.lat])
          .setPopup(new mapboxgl.Popup({ offset: 16, closeButton: false }).setDOMContent(body));
        pins.current.push({ layer: "driver", add: () => void marker.addTo(m), hide: () => void marker.remove() });
        if (showNow.current.driver) marker.addTo(m);
      }
    })();

    return () => {
      cancelled = true;
      pins.current = [];
      map?.remove();
    };
  }, [points, drivers, token]);

  // Applies a click. Markers created after this effect pick the state up
  // from showNow as they are built.
  useEffect(() => {
    for (const pin of pins.current) (show[pin.layer] ? pin.add : pin.hide)();
  }, [show]);

  // What each filter would show, so a dispatcher can see what they are
  // hiding before they hide it.
  // The same precedence the pins use: an overdue delivery is counted as
  // overdue and nothing else, whether or not it has a driver.
  const counts: Record<Layer, number> = {
    pickup: points.filter((p) => p.kind === "pickup").length,
    out: points.filter((p) => isOut(p)).length,
    older: points.filter((p) => isOlder(p, today) && !isOut(p)).length,
    assigned: points.filter(
      (p) => p.kind === "delivery" && !isOlder(p, today) && !isOut(p) && p.driverName,
    ).length,
    unassigned: points.filter(
      (p) => p.kind === "delivery" && !isOlder(p, today) && !isOut(p) && !p.driverName,
    ).length,
    driver: drivers.length,
  };

  if (!token) {
    return (
      <div className="p-4">
        <Alert tone="warning" title="The map is not configured">
          Set <code className="font-mono">NEXT_PUBLIC_MAPBOX_TOKEN</code> on this project and redeploy. The board and
          the driver list work without it.
        </Alert>
      </div>
    );
  }

  return (
    <div className="relative">
      {points.length === 0 && drivers.length === 0 ? (
        <div className="p-4">
          <Alert tone="info">Nothing outstanding to map. Deliveries appear here until they are delivered.</Alert>
        </div>
      ) : (
        <>
          <div
            ref={holder}
            className="h-[calc(100dvh-var(--chrome-top,4rem)-var(--chrome-bottom,5rem))] w-full"
          />
          {/* The key doubles as the filter: a dispatcher planning the next
              pickup wants the pickups and the drivers and nothing else, and
              reading a key only to then squint past what it names is the
              long way round. */}
          <div className="absolute left-3 top-3 rounded-lg bg-white/95 p-1.5 text-[11px] shadow-card">
            {LAYERS.map((l) => {
              const n = counts[l.key];
              const on = show[l.key];
              return (
                <button
                  key={l.key}
                  type="button"
                  title={l.title}
                  disabled={n === 0}
                  aria-pressed={on}
                  onClick={() => toggle(l.key)}
                  className={[
                    "flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors",
                    n === 0 ? "cursor-default opacity-40" : "cursor-pointer hover:bg-ink-50",
                    on ? "text-ink-900" : "text-ink-400",
                  ].join(" ")}
                >
                  <span className={`inline-block size-3 shrink-0 rounded-full ${l.dot} ${on ? "" : "opacity-30"}`} />
                  <span className={on ? "" : "line-through"}>{l.label}</span>
                  <span className="ml-auto pl-2 tabular-nums text-ink-400">{n}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {driverNote ? (
        <div className="px-3 pt-3">
          <Alert tone="warning">{driverNote}</Alert>
        </div>
      ) : null}
      {missing > 0 ? (
        <div className="p-3">
          <Alert tone="warning">
            {missing} {missing === 1 ? "delivery has" : "deliveries have"} no map location and {missing === 1 ? "is" : "are"} not
            shown here. {missing === 1 ? "It is" : "They are"} still on the board.
          </Alert>
        </div>
      ) : null}
    </div>
  );
}
