"use server";

import { revalidatePath } from "next/cache";
import { requireDriver } from "@getmed/core/auth";
import { parsePushSubscription, sendTestTo } from "@getmed/core/notifications";
import { AppError } from "@getmed/core/errors";
import { failDelivery, pickUpOrder, reassignDriver, startDelivery } from "@getmed/core/orders";

type R = { ok: true } | { ok: false; error: string };
const wrap = async (fn: (driverId: string) => Promise<unknown>): Promise<R> => {
  try {
    const { driver } = await requireDriver();
    await fn(driver.id);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Something went wrong" };
  }
};

export async function pickUpAction(orderId: string) {
  return wrap((d) => pickUpOrder(orderId, d));
}
export async function startDeliveryAction(orderId: string) {
  return wrap((d) => startDelivery(orderId, d));
}
export async function failAction(orderId: string, reason: string) {
  return wrap((d) => failDelivery(orderId, d, reason));
}
export async function reassignAction(orderId: string, toDriverId: string) {
  return wrap((d) => reassignDriver(orderId, d, toDriverId));
}

/**
 * Records this phone as somewhere to send deliveries.
 *
 * Keyed on the endpoint, which is what identifies the browser — a driver
 * with a work phone and a personal one gets the notification on both, and
 * opening the app again on either updates its row instead of adding a
 * second that would buzz twice.
 */
export async function savePushSubscription(subscription: unknown, userAgent?: string): Promise<R> {
  try {
    const { session, db } = await requireDriver();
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

/** Proves notifications reach this driver's phone, or says what is wrong. */
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  try {
    const { session, db } = await requireDriver();
    return await sendTestTo(db, session.userId);
  } catch {
    return { ok: false, message: "Could not send the test notification" };
  }
}
