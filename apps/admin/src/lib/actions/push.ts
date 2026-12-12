"use server";

import { requireAdmin } from "@getmed/core/auth";
import { parsePushSubscription, pushToUser } from "@getmed/core/notifications";

type R = { ok: true } | { ok: false; error: string };

/**
 * Records this browser as somewhere to send notifications.
 *
 * Keyed on the endpoint, which is what identifies the browser: opening the
 * app again on the same phone updates the row rather than adding a second
 * one that would deliver every notification twice.
 */
export async function savePushSubscription(subscription: unknown, userAgent?: string): Promise<R> {
  try {
    const { session, db } = await requireAdmin();
    const parsed = parsePushSubscription(subscription);
    if (!parsed) return { ok: false, error: "That subscription is not usable" };
    const { error } = await db
      .from("push_subscriptions")
      .upsert(
        {
          user_id: session.userId,
          endpoint: parsed.endpoint,
          p256dh: parsed.p256dh,
          auth: parsed.auth,
          user_agent: userAgent?.slice(0, 400) ?? null,
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
      );
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not turn notifications on" };
  }
}

/**
 * Sends a notification to the admin asking for it, and says what happened.
 *
 * The point is the failure path, not the success one. Every way this can go
 * wrong — keys unset, keys wrong, migration not run, nobody opted in, the
 * push service refusing — used to be the same silence, so the only way to
 * tell them apart was to read the deployment's environment by hand.
 */
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  try {
    const { session, db } = await requireAdmin();
    const r = await pushToUser(db, session.userId, {
      title: "GetMed test notification",
      body: "If you can see this, push is working on this device.",
      url: "/",
      tag: "getmed-test",
    });
    if (r.delivered > 0) {
      return { ok: true, message: `Sent to ${r.delivered} device${r.delivered === 1 ? "" : "s"}. It should appear within a few seconds.` };
    }
    const why: Record<string, string> = {
      no_vapid:
        "This deployment has no VAPID keys. Generate a pair with `npx web-push generate-vapid-keys`, set NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT on this project, and redeploy.",
      vapid_invalid: `The VAPID keys are set but were rejected: ${r.detail ?? "no detail"}. Check the public key was pasted whole and that VAPID_SUBJECT starts with mailto:.`,
      no_devices:
        "No device is registered for your account. Open this app from your Home Screen and tap Enable on the notifications banner.",
      lookup_failed: `The push_subscriptions table could not be read: ${r.detail ?? "no detail"}. Migration 0029 may not have run on this database.`,
      all_failed: `The push service refused every device: ${r.detail ?? "no detail"}.`,
      no_recipients: "Your account could not be resolved as a recipient.",
    };
    return { ok: false, message: why[r.failure ?? ""] ?? "Nothing was delivered, and no reason was reported." };
  } catch {
    return { ok: false, message: "Could not send the test notification" };
  }
}
