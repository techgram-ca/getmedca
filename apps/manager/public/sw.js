/* GetMed Manager service worker: offline fallback and Web Push.
 *
 * Deliberately thinner than the driver's. A driver loses signal in a
 * stairwell and needs the shell to still be there; admin work is a view of
 * data that is only ever on the server, so caching pages here would mean
 * showing yesterday's orders as if they were today's. The service worker
 * exists for the notifications, and the one cached page says so. */
const CACHE = "getmed-manager-v1";
const PRECACHE = ["/offline", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  // Navigations only, and only to say the network is gone. Everything else
  // goes to the network every time, because it is somebody's live data.
  if (req.mode === "navigate") e.respondWith(fetch(req).catch(() => caches.match("/offline")));
});
/* Nudges any window that is already open to refetch.
 *
 * The push is what reaches a phone in a pocket; this is what reaches the one
 * on the counter with the app still up. It also covers the change a live
 * query cannot see: a delivery taken away from a driver stops matching their
 * filter, so no row event is ever sent for it. */
function tellOpenWindows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) c.postMessage({ type: "getmed:refresh" });
  });
}

self.addEventListener("push", (e) => {
  const data = (() => {
    try { return e.data ? e.data.json() : {}; } catch { return {}; }
  })();
  e.waitUntil(Promise.all([
    self.registration.showNotification(data.title || "GetMed Manager", {
      body: data.body || "Something needs your attention.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      // One order's notifications replace each other rather than stacking up
      // three deep for the same problem.
      tag: data.tag || undefined,
      data: { url: data.url || "/" },
    }),
    tellOpenWindows(),
  ]));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) { c.navigate(url); return c.focus(); }
      }
      return self.clients.openWindow(url);
    }),
  );
});
