"use client";

import * as React from "react";

/**
 * A thin bar that says a tap was heard.
 *
 * On a phone on mobile data, the gap between tapping a delivery and the
 * delivery appearing is long enough to doubt the tap landed — so it gets
 * tapped again, and again. Nothing on screen changed in between, because
 * App Router renders the next page only once the server has answered.
 *
 * Driven by clicks rather than by the router, because there is no public way
 * to observe a navigation starting: the click is the first moment anything
 * knows, which is exactly the moment the driver wants to see something.
 * Arriving on the new path clears it, and a timeout clears it anyway, so a
 * navigation that never completes cannot leave a bar running forever.
 *
 * The path comes in as a prop. This package has no router in it and is not
 * the place to put one.
 */
export function NavProgress({ pathname }: { pathname: string }) {
  const [busy, setBusy] = React.useState(false);

  // Clear on arrival. Keyed on the path, so this fires exactly when the new
  // page is on screen.
  React.useEffect(() => setBusy(false), [pathname]);

  React.useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Anything the browser handles itself: a new tab, a download, a
      // modified click. None of them replace this page.
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a");
      if (!(link instanceof HTMLAnchorElement)) return;
      if (link.target && link.target !== "_self") return;
      if (link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // tel: and the like never got this far, but a link back to the page
      // you are on would start a bar that nothing ever clears.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setBusy(true);
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);

  React.useEffect(() => {
    if (!busy) return;
    // A page that is slow is still coming; a bar still running after fifteen
    // seconds is lying about it.
    const give = setTimeout(() => setBusy(false), 15_000);
    return () => clearTimeout(give);
  }, [busy]);

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
      style={{ opacity: busy ? 1 : 0, transition: "opacity 150ms" }}
    >
      {busy ? <div className="h-full w-2/5 rounded-full bg-brand-500 [animation:getmed-nav-sweep_1.1s_ease-in-out_infinite]" /> : null}
    </div>
  );
}
