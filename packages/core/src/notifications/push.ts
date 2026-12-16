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
 * What this send was for, so the log can be read afterwards.
 *
 * Every caller knows it and none of it reaches a phone. Without it the log
 * would say a push failed without saying which push, which is the question
 * being asked.
 */
export type PushContext = { event: string; audience: string; orderId?: string | null };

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
 * Why nothing arrived, when nothing did.
 *
 * Every one of these used to be the same thing from the outside — a zero —
 * which is how a push that was never configured, a table that was never
 * migrated and a person who never tapped Enable all looked identical in
 * production: like nothing at all.
 */
export type PushFailure =
  | "no_vapid"        // the keys are not set on this deployment
  | "vapid_invalid"   // they are set and web-push will not take them
  | "no_recipients"   // nobody to send to (no admins, driver has no account)
  | "no_devices"      // nobody has tapped Enable on any device
  | "all_failed"      // the push services refused every one
  | "lookup_failed";  // the subscriptions could not be read at all

export type PushOutcome = {
  delivered: number;
  /** Devices that were tried. Zero with no failure means nobody opted in. */
  devices: number;
  failure?: PushFailure;
  detail?: string;
};

const nothing = (failure: PushFailure, detail?: string): PushOutcome => ({ delivered: 0, devices: 0, failure, detail });

/**
 * Sends, and says what happened.
 *
 * Nothing in here may throw. Every caller sits in the middle of something
 * that matters more — an order being placed, a pharmacy marking it ready —
 * and `web-push` rejects a malformed VAPID key or subject synchronously, so
 * one typo in an environment variable would otherwise stop patients being
 * able to order at all. A notification is an extra; it fails on its own.
 *
 * It no longer fails quietly, though. Callers ignore the outcome, so the log
 * line below is the only trace a deployment leaves of a notification nobody
 * received, and "it didn't work" is otherwise unanswerable without one.
 */
export async function pushToUsers(
  db: ServiceClient,
  userIds: (string | null | undefined)[],
  payload: PushPayload,
  context?: PushContext,
): Promise<PushOutcome> {
  const recipients = new Set(userIds.filter((id): id is string => !!id)).size;
  let outcome: PushOutcome;
  try {
    outcome = await send(db, userIds, payload);
  } catch (err) {
    outcome = nothing("lookup_failed", err instanceof Error ? err.message : String(err));
  }
  if (outcome.failure) {
    console.error(`[push] nothing delivered (${outcome.failure})${outcome.detail ? `: ${outcome.detail}` : ""} — "${payload.title}"`);
  }
  if (context) await record(db, context, recipients, outcome);
  return outcome;
}

/**
 * Files what happened, and never gets in the way.
 *
 * A notification is an extra; a write about a notification is an extra to
 * an extra. If this table is missing, unwritable, or slow, the order it was
 * sent about still has to complete — so every failure here is swallowed
 * after one line of console.
 */
async function record(db: ServiceClient, context: PushContext, recipients: number, outcome: PushOutcome): Promise<void> {
  try {
    await db.from("push_log").insert({
      event: context.event.slice(0, 80),
      audience: context.audience.slice(0, 80),
      order_id: context.orderId ?? null,
      recipients,
      devices: outcome.devices,
      delivered: outcome.delivered,
      failure: outcome.failure ?? null,
      detail: outcome.detail?.slice(0, 500) ?? null,
    });
    // Roughly one write in fifty pays for the pruning, which is cheaper than
    // a schedule nobody remembers exists.
    if (Math.random() < 0.02) await db.rpc("prune_push_log");
  } catch (err) {
    console.error("[push] log not written", err instanceof Error ? err.message : err);
  }
}

