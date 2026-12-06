"use client";

import * as React from "react";
import { BellRing, Share, X } from "lucide-react";
import { Button } from "./button";
import { toast } from "./toaster";

/** The VAPID public key is base64url text; PushManager wants the bytes. */
function decodeVapidKey(base64: string): Uint8Array {
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw], (c) => c.charCodeAt(0));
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
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeVapidKey(vapidKey!) as BufferSource,
      });
      const r = await save(sub.toJSON(), navigator.userAgent);
      if (!r.ok) {
        // Kept out of the database, so it must not stay on in the browser:
        // otherwise this never offers again and nothing is ever sent.
        await sub.unsubscribe().catch(() => undefined);
        toast.error(r.error ?? "Could not turn notifications on");
        return;
      }
      setState("hidden");
      toast.success("Notifications are on for this device");
    } catch {
      toast.error(
        Notification.permission === "denied"
          ? "Notifications are blocked for this site in your browser settings"
          : "Could not turn notifications on",
      );
      setState("hidden");
    } finally {
      setBusy(false);
    }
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
