import { RotateCw } from "lucide-react";
import { cn } from "../lib/cn";

/**
 * The way back from the offline page.
 *
 * The service worker serves that page whenever a navigation fails, and until
 * now it was the end of the road: no link, no button, nothing to press. A
 * driver in a basement garage had to kill the app and open it again to find
 * out whether the signal had come back.
 *
 * Deliberately NOT a client component, and this is the whole reason it looks
 * like 2009. The service worker precaches the offline page's HTML and
 * nothing else, and that page's JavaScript chunk is never requested while
 * the phone is online, so it is never in the cache to be served when the
 * phone is not. A React button here would render and never hydrate — a dead
 * control on the one screen whose entire job is to offer a live one. An
 * inline script ships inside the precached HTML itself, so it runs.
 *
 * `navigator.onLine` is not trusted to answer whether we are back. It
 * reports whether the device has a network interface, not whether anything
 * is reachable through it, so a phone camped on a pharmacy's guest wifi with
 * no internet behind it calls itself online while every request fails. Only
 * a real request settles it.
 *
 * It also retries on its own, because the driver who most needs this screen
 * to go away is the one driving and not looking at it.
 */

const NOTE_QUIET = "mt-2 text-xs text-ink-400";
const NOTE_WARN = "mt-2 text-xs font-semibold text-amber-700";

/** Public, tiny, and outside the service worker's caching rules. */
const PROBE = "/manifest.webmanifest";

/** Long enough that pressing the button visibly does something. */
const MIN_CHECK_MS = 600;

/** Quiet background retry while the screen is up. */
const POLL_MS = 20_000;

const SCRIPT = `(function () {
  var btn = document.getElementById("gm-retry");
  var label = document.getElementById("gm-retry-label");
  var note = document.getElementById("gm-retry-note");
  if (!btn || !label || !note) return;
  var busy = false;

  function reachable() {
    return fetch(${JSON.stringify(PROBE)} + "?ping=" + Date.now(), { cache: "no-store" })
      .then(function () { return true; })
      .catch(function () { return false; });
  }

  function check(manual) {
    if (busy) return;
    busy = true;
    if (manual) {
      btn.disabled = true;
      label.textContent = "Checking\\u2026";
      note.textContent = "";
    }
    var waited = manual
      ? new Promise(function (r) { setTimeout(r, ${MIN_CHECK_MS}); })
      : Promise.resolve();
    Promise.all([reachable(), waited]).then(function (r) {
      if (r[0]) { location.reload(); return; }
      busy = false;
      if (manual) {
        btn.disabled = false;
        label.textContent = "Try again";
        note.className = ${JSON.stringify(NOTE_WARN)};
        note.textContent = "Still no connection.";
      }
    });
  }

  btn.addEventListener("click", function () { check(true); });
  addEventListener("online", function () { check(false); });
  setInterval(function () { check(false); }, ${POLL_MS});
})();`;

export function OfflineRetry({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col items-center", className)}>
      <button
        id="gm-retry"
        type="button"
        className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-brand-600 px-6 text-sm font-semibold text-white transition-soft focus-ring hover:bg-brand-700 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0"
      >
        <RotateCw />
        <span id="gm-retry-label">Try again</span>
      </button>
      <p id="gm-retry-note" className={NOTE_QUIET} role="status">
        Checking again every few seconds.
      </p>
      <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
    </div>
  );
}
