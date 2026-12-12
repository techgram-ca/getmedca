import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parsePushSubscription } from "./push.ts";

const good = {
  endpoint: "https://fcm.googleapis.com/fcm/send/dX9_abc123",
  keys: { p256dh: "BLc4xRz...", auth: "5I2Bu2oKd..." },
  expirationTime: null,
};

test("a real subscription keeps only what is sent with", () => {
  assert.deepEqual(parsePushSubscription(good), {
    endpoint: "https://fcm.googleapis.com/fcm/send/dX9_abc123",
    p256dh: "BLc4xRz...",
    auth: "5I2Bu2oKd...",
  });
});

test("a subscription missing a key is refused rather than stored", () => {
  // Stored, this is not a wrong notification later — it is a silent one.
  assert.equal(parsePushSubscription({ ...good, keys: { p256dh: "BLc4xRz..." } }), null);
  assert.equal(parsePushSubscription({ ...good, keys: { auth: "5I2Bu2oKd..." } }), null);
  assert.equal(parsePushSubscription({ ...good, keys: {} }), null);
  assert.equal(parsePushSubscription({ keys: good.keys }), null);
  assert.equal(parsePushSubscription({ ...good, endpoint: "   " }), null);
});

test("an endpoint that is not an https push service is refused", () => {
  assert.equal(parsePushSubscription({ ...good, endpoint: "http://fcm.googleapis.com/x" }), null);
  assert.equal(parsePushSubscription({ ...good, endpoint: "file:///etc/passwd" }), null);
  assert.equal(parsePushSubscription({ ...good, endpoint: `https://x.test/${"a".repeat(2000)}` }), null);
});

test("nothing at all is not a subscription", () => {
  for (const v of [null, undefined, "", 0, [], "https://fcm.googleapis.com/x"]) {
    assert.equal(parsePushSubscription(v), null, String(v));
  }
});

// ---------------- pushToUsers never throws ----------------

import { pushToUsers } from "./push.ts";

/** Enough of the client for the subscription lookup, and nothing else. */
const fakeDb = {
  from: () => ({
    select: () => ({
      in: async () => ({
        data: [{ id: "s1", endpoint: "https://fcm.googleapis.com/fcm/send/X", p256dh: "P", auth: "A" }],
      }),
    }),
    delete: () => ({ in: async () => ({}) }),
  }),
} as never;

const VAPID = ["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
const saved = Object.fromEntries(VAPID.map((k) => [k, process.env[k]]));
const restore = () => {
  for (const k of VAPID) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
};

test("a misconfigured VAPID key cannot take the order down with it", async () => {
  // web-push validates these synchronously and throws. This runs inside
  // activateOrder, so a throw here is a patient who cannot place an order.
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "not-a-real-key";
  process.env.VAPID_PRIVATE_KEY = "also-not-real";
  process.env.VAPID_SUBJECT = "mailto:support@getmed.ca";
  try {
    const r = await pushToUsers(fakeDb, ["u1"], { title: "t", body: "b" });
    assert.equal(r.delivered, 0);
    assert.ok(r.failure, "a zero must now say why");
  } finally {
    restore();
  }
});

test("a subject without a scheme is the same story", async () => {
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = `B${"A".repeat(86)}`;
  process.env.VAPID_PRIVATE_KEY = "A".repeat(43);
  process.env.VAPID_SUBJECT = "support@getmed.ca";
  try {
    const r = await pushToUsers(fakeDb, ["u1"], { title: "t", body: "b" });
    assert.equal(r.delivered, 0);
    assert.ok(r.failure, "a zero must now say why");
  } finally {
    restore();
  }
});

test("no VAPID configured at all is simply nothing to do", async () => {
  for (const k of VAPID) delete process.env[k];
  try {
    const r = await pushToUsers(fakeDb, ["u1"], { title: "t", body: "b" });
    assert.equal(r.delivered, 0);
    assert.ok(r.failure, "a zero must now say why");
  } finally {
    restore();
  }
});

// ---------------- who a dispatch notification reaches ----------------

import { pushToManagers } from "./push.ts";

/** Records which user ids the send was asked for. */
function dbWithManagers(rows: { user_id: string | null; active?: boolean }[]) {
  const asked: string[][] = [];
  return {
    asked,
    db: {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({ then: undefined, data: rows.filter((r) => r.active !== false), error: null }),
          in: async (_col: string, ids: string[]) => {
            asked.push(ids);
            return { data: [], error: null };
          },
        }),
      }),
    } as never,
  };
}

test("the dispatcher who caused the change is not told about it", async () => {
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = `B${"A".repeat(86)}`;
  process.env.VAPID_PRIVATE_KEY = "A".repeat(43);
  process.env.VAPID_SUBJECT = "mailto:support@getmed.ca";
  const { db, asked } = dbWithManagers([{ user_id: "m1" }, { user_id: "m2" }, { user_id: "m3" }]);
  try {
    await pushToManagers(db, { title: "t", body: "b" }, { exceptUserId: "m2" });
    // The other two still hear about it: one person is excluded, not the event.
    assert.deepEqual([...(asked[0] ?? [])].sort(), ["m1", "m3"]);
  } finally {
    restore();
  }
});

test("with nobody left to tell, no send is attempted", async () => {
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = `B${"A".repeat(86)}`;
  process.env.VAPID_PRIVATE_KEY = "A".repeat(43);
  process.env.VAPID_SUBJECT = "mailto:support@getmed.ca";
  const { db, asked } = dbWithManagers([{ user_id: "m1" }]);
  try {
    const r = await pushToManagers(db, { title: "t", body: "b" }, { exceptUserId: "m1" });
    assert.equal(asked.length, 0, "no lookup for an empty recipient list");
    assert.equal(r.failure, "no_recipients");
  } finally {
    restore();
  }
});

test("a manager with no login is not a recipient", async () => {
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = `B${"A".repeat(86)}`;
  process.env.VAPID_PRIVATE_KEY = "A".repeat(43);
  process.env.VAPID_SUBJECT = "mailto:support@getmed.ca";
  const { db, asked } = dbWithManagers([{ user_id: null }, { user_id: "m2" }]);
  try {
    await pushToManagers(db, { title: "t", body: "b" });
    assert.deepEqual(asked[0], ["m2"]);
  } finally {
    restore();
  }
});