async function send(db: ServiceClient, userIds: (string | null | undefined)[], payload: PushPayload): Promise<PushOutcome> {
  const keys = vapidKeys();
  if (!keys) return nothing("no_vapid", "NEXT_PUBLIC_VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is not set");
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  if (!ids.length) return nothing("no_recipients");

  const { data: subs, error } = await db
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .in("user_id", ids);
  // Reported rather than read as "nobody opted in". Before migration 0029 the
  // table is simply absent, and that looked exactly like an empty one.
  if (error) return nothing("lookup_failed", error.message);
  if (!subs?.length) return nothing("no_devices");

  const webpush = (await import("web-push")).default;
  try {
    webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  } catch (err) {
    return { ...nothing("vapid_invalid", err instanceof Error ? err.message : String(err)), devices: subs.length };
  }
  const body = JSON.stringify(payload);

  const gone: string[] = [];
  const errors: string[] = [];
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
        errors.push(`${status ?? "?"} ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      }
    }),
  );
  if (gone.length) await db.from("push_subscriptions").delete().in("id", gone);
  if (delivered === 0) {
    return { delivered: 0, devices: subs.length, failure: "all_failed", detail: errors[0] };
  }
  return { delivered, devices: subs.length };
}

export async function pushToUser(
  db: ServiceClient,
  userId: string | null | undefined,
  payload: PushPayload,
  context?: PushContext,
): Promise<PushOutcome> {
  return pushToUsers(db, [userId], payload, context);
}

/** A driver is a `drivers` row; the subscription hangs off the account. */
export async function pushToDriver(
  db: ServiceClient,
  driverId: string,
  payload: PushPayload,
  context?: PushContext,
): Promise<PushOutcome> {
  const at = (c: PushContext | undefined) => (c ? { ...c, audience: c.audience || "driver" } : undefined);
  const { data, error } = await db.from("drivers").select("user_id").eq("id", driverId).maybeSingle();
  if (error) return await reported(db, at(context), nothing("lookup_failed", error.message));
  // Distinguished from "has an account with no device": a driver created
  // without an account can never receive anything, and no amount of tapping
  // Enable on their phone will change it.
  if (!data) return await reported(db, at(context), nothing("no_recipients", "no driver row for this id"));
  if (!data.user_id) return await reported(db, at(context), nothing("no_recipients", "this driver has no signed-in account"));
  return pushToUser(db, data.user_id, payload, at(context));
}

/** Files an outcome that never reached pushToUsers, so the log has no holes. */
async function reported(db: ServiceClient, context: PushContext | undefined, outcome: PushOutcome): Promise<PushOutcome> {
  console.error(`[push] nothing delivered (${outcome.failure})${outcome.detail ? `: ${outcome.detail}` : ""}`);
  if (context) await record(db, context, 0, outcome);
  return outcome;
}

/**
 * Everyone who can act on it.
 *
 * Alongside the SMS and email that already go to ADMIN_NOTIFICATION_*, not
 * instead: those reach one configured address, and this reaches whoever is
 * actually signed in and carrying a phone.
 */
/**
 * Dispatch staff, who follow an order the whole way.
 *
 * `exceptUserId` leaves out whoever caused the change. A dispatcher who has
 * just assigned a run does not need their own phone to tell them so, and a
 * notification you caused is the fastest way to teach someone to ignore the
 * rest. Other managers still get it, which is the point of excluding one
 * person rather than suppressing the whole thing.
 */
export async function pushToManagers(
  db: ServiceClient,
  payload: PushPayload,
  opts: { exceptUserId?: string | null; context?: PushContext } = {},
): Promise<PushOutcome> {
  const context = opts.context ? { ...opts.context, audience: opts.context.audience || "managers" } : undefined;
  const { data, error } = await db.from("managers").select("user_id").eq("active", true);
  if (error) return await reported(db, context, nothing("lookup_failed", error.message));
  const ids = (data ?? []).map((m) => m.user_id).filter((id) => !!id && id !== opts.exceptUserId);
  return pushToUsers(db, ids, payload, context);
}

export async function pushToAdmins(db: ServiceClient, payload: PushPayload, context?: PushContext): Promise<PushOutcome> {
  const at = context ? { ...context, audience: context.audience || "admins" } : undefined;
  const { data, error } = await db.from("profiles").select("id").eq("role", "admin");
  if (error) return await reported(db, at, nothing("lookup_failed", error.message));
  return pushToUsers(db, (data ?? []).map((p) => p.id), payload, at);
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

/**
 * Everything that has to be true for a notification to arrive, checked.
 *
 * Built because "the push didn't work" had no answer short of reading the
 * deployment's environment by hand. Each of these is a separate thing that
 * can be wrong on its own, and all of them were previously invisible.
 */
export type PushHealth = {
  /** The keys on this deployment, and whether web-push will take them. */
  vapid: { state: "ok" | "missing" | "invalid"; subject: string | null; detail?: string };
  /** Whether `push_subscriptions` can be read at all — migration 0029. */
  store: { state: "ok" | "unavailable"; detail?: string };
  /** Devices registered, by who they belong to. */
  devices: { mine: number; admins: number; drivers: number; managers: number };
  /** Accounts that could receive one at all. */
  people: {
    admins: number;
    driversWithAccounts: number;
    /**
     * Every active driver, with or without a sign-in. The gap between this
     * and driversWithAccounts is drivers who can never be notified of
     * anything, whatever they tap on their phone — and the panel said
     * nothing about them, because it only ever counted the ones it could
     * reach.
     */
    driversActive: number;
    managers: number;
  };
};

export async function pushHealth(db: ServiceClient, userId?: string | null): Promise<PushHealth> {
  const keys = vapidKeys();
  const health: PushHealth = {
    vapid: { state: keys ? "ok" : "missing", subject: keys?.subject ?? null },
    store: { state: "ok" },
    devices: { mine: 0, admins: 0, drivers: 0, managers: 0 },
    people: { admins: 0, driversWithAccounts: 0, driversActive: 0, managers: 0 },
  };

  if (keys) {
    // The keys being present says nothing about them being usable: a
    // truncated paste or a subject without its scheme both pass the first
    // check and throw at send time.
    try {
      const webpush = (await import("web-push")).default;
      webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
    } catch (err) {
      health.vapid = { state: "invalid", subject: keys.subject, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  const [admins, drivers, managers] = await Promise.all([
    db.from("profiles").select("id").eq("role", "admin"),
    // Every active driver, account or not. Filtering the accountless out of
    // the query is what hid them.
    db.from("drivers").select("user_id").eq("active", true),
    db.from("managers").select("user_id").eq("active", true).not("user_id", "is", null),
  ]);
  const adminIds = (admins.data ?? []).map((p) => p.id);
  const allDrivers = drivers.data ?? [];
  const driverIds = allDrivers.map((d) => d.user_id).filter((id): id is string => !!id);
  const managerIds = (managers.data ?? []).map((m) => m.user_id).filter((id): id is string => !!id);
  health.people = {
    admins: adminIds.length,
    driversWithAccounts: driverIds.length,
    driversActive: allDrivers.length,
    managers: managerIds.length,
  };

  const { data: subs, error } = await db.from("push_subscriptions").select("user_id");
  if (error) {
    health.store = { state: "unavailable", detail: error.message };
    return health;
  }
  const rows = subs ?? [];
  health.devices = {
    mine: userId ? rows.filter((r) => r.user_id === userId).length : 0,
    admins: rows.filter((r) => adminIds.includes(r.user_id)).length,
    drivers: rows.filter((r) => driverIds.includes(r.user_id)).length,
    managers: rows.filter((r) => managerIds.includes(r.user_id)).length,
  };
  return health;
}


/**
 * Why nothing arrived, in words the person holding the phone can act on.
 *
 * One map, because the same five failures reach an admin, a dispatcher and a
 * driver, and the version that lived in the admin app told nobody else
 * anything. Each line names the thing to do, not the thing that broke.
 */
export function pushFailureMessage(outcome: PushOutcome): string {
  const why: Record<PushFailure, string> = {
    no_vapid:
      "This deployment has no notification keys. Generate a pair with `npx web-push generate-vapid-keys`, set NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT on this project, and redeploy.",
    vapid_invalid: `The notification keys are set but were rejected: ${outcome.detail ?? "no detail"}. Check the public key was pasted whole and that VAPID_SUBJECT starts with mailto:.`,
    no_devices:
      "No device is registered for your account. Open this app from your Home Screen and turn notifications on, then try again.",
    lookup_failed: `The push_subscriptions table could not be read: ${outcome.detail ?? "no detail"}. Migration 0029 may not have run on this database.`,
    all_failed: `The push service refused every device: ${outcome.detail ?? "no detail"}. If that mentions VAPID or a 403, this device is registered against an older key — turn notifications off and on again.`,
    no_recipients: "Your account could not be resolved as a recipient.",
  };
  return outcome.failure ? why[outcome.failure] : "Nothing was delivered, and no reason was reported.";
}

/**
 * Sends a test to one account and says what happened, in those words.
 *
 * The point is the failure path, not the success one: every way this can go
 * wrong used to be the same silence.
 */
export async function sendTestTo(db: ServiceClient, userId: string | null | undefined): Promise<{ ok: boolean; message: string }> {
  const r = await pushToUser(db, userId, {
    title: "GetMed test notification",
    body: "If you can see this, notifications are working on this device.",
    url: "/",
    tag: "getmed-test",
  }, { event: "test", audience: "self" });
  if (r.delivered > 0) {
    return { ok: true, message: `Sent to ${r.delivered} device${r.delivered === 1 ? "" : "s"}. It should appear within a few seconds.` };
  }
  return { ok: false, message: pushFailureMessage(r) };
}


export type PushAttempt = {
  created_at: string;
  event: string;
  audience: string;
  recipients: number;
  devices: number;
  delivered: number;
  failure: string | null;
  detail: string | null;
};

/**
 * The last notifications the platform tried to send, newest first.
 *
 * The question this answers is "it works when I test it, so why does the
 * driver never get one" — which the health panel cannot answer, because
 * everything it checks is fine in that case. This shows whether the send
 * was attempted at all, how many accounts and devices it found, and the
 * reason when it found none.
 */
export async function recentPushes(db: ServiceClient, limit = 40): Promise<PushAttempt[]> {
  const { data, error } = await db
    .from("push_log")
    .select("created_at, event, audience, recipients, devices, delivered, failure, detail")
    .order("created_at", { ascending: false })
    .limit(Math.min(limit, 200));
  if (error) return [];
  return data ?? [];
}
