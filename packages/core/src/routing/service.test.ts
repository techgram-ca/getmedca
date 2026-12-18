import { test } from "node:test";
import assert from "node:assert/strict";
import { routeDay } from "./service";

test("the driver's day is the day where the driving happens", () => {
  // Eight in the evening in Toronto in December. The server's clock calls
  // this tomorrow, and a driver still out on a round was handed tomorrow's
  // empty route while the stops they had left belonged to a finished day.
  assert.equal(routeDay(new Date("2026-12-18T01:00:00Z")), "2026-12-17");
  assert.equal(routeDay(new Date("2026-12-18T05:00:00Z")), "2026-12-18");
  // And in summer, where the offset is an hour smaller.
  assert.equal(routeDay(new Date("2026-07-02T03:30:00Z")), "2026-07-01");
  assert.equal(routeDay(new Date("2026-07-02T04:00:00Z")), "2026-07-02");
});
