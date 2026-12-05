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
