"use server";

import { requireManager } from "@getmed/core/auth";
import { parsePushSubscription, sendTestTo } from "@getmed/core/notifications";

type R = { ok: true } | { ok: false; error: string };

/**
 * Records this browser as somewhere to send dispatch notifications.
 *
 * Keyed on the endpoint, which is what identifies the browser: a dispatcher
 * who opens the app on a phone and a laptop gets told on both, and opening
 * it again on either updates that row rather than adding a second one that
 * would buzz twice.
 */
export async function savePushSubscription(subscription: unknown, userAgent?: string): Promise<R> {
  try {
    const { session, db } = await requireManager();
    const parsed = parsePushSubscription(subscription);
    if (!parsed) return { ok: false, error: "That subscription is not usable" };
    const { error } = await db.from("push_subscriptions").upsert(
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

/** Proves notifications reach this dispatcher's phone, or says what is wrong. */
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  try {
    const { session, db } = await requireManager();
    return await sendTestTo(db, session.userId);
  } catch {
    return { ok: false, message: "Could not send the test notification" };
  }
}
