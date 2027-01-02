import { test } from "node:test";
import assert from "node:assert/strict";
import { collectionState, isOutstanding, type CollectionFacts } from "./state.ts";
import { deriveCard, isOpenCard, type DoorAnswer } from "./card.ts";

/**
 * The two modules that decide where a collection has got to must agree.
 *
 * `collectionState` drives the driver's Open and Settled tabs;
 * `deriveCard` drives the pharmacy's and dispatch's. They are separate
 * because they are fed by different queries, and they have now drifted
 * apart twice in the same way: an answer check sitting below the "never
 * collected" line in one of them but not the other. The second time, a
 * pharmacy pressing "That's right" recorded its answer and then watched
 * the card sit exactly where it was.
 *
 * Nothing here tests a new rule. It tests that one rule has one answer,
 * whichever screen is asking.
 */

const AT_DOOR = "2026-12-31T12:00:00Z";
const NOW = new Date("2027-01-01T12:00:00Z");
const LONG_AGO = "2026-12-01T12:00:00Z";

const ANSWERS = ["untouched", "received", "disputed", "resolved"] as const;

for (const collected of [true, false]) {
  for (const handedBack of [true, false]) {
    for (const answer of ANSWERS) {
      for (const [age, at] of [["fresh", AT_DOOR], ["stale", LONG_AGO]] as const) {
        // A hand-back of something never collected is not a state the
        // database permits, so it is not one to hold them to.
        if (!collected && handedBack) continue;

        const name = `${collected ? "collected" : "not collected"}, ${
          handedBack ? "handed back" : "not handed back"
        }, ${answer}, ${age}`;

        test(`both modules agree: ${name}`, () => {
          const shared = {
            receivedAt: answer === "received" ? at : null,
            disputedAt: answer === "disputed" || answer === "resolved" ? at : null,
            resolvedAt: answer === "resolved" ? at : null,
          };
          const facts: CollectionFacts = {
            collected,
            collectedAt: at,
            returnSubmittedAt: handedBack ? at : null,
            ...shared,
          };
          const door: DoorAnswer = {
            collected,
            returnSubmittedAt: handedBack ? at : null,
            ...shared,
          };

          const driverSeesItOpen = isOutstanding(collectionState(facts, NOW));
          const card = deriveCard({ status: "delivered", deliveredAt: at, failedAt: null }, door, NOW);
          const pharmacySeesItOpen = isOpenCard(card);

          assert.equal(
            driverSeesItOpen,
            pharmacySeesItOpen,
            `driver ${driverSeesItOpen ? "open" : "settled"} vs pharmacy ${
              pharmacySeesItOpen ? "open" : "settled"
            } — state "${collectionState(facts, NOW)}", card "${card.status}"`,
          );
        });
      }
    }
  }
}
