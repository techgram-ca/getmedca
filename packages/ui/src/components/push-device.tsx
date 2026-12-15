"use client";

import * as React from "react";
import { BellRing, Check, Send, TriangleAlert } from "lucide-react";
import { Button } from "./button";
import { toast } from "./toaster";

/**
 * Notifications on this device, and a way to prove it.
 *
 * The banner that offers to turn them on disappears once they are on, which
 * is correct and also means there is nowhere to go when they stop arriving.
 * "I never get notifications" had no answer short of an admin reading the
 * deployment's environment, so this puts the same test in the hands of the
 * person holding the phone: one tap, and either it buzzes or it says which
 * of the five things is wrong.
 *
 * Device state is read from the browser, never from the server. A
 * subscription belongs to one browser on one device, so a server-side "this
 * person has notifications on" is true of their phone and wrong about the
 * tablet they are reading this on.
 */
export function PushDevicePanel({
  vapidKey,
  enable,
  test,
}: {
  vapidKey?: string;
  /** Subscribes this browser and stores it. Returns false with a reason. */
  enable: () => Promise<{ ok: boolean; error?: string }>;
  /** Sends a notification to this account and says what happened. */
  test: () => Promise<{ ok: boolean; message: string }>;
}) {
  // One state, settled entirely inside the effect. Reading `navigator`
  // during render would make the server's HTML and the browser's first
  // render disagree, and React throws out the whole tree over it.
  const [device, setDevice] = React.useState<"checking" | "unsupported" | "off" | "on">("checking");
  const [busy, setBusy] = React.useState<"enable" | "test" | null>(null);
  const [result, setResult] = React.useState<{ ok: boolean; message: string } | null>(null);

  const read = React.useCallback(async () => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      typeof Notification === "undefined"
    ) {
      setDevice("unsupported");
      return;
    }
    if (!vapidKey) return setDevice("off");
    const reg = await navigator.serviceWorker.ready.catch(() => null);
    const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
    setDevice(sub ? "on" : "off");
  }, [vapidKey]);

  React.useEffect(() => { void read(); }, [read]);

  const turnOn = async () => {
    setBusy("enable");
    setResult(null);
    const r = await enable();
    setBusy(null);
    if (!r.ok) {
      toast.error(r.error ?? "Could not turn notifications on");
      return;
    }
    await read();
    toast.success("Notifications are on for this device");
  };

  const sendTest = async () => {
    setBusy("test");
    setResult(null);
    const r = await test();
    setBusy(null);
    setResult(r);
  };

  return (
    <div>
      <p className="mb-1 flex items-center gap-2 text-sm font-medium">
        <BellRing className="size-4 text-brand-700" /> Notifications on this device
      </p>
      {device === "checking" ? (
        <p className="text-xs text-ink-500">Checking…</p>
      ) : device === "unsupported" ? (
        <p className="text-xs text-ink-500">
          This browser cannot receive notifications. On an iPhone, add the app to your Home Screen and open it from
          there.
        </p>
      ) : !vapidKey ? (
        <p className="text-xs text-ink-500">
          Notifications are not configured for this app. Ask GetMed support — nothing can be sent until they are.
        </p>
      ) : (
        <>
          <p className="text-xs text-ink-500">
            {device === "on" ? "This device is registered." : "This device is not registered yet."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {device === "on" ? null : (
              <Button size="sm" loading={busy === "enable"} loadingText="Turning on…" onClick={turnOn}>
                <Check /> Turn on
              </Button>
            )}
            <Button size="sm" variant="outline" loading={busy === "test"} loadingText="Sending…" onClick={sendTest}>
              <Send /> Send me a test
            </Button>
          </div>
        </>
      )}
      {result ? (
        <p
          className={`mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${
            result.ok ? "bg-success-100 text-green-900" : "bg-warning-100 text-amber-900"
          }`}
        >
          {result.ok ? <Check className="mt-0.5 size-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />}
          {result.message}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Subscribes this browser to Web Push and hands the result to `save`.
 *
 * Shared so the banner and the settings panel cannot drift into subscribing
 * two different ways — the version that forgot to unsubscribe after a
 * rejected save left a browser that believed it was on and a server that
 * had never heard of it.
 */
export async function subscribeThisDevice(
  vapidKey: string,
  save: (subscription: unknown, userAgent?: string) => Promise<{ ok: boolean; error?: string }>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const reg = await navigator.serviceWorker.ready;
    const padded = vapidKey + "=".repeat((4 - (vapidKey.length % 4)) % 4);
    const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
    const key = Uint8Array.from([...raw], (c) => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
    const r = await save(sub.toJSON(), navigator.userAgent);
    if (!r.ok) {
      // Kept out of the database, so it must not stay on in the browser:
      // otherwise nothing ever offers again and nothing is ever sent.
      await sub.unsubscribe().catch(() => undefined);
      return r;
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        typeof Notification !== "undefined" && Notification.permission === "denied"
          ? "Notifications are blocked for this site in your browser settings"
          : "Could not turn notifications on",
    };
  }
}
