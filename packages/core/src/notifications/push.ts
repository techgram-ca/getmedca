import type { ServiceClient } from "@getmed/db/service";

/**
 * What a phone shows. `url` is where tapping it lands, inside the app.
 *
 * `tag` replaces an earlier notification carrying the same one instead of
 * stacking beside it — keyed on the order, so a lock screen shows where an
 * order has got to, not every step it took to get there.
 */
export type PushPayload = { title: string; body: string; url?: string; tag?: string };

/**
 * Web Push to every browser a person has opted in from.
 *
 * Silent when VAPID is unconfigured or nobody has opted in: a notification
 * is an extra, and no order transition should fail because one could not be
 * delivered. Every caller treats the count as information, not a result.
 */
function vapidKeys() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: process.env.VAPID_SUBJECT ?? "mailto:support@getmed.ca" };
}

/**
 * Returns how many devices actually took it.
 *
 * Nothing in here may throw. Every caller sits in the middle of something
 * that matters more — an order being placed, a pharmacy marking it ready —
 * and `web-push` rejects a malformed VAPID key or subject synchronously, so
 * one typo in an environment variable would otherwise stop patients being
 * able to order at all. A notification is an extra; it fails on its own.
 */
export async function pushToUsers(db: ServiceClient, userIds: (string | null | undefined)[], payload: PushPayload): Promise<number> {
  try {
    return await send(db, userIds, payload);
  } catch (err) {
    console.error("[push] send aborted", err instanceof Error ? err.message : err);
    return 0;
  }
}

async function send(db: ServiceClient, userIds: (string | null | undefined)[], payload: PushPayload): Promise<number> {
  const keys = vapidKeys();
  if (!keys) return 0;
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  if (!ids.length) return 0;

  const { data: subs } = await db
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .in("user_id", ids);
  if (!subs?.length) return 0;

  const webpush = (await import("web-push")).default;
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  const body = JSON.stringify(payload);

  const gone: string[] = [];
  let delivered = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        // An hour: a delivery notice that shows up the next morning is worse
        // than one that never shows up at all.
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 3600 });
        delivered += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // The browser threw this subscription away — uninstalled, cleared,
        // or expired. Keeping it means retrying an endpoint on every future
        // notification that can never answer again.
        if (status === 404 || status === 410) gone.push(s.id);
        else console.error("[push] failed", err instanceof Error ? err.message : err);
      }
    }),
  );
  if (gone.length) await db.from("push_subscriptions").delete().in("id", gone);
  return delivered;
}

export async function pushToUser(db: ServiceClient, userId: string | null | undefined, payload: PushPayload): Promise<number> {
  return pushToUsers(db, [userId], payload);
}

/** A driver is a `drivers` row; the subscription hangs off the account. */
export async function pushToDriver(db: ServiceClient, driverId: string, payload: PushPayload): Promise<number> {
  const { data } = await db.from("drivers").select("user_id").eq("id", driverId).maybeSingle();
  return pushToUser(db, data?.user_id, payload);
}

/**
 * Everyone who can act on it.
 *
 * Alongside the SMS and email that already go to ADMIN_NOTIFICATION_*, not
 * instead: those reach one configured address, and this reaches whoever is
 * actually signed in and carrying a phone.
 */
export async function pushToAdmins(db: ServiceClient, payload: PushPayload): Promise<number> {
  const { data } = await db.from("profiles").select("id").eq("role", "admin");
  return pushToUsers(db, (data ?? []).map((p) => p.id), payload);
}

/** The parts of a PushSubscription worth keeping, or null if it is not one. */
export type StoredSubscription = { endpoint: string; p256dh: string; auth: string };

/**
 * Checks what the browser handed us before it is stored.
 *
 * `PushSubscription.toJSON()` crosses the network from a client component, so
 * it is input like any other. A subscription saved with a missing key is not
 * a wrong notification later, it is a silent one: every send fails inside the
 * web-push library and the person goes on believing notifications are on.
 */
export function parsePushSubscription(input: unknown): StoredSubscription | null {
  if (!input || typeof input !== "object") return null;
  const sub = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof sub.endpoint === "string" ? sub.endpoint.trim() : "";
  const p256dh = typeof sub.keys?.p256dh === "string" ? sub.keys.p256dh.trim() : "";
  const auth = typeof sub.keys?.auth === "string" ? sub.keys.auth.trim() : "";
  if (!endpoint || !p256dh || !auth) return null;
  // Only the push services' own HTTPS endpoints. Anything else is either a
  // mistake or an attempt to have the server make requests of its choosing.
  if (!/^https:\/\//i.test(endpoint) || endpoint.length > 2000) return null;
  return { endpoint, p256dh, auth };
}
