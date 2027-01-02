import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_ACCEPT_DAYS, autoAcceptsAt, collectionState, daysToAnswer } from "./state";
import { BUSINESS_ZONE, businessDay } from "../format";

/**
 * The business runs on Toronto time, and two different clocks have to agree
 * about it: `local_zone()` in the database, where the day and month
 * boundaries on every screen are decided, and `BUSINESS_ZONE` here.
 *
 * The three-day answer window is a fixed 72 hours rather than three
 * calendar days, which is deliberate: a calendar day across a clock change
 * is 23 or 25 hours, and a pharmacy's deadline should not depend on the
 * time of year. The wall-clock time of the deadline shifts by an hour
 * twice a year; the amount of time they get does not.
 */

const pending = (returnSubmittedAt: string) => ({
  collected: true,
  collectedAt: null,
  returnSubmittedAt,
  receivedAt: null,
  disputedAt: null,
  resolvedAt: null,
});

test("the business zone is Toronto, matching local_zone() in the database", () => {
  assert.equal(BUSINESS_ZONE, "America/Toronto");
});

test("the day rolls at Toronto midnight, not UTC", () => {
  // 00:30 UTC on New Year's Day is still the evening of the 31st here.
  assert.equal(businessDay(new Date("2027-01-01T00:30:00Z")), "2026-12-31");
  assert.equal(businessDay(new Date("2027-01-01T05:30:00Z")), "2027-01-01");
});

test("three days stays three days across the spring-forward", () => {
  // Submitted noon Toronto on the 13th (EST); the clocks go forward on the
  // 14th. 72 hours later is 1pm Toronto, not noon — the hour is lost to the
  // clock, not to the pharmacy.
  const submitted = "2027-03-13T17:00:00Z";
  assert.equal(autoAcceptsAt(submitted).toISOString(), "2027-03-16T17:00:00.000Z");
  assert.equal(collectionState(pending(submitted), new Date("2027-03-16T16:59:00Z")), "waiting");
  assert.equal(collectionState(pending(submitted), new Date("2027-03-16T17:01:00Z")), "accepted");
});

test("and across the fall-back", () => {
  const submitted = "2027-11-05T16:00:00Z";
  assert.equal(autoAcceptsAt(submitted).toISOString(), "2027-11-08T16:00:00.000Z");
  assert.equal(collectionState(pending(submitted), new Date("2027-11-08T15:59:00Z")), "waiting");
  assert.equal(collectionState(pending(submitted), new Date("2027-11-08T16:01:00Z")), "accepted");
});

test("the window is the three days the pharmacy was promised", () => {
  assert.equal(AUTO_ACCEPT_DAYS, 3);
  const s = "2027-06-01T12:00:00Z";
  assert.equal(daysToAnswer(s, new Date("2027-06-01T12:00:01Z")), 3);
  assert.equal(daysToAnswer(s, new Date("2027-06-03T12:00:00Z")), 1);
  assert.equal(daysToAnswer(s, new Date("2027-06-04T12:00:00Z")), 0);
});

test("a late answer never reads as negative days", () => {
  assert.equal(daysToAnswer("2027-06-01T12:00:00Z", new Date("2027-06-10T12:00:00Z")), 0);
});

test("a dispute stops the clock however long it sits", () => {
  const f = { ...pending("2020-01-01T00:00:00Z"), disputedAt: "2020-01-02T00:00:00Z" };
  assert.equal(collectionState(f, new Date("2030-01-01T00:00:00Z")), "disputed");
});

test("something never collected closes once its own three days are up", () => {
  // The clock runs from the door, not from a handover that never happened,
  // so ten years on this is long closed rather than still open.
  const f = { ...pending("2020-01-01T00:00:00Z"), collected: false, collectedAt: "2020-01-01T00:00:00Z" };
  assert.equal(collectionState(f, new Date("2030-01-01T00:00:00Z")), "not_collected_closed");
  assert.equal(collectionState(f, new Date("2020-01-02T00:00:00Z")), "not_collected");
});
