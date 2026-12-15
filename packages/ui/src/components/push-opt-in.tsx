"use client";

import * as React from "react";
import { BellRing, Share, X } from "lucide-react";
import { Button } from "./button";
import { subscribeThisDevice } from "./push-device";
import { toast } from "./toaster";

/** The VAPID public key is base64url text; PushManager wants the bytes. */
function decodeVapidKey(base64: string): Uint8Array {
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw], (c) => c.charCodeAt(0));
}

/**
 * Whether a live subscription was made with the key this deployment now uses.
 *
 * A subscription is bound to the VAPID key it was created with. Rotate the
 * key, or deploy an app with a different one, and the browser keeps a
 * subscription that still looks perfectly healthy from in here — while every
 * send to it is refused by the push service with a 403 that only the server
 * log ever sees. Nothing in the UI changes, nobody is told, and the phone
 * simply never buzzes again.
 */
function madeWithCurrentKey(sub: PushSubscription, vapidKey: string): boolean {
  const applied = sub.options?.applicationServerKey;
  // No way to tell: treat it as fine rather than throwing away a working
  // subscription on a browser that does not expose this.
  if (!applied) return true;
  const want = decodeVapidKey(vapidKey);
  const have = new Uint8Array(applied);
  if (have.length !== want.length) return false;
  return have.every((b, i) => b === want[i]);
}

/** Installed to the home screen, rather than open in a browser tab. */
function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

type State = "checking" | "offer" | "install-first" | "hidden";

/**
 * Turning on phone notifications, and saying why you cannot.
 *
 * The shape of this is dictated by iOS. Safari exposes no PushManager at all
 * until the site has been added to the home screen, so the honest states are
 * three, not two: ready to ask, cannot ask yet and here is why, and nothing
 * to say. A component that only knew the first and last would simply vanish
 * on an iPhone, which is exactly the device the notification is for.
 *
 * Whether a subscription exists is read from the browser, never passed in
 * from the server. A subscription belongs to one browser on one device, so a
 * server-side "this person has notifications on" is true of their phone and
 * wrong about the laptop they are reading this on.
 */
export function PushOptIn({
  vapidKey,
  message,
  save,
  className,
}: {
  /** NEXT_PUBLIC_VAPID_PUBLIC_KEY. Nothing renders without it. */
  vapidKey?: string;
  message: string;
  save: (subscription: unknown, userAgent?: string) => Promise<{ ok: boolean; error?: string }>;
  className?: string;
}) {
  const [state, setState] = React.useState<State>("checking");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    const settle = (s: State) => { if (live) setState(s); };

    void (async () => {
      if (!vapidKey) return settle("hidden");
      if (typeof window === "undefined" || !("serviceWorker" in navigator)) return settle("hidden");

      // iOS hides PushManager outside the installed app, so the check for it
      // has to come after the check for iOS or the advice is never shown.
      if (!("PushManager" in window) || typeof Notification === "undefined") {
        return settle(isIos() && !isStandalone() ? "install-first" : "hidden");
      }

      const reg = await navigator.serviceWorker.ready.catch(() => null);
      if (!reg) return settle("hidden");

      const existing = await reg.pushManager.getSubscription().catch(() => null);
      if (existing && !madeWithCurrentKey(existing, vapidKey)) {
        // Bound to a key this deployment no longer uses, so it can never
        // receive anything again. Thrown away here so the code below offers
        // a fresh one, rather than leaving a subscription that looks on and
        // is not.
        await existing.unsubscribe().catch(() => undefined);
        if (Notification.permission === "granted") {
          // Permission is already given, so there is nothing to ask: swap it
          // silently and say nothing. A person who turned notifications on
          // months ago should not have to turn them on again because we
          // changed a key.
          const fresh = await reg.pushManager
            .subscribe({ userVisibleOnly: true, applicationServerKey: decodeVapidKey(vapidKey) as BufferSource })
            .catch(() => null);
          if (fresh) {
            void save(fresh.toJSON(), navigator.userAgent);
            return settle("hidden");
          }
        }
        return settle(Notification.permission === "denied" ? "hidden" : "offer");
      }
      if (existing) {
        // Already on. Re-saved rather than assumed: the row can have been
        // cleared at the far end after a failed delivery, and this is the
        // only moment anything knows the subscription is still good.
        void save(existing.toJSON(), navigator.userAgent);
        return settle("hidden");
      }
      // "denied" cannot be undone from here — only in browser settings.
      settle(Notification.permission === "denied" ? "hidden" : "offer");
    })();

    return () => { live = false; };
  }, [vapidKey, save]);

  const enable = async () => {
    setBusy(true);
    // Through the shared path, so this banner and the settings panel cannot
    // drift into subscribing two different ways.
    const r = await subscribeThisDevice(vapidKey!, save);
    setBusy(false);
    if (!r.ok) {
      toast.error(r.error ?? "Could not turn notifications on");
      // A refusal from the browser is final until they change a setting;
      // an error from the server is worth another tap.
      if (typeof Notification !== "undefined" && Notification.permission !== "default") setState("hidden");
      return;
    }
    setState("hidden");
    toast.success("Notifications are on for this device");
  };

  if (state === "checking" || state === "hidden") return null;

  const shell = "mb-4 flex items-center gap-3 rounded-xl border p-3 text-sm";

  if (state === "install-first") {
    return (
      <div className={`${shell} border-ink-200 bg-ink-50 ${className ?? ""}`}>
        <Share className="size-5 shrink-0 text-ink-500" />
        <span className="flex-1">
          To get notifications on iPhone, add this to your Home Screen first — tap Share, then
          {" "}<span className="font-medium">Add to Home Screen</span>, and open it from there.
        </span>
        <button
          type="button"
          aria-label="Dismiss"
          className="cursor-pointer text-ink-400 hover:text-ink-600"
          onClick={() => setState("hidden")}
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className={`${shell} border-brand-200 bg-brand-50 ${className ?? ""}`}>
      <BellRing className="size-5 shrink-0 text-brand-700" />
      <span className="flex-1">{message}</span>
      <Button size="sm" loading={busy} loadingText="Turning on…" onClick={enable}>Enable</Button>
      <button
        type="button"
        aria-label="Not now"
        className="cursor-pointer text-ink-400 hover:text-ink-600"
        onClick={() => setState("hidden")}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
