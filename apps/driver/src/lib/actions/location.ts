"use server";

import { requireDriver } from "@getmed/core/auth";
import { recordDriverLocation } from "@getmed/core/drivers";

/**
 * Where this driver's phone says they are.
 *
 * Returns nothing and throws nothing. A refused fix, a wild one, or one
 * that arrives too soon after the last is simply not written — none of it
 * is a driver's problem to see, and none of it should interrupt what they
 * are doing. The driver id comes from the session, never from the caller.
 */
export async function reportLocation(fix: { lat: number; lng: number; accuracyM: number | null }): Promise<void> {
  try {
    const { driver, db } = await requireDriver();
    await recordDriverLocation(db, driver.id, fix);
  } catch {
    // Signed out mid-shift, or the write failed. The next report tries again.
  }
}
