"use client";

import { useEffect, useRef } from "react";
import { Alert } from "@getmed/ui";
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
};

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
export function DispatchMap({ points, token, missing }: { points: MapPoint[]; token?: string; missing: number }) {
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!token || !holder.current || points.length === 0) return;
    let map: { remove: () => void } | null = null;
    let cancelled = false;

    void (async () => {
      const mapboxgl = (await import("mapbox-gl")).default;
      if (cancelled || !holder.current) return;
      mapboxgl.accessToken = token;

      const bounds = new mapboxgl.LngLatBounds();
      for (const p of points) bounds.extend([p.lng, p.lat]);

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
          p.kind === "pickup" ? "bg-accent-500" : p.driverName ? "bg-brand-600" : "bg-danger-500",
        ].join(" ");
        el.textContent = p.kind === "pickup" ? "P" : "D";
        el.setAttribute("aria-label", p.kind === "pickup" ? "Pickup" : "Delivery");

        const lines = [
          `<p style="font-weight:600;margin:0 0 2px">${esc(p.pharmacyName)}</p>`,
          `<p style="margin:0;color:#52525b">${esc(p.address)}</p>`,
          p.kind === "delivery"
            ? p.driverName
              ? `<p style="margin:6px 0 0;font-weight:500;color:#0f7a73">Driver: ${esc(p.driverName)}</p>`
              : `<p style="margin:6px 0 0;font-weight:500;color:#dc2626">No driver assigned</p>`
            : `<p style="margin:6px 0 0;color:#52525b">Pickup</p>`,
        ];

        new mapboxgl.Marker({ element: el })
          .setLngLat([p.lng, p.lat])
          .setPopup(new mapboxgl.Popup({ offset: 16, closeButton: false }).setHTML(
            `<div style="font-size:13px;line-height:1.35;max-width:220px">${lines.join("")}</div>`,
          ))
          .addTo(m);
      }
    })();

    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [points, token]);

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
      {points.length === 0 ? (
        <div className="p-4">
          <Alert tone="info">Nothing outstanding to map. Deliveries appear here until they are delivered.</Alert>
        </div>
      ) : (
        <>
          <div ref={holder} className="h-[calc(100vh-13rem)] w-full" />
          <div className="absolute left-3 top-3 rounded-lg bg-white/95 px-3 py-2 text-[11px] shadow-card">
            <p className="flex items-center gap-1.5"><span className="inline-block size-3 rounded-full bg-accent-500" /> Pickup</p>
            <p className="mt-1 flex items-center gap-1.5"><span className="inline-block size-3 rounded-full bg-brand-600" /> Assigned</p>
            <p className="mt-1 flex items-center gap-1.5"><span className="inline-block size-3 rounded-full bg-danger-500" /> No driver</p>
          </div>
        </>
      )}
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
